// 👥 RH e departamento pessoal (Missão M13): colaboradores (dados sensíveis só para quem gerencia o RH),
// documentos com validade (CNH, ASO...), férias com aprovação humana, afastamentos/atestados/faltas, importação do
// ponto e o aviso de tarefas por WhatsApp (desligado por padrão; só o administrador liga).
// Botão "👥 RH" na barra lateral (só para quem tem alguma permissão de RH).
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/RH.md
(() => {
  const rh = { meta: null, cur: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brDT = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const money2 = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const phoneTxt = (p) => (p ? String(p).replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '—');
  const cpfTxt = (c) => (c ? String(c).replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : '—');
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const list = (arr, cur, empty, label = (x) => x.name) => `<option value="">${esc(empty)}</option>${arr.map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(label(x))}</option>`).join('')}`;
  const info = (l, x) => `<div><small class="muted">${l}</small><br>${x ?? '—'}</div>`;
  const ST = { vencido: 'fr-al-late', vencida: 'fr-al-late', vencendo: 'fr-al-soon', solicitada: 'fr-al-soon', aprovada: 'fr-al-info', disponivel: 'fr-al-info', em_aquisicao: '', ok: '', sem_validade: '' };
  const tag = (k, label) => `<span class="fr-al ${ST[k] || ''}">${esc(label)}</span>`;
  const fail = (err) => alert(err.message);
  const el = (id) => $(`#${id}`);

  function pane(id) {
    $$('#rhTabs button').forEach((b) => b.classList.toggle('active', b.dataset.rhpane === id));
    $$('#rhDlg .rh-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#rhDlg').scrollTop = 0;
  }
  async function loadMeta() {
    rh.meta = await api('/api/rh/meta');
    $$('#rhDlg .rh-manage-only').forEach((b) => b.classList.toggle('hidden', !rh.meta.can_manage));
    return rh.meta;
  }
  async function open(tab) {
    try { await loadMeta(); } catch (err) { return alert(err.message); }
    if (!$('#rhDlg').open) $('#rhDlg').showModal();
    go(tab || 'rhCol');
  }
  function go(tab) {
    pane(tab);
    if (tab === 'rhCol') renderList();
    if (tab === 'rhDocs') renderDocs();
    if (tab === 'rhFer') renderLeaves();
    if (tab === 'rhPonto') renderPonto();
  }

  // ======================================================== resumo
  async function cards(target) {
    const s = await api('/api/rh/resumo');
    const c = (n, label, tab, alertOn) => `<button type="button" class="pt-card ${alertOn && n ? 'pt-card-late' : ''}" data-rh-go="${tab}"><b>${n}</b><span>${label}</span></button>`;
    target.innerHTML = c(s.colaboradores_ativos, 'Colaboradores ativos', 'rhCol')
      + (rh.meta.can_manage ? c(s.documentos_vencendo, `Documentos vencendo/vencidos (${s.cnh_aso_vencendo} CNH/ASO)`, 'rhDocs', true) : '')
      + c(s.ferias_vencendo, 'Férias vencendo', 'rhFer', true) + c(s.ferias_vencidas, 'Férias vencidas', 'rhFer', true)
      + c(s.ferias_aguardando_aprovacao, 'Férias aguardando aprovação', 'rhFer', true);
    setCounts(s);
  }
  function setCounts(s) {
    const d = $('#rhDocCount'); const nd = rh.meta?.can_manage ? s.documentos_vencendo : 0; d.textContent = nd; d.classList.toggle('hidden', !nd);
    const f = $('#rhFerCount'); const nf = s.ferias_aguardando_aprovacao + s.ferias_vencidas; f.textContent = nf; f.classList.toggle('hidden', !nf);
    const n = nd + (rh.meta?.can_approve ? s.ferias_aguardando_aprovacao : 0) + s.ferias_vencidas;
    $('#rhBadge').textContent = n; $('#rhBadge').classList.toggle('hidden', !n);
  }

  // ======================================================== colaboradores
  function renderList() {
    const m = rh.meta;
    el('rhCol').innerHTML = `
      <div class="pt-cards" id="rhCards"></div>
      <div class="rep-filters">
        <label>Procurar <input type="search" id="rhQ" placeholder="Nome, matrícula${m.can_manage ? ', CPF' : ''} ou cargo" /></label>
        <label>Situação <select id="rhSt"><option value="ativo">Ativos</option><option value="inativo">Desligados</option><option value="todos">Todos</option></select></label>
        <label>Setor <select id="rhDep">${list(m.departments, '', 'Todos')}</select></label>
        <label>Vínculo <select id="rhBond">${opt(m.bonds, '', 'Todos')}</select></label>
        ${m.can_manage ? '<button type="button" class="btn primary" data-rh="novo">➕ Novo colaborador</button>' : ''}
      </div>
      <div class="table-wrap"><table class="table com-table" id="rhTable"></table></div>
      ${m.can_manage ? '' : '<p class="muted small-note">CPF, salário, dados bancários e documentos só aparecem para quem tem "RH: gerenciar".</p>'}
      ${m.is_admin ? '<div id="rhNotice" class="pt-new" style="margin-top:12px"></div>' : ''}`;
    let tmr; $('#rhQ').oninput = () => { clearTimeout(tmr); tmr = setTimeout(loadList, 300); };
    ['#rhSt', '#rhDep', '#rhBond'].forEach((s) => { $(s).onchange = loadList; });
    loadList();
    if (m.is_admin) renderNotice();
  }
  async function loadList() {
    const q = new URLSearchParams({ q: $('#rhQ').value, status: $('#rhSt').value, department_id: $('#rhDep').value, bond: $('#rhBond').value });
    try {
      const [{ list: rows }] = await Promise.all([api(`/api/rh/colaboradores?${q}`), cards($('#rhCards'))]);
      $('#rhTable').innerHTML = rows.length ? `<tr><th>Nome</th><th>Cargo</th><th>Setor</th><th>Empresa / unidade</th><th>Vínculo</th><th>Admissão</th><th>WhatsApp</th>${rh.meta.can_manage ? '<th>Documentos</th>' : ''}</tr>${rows.map((e) => `
        <tr class="fr-row${e.status !== 'ativo' ? ' inactive' : ''}" data-rh-emp="${e.id}"><td><b>${esc(e.name)}</b>${e.registration ? ` <small class="muted">${esc(e.registration)}</small>` : ''}${e.status !== 'ativo' ? ` <small class="muted">desligado em ${brDate(e.termination_date)}</small>` : ''}</td>
        <td>${esc(e.role_title || '—')}</td><td>${esc(e.department_name || '—')}</td><td>${esc([e.entity_name, e.unit_name].filter(Boolean).join(' · ') || '—')}</td>
        <td>${esc(e.bond_label)}</td><td>${brDate(e.admission_date)}</td><td>${esc(phoneTxt(e.phone))}</td>
        ${rh.meta.can_manage ? `<td>${e.docs_expired ? tag('vencido', `${e.docs_expired} vencido(s)`) : ''} ${e.docs_alert - (e.docs_expired || 0) > 0 ? tag('vencendo', `${e.docs_alert - e.docs_expired} vencendo`) : ''}</td>` : ''}</tr>`).join('')}`
        : `<tr><td class="muted">Nenhum colaborador${rh.meta.can_manage ? '. Cadastre em ➕ Novo colaborador.' : '.'}</td></tr>`;
    } catch (err) { $('#rhTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  function form(e = {}) {
    const m = rh.meta;
    el('rhCol').innerHTML = `<form class="pt-new" id="rhEmpForm" novalidate>
      <p><button type="button" class="link" data-rh="${e.id ? 'voltar-detalhe' : 'lista'}">← Voltar</button></p>
      <h3 style="margin:4px 0">${e.id ? `✏️ ${esc(e.name)}` : '➕ Novo colaborador'}</h3>
      <div class="rep-filters">
        <label style="flex:1">Nome completo * <input name="name" maxlength="160" required value="${esc(e.name || '')}" /></label>
        <label>Matrícula <input name="registration" maxlength="30" value="${esc(e.registration || '')}" style="width:110px" /></label>
        <label>CPF <input name="cpf" inputmode="numeric" maxlength="14" value="${esc(e.cpf ? cpfTxt(e.cpf) : '')}" style="width:140px" /></label>
        <label>PIS/NIS <input name="pis" inputmode="numeric" maxlength="14" value="${esc(e.pis || '')}" style="width:130px" /></label>
        <label>Nascimento <input type="date" name="birth_date" value="${esc(e.birth_date || '')}" /></label>
      </div>
      <div class="rep-filters">
        <label>Cargo <input name="role_title" maxlength="100" value="${esc(e.role_title || '')}" placeholder="ex.: Motorista" /></label>
        <label>Setor <select name="department_id">${list(m.departments, e.department_id, '—')}</select></label>
        <label>Empresa empregadora <select name="entity_id">${list(m.entities, e.entity_id, '—', (x) => x.fantasia || x.razao)}</select></label>
        <label>Unidade <select name="unit_id">${m.restricted ? list(m.units, e.unit_id, '').replace('<option value=""></option>', '') : list(m.units, e.unit_id, '—')}</select></label>
      </div>
      <div class="rep-filters">
        <label>Vínculo * <select name="bond">${opt(m.bonds, e.bond || 'clt')}</select></label>
        <label>Admissão / início * <input type="date" name="admission_date" required value="${esc(e.admission_date || '')}" /></label>
        <label>WhatsApp <input name="phone" inputmode="tel" maxlength="20" value="${esc(e.phone ? phoneTxt(e.phone) : '')}" placeholder="(65) 99999-0000" /></label>
        <label>E-mail <input type="email" name="email" maxlength="160" value="${esc(e.email || '')}" /></label>
        <label>Usuário do sistema <select name="user_id">${list(m.users, e.user_id, '— nenhum —', (x) => `${x.name} (${x.username})`)}</select></label>
        <label class="check"><input type="checkbox" name="notify_tasks" ${e.id && !e.notify_tasks ? '' : 'checked'} /> aceita aviso de tarefa no WhatsApp</label>
      </div>
      <div class="rep-filters">
        <label>Salário (R$) <input name="salary" inputmode="decimal" value="${money2(e.salary_cents)}" style="width:120px" /></label>
        <label style="flex:1">Dados bancários (guardados cifrados) <input name="bank_info" maxlength="500" value="${esc(e.bank_info || '')}" placeholder="Banco, agência, conta ou chave Pix" /></label>
      </div>
      <label>Observações (reservado ao RH) <textarea name="notes" rows="2" maxlength="2000">${esc(e.notes || '')}</textarea></label>
      <p class="muted small-note">CPF, PIS, nascimento, salário, dados bancários e observações só aparecem para quem tem "RH: gerenciar". Não registre aqui dados de saúde (CID, diagnóstico).</p>
      <p class="pt-new-actions"><button class="btn primary">Salvar</button> <span class="muted" data-rh-msg></span></p>
    </form>`;
    $('#rhEmpForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const body = Object.fromEntries(new FormData(ev.target));
      body.notify_tasks = ev.target.notify_tasks.checked ? '1' : '0';
      try {
        const x = await api(e.id ? `/api/rh/colaboradores/${e.id}` : '/api/rh/colaboradores', { method: e.id ? 'PUT' : 'POST', body });
        toast(e.id ? 'Cadastro salvo' : 'Colaborador cadastrado'); renderEmployee(x);
      } catch (err) { $('[data-rh-msg]', ev.target).textContent = err.message; }
    };
  }

  async function openEmployee(id) {
    try { renderEmployee(await api(`/api/rh/colaboradores/${id}`)); } catch (err) { fail(err); }
  }
  function renderEmployee(e) {
    rh.cur = e;
    pane('rhCol');
    const m = rh.meta; const full = e.can_manage;
    const activeLeaves = e.leaves.filter((l) => !['cancelada', 'recusada'].includes(l.status));
    el('rhCol').innerHTML = `
      <p><button type="button" class="link" data-rh="lista">← Voltar aos colaboradores</button></p>
      <h3 style="margin:4px 0">👤 ${esc(e.name)} ${e.status !== 'ativo' ? tag('vencido', `Desligado em ${brDate(e.termination_date)}`) : ''}</h3>
      <div class="ce-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px">
        ${info('Cargo', esc(e.role_title || '—'))}${info('Setor', esc(e.department_name || '—'))}${info('Empresa empregadora', esc(e.entity_name || '—'))}${info('Unidade', esc(e.unit_name || '—'))}
        ${info('Vínculo', esc(e.bond_label))}${info('Admissão', brDate(e.admission_date))}${info('Matrícula', esc(e.registration || '—'))}${info('WhatsApp', esc(phoneTxt(e.phone)))}
        ${info('E-mail', esc(e.email || '—'))}${info('Usuário do sistema', esc(e.user_name || '—'))}${info('Aviso de tarefa no WhatsApp', e.notify_tasks ? 'aceita' : 'não quer')}
        ${full ? `${info('CPF', esc(cpfTxt(e.cpf)))}${info('PIS/NIS', esc(e.pis || '—'))}${info('Nascimento', brDate(e.birth_date))}${info('Salário', brl(e.salary_cents))}${info('Dados bancários', esc(e.bank_info || '—'))}` : ''}
        ${full && e.status !== 'ativo' ? info('Motivo do desligamento', esc(e.termination_reason || '—')) : ''}
      </div>
      ${full && e.notes ? `<p><small class="muted">Observações</small><br>${esc(e.notes)}</p>` : ''}
      ${full ? `<p class="pt-new-actions"><button type="button" class="btn" data-rh="editar">✏️ Editar</button>
        ${e.status === 'ativo' ? '<button type="button" class="btn" data-rh="desligar">🚪 Desligar</button>' : '<button type="button" class="btn" data-rh="reativar">↩️ Reativar (readmissão)</button>'}</p>` : ''}

      ${full ? `<h4 class="dash-h">📄 Documentos</h4>
      ${e.documents.length ? `<table class="table com-table"><tr><th>Tipo</th><th>Número</th><th>Emissão</th><th>Validade</th><th>Situação</th><th></th></tr>${e.documents.map((d) => `<tr>
        <td>${esc(d.type_label)}${d.category ? ` <small class="muted">cat. ${esc(d.category)}</small>` : ''}${d.note ? `<br><small class="muted">${esc(d.note)}</small>` : ''}</td><td>${esc(d.number || '—')}</td><td>${brDate(d.issued_at)}</td><td>${brDate(d.expires_at)}</td>
        <td>${tag(d.status, { vencido: 'Vencido', vencendo: 'Vencendo', ok: 'Em dia', sem_validade: 'Sem validade' }[d.status])}</td>
        <td>${d.has_file ? `<a class="btn small" href="/api/rh/documentos/${d.id}/arquivo?view=1" target="_blank" rel="noopener">👁️ Ver</a>` : ''} <button type="button" class="btn small" data-rh-renovar="${d.id}">🔁 Renovar</button> <button type="button" class="btn small" data-rh-arquivar="${d.id}">🗄️ Arquivar</button></td></tr>`).join('')}</table>` : '<p class="muted">Nenhum documento.</p>'}
      <form class="rep-filters" data-rh-form="doc">
        <label>Tipo <select name="type">${opt(m.doc_types, 'cnh')}</select></label>
        <label>Número <input name="number" maxlength="60" style="width:120px" /></label>
        <label>Categoria (CNH) <input name="category" maxlength="10" style="width:60px" /></label>
        <label>Emissão <input type="date" name="issued_at" /></label>
        <label>Validade <input type="date" name="expires_at" /></label>
        <label>Arquivo (PDF/imagem) <input type="file" name="file" accept="application/pdf,image/*" /></label>
        <label style="flex:1">Observação <input name="note" maxlength="1000" /></label>
        <button class="btn">📎 Incluir documento</button>
      </form>
      <p class="muted small-note">CNH e ASO exigem a validade (é ela que gera o alerta de vencendo, ${m.expiring_days} dias antes). Arquivos guardados cifrados. Arquivar tira das listas e dos alertas, mas nada é apagado.</p>` : ''}

      <h4 class="dash-h">🏖️ Férias</h4>
      ${e.periods.length ? `<table class="table com-table"><tr><th>Período aquisitivo</th><th>Limite para gozar</th><th>Direito</th><th>Gozadas</th><th>Programadas</th><th>Saldo</th><th>Situação</th></tr>${e.periods.map((p) => `<tr>
        <td>${brDate(p.start)} a ${brDate(p.end)}</td><td>${p.complete ? brDate(p.deadline) : '—'}</td><td>${p.entitled} dias${p.absences ? ` <small class="muted">(${p.absences} falta(s))</small>` : ''}</td><td>${p.used}</td><td>${p.scheduled}</td><td><b>${p.complete ? p.balance : "—"}</b></td><td>${tag(p.status, p.status_label)}</td></tr>`).join('')}</table>`
        : `<p class="muted">${['clt', 'estagio'].includes(e.bond) ? 'Sem período aquisitivo ainda.' : `Vínculo ${esc(e.bond_label)}: sem controle de férias no sistema.`}</p>`}
      ${full && e.status === 'ativo' && e.periods.some((p) => p.complete && p.balance > 0) ? `<form class="rep-filters" data-rh-form="ferias">
        <label>Período <select name="period_start">${e.periods.filter((p) => p.complete && p.balance > 0).map((p) => `<option value="${p.start}">${brDate(p.start)}–${brDate(p.end)} (saldo ${p.balance})</option>`).join('')}</select></label>
        <label>Início <input type="date" name="start_date" required /></label>
        <label>Dias <input name="days" inputmode="numeric" style="width:60px" value="30" /></label>
        <label style="flex:1">Observação <input name="note" maxlength="1000" /></label>
        <button class="btn">🏖️ Programar férias</button></form>
        <p class="muted small-note">Mínimo de 5 dias corridos por período; se dividir, um deles precisa ter 14 dias ou mais (CLT art. 134). A programação fica aguardando aprovação de quem tem "Aprova férias".</p>` : ''}

      <h4 class="dash-h">🩺 Afastamentos, atestados, licenças, faltas e férias</h4>
      ${activeLeaves.length || e.leaves.length ? `<table class="table com-table"><tr><th>Tipo</th><th>Período</th><th>Dias</th><th>Situação</th><th></th></tr>${e.leaves.map((l) => leaveRow(l, false)).join('')}</table>` : '<p class="muted">Nenhum registro.</p>'}
      ${full && e.status === 'ativo' ? `<form class="rep-filters" data-rh-form="afast">
        <label>Tipo <select name="kind">${opt(Object.fromEntries(Object.entries(m.leave_kinds).filter(([k]) => k !== 'ferias')), 'atestado')}</select></label>
        <label>Início <input type="date" name="start_date" required /></label>
        <label>Fim <input type="date" name="end_date" /></label>
        <label>Anexo <input type="file" name="file" accept="application/pdf,image/*" /></label>
        <label style="flex:1">Observação (sem CID/diagnóstico) <input name="note" maxlength="1000" /></label>
        <button class="btn">➕ Registrar</button></form>` : ''}

      ${full ? `<h4 class="dash-h">🕑 Histórico</h4><ul class="small-note">${e.history.map((h) => `<li>${brDT(h.at)} · ${esc(h.user_name || '')}: ${esc(h.body)}</li>`).join('')}</ul>` : ''}`;
  }
  function leaveRow(l, withName) {
    const m = rh.meta;
    const acts = [];
    if (l.kind === 'ferias' && l.status === 'solicitada' && m.can_approve) acts.push(`<button type="button" class="btn small primary" data-rh-aprovar="${l.id}" data-upd="${l.updated_at}">✅ Aprovar</button>`, `<button type="button" class="btn small" data-rh-recusar="${l.id}">❌ Recusar</button>`);
    const canCancel = !['cancelada', 'recusada'].includes(l.status) && (l.kind === 'ferias' && l.status === 'aprovada' ? m.can_approve : m.can_manage);
    if (canCancel) acts.push(`<button type="button" class="btn small" data-rh-cancelar="${l.id}">🚫 Cancelar</button>`);
    if (l.has_file) acts.push(`<a class="btn small" href="/api/rh/afastamentos/${l.id}/arquivo?view=1" target="_blank" rel="noopener">📎 Anexo</a>`);
    return `<tr class="${['cancelada', 'recusada'].includes(l.status) ? 'inactive' : ''}">${withName ? `<td><a href="#" data-rh-emp-link="${l.employee_id}">${esc(l.employee_name)}</a></td>` : ''}
      <td>${esc(l.kind_label)}${l.note ? `<br><small class="muted">${esc(l.note)}</small>` : ''}${l.reject_reason ? `<br><small class="muted">Recusa: ${esc(l.reject_reason)}</small>` : ''}${l.cancel_reason ? `<br><small class="muted">Cancelamento: ${esc(l.cancel_reason)}</small>` : ''}</td>
      <td>${brDate(l.start_date)}${l.end_date !== l.start_date ? ` a ${brDate(l.end_date)}` : ''}</td><td>${l.days}</td>
      <td>${tag(l.status, l.status_label)}${l.approved_by_name ? `<br><small class="muted">por ${esc(l.approved_by_name)}</small>` : ''}</td><td>${acts.join(' ')}</td></tr>`;
  }

  // ======================================================== aviso de tarefa por WhatsApp (administrador)
  async function renderNotice() {
    const box = $('#rhNotice'); if (!box) return;
    try {
      const d = await api('/api/rh/avisos-tarefas');
      box.innerHTML = `<h4 style="margin:0 0 6px">📲 Aviso de tarefas por WhatsApp</h4>
        <p class="muted small-note">Quando uma tarefa é atribuída a um usuário ligado a um colaborador ativo com WhatsApp, o sistema manda um aviso curto (título e prazo) pelo WhatsApp conectado. Ritmo: no máximo 1 mensagem a cada ${d.settings.min_interval_s} s e ${d.settings.max_per_hour} por hora. Fica desligado até você ligar.</p>
        <label class="check"><input type="checkbox" id="rhNoticeOn" ${d.settings.enabled ? 'checked' : ''} /> <b>Ligado</b></label>
        <span class="muted">· WhatsApp ${d.whatsapp_ligado ? 'conectado' : 'desconectado (os avisos esperam na fila)'}</span>
        ${d.recent.length ? `<details style="margin-top:6px"><summary>Últimos avisos (${d.recent.length})</summary><table class="table com-table"><tr><th>Quando</th><th>Colaborador</th><th>Tarefa</th><th>Situação</th></tr>${d.recent.map((n) => `<tr><td>${brDT(n.created_at)}</td><td>${esc(n.employee_name || '—')} <small class="muted">${esc(n.phone || '')}</small></td><td>${esc(n.task_title || `#${n.task_id}`)}</td><td>${esc(n.status)}${n.error ? ` <small class="muted">${esc(n.error)}</small>` : ''}</td></tr>`).join('')}</table></details>` : ''}`;
      $('#rhNoticeOn').onchange = async (ev) => {
        const on = ev.target.checked;
        if (on && !confirm('Ligar o aviso de tarefas por WhatsApp? As mensagens saem pelo número da empresa conectado ao ZapDesk.')) { ev.target.checked = false; return; }
        try { await api('/api/rh/avisos-tarefas', { method: 'PUT', body: { enabled: on } }); toast(on ? 'Aviso ligado' : 'Aviso desligado'); renderNotice(); } catch (err) { fail(err); ev.target.checked = !on; }
      };
    } catch { box.innerHTML = ''; }
  }

  // ======================================================== documentos a vencer
  async function renderDocs() {
    el('rhDocs').innerHTML = `<div class="rep-filters"><label>Vencendo em até <select id="rhDocDays">${[15, 30, 60, 90].map((n) => `<option value="${n}"${n === 30 ? ' selected' : ''}>${n} dias</option>`).join('')}</select></label></div>
      <div class="table-wrap"><table class="table com-table" id="rhDocTable"></table></div>
      <p class="muted small-note">Documentos de colaboradores ativos vencidos ou vencendo. CNH de motorista e ASO vencidos impedem o trabalho: renove e anexe o novo no cadastro.</p>`;
    $('#rhDocDays').onchange = loadDocs;
    loadDocs();
  }
  async function loadDocs() {
    try {
      const { list: rows } = await api(`/api/rh/documentos/vencendo?dias=${$('#rhDocDays').value}`);
      $('#rhDocTable').innerHTML = rows.length ? `<tr><th>Colaborador</th><th>Documento</th><th>Validade</th><th>Situação</th></tr>${rows.map((d) => `<tr class="fr-row" data-rh-emp="${d.employee_id}">
        <td><b>${esc(d.employee_name)}</b> <small class="muted">${esc(d.role_title || '')}</small></td><td>${esc(d.type_label)}${d.number ? ` <small class="muted">${esc(d.number)}</small>` : ''}</td>
        <td>${brDate(d.expires_at)}</td><td>${tag(d.status, d.status === 'vencido' ? 'Vencido' : 'Vencendo')}</td></tr>`).join('')}` : '<tr><td class="muted">Nenhum documento vencido ou vencendo nesse prazo. 👍</td></tr>';
    } catch (err) { $('#rhDocTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  // ======================================================== férias e afastamentos
  function renderLeaves() {
    el('rhFer').innerHTML = `<div id="rhVacAlerts"></div>
      <div class="rep-filters">
        <label>Situação <select id="rhLvSt"><option value="abertos">Em aberto (aguardando, aprovadas, registrados)</option><option value="solicitada">Aguardando aprovação</option><option value="">Todos</option></select></label>
        <label>Tipo <select id="rhLvKind">${opt(rh.meta.leave_kinds, '', 'Todos')}</select></label>
        <label>De <input type="date" id="rhLvFrom" /></label><label>Até <input type="date" id="rhLvTo" /></label>
      </div>
      <div class="table-wrap"><table class="table com-table" id="rhLvTable"></table></div>
      <p class="muted small-note">Férias são programadas no cadastro do colaborador (quem tem "RH: gerenciar") e só valem depois da aprovação de quem tem "Aprova férias". O Lion nunca aprova. Nada é apagado: cancelada e recusada ficam no histórico.</p>`;
    ['#rhLvSt', '#rhLvKind', '#rhLvFrom', '#rhLvTo'].forEach((s) => { $(s).onchange = loadLeaves; });
    loadLeaves();
  }
  async function loadLeaves() {
    const q = new URLSearchParams({ status: $('#rhLvSt').value, kind: $('#rhLvKind').value, from: $('#rhLvFrom').value, to: $('#rhLvTo').value });
    try {
      const d = await api(`/api/rh/ferias?${q}`);
      $('#rhVacAlerts').innerHTML = d.alerts.length ? `<h4 class="dash-h">⚠️ Férias vencendo ou vencidas</h4><table class="table com-table"><tr><th>Colaborador</th><th>Período aquisitivo</th><th>Limite</th><th>Saldo</th><th>Situação</th></tr>${d.alerts.map((p) => `<tr class="fr-row" data-rh-emp="${p.employee_id}">
        <td><b>${esc(p.employee_name)}</b></td><td>${brDate(p.start)} a ${brDate(p.end)}</td><td>${brDate(p.deadline)}</td><td>${p.remaining} dia(s)</td><td>${tag(p.status, p.status_label)}</td></tr>`).join('')}</table>` : '';
      $('#rhLvTable').innerHTML = d.list.length ? `<tr><th>Colaborador</th><th>Tipo</th><th>Período</th><th>Dias</th><th>Situação</th><th></th></tr>${d.list.map((l) => leaveRow(l, true)).join('')}` : '<tr><td class="muted">Nada com esse filtro.</td></tr>';
    } catch (err) { $('#rhLvTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  // ======================================================== ponto
  function renderPonto() {
    const mes = rh.meta.today.slice(0, 7);
    // M07: o restrito às suas unidades vê o ponto do mês dos colaboradores dele, mas não importa o arquivo
    // nem vê o histórico das importações (o arquivo traz todos; o servidor recusa com 403)
    const imp = !rh.meta.restricted;
    el('rhPonto').innerHTML = `${imp ? `<form class="pt-new" data-rh-form="ponto">
        <h4 style="margin:0 0 6px">📥 Importar arquivo do ponto</h4>
        <p class="muted small-note">CSV ou XLSX com a primeira linha de títulos: <b>CPF</b> (ou <b>Matrícula</b>), <b>Data</b> e as colunas de horário (<b>Entrada 1</b>, <b>Saída 1</b>, <b>Entrada 2</b>, <b>Saída 2</b>… ou uma coluna <b>Marcações</b> com "08:00 12:00 13:00 17:00"). Importar o mesmo arquivo de novo não duplica: as marcações do dia são unidas.</p>
        <div class="rep-filters"><label>Arquivo <input type="file" name="file" accept=".csv,.xlsx,text/csv" required /></label><button class="btn primary">Importar</button></div>
        <div data-rh-ponto-res></div>
      </form>` : ''}
      <div class="rep-filters"><label>Mês <input type="month" id="rhMes" value="${mes}" /></label></div>
      <div class="table-wrap"><table class="table com-table" id="rhPontoTable"></table></div>
      <div id="rhPontoDia"></div>
      ${imp ? '<details><summary>Importações anteriores</summary><div id="rhImports"></div></details>' : ''}
      <p class="muted small-note">⚠️ Controle interno de horas: <b>não é</b> REP nem arquivo AFD certificado (Portaria MTP 671/2021) e não calcula horas extras, adicional noturno ou banco de horas. Turno que vira a meia-noite não é tratado.</p>`;
    $('#rhMes').onchange = loadPonto;
    loadPonto();
  }
  async function loadPonto() {
    try {
      const [s, imp] = await Promise.all([api(`/api/rh/ponto/resumo?mes=${$('#rhMes').value}`), rh.meta.restricted ? null : api('/api/rh/ponto/importacoes')]);
      $('#rhPontoTable').innerHTML = s.list.length ? `<tr><th>Colaborador</th><th>Dias com marcação</th><th>Horas</th><th>Dias incompletos</th><th>Faltas</th><th>Atestado/afast./licença</th><th>Férias</th></tr>${s.list.map((r) => `<tr class="fr-row" data-rh-dia="${r.employee_id}">
        <td><b>${esc(r.name)}</b>${r.registration ? ` <small class="muted">${esc(r.registration)}</small>` : ''}</td><td>${r.dias_com_marcacao}</td><td><b>${r.horas}</b></td><td>${r.dias_incompletos ? tag('vencendo', String(r.dias_incompletos)) : '0'}</td>
        <td>${r.faltas}${r.faltas_justificadas ? ` <small class="muted">+${r.faltas_justificadas} just.</small>` : ''}</td><td>${r.atestado + r.afastamento + r.licenca}</td><td>${r.ferias}</td></tr>`).join('')}` : '<tr><td class="muted">Nenhum colaborador ativo no mês.</td></tr>';
      if (imp) $('#rhImports').innerHTML = imp.list.length ? `<table class="table com-table"><tr><th>Quando</th><th>Arquivo</th><th>Linhas</th><th>Novos</th><th>Alterados</th><th>Sem mudança</th><th>Avisos</th></tr>${imp.list.map((i) => `<tr><td>${brDT(i.created_at)} <small class="muted">${esc(i.user_name || '')}</small></td><td>${esc(i.file_name || '')}</td><td>${i.rows}</td><td>${i.created}</td><td>${i.updated}</td><td>${i.unchanged}</td><td>${i.errors.length ? `<small class="muted">${i.errors.slice(0, 5).map(esc).join('<br>')}</small>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma importação.</p>';
    } catch (err) { $('#rhPontoTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function showDays(empId) {
    try {
      const d = await api(`/api/rh/ponto/colaboradores/${empId}?mes=${$('#rhMes').value}`);
      $('#rhPontoDia').innerHTML = `<h4 class="dash-h">🗓️ ${esc(d.name)} · ${esc(d.mes)}</h4>${d.list.length ? `<table class="table com-table"><tr><th>Dia</th><th>Marcações</th><th>Trabalhado</th></tr>${d.list.map((x) => `<tr><td>${brDate(x.date)}</td><td>${x.marks.map(esc).join(' · ')}${x.incomplete ? ` ${tag('vencendo', 'incompleto')}` : ''}</td><td>${Math.floor(x.worked_minutes / 60)}h${String(x.worked_minutes % 60).padStart(2, '0')}</td></tr>`).join('')}</table>` : '<p class="muted">Sem marcações no mês.</p>'}`;
    } catch (err) { fail(err); }
  }

  // ======================================================== ações
  const reload = () => (rh.cur ? openEmployee(rh.cur.id) : null);
  const act = async (fn, msg, after) => { try { await fn(); if (msg) toast(msg); refreshBadge(); if (after) after(); else if (!$('#rhFer').classList.contains('hidden')) loadLeaves(); else reload(); } catch (err) { fail(err); } };

  $('#rhDlg').addEventListener('click', (ev) => {
    const t = ev.target;
    const g = t.closest('[data-rh-go]'); if (g) return go(g.dataset.rhGo);
    const em = t.closest('[data-rh-emp]'); if (em) return openEmployee(Number(em.dataset.rhEmp));
    const eml = t.closest('[data-rh-emp-link]'); if (eml) { ev.preventDefault(); return openEmployee(Number(eml.dataset.rhEmpLink)); }
    const dia = t.closest('[data-rh-dia]'); if (dia) return showDays(Number(dia.dataset.rhDia));
    const ap = t.closest('[data-rh-aprovar]');
    if (ap) { if (!confirm('Aprovar estas férias? Fica registrado que você aprovou.')) return; return act(() => api(`/api/rh/afastamentos/${ap.dataset.rhAprovar}/aprovar`, { method: 'POST', body: { updated_at: ap.dataset.upd } }), 'Férias aprovadas'); }
    const rc = t.closest('[data-rh-recusar]');
    if (rc) { const reason = prompt('Motivo da recusa:'); if (!reason) return; return act(() => api(`/api/rh/afastamentos/${rc.dataset.rhRecusar}/recusar`, { method: 'POST', body: { reason } }), 'Férias recusadas'); }
    const cc = t.closest('[data-rh-cancelar]');
    if (cc) { const reason = prompt('Cancelar este registro? Diga o motivo (nada é apagado):'); if (!reason) return; return act(() => api(`/api/rh/afastamentos/${cc.dataset.rhCancelar}/cancelar`, { method: 'POST', body: { reason } }), 'Cancelado'); }
    const ar = t.closest('[data-rh-arquivar]');
    if (ar) { const reason = prompt('Arquivar este documento? Ele sai das listas e dos alertas, mas continua guardado. Motivo (opcional):'); if (reason === null) return; return act(() => api(`/api/rh/documentos/${ar.dataset.rhArquivar}/arquivar`, { method: 'POST', body: { reason } }), 'Documento arquivado', reload); }
    const rn = t.closest('[data-rh-renovar]');
    if (rn) {
      const v = prompt('Nova validade (DD/MM/AAAA). Para trocar o arquivo, arquive este e inclua o novo:'); if (!v) return;
      return act(() => api(`/api/rh/documentos/${rn.dataset.rhRenovar}`, { method: 'PUT', body: { expires_at: v } }), 'Validade atualizada', reload);
    }
    const b = t.closest('[data-rh]'); if (!b) return;
    const a = b.dataset.rh; const e = rh.cur;
    if (a === 'lista') { rh.cur = null; return renderList(); }
    if (a === 'novo') return form({});
    if (a === 'editar') return form(e);
    if (a === 'voltar-detalhe') return renderEmployee(e);
    if (a === 'desligar') {
      const date = prompt('Data do desligamento (DD/MM/AAAA):', new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' })); if (!date) return;
      const reason = prompt('Motivo do desligamento (ex.: pedido de demissão, dispensa sem justa causa, fim de contrato):'); if (!reason) return;
      return act(() => api(`/api/rh/colaboradores/${e.id}/desligar`, { method: 'POST', body: { date, reason } }), 'Desligamento registrado (o cadastro fica guardado)', reload);
    }
    if (a === 'reativar') { const reason = prompt('Motivo da reativação (ex.: readmissão, desligamento lançado por engano):'); if (!reason) return; return act(() => api(`/api/rh/colaboradores/${e.id}/reativar`, { method: 'POST', body: { reason } }), 'Reativado', reload); }
  });

  $('#rhDlg').addEventListener('submit', (ev) => {
    const f = ev.target.closest('[data-rh-form]'); if (!f) return;
    ev.preventDefault();
    const k = f.dataset.rhForm; const e = rh.cur;
    if (k === 'doc') return act(() => api(`/api/rh/colaboradores/${e.id}/documentos`, { method: 'POST', body: new FormData(f) }), 'Documento incluído', reload);
    if (k === 'afast') return act(() => api(`/api/rh/colaboradores/${e.id}/afastamentos`, { method: 'POST', body: new FormData(f) }), 'Registrado', reload);
    if (k === 'ferias') return act(async () => { const r = await api(`/api/rh/colaboradores/${e.id}/ferias`, { method: 'POST', body: Object.fromEntries(new FormData(f)) }); if (r.late) alert('Atenção: estas férias começam depois do limite do período concessivo (CLT art. 137: pagamento em dobro).'); }, 'Férias programadas: aguardando aprovação', reload);
    if (k === 'ponto') {
      const box = $('[data-rh-ponto-res]', f);
      return (async () => {
        try {
          const r = await api('/api/rh/ponto/importar', { method: 'POST', body: new FormData(f) });
          box.innerHTML = `<p>✅ ${r.rows} linha(s) lidas · <b>${r.created}</b> dia(s) novos · <b>${r.updated}</b> alterados · ${r.unchanged} sem mudança${r.already_imported_at ? ` <span class="fr-al fr-al-soon">este arquivo já tinha sido importado em ${brDT(r.already_imported_at)} (nada foi duplicado)</span>` : ''}</p>
            ${r.errors.length ? `<p class="muted small-note">${r.errors.map(esc).join('<br>')}</p>` : ''}`;
          f.reset(); loadPonto();
        } catch (err) { box.textContent = err.message; }
      })();
    }
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      if (!rh.meta) rh.meta = await api('/api/rh/meta');
      const s = await api('/api/rh/resumo');
      $('#btnRh').classList.remove('hidden');
      setCounts(s);
    } catch { $('#btnRh').classList.add('hidden'); } // sem permissão: esconde o botão
  }
  $('#btnRh').onclick = () => open();
  $('#rhTabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-rhpane]'); if (b) go(b.dataset.rhpane); });
  setTimeout(refreshBadge, 4700);
  setInterval(refreshBadge, 600000);
  window.openRh = open;
})();
