// Tarefas e setores (Missão M04). Usa os utilitários globais de app.js: $, $$, api, esc, toast, state.
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '📋 Tarefas'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  // 136: estado vazio/erro do padrão (dsEmpty/dsError) logo abaixo da tabela, que some quando não há linhas
  const emptySlot = (table) => { const wrap = table.closest('.table-wrap') || table; let s = wrap.nextElementSibling; if (!s || !s.classList.contains('p-empty-slot')) { s = document.createElement('div'); s.className = 'p-empty-slot'; wrap.after(s); } return { wrap, s }; };
  const showEmpty = (table, o) => { const { wrap, s } = emptySlot(table); wrap.classList.toggle('hidden', !!o); if (o) dsEmpty(s, o); else s.innerHTML = ''; };
  const showError = (table, err, retry) => { const { wrap, s } = emptySlot(table); wrap.classList.add('hidden'); dsError(s, err, retry); };
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const tk = { meta: null, cur: null };
  let t0 = null; // valores sugeridos para uma tarefa nova (atalho de outra tela)
  const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
  const brDT = (ts) => new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const PRI_ICON = { urgente: '🔴', alta: '🟠', normal: '🔵', baixa: '⚪' };

  async function meta() {
    if (tk.meta) return tk.meta;
    tk.meta = await api('/api/tarefas/meta');
    $('#tkDept').innerHTML = `<option value="">Todos</option>${tk.meta.departments.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}`;
    return tk.meta;
  }
  function pane(id) { $('#tkList').classList.toggle('hidden', id !== 'tkList'); $('#tkForm').classList.toggle('hidden', id !== 'tkForm'); }

  async function open(opts = {}) {
    try { await meta(); } catch (err) { return dsToast(err.message, 'danger'); }
    if (!$('#tkDlg').open) $('#tkDlg').showModal();
    if (opts.status) $('#tkStatus').value = opts.status;
    if (opts.scope) $('#tkScope').value = opts.scope;
    pane('tkList'); load();
  }

  async function cards() {
    const s = await api('/api/tarefas/resumo');
    const c = (n, label, set, alert) => `<button type="button" class="pt-card ds-kpi ${alert && n ? 'pt-card-late' : ''}" data-tk-set='${JSON.stringify(set)}'><b>${n}</b><span>${label}</span></button>`;
    $('#tkCards').innerHTML = c(s.minhas, '📋 Minhas em aberto', { scope: 'minhas', status: 'abertas' })
      + c(s.minhas_hoje, '📅 Minhas para hoje', { scope: 'minhas', status: 'abertas' })
      + c(s.minhas_atrasadas, '⏰ Minhas atrasadas', { scope: 'minhas', status: 'atrasadas' }, true)
      + c(s.atrasadas, '🚨 Atrasadas (todas que vejo)', { scope: 'todas', status: 'atrasadas' }, true)
      + c(s.sem_responsavel, '🙋 Sem responsável', { scope: 'todas', status: 'abertas' });
    return s;
  }

  async function load() {
    const q = new URLSearchParams({ scope: $('#tkScope').value, status: $('#tkStatus').value, q: $('#tkSearch').value, department_id: $('#tkDept').value });
    try {
      const [r] = await Promise.all([api(`/api/tarefas?${q}`), cards()]); const { list } = r;
      window.avisoTeto?.('#tkTable', r, 'tarefas', 'As abertas vêm primeiro, pela prioridade e pelo prazo. Para achar as demais, escolha a situação ou o setor, ou procure pelo título — a procura olha todas.'); // 221 (P-219a)
      showEmpty($('#tkTable'), list.length ? null : { icone: '📋', titulo: 'Nenhuma tarefa aqui', texto: $('#tkSearch').value ? 'Nada encontrado com essa busca. Tente outra palavra ou mude os filtros.' : 'Quando houver tarefas neste filtro, elas aparecem aqui.', acao: { rotulo: '➕ Nova tarefa', onClick: () => $('#tkNew')?.click() } });
      $('#tkTable').innerHTML = '<tr><th></th><th>Tarefa</th><th>Responsável</th><th>Setor</th><th>Prazo</th><th>Situação</th></tr>'
        + (list.map((t) => `<tr class="clickable${t.late ? ' tk-late' : ''}" data-tk="${t.id}">
          <td title="Prioridade ${esc(t.priority_label)}">${PRI_ICON[t.priority] || ''}</td>
          <td><b>${esc(t.title)}</b>${t.link_type ? `<br><small class="muted">🔗 ${tk.meta.links[t.link_type] ? `${esc(tk.meta.links[t.link_type])}: ${esc(t.link_ref)}` : 'Tarefa criada pelo sistema'}</small>` : ''}${t.comments ? ` <small class="muted">💬 ${t.comments}</small>` : ''}${t.check_total ? ` <small class="muted">☑ ${t.check_done}/${t.check_total}</small>` : ''}</td>
          <td>${esc(t.assignee_name || '—')}</td><td>${esc(t.department_name || '—')}</td>
          <td>${t.due_date ? `${brDate(t.due_date)}${t.late ? ' <span class="error">atrasada</span>' : t.due_today ? ' <b>hoje</b>' : ''}` : '—'}</td>
          <td>${esc(t.status_label)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma tarefa aqui.</td></tr>');
    } catch (err) { showError($('#tkTable'), err, load); }
  }

  const opt = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  function form(t = null, pre = {}) {
    const m = tk.meta; tk.cur = t;
    if (!t && pre.link_type) t0 = pre; else t0 = null;
    const ro = t && !t.can_edit;
    $('#tkForm').innerHTML = `
      <div class="pt-new-actions"><button type="button" class="btn" id="tkBack">← Voltar</button>
        ${t ? `<span class="muted">Criada por ${esc(t.created_by_name || '')} em ${brDT(t.created_at)}${t.done_at ? ` · concluída em ${brDT(t.done_at)}` : ''}</span>` : ''}</div>
      <div class="lc-grid">
        <label class="lc-wide">O que precisa ser feito <input name="title" maxlength="200" required value="${esc(t?.title || t0?.title || '')}" ${ro ? 'disabled' : ''}></label>
        <label class="lc-wide">Detalhes <textarea name="description" rows="3" maxlength="5000" ${ro ? 'disabled' : ''}>${esc(t?.description || '')}</textarea></label>
        <label>Responsável <select name="assignee_id" ${ro ? 'disabled' : ''}><option value="">— ninguém ainda —</option>${m.users.map((u) => `<option value="${u.id}"${(t ? t.assignee_id : m.me) === u.id ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
        <label>Setor <select name="department_id" ${ro ? 'disabled' : ''}><option value="">— sem setor (todos veem) —</option>${m.departments.map((d) => `<option value="${d.id}"${t?.department_id === d.id ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
        <label>Prazo <input type="date" name="due_date" value="${esc(t?.due_date || '')}" ${ro ? 'disabled' : ''}></label>
        <label>Prioridade <select name="priority" ${ro ? 'disabled' : ''}>${opt(m.priority, t?.priority || 'normal')}</select></label>
        ${t ? `<label>Situação <select name="status" ${ro ? 'disabled' : ''}>${opt(m.status, t.status)}</select></label>` : ''}
        <label>Repetir <select name="recurrence" ${ro ? 'disabled' : ''}>${opt(m.recurrence, t?.recurrence || '')}</select></label>
        ${t?.link_type && !m.links[t.link_type] /* 199: vínculo interno (tarefa criada pelo sistema) — não mostra o código nem deixa apagar o vínculo sem querer */
    ? '<label>Ligada a <input value="Tarefa criada pelo sistema" disabled></label>'
    : `<label>Ligada a <select name="link_type" ${ro ? 'disabled' : ''}><option value="">— nada —</option>${opt(m.links, t?.link_type || t0?.link_type || '')}</select></label>
        <label>Referência <input name="link_ref" maxlength="120" value="${esc(t?.link_ref || t0?.link_ref || '')}" placeholder="placa, nº do contrato, CPF…" ${ro ? 'disabled' : ''}></label>`}
      </div>
      ${ro ? '<p class="muted small-note">Você pode ver e comentar. Só quem criou, o responsável, o setor da tarefa ou o administrador alteram.</p>' : `<div class="pt-new-actions"><button class="btn primary">💾 ${t ? 'Salvar' : 'Criar tarefa'}</button>
        ${t && t.status !== 'concluida' ? '<button type="button" class="btn" id="tkDone">✅ Concluir</button>' : ''}</div>`}
      ${t ? `<h4>Checklist ${t.checklist.length ? `<small class="muted">${t.checklist.filter((c) => c.done).length}/${t.checklist.length}</small>` : ''}</h4>
      <div class="tk-check">${t.checklist.map((c) => `<label class="tk-ci"><input type="checkbox" data-tk-ci="${c.id}" ${c.done ? 'checked' : ''} ${ro ? 'disabled' : ''}> <span class="${c.done ? 'tk-done' : ''}">${esc(c.text)}</span>${c.done ? ` <small class="muted">${esc(c.done_by_name || '')}</small>` : ''}${ro ? '' : ` <button type="button" class="icon" data-tk-cdel="${c.id}" title="Retirar item">✕</button>`}</label>`).join('') || '<span class="muted">Sem itens.</span>'}</div>
      ${ro ? '' : '<div class="pt-new-actions"><input id="tkCheckNew" maxlength="300" placeholder="Novo item do checklist…" style="flex:1"><button type="button" class="btn small" id="tkCheckAdd">➕ Item</button></div>'}
      <h4>Anexos</h4>
      <div class="tk-files">${t.files.map((f) => `<a href="/api/tarefas/${t.id}/anexos/${f.id}?view=1" target="_blank" rel="noopener" data-tk-file>📎 ${esc(f.name)}</a> <small class="muted">${esc(f.user_name || '')} · ${brDT(f.at)}</small>`).join('<br>') || '<span class="muted">Nenhum anexo.</span>'}</div>
      <label class="btn small">📎 Anexar PDF ou imagem<input type="file" id="tkFile" accept="application/pdf,image/*" hidden></label>
      <h4>Histórico e comentários</h4>
      <div class="tk-hist">${t.history.map((h) => `<div class="${h.kind === 'comentario' ? 'tk-com' : 'tk-ev muted'}"><small>${brDT(h.at)} · ${esc(h.user_name || 'sistema')}</small><div>${esc(h.body)}</div></div>`).join('')}</div>
      <div class="pt-new-actions"><input id="tkComment" maxlength="3000" placeholder="Escreva um comentário…" style="flex:1"><button type="button" class="btn" id="tkSend">💬 Comentar</button></div>` : ''}`;
    pane('tkForm');
    $('#tkBack').onclick = () => { pane('tkList'); load(); };
    $('#tkDone')?.addEventListener('click', () => save({ status: 'concluida' }));
    $('#tkCheckAdd')?.addEventListener('click', async () => {
      const text = $('#tkCheckNew').value.trim(); if (!text) return;
      try { form(await api(`/api/tarefas/${t.id}/checklist`, { method: 'POST', body: { text } })); $('#tkCheckNew')?.focus(); } catch (err) { dsToast(err.message, 'danger'); }
    });
    $('#tkCheckNew')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#tkCheckAdd').click(); } });
    $$('#tkForm [data-tk-ci]').forEach((cb) => cb.onchange = async () => {
      try { form(await api(`/api/tarefas/${t.id}/checklist/${cb.dataset.tkCi}`, { method: 'PUT', body: { done: cb.checked } })); } catch (err) { dsToast(err.message, 'danger'); }
    });
    $$('#tkForm [data-tk-cdel]').forEach((b) => b.onclick = async () => {
      if (!await sure('Retirar este item do checklist?')) return;
      try { form(await api(`/api/tarefas/${t.id}/checklist/${b.dataset.tkCdel}`, { method: 'DELETE' })); } catch (err) { dsToast(err.message, 'danger'); }
    });
    $('#tkFile')?.addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const fd = new FormData(); fd.append('file', f);
      try { form(await api(`/api/tarefas/${t.id}/anexos`, { method: 'POST', body: fd })); toast('Anexo enviado'); } catch (err) { dsToast(err.message, 'danger'); }
    });
    $('#tkSend')?.addEventListener('click', async () => {
      const body = $('#tkComment').value.trim(); if (!body) return;
      try { form(await api(`/api/tarefas/${t.id}/comentarios`, { method: 'POST', body: { body } })); } catch (err) { dsToast(err.message, 'danger'); }
    });
  }
  async function save(extra = {}) {
    const body = { ...Object.fromEntries(new FormData($('#tkForm'))), ...extra };
    try {
      const t = tk.cur ? await api(`/api/tarefas/${tk.cur.id}`, { method: 'PUT', body }) : await api('/api/tarefas', { method: 'POST', body });
      toast(tk.cur ? 'Tarefa salva' : 'Tarefa criada'); form(t); refreshBadge();
    } catch (err) { dsToast(err.message, 'danger'); }
  }
  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/tarefas/resumo');
      const n = s.minhas_atrasadas + s.minhas_hoje;
      $('#taskBadge').textContent = n; $('#taskBadge').classList.toggle('hidden', !n);
    } catch { /* sem login ainda */ }
  }

  $('#btnTask').onclick = () => open();
  $('#tkNew').onclick = () => form(null);
  $('#tkForm').onsubmit = (e) => { e.preventDefault(); save(); };
  $('#tkTable').onclick = async (e) => {
    const tr = e.target.closest('[data-tk]'); if (!tr) return;
    try { form(await api(`/api/tarefas/${tr.dataset.tk}`)); } catch (err) { dsToast(err.message, 'danger'); }
  };
  $('#tkCards').onclick = (e) => {
    const b = e.target.closest('[data-tk-set]'); if (!b) return;
    const s = JSON.parse(b.dataset.tkSet); $('#tkScope').value = s.scope; $('#tkStatus').value = s.status; load();
  };
  let tmr;
  ['#tkScope', '#tkStatus', '#tkDept'].forEach((id) => { $(id).onchange = load; });
  $('#tkSearch').oninput = () => { clearTimeout(tmr); tmr = setTimeout(load, 300); };
  setTimeout(refreshBadge, 4200);
  setInterval(refreshBadge, 300000);
  window.openTarefas = open;
  // Atalho "📋 Criar tarefa" em outras telas (veículo, cliente, contrato): botões com data-tk-new
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-tk-new]'); if (!b) return;
    e.preventDefault();
    try { await meta(); } catch (err) { return dsToast(err.message, 'danger'); }
    if (!$('#tkDlg').open) $('#tkDlg').showModal();
    form(null, { link_type: b.dataset.tkType, link_ref: b.dataset.tkRef, title: b.dataset.tkTitle || '' });
    $('#tkForm [name=title]').focus();
  });
})();
