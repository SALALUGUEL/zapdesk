// 👥 RH — departamento pessoal (089, src/rh-pessoal.js). Acrescenta ao diálogo do RH (public/rh.js):
//  - abas 📨 Solicitações, 📋 Admissão e desligamento, 🏷️ Cargos e salários, 📤 Contabilidade e 🙋 Minha área;
//  - na ficha do colaborador: checklists de admissão/desligamento, revogação do acesso (administrador) e itens entregues.
// "Minha área" é o autoatendimento: quem tem usuário ligado a um colaborador ativo pede atestado, declaração, ajuste de
// ponto ou outro assunto, mesmo sem nenhuma permissão de RH. Usa os utilitários globais de app.js: $, $$, api, esc, toast.
// Documentação: docs/RH.md (seção "Departamento pessoal").
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '👥 RH'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const dp = { self: null, emp: null, pos: null };
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brDT = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const money2 = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const opt = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const ST = { pendente: 'fr-al-soon', aprovada: 'fr-al-info', recusada: 'fr-al-late', cancelada: '', feito: 'fr-al-info', nao_se_aplica: '', com_colaborador: 'fr-al-soon', devolvido: 'fr-al-info', entregue: '', cancelado: '' };
  const tag = (k, label) => `<span class="fr-al ${ST[k] || ''}">${esc(label)}</span>`;
  const fail = (err) => dsToast(err.message, 'danger');
  const meta = () => window.rhMetaCache || null;

  // ---------- abas novas no diálogo do RH
  const TABS = [
    ['rhSol', '📨 Solicitações <span id="rhSolCount" class="com-pend hidden"></span>', true],
    ['rhCl', '📋 Admissão e desligamento', false],
    ['rhCargos', '🏷️ Cargos e salários', false],
    ['rhContab', '📤 Contabilidade', true],
    ['rhEu', '🙋 Minha área', false],
  ];
  function inject() {
    const nav = $('#rhTabs'); const dlg = $('#rhDlg');
    if (!nav || $('#rhEu')) return;
    for (const [id, label, manage] of TABS) {
      const b = document.createElement('button');
      b.dataset.rhpane = id; b.innerHTML = label;
      if (manage) b.classList.add('rh-manage-only');
      if (id === 'rhEu') b.classList.add('hidden');
      nav.appendChild(b);
      const d = document.createElement('div');
      d.id = id; d.className = 'rh-pane com-pane hidden';
      dlg.appendChild(d);
    }
  }
  inject();
  const showSelfTab = (on) => $('#rhTabs [data-rhpane="rhEu"]')?.classList.toggle('hidden', !on);

  async function hasSelf() {
    try { dp.self = await api('/api/rh/eu'); } catch { dp.self = null; }
    showSelfTab(!!dp.self?.linked);
    return !!dp.self?.linked;
  }
  /** Sem permissão de RH: abre só a Minha área (se o usuário estiver ligado a um colaborador). */
  async function openSelf() {
    if (!(await hasSelf())) return false;
    $$('#rhTabs button').forEach((b) => b.classList.toggle('hidden', b.dataset.rhpane !== 'rhEu'));
    if (!$('#rhDlg').open) $('#rhDlg').showModal();
    $$('#rhDlg .rh-pane').forEach((p) => p.classList.toggle('hidden', p.id !== 'rhEu'));
    $$('#rhTabs button').forEach((b) => b.classList.toggle('active', b.dataset.rhpane === 'rhEu'));
    renderEu();
    return true;
  }
  function go(tab) {
    if (tab === 'rhCol') hasSelf();
    if (tab === 'rhSol') renderSol();
    if (tab === 'rhCl') renderCl();
    if (tab === 'rhCargos') renderCargos();
    if (tab === 'rhContab') renderContab();
    if (tab === 'rhEu') renderEu();
  }
  async function cards(target, card) {
    try {
      const s = await api('/api/rh/pessoal/resumo');
      target.insertAdjacentHTML('beforeend', (s.solicitacoes_pendentes ? card(s.solicitacoes_pendentes, 'Solicitações aguardando o RH', 'rhSol', true) : '')
        + (s.checklists_abertos ? card(s.checklists_abertos, 'Checklists de admissão/desligamento em aberto', 'rhCl', true) : '')
        + (s.itens_com_desligados ? card(s.itens_com_desligados, 'Itens ainda com colaboradores desligados', 'rhCl', true) : ''));
      const c = $('#rhSolCount'); if (c) { c.textContent = s.solicitacoes_pendentes; c.classList.toggle('hidden', !s.solicitacoes_pendentes); }
    } catch { /* sem permissão */ }
  }

  // ======================================================== 🙋 Minha área (autoatendimento)
  async function renderEu() {
    const box = $('#rhEu');
    try { dp.self = await api('/api/rh/eu'); } catch (err) { box.textContent = err.message; return; }
    const s = dp.self;
    if (!s.linked) { box.innerHTML = '<p class="muted">Seu usuário não está ligado a um colaborador ativo do RH. Peça ao RH para ligar o seu cadastro.</p>'; return; }
    box.innerHTML = `<h3 style="margin:4px 0">🙋 ${esc(s.employee.name)}</h3>
      <p class="muted small-note">${esc(s.employee.role_title || '')} · admissão ${brDate(s.employee.admission_date)}</p>
      <form class="pt-new" data-dp-form="eu">
        <h4 class="dash-h" style="margin-top:0">Nova solicitação ao RH</h4>
        <div class="rep-filters ds-toolbar">
          <label>Tipo <select name="kind" data-dp-kind>${opt(s.request_kinds, 'atestado')}</select></label>
          <label data-dp-k="atestado">Início <input type="date" name="start_date" /></label>
          <label data-dp-k="atestado">Dias <input type="number" name="days" min="1" max="365" value="1" style="width:70px" /></label>
          <label data-dp-k="ajuste_ponto">Dia <input type="date" name="date" /></label>
          <label data-dp-k="ajuste_ponto" style="flex:1">Marcações corretas <input name="marks" placeholder="08:00 12:00 13:00 17:00" /></label>
          <label data-dp-k="atestado declaracao outro">Anexo (PDF/imagem) <input type="file" name="file" accept="application/pdf,image/*" /></label>
        </div>
        <label>Detalhes / motivo <textarea name="body" rows="2" maxlength="2000" placeholder="Atestado: não informe CID/diagnóstico. Ajuste de ponto: explique o motivo."></textarea></label>
        <p class="pt-new-actions"><button class="btn primary">📨 Enviar ao RH</button></p>
      </form>
      <h4 class="dash-h">Minhas solicitações</h4>
      ${s.requests.length ? `<table class="table com-table ds-table"><tr><th>Nº</th><th>Tipo</th><th>Pedido</th><th>Situação</th><th>Resposta do RH</th><th></th></tr>${s.requests.map((r) => `<tr>
        <td>${r.id}</td><td>${esc(r.kind_label)}</td><td>${reqWhat(r)}</td><td>${tag(r.status, r.status_label)}</td>
        <td>${esc(r.reply || '')}${r.has_reply_file ? ` <a class="btn small" href="/api/rh/solicitacoes/${r.id}/arquivo?qual=resposta&view=1" target="_blank" rel="noopener">📄 Arquivo</a>` : ''}</td>
        <td>${r.status === 'pendente' ? `<button type="button" class="btn small" data-dp-eu-cancel="${r.id}">Cancelar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma solicitação.</p>'}
      ${s.items.length ? `<h4 class="dash-h">🎒 Itens que estão comigo</h4><ul class="small-note">${s.items.map((x) => `<li>${x.quantity}× ${esc(x.description)} (${esc(x.kind_label)}) · entregue em ${brDate(x.issued_on)}${x.returned_on ? ` · devolvido em ${brDate(x.returned_on)}` : ''}</li>`).join('')}</ul>` : ''}`;
    kindFields($('[data-dp-form="eu"]', box));
    window.rhGestao?.eu(box); // 104: minhas avaliações e minha escala
  }
  function kindFields(f) {
    const sel = $('[data-dp-kind]', f); if (!sel) return;
    const upd = () => $$('[data-dp-k]', f).forEach((l) => l.classList.toggle('hidden', !l.dataset.dpK.split(' ').includes(sel.value)));
    sel.onchange = upd; upd();
  }
  function reqWhat(r) {
    if (r.kind === 'atestado') return `${brDate(r.start_date)} · ${r.days} dia(s)${r.has_file ? ` <a href="/api/rh/solicitacoes/${r.id}/arquivo?view=1" target="_blank" rel="noopener">anexo</a>` : ''}${r.body ? `<br><small class="muted">${esc(r.body)}</small>` : ''}`;
    if (r.kind === 'ajuste_ponto') return `${brDate(r.date)}: ${esc((r.marks || []).join(' '))}${r.previous_marks ? `<br><small class="muted">antes: ${esc(r.previous_marks.join(' ') || 'sem marcações')}</small>` : ''}${r.body ? `<br><small class="muted">${esc(r.body)}</small>` : ''}`;
    return `${esc(r.body || '')}${r.has_file ? ` <a href="/api/rh/solicitacoes/${r.id}/arquivo?view=1" target="_blank" rel="noopener">anexo</a>` : ''}`;
  }

  // ======================================================== 📨 Solicitações (RH)
  async function renderSol() {
    const box = $('#rhSol');
    const st = $('#dpSolSt')?.value ?? 'pendente';
    try {
      const r = await api(`/api/rh/solicitacoes?status=${encodeURIComponent(st)}`);
      box.innerHTML = `<div class="rep-filters ds-toolbar"><label>Situação <select id="dpSolSt"><option value="">Todas</option>${opt(r.status, st)}</select></label></div>
        ${window.avisoTetoHtml?.(r, 'solicitações', 'As pendentes vêm primeiro, depois as mais recentes. Para ver as demais, escolha a situação.') || ''}
        ${r.list.length ? `<table class="table com-table ds-table"><tr><th>Nº</th><th>Colaborador</th><th>Tipo</th><th>Pedido</th><th>Enviada</th><th>Situação</th><th></th></tr>${r.list.map((x) => `<tr>
          <td>${x.id}</td><td>${esc(x.employee_name)}</td><td>${esc(x.kind_label)}</td><td>${reqWhat(x)}</td><td>${brDT(x.created_at)}</td>
          <td>${tag(x.status, x.status_label)}${x.decided_by_name ? `<br><small class="muted">${esc(x.decided_by_name)} · ${brDT(x.decided_at)}</small>` : ''}${x.reply ? `<br><small>${esc(x.reply)}</small>` : ''}</td>
          <td>${x.status === 'pendente' ? `<button type="button" class="btn small primary" data-dp-sol-ok="${x.id}" data-kind="${x.kind}">✅ Aprovar</button> <button type="button" class="btn small" data-dp-sol-no="${x.id}">❌ Recusar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma solicitação.</p>'}
        <p class="muted small-note">Aprovar atestado lança o afastamento com o anexo; aprovar ajuste de ponto troca as marcações do dia (as anteriores ficam guardadas na solicitação). Ninguém decide a própria solicitação.</p>
        <div id="dpSolReply"></div>`;
      $('#dpSolSt').onchange = renderSol;
    } catch (err) { box.textContent = err.message; }
  }

  // ======================================================== 📋 Admissão e desligamento
  async function renderCl() {
    const box = $('#rhCl');
    try {
      const [{ list }, tpl] = await Promise.all([api('/api/rh/checklists/abertos'), api('/api/rh/checklists/modelos')]);
      const can = !!meta()?.can_manage;
      box.innerHTML = `<h4 class="dash-h" style="margin-top:0">Checklists em aberto</h4>
        ${list.length ? `<table class="table com-table ds-table"><tr><th>Colaborador</th><th>Checklist</th><th>Pendentes</th></tr>${list.map((x) => `<tr class="fr-row" data-rh-emp-link="${x.employee_id}"><td><b>${esc(x.name)}</b>${x.status !== 'ativo' ? ' <small class="muted">desligado</small>' : ''}</td><td>${esc(x.kind_label)}</td><td>${x.pending} de ${x.total}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum checklist em aberto. O checklist é iniciado na ficha do colaborador.</p>'}
        ${['admissao', 'desligamento'].map((k) => `<h4 class="dash-h">Modelo: ${k === 'admissao' ? 'admissão e integração' : 'desligamento'} ${tpl[k].custom ? '' : '<small class="muted">(sugestão inicial — ajuste ao processo da empresa)</small>'}</h4>
          ${can ? `<form data-dp-form="tpl" data-kind="${k}"><textarea name="items" rows="${tpl[k].items.length + 1}" style="width:100%">${esc(tpl[k].items.map((x) => x.label).join('\n'))}</textarea>
            <input type="hidden" name="keys" value="${esc(JSON.stringify(tpl[k].items.map((x) => [x.label, x.item_key])))}" />
            <p class="pt-new-actions"><button class="btn">Salvar modelo</button> <small class="muted">Um item por linha. Vale para os próximos checklists iniciados.${k === 'desligamento' ? ' Os itens de devolução e de acesso são conferidos pelo sistema enquanto o texto for mantido.' : ''}</small></p></form>`
    : `<ul class="small-note">${tpl[k].items.map((x) => `<li>${esc(x.label)}</li>`).join('')}</ul>`}`).join('')}`;
    } catch (err) { box.textContent = err.message; }
  }

  // ======================================================== ficha do colaborador: checklists e itens
  async function employee(e, box) {
    if (!box) return;
    dp.emp = e;
    try {
      const c = await api(`/api/rh/colaboradores/${e.id}/checklists`);
      const it = c.can_manage ? await api(`/api/rh/colaboradores/${e.id}/itens`) : null;
      const clHtml = (cl) => {
        if (!cl.started) return c.can_manage ? `<p><button type="button" class="btn small" data-dp-start="${cl.kind}">▶️ Iniciar checklist de ${esc(cl.kind_label.toLowerCase())}</button></p>` : '<p class="muted small-note">Não iniciado.</p>';
        return `<p class="small-note">${cl.done} de ${cl.items.length} ${cl.complete ? tag('feito', 'Concluído') : ''}</p><table class="table com-table ds-table">${cl.items.map((x) => `<tr>
          <td>${tag(x.status, x.status_label)}</td><td>${esc(x.label)}${x.auto_rule ? `<br><small class="muted">${esc(x.auto_rule)}</small>` : ''}${x.note ? `<br><small>${esc(x.note)}</small>` : ''}</td>
          <td><small class="muted">${x.done_by_name ? `${esc(x.done_by_name)} · ${brDT(x.done_at)}` : ''}</small></td>
          <td>${c.can_manage ? (x.status === 'pendente' ? `<button type="button" class="btn small" data-dp-item="${x.id}" data-st="feito">✔️ Feito</button> <button type="button" class="btn small" data-dp-item="${x.id}" data-st="nao_se_aplica">Não se aplica</button>` : `<button type="button" class="btn small" data-dp-item="${x.id}" data-st="pendente">↩️ Reabrir</button>`) : ''}
            ${x.item_key === 'acesso' && x.status === 'pendente' && c.can_revoke && e.user_id ? ' <button type="button" class="btn small" data-dp-revoke="1">🔒 Revogar acesso</button>' : ''}</td></tr>`).join('')}</table>`;
      };
      box.innerHTML = `<h4 class="dash-h">📋 Admissão e integração</h4>${clHtml(c.admissao)}
        ${c.desligamento.started || e.status !== 'ativo' || c.can_manage ? `<h4 class="dash-h">🚪 Desligamento</h4>${clHtml(c.desligamento)}` : ''}
        ${c.user_active != null ? `<p class="small-note">Usuário do ZapDesk: ${c.user_active ? 'ativo' : 'desativado'}${c.can_revoke && c.user_active && !c.desligamento.started ? ' · <button type="button" class="link" data-dp-revoke="1">revogar acesso</button>' : ''}</p>` : ''}
        ${it ? `<h4 class="dash-h">🎒 Itens entregues (EPI, uniforme, chaves, equipamentos)</h4>
          ${it.list.length ? `<table class="table com-table ds-table"><tr><th>Item</th><th>Qtd.</th><th>Entrega</th><th>Situação</th><th></th></tr>${it.list.map((x) => `<tr${x.status === 'cancelado' ? ' class="inactive"' : ''}>
            <td>${esc(x.description)} <small class="muted">${esc(x.kind_label)}${x.size ? ` · tam. ${esc(x.size)}` : ''}${x.ca_number ? ` · CA ${esc(x.ca_number)}` : ''}</small>${x.cancel_reason ? `<br><small class="muted">cancelado: ${esc(x.cancel_reason)}</small>` : ''}${x.return_note ? `<br><small class="muted">${esc(x.return_note)}</small>` : ''}</td>
            <td>${x.quantity}</td><td>${brDate(x.issued_on)}</td>
            <td>${tag(x.status, { com_colaborador: 'Com o colaborador', devolvido: `Devolvido ${brDate(x.returned_on)}`, entregue: 'Entregue (sem devolução)', cancelado: 'Cancelado' }[x.status])}</td>
            <td>${x.has_file ? `<a class="btn small" href="/api/rh/itens/${x.id}/arquivo?view=1" target="_blank" rel="noopener">👁️ Ficha</a> ` : ''}${x.status === 'com_colaborador' ? `<button type="button" class="btn small" data-dp-ret="${x.id}">↩️ Devolução</button> ` : ''}${x.status !== 'cancelado' && x.status !== 'devolvido' ? `<button type="button" class="btn small" data-dp-icancel="${x.id}">🚫</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum item entregue.</p>'}
          <form class="rep-filters ds-toolbar" data-dp-form="item">
            <label>Tipo <select name="kind">${opt(it.kinds, 'uniforme')}</select></label>
            <label style="flex:1">Descrição <input name="description" maxlength="200" required placeholder="ex.: Camiseta polo, Chave da loja Centro" /></label>
            <label>Qtd. <input type="number" name="quantity" min="1" max="999" value="1" style="width:60px" /></label>
            <label>Tam. <input name="size" maxlength="20" style="width:60px" /></label>
            <label>Nº do CA (EPI) <input name="ca_number" maxlength="12" style="width:90px" /></label>
            <label>Entrega <input type="date" name="issued_on" required /></label>
            <label class="check"><input type="checkbox" name="must_return" value="1" checked /> devolve no desligamento</label>
            <label>Ficha assinada <input type="file" name="file" accept="application/pdf,image/*" /></label>
            <button class="btn">➕ Registrar entrega</button>
          </form>` : ''}`;
    } catch (err) { box.textContent = err.message; }
  }
  const refreshEmp = async () => { if (dp.emp) employee(dp.emp, $('#rhDpEmp')); };

  async function fillPositions(sel) {
    if (!sel) return;
    try {
      const r = await api('/api/rh/cargos');
      const cur = sel.dataset.rhPos;
      sel.innerHTML = `<option value="">—</option>${r.list.map((p) => `<option value="${p.id}"${String(p.id) === cur ? ' selected' : ''}>${esc(p.title)}${p.cbo ? ` (CBO ${esc(p.cbo)})` : ''}</option>`).join('')}`;
      if (!r.list.length) sel.closest('label')?.classList.add('hidden');
    } catch { sel.closest('label')?.classList.add('hidden'); }
  }

  // ======================================================== 🏷️ Cargos e salários
  async function renderCargos(edit = null) {
    const box = $('#rhCargos');
    try {
      const r = await api('/api/rh/cargos?all=1');
      dp.pos = r;
      const m = meta() || {};
      const p = edit || {};
      box.innerHTML = `${r.list.length ? `<table class="table com-table ds-table"><tr><th>Cargo</th><th>CBO</th><th>Setor</th><th>Colaboradores</th>${r.can_manage ? '<th>Faixa salarial</th><th>Atenção</th><th></th>' : ''}</tr>${r.list.map((x) => `<tr${x.active ? '' : ' class="inactive"'}>
          <td><b>${esc(x.title)}</b>${x.description ? `<br><small class="muted">${esc(x.description).slice(0, 200)}</small>` : ''}</td><td>${esc(x.cbo || '—')}</td><td>${esc(x.department_name || '—')}</td><td>${x.employees}</td>
          ${r.can_manage ? `<td>${brl(x.salary_min_cents)} a ${brl(x.salary_max_cents)}</td>
          <td>${x.outside_range.map((o) => tag('pendente', `${o.name}: ${brl(o.salary_cents)} ${o.below ? 'abaixo' : 'acima'} da faixa`)).join(' ')}${x.without_salary ? ` <small class="muted">${x.without_salary} sem salário</small>` : ''}</td>
          <td><button type="button" class="btn small" data-dp-pos="${x.id}">✏️</button></td>` : ''}</tr>`).join('')}</table>` : '<p class="muted">Nenhum cargo cadastrado.</p>'}
        <p class="muted small-note">${esc(r.note)}</p>
        ${r.can_manage ? `<form class="pt-new" data-dp-form="pos" data-id="${p.id || ''}">
          <h4 class="dash-h" style="margin-top:0">${p.id ? `✏️ ${esc(p.title)}` : '➕ Novo cargo'}</h4>
          <div class="rep-filters ds-toolbar">
            <label style="flex:1">Cargo * <input name="title" maxlength="100" required value="${esc(p.title || '')}" /></label>
            <label>CBO <input name="cbo" maxlength="7" value="${esc(p.cbo || '')}" placeholder="0000-00" style="width:90px" /></label>
            <label>Setor <select name="department_id"><option value="">—</option>${(m.departments || []).map((d) => `<option value="${d.id}"${d.id === p.department_id ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
            <label>Salário mínimo (R$) <input name="salary_min" inputmode="decimal" value="${money2(p.salary_min_cents)}" style="width:110px" /></label>
            <label>Salário máximo (R$) <input name="salary_max" inputmode="decimal" value="${money2(p.salary_max_cents)}" style="width:110px" /></label>
            <label title="Conforme o PCMSO da empresa; vazio = sem alerta de periódico">ASO periódico a cada (meses) <input name="aso_months" type="number" min="1" max="60" value="${p.aso_months ?? ''}" style="width:70px" /></label>
            ${p.id ? `<label class="check"><input type="checkbox" name="active" value="1" ${p.active ? 'checked' : ''} /> ativo</label>` : ''}
          </div>
          <label>Descrição / atribuições <textarea name="description" rows="2" maxlength="3000">${esc(p.description || '')}</textarea></label>
          <p class="pt-new-actions"><button class="btn primary">Salvar</button>${p.id ? ' <button type="button" class="btn" data-dp-pos-new="1">Cancelar</button>' : ''}</p>
        </form>` : ''}`;
    } catch (err) { box.textContent = err.message; }
  }

  // ======================================================== 📤 Contabilidade
  async function renderContab() {
    const box = $('#rhContab');
    const m = meta() || {};
    const mes = $('#dpMes')?.value || new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 7);
    const ent = $('#dpEnt')?.value || '';
    try {
      const [r, ex] = await Promise.all([api(`/api/rh/contabilidade/eventos?mes=${mes}&entity_id=${ent}`), api('/api/rh/contabilidade/exportacoes')]);
      const cols = r.columns.filter((c) => !['empresa_cnpj', 'cpf', 'pis', 'cbo', 'vinculo', 'admissao', 'desligamento'].includes(c.key));
      box.innerHTML = `<div class="rep-filters ds-toolbar">
          <label>Mês <input type="month" id="dpMes" value="${mes}" /></label>
          <label>Empresa empregadora <select id="dpEnt"><option value="">Todas</option>${(m.entities || []).map((x) => `<option value="${x.id}"${String(x.id) === ent ? ' selected' : ''}>${esc(x.fantasia || x.razao)}</option>`).join('')}</select></label>
          <a class="btn primary" href="/api/rh/contabilidade/eventos.csv?mes=${mes}&entity_id=${ent}">⬇️ Baixar CSV para a contabilidade</a>
          <a class="btn" href="/api/rh/contabilidade/eventos.csv?mes=${mes}&entity_id=${ent}&fechar=1" title="Depois de fechado, ponto, afastamentos e solicitações do mês só mudam com reabertura justificada">🔒 Baixar e fechar o mês</a>
        </div>
        <p class="muted small-note">${esc(r.note)}${r.ultimo_dia_importado ? ` Último dia de ponto importado: ${brDate(r.ultimo_dia_importado)}.` : ' Nenhum ponto importado.'}</p>
        <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table rh-ctb-eventos"><tr>${cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr>
          ${r.rows.map((row) => `<tr>${cols.map((c) => `<td>${esc(String(row[c.key] ?? ''))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="muted">Nenhum colaborador no mês.</td></tr>`}</table></div>
        ${ex.list.length ? `<h4 class="dash-h">Exportações feitas</h4><ul class="small-note">${ex.list.map((x) => `<li>${brDT(x.created_at)} · ${esc(x.user_name || '')} · ${x.ref_month.split('-').reverse().join('/')} · ${x.rows} linha(s)${x.entity_id ? ` · empresa ${x.entity_id}` : ''}</li>`).join('')}</ul>` : ''}`;
      $('#dpMes').onchange = renderContab; $('#dpEnt').onchange = renderContab;
    } catch (err) { box.textContent = err.message; }
  }

  // ======================================================== ações
  const act = async (fn, msg, then) => { try { const r = await fn(); if (msg) toast(msg); if (then) await then(r); } catch (err) { fail(err); } };
  $('#rhDlg').addEventListener('click', async (ev) => {
    const t = ev.target;
    const st = t.closest('[data-dp-start]');
    if (st) return act(() => api(`/api/rh/colaboradores/${dp.emp.id}/checklists/${st.dataset.dpStart}`, { method: 'POST' }), 'Checklist iniciado', refreshEmp);
    const it = t.closest('[data-dp-item]');
    if (it) {
      const body = { status: it.dataset.st };
      if (body.status === 'nao_se_aplica') { body.note = await dsPrompt({ titulo: TITULO_DLG, texto: 'Por que não se aplica?', rotulo: 'Motivo' }); if (!body.note) return null; }
      return act(() => api(`/api/rh/checklists/itens/${it.dataset.dpItem}`, { method: 'POST', body }), null, refreshEmp);
    }
    if (t.closest('[data-dp-revoke]')) {
      if (!await sure(`Revogar o acesso de ${dp.emp.name} ao ZapDesk? O usuário é desativado e as sessões abertas são encerradas.`)) return null;
      return act(() => api(`/api/rh/colaboradores/${dp.emp.id}/revogar-acesso`, { method: 'POST', body: { confirm: true } }), 'Acesso revogado', refreshEmp);
    }
    const rt = t.closest('[data-dp-ret]');
    if (rt) {
      const on = await dsPrompt({ titulo: TITULO_DLG, texto: 'Data da devolução (DD/MM/AAAA):', rotulo: 'Data', valor: new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }), tipo: 'text', placeholder: 'DD/MM/AAAA' }); if (!on) return null;
      const note = await dsPrompt({ titulo: TITULO_DLG, texto: 'Estado / observação (opcional):', rotulo: 'Observação', obrigatorio: false }) || '';
      return act(() => api(`/api/rh/itens/${rt.dataset.dpRet}/devolver`, { method: 'POST', body: { returned_on: on, return_note: note } }), 'Devolução registrada', refreshEmp);
    }
    const ic = t.closest('[data-dp-icancel]');
    if (ic) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Cancelar este lançamento? Motivo (nada é apagado):', rotulo: 'Motivo' }); if (!reason) return null; return act(() => api(`/api/rh/itens/${ic.dataset.dpIcancel}/cancelar`, { method: 'POST', body: { reason } }), 'Cancelado', refreshEmp); }
    const ok = t.closest('[data-dp-sol-ok]');
    if (ok) {
      const id = ok.dataset.dpSolOk;
      if (ok.dataset.kind === 'declaracao') {
        $('#dpSolReply').innerHTML = `<form class="pt-new" data-dp-form="sol-reply" data-id="${id}"><h4 class="dash-h" style="margin-top:0">Atender a declaração nº ${id}</h4>
          <label>Resposta ao colaborador <textarea name="reply" rows="2" maxlength="2000"></textarea></label>
          <label>Declaração (PDF/imagem, opcional) <input type="file" name="file" accept="application/pdf,image/*" /></label>
          <p class="pt-new-actions"><button class="btn primary">✅ Atender</button></p></form>`;
        return null;
      }
      const what = { atestado: 'O atestado será lançado nos afastamentos.', ajuste_ponto: 'As marcações do dia serão trocadas pelas pedidas.' }[ok.dataset.kind] || '';
      if (!await sure(`Aprovar a solicitação nº ${id}? ${what}`)) return null;
      return act(() => api(`/api/rh/solicitacoes/${id}/aprovar`, { method: 'POST', body: {} }), 'Solicitação aprovada', renderSol);
    }
    const no = t.closest('[data-dp-sol-no]');
    if (no) { const reply = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo da recusa (o colaborador vê):', rotulo: 'Motivo' }); if (!reply) return null; return act(() => api(`/api/rh/solicitacoes/${no.dataset.dpSolNo}/recusar`, { method: 'POST', body: { reply } }), 'Solicitação recusada', renderSol); }
    const ec = t.closest('[data-dp-eu-cancel]');
    if (ec) { if (!await sure('Cancelar esta solicitação?')) return null; return act(() => api(`/api/rh/eu/solicitacoes/${ec.dataset.dpEuCancel}/cancelar`, { method: 'POST' }), 'Cancelada', renderEu); }
    const ps = t.closest('[data-dp-pos]');
    if (ps) return renderCargos(dp.pos.list.find((x) => String(x.id) === ps.dataset.dpPos));
    if (t.closest('[data-dp-pos-new]')) return renderCargos();
    return null;
  });
  $('#rhDlg').addEventListener('submit', (ev) => {
    const f = ev.target.closest('[data-dp-form]'); if (!f) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    const k = f.dataset.dpForm;
    if (k === 'eu') return act(() => api('/api/rh/eu/solicitacoes', { method: 'POST', body: new FormData(f) }), 'Solicitação enviada ao RH', renderEu);
    if (k === 'item') { const fd = new FormData(f); if (!f.must_return.checked) fd.set('must_return', '0'); return act(() => api(`/api/rh/colaboradores/${dp.emp.id}/itens`, { method: 'POST', body: fd }), 'Entrega registrada', refreshEmp); }
    if (k === 'sol-reply') return act(() => api(`/api/rh/solicitacoes/${f.dataset.id}/aprovar`, { method: 'POST', body: new FormData(f) }), 'Declaração atendida', renderSol);
    if (k === 'tpl') {
      const keys = new Map(JSON.parse(f.keys.value || '[]'));
      const items = f.items.value.split('\n').map((l) => l.trim()).filter(Boolean).map((label) => ({ label, item_key: keys.get(label) || null }));
      return act(() => api(`/api/rh/checklists/modelos/${f.dataset.kind}`, { method: 'PUT', body: { items } }), 'Modelo salvo', renderCl);
    }
    if (k === 'pos') {
      const body = Object.fromEntries(new FormData(f));
      if (f.dataset.id) body.active = f.active?.checked ? '1' : '0';
      return act(() => api(f.dataset.id ? `/api/rh/cargos/${f.dataset.id}` : '/api/rh/cargos', { method: f.dataset.id ? 'PUT' : 'POST', body }), 'Cargo salvo', () => renderCargos());
    }
    return null;
  }, true);

  window.rhPessoal = { go, cards, employee, fillPositions, hasSelf, openSelf };
})();
