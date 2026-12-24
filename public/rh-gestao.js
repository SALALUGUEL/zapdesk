// 👥 RH — SAL PEOPLE rodada 2 (104, src/rh-gestao.js e src/rh-fechamento.js). Acrescenta ao diálogo do RH:
//  - abas ⭐ Avaliações, 🗓️ Escalas, 🏝️ Férias coletivas, 🩺 ASO e 🔒 Fechamento;
//  - na 🙋 Minha área: minhas avaliações (autoavaliação, avaliar como gestor, feedback e ciência) e minha escala.
// O resultado da avaliação é apoio para conversa e desenvolvimento: não decide salário sozinho.
// Usa os utilitários globais de app.js: $, $$, api, esc, toast. Documentação: docs/RH.md.
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '👥 RH'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const st = { cycle: null, review: null, esc: null, coll: null };
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brDT = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const todayIso = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
  const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const meta = () => window.rhMetaCache || {};
  const fail = (err) => dsToast(err.message, 'danger');
  const act = async (fn, msg, then) => { try { const r = await fn(); if (msg) toast(msg); if (then) await then(r); } catch (err) { fail(err); } };
  const tag = (cls, label) => `<span class="fr-al ${cls}">${esc(label)}</span>`;
  const SEV = { alto: 'fr-al-late', medio: 'fr-al-soon', baixo: '' };

  const TABS = [
    ['rhAval', '⭐ Avaliações', false],
    ['rhEsc', '🗓️ Escalas', false],
    ['rhColet', '🏝️ Férias coletivas', true],
    ['rhAso', '🩺 ASO', true],
    ['rhFech', '🔒 Fechamento', true],
  ];
  function inject() {
    const nav = $('#rhTabs'); const dlg = $('#rhDlg');
    if (!nav || $('#rhAval')) return;
    const before = nav.querySelector('[data-rhpane="rhEu"]');
    for (const [id, label, manage] of TABS) {
      const b = document.createElement('button');
      b.dataset.rhpane = id; b.innerHTML = label;
      if (manage) b.classList.add('rh-manage-only');
      nav.insertBefore(b, before || null);
      const d = document.createElement('div');
      d.id = id; d.className = 'rh-pane com-pane hidden';
      dlg.appendChild(d);
    }
  }
  inject();

  function go(tab) {
    if (tab === 'rhAval') renderAval();
    if (tab === 'rhEsc') renderEsc();
    if (tab === 'rhColet') renderColet();
    if (tab === 'rhAso') renderAso();
    if (tab === 'rhFech') renderFech();
  }
  async function cards(target, card) {
    try {
      const s = await api('/api/rh/gestao/resumo');
      target.insertAdjacentHTML('beforeend', (s.avaliacoes_para_mim ? card(s.avaliacoes_para_mim, 'Avaliações para você fazer como gestor', 'rhAval', true) : '')
        + (s.aso_alertas ? card(s.aso_alertas, 'Alertas de ASO', 'rhAso', true) : '')
        + (s.coletivas_rascunho ? card(s.coletivas_rascunho, 'Férias coletivas em rascunho', 'rhColet', true) : '')
        + (s.mes_anterior && !s.mes_anterior_fechado ? card(s.mes_anterior.split('-').reverse().join('/'), 'Mês anterior ainda não fechado', 'rhFech', true) : ''));
    } catch { /* sem permissão */ }
  }

  // ======================================================== ⭐ Avaliações
  const scoreInputs = (r, prefix, answers) => r.criteria.map((c) => `<tr><td><b>${esc(c.label)}</b>${c.description ? `<br><small class="muted">${esc(c.description)}</small>` : ''}</td>
    <td>${answers ? `${answers[c.key]?.score ?? '—'}/${r.scale_max}` : `<select name="score_${c.key}" required><option value="">—</option>${Array.from({ length: r.scale_max }, (_, i) => `<option>${i + 1}</option>`).join('')}</select>`}</td>
    <td>${answers ? esc(answers[c.key]?.comment || '') : `<input name="comment_${c.key}" maxlength="500" placeholder="comentário (opcional)" />`}</td></tr>`).join('');
  function reviewCard(r) {
    const both = r.criteria.map((c) => `<tr><td>${esc(c.label)}</td><td>${r.self_answers ? `${r.self_answers[c.key]?.score}/${r.scale_max}` : '—'}</td><td>${r.manager_answers ? `${r.manager_answers[c.key]?.score}/${r.scale_max}` : '—'}</td><td><small>${esc(r.manager_answers?.[c.key]?.comment || r.self_answers?.[c.key]?.comment || '')}</small></td></tr>`).join('');
    return `<div class="pt-new" data-rev="${r.id}">
      <h4 class="dash-h" style="margin-top:0">⭐ ${esc(r.employee_name)} — ${esc(r.cycle_name)} <small class="muted">${esc(r.form_title || '')} · ${tag('', r.status_label)}</small></h4>
      <p class="muted small-note">Período ${brDate(r.period_start)} a ${brDate(r.period_end)}${r.due_date ? ` · prazo ${brDate(r.due_date)}` : ''} · avaliador: ${esc(r.evaluator_name || 'não indicado')}</p>
      ${(r.self_answers || r.manager_answers) ? `<table class="table com-table ds-table"><tr><th>Critério</th><th>Autoavaliação</th><th>Gestor</th><th>Comentário</th></tr>${both}
        <tr><td><b>Média (apoio)</b></td><td>${r.self_average ?? '—'}</td><td>${r.manager_average ?? '—'}</td><td></td></tr></table>` : ''}
      ${r.self_comment ? `<p><small class="muted">Autoavaliação</small><br>${esc(r.self_comment)}</p>` : ''}
      ${r.manager_comment ? `<p><small class="muted">Feedback do gestor</small><br>${esc(r.manager_comment)}</p>` : ''}
      ${r.employee_reply ? `<p><small class="muted">Comentário do colaborador</small><br>${esc(r.employee_reply)}</p>` : ''}
      ${r.can?.self ? `<form data-g-form="self" data-id="${r.id}"><h4 class="dash-h">Minha autoavaliação</h4><table class="table com-table ds-table">${scoreInputs(r)}</table>
        <label>Comentário geral <textarea name="comment" rows="2" maxlength="2000"></textarea></label><p class="pt-new-actions"><button class="btn primary">Enviar autoavaliação</button></p></form>` : ''}
      ${r.can?.manager ? `<form data-g-form="manager" data-id="${r.id}"><h4 class="dash-h">Avaliação do gestor</h4><table class="table com-table ds-table">${scoreInputs(r)}</table>
        <label>Feedback para o colaborador * <textarea name="comment" rows="3" maxlength="3000" required placeholder="Pontos fortes e o que desenvolver"></textarea></label><p class="pt-new-actions"><button class="btn primary">Registrar avaliação</button></p></form>` : ''}
      ${r.actions?.length ? `<h4 class="dash-h">Plano de desenvolvimento</h4><ul class="small-note">${r.actions.map((a) => `<li>${esc(a.action)}${a.support ? ` <small class="muted">(${esc(a.support)})</small>` : ''}${a.due_date ? ` · até ${brDate(a.due_date)}` : ''} · ${esc(a.status_label)}${r.can?.actions && a.status === 'aberta' ? ` <button type="button" class="btn small" data-g-act-done="${a.id}">✔ Concluída</button>` : ''}</li>`).join('')}</ul>` : ''}
      ${r.can?.actions ? `<form class="rep-filters ds-toolbar" data-g-form="action" data-id="${r.id}"><label style="flex:1">Nova ação do plano <input name="action" maxlength="300" required /></label><label>Apoio <input name="support" maxlength="300" /></label><label>Prazo <input type="date" name="due_date" /></label><button class="btn">➕</button></form>` : ''}
      <p class="pt-new-actions">${r.can?.share ? `<button type="button" class="btn" data-g-share="${r.id}">📤 Compartilhar feedback com o colaborador</button>` : ''}
        ${r.can?.ack ? `<button type="button" class="btn primary" data-g-ack="${r.id}">✅ Estou ciente</button>` : ''}
        ${r.can?.evaluator ? `<button type="button" class="btn small" data-g-eval="${r.id}">👤 Trocar avaliador</button>` : ''}</p>
      <p class="muted small-note">${esc(r.note || '')}</p></div>`;
  }
  async function renderAval() {
    const box = $('#rhAval');
    try {
      const m = meta();
      const [cy, fm, mine] = await Promise.all([api('/api/rh/avaliacoes/ciclos'), api('/api/rh/avaliacoes/formularios'), api('/api/rh/avaliacoes/minhas')]);
      const det = st.cycle ? await api(`/api/rh/avaliacoes/ciclos/${st.cycle}`).catch(() => null) : null;
      box.innerHTML = `<p class="muted small-note">${esc(cy.note)}</p>
        ${mine.as_evaluator.filter((r) => r.can.manager || r.can.share).length ? `<h4 class="dash-h">Para você avaliar como gestor</h4>${mine.as_evaluator.filter((r) => r.can.manager || r.can.share).map(reviewCard).join('')}` : ''}
        <h4 class="dash-h">Ciclos</h4>
        ${window.avisoTetoHtml?.(cy, 'ciclos', 'Os abertos vêm primeiro, depois os de período mais recente.') || ''}
        ${cy.list.length ? `<table class="table com-table ds-table"><tr><th>Ciclo</th><th>Período</th><th>Prazo</th><th>Avaliados</th><th>Situação</th><th></th></tr>${cy.list.map((c) => `<tr>
          <td><b>${esc(c.name)}</b></td><td>${brDate(c.period_start)} a ${brDate(c.period_end)}</td><td>${brDate(c.due_date)}</td><td>${c.avaliados}/${c.total}</td><td>${c.status === 'aberto' ? tag('fr-al-soon', 'Aberto') : tag('', 'Encerrado')}</td>
          <td><button type="button" class="btn small" data-g-cycle="${c.id}">Abrir</button></td></tr>`).join('')}</table>` : '<p class="muted">Nenhum ciclo.</p>'}
        ${det ? `<h4 class="dash-h">${esc(det.cycle.name)}</h4><table class="table com-table ds-table"><tr><th>Colaborador</th><th>Avaliador</th><th>Situação</th><th></th></tr>${det.reviews.map((r) => `<tr><td>${esc(r.employee_name)}</td><td>${esc(r.evaluator_name || '—')}</td><td>${esc(r.status_label)}</td><td>${det.can_manage ? `<button type="button" class="btn small" data-g-rev="${r.id}">Ver</button>` : ''}</td></tr>`).join('')}</table>
          ${det.can_manage && det.cycle.status === 'aberto' ? `<p class="pt-new-actions"><button type="button" class="btn small" data-g-cycle-close="${det.cycle.id}">Encerrar ciclo</button></p>` : ''}<div id="gRevBox"></div>` : ''}
        ${m.can_manage ? `<form class="pt-new" data-g-form="cycle"><h4 class="dash-h" style="margin-top:0">➕ Novo ciclo</h4><div class="rep-filters ds-toolbar">
            <label style="flex:1">Nome * <input name="name" maxlength="120" required placeholder="Avaliação 2026 — 2º semestre" /></label>
            <label>Período de <input type="date" name="period_start" required /></label><label>até <input type="date" name="period_end" required /></label><label>Prazo <input type="date" name="due_date" /></label></div>
            <div class="rep-filters ds-toolbar"><label>Unidade <select name="unit_id"><option value="">Todas</option>${(m.units || []).map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>
            <label>Setor <select name="department_id"><option value="">Todos</option>${(m.departments || []).map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></label>
            <label>Avaliador (para todos; ajuste depois) <select name="evaluator_user_id"><option value="">—</option>${(m.users || []).map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label></div>
            <p class="pt-new-actions"><button class="btn primary">Abrir ciclo</button></p></form>
          <h4 class="dash-h">Formulários</h4>
          ${fm.list.map((f) => `<form class="pt-new" data-g-form="form" data-id="${f.id}"><div class="rep-filters ds-toolbar"><label style="flex:1">Nome <input name="title" value="${esc(f.title)}" maxlength="120" /></label><label>Cargo <input disabled value="${esc(f.position_title || 'Padrão (todos)')}" /></label><label>Escala até <input name="scale_max" type="number" min="3" max="10" value="${f.scale_max}" style="width:60px" /></label><label class="check"><input type="checkbox" name="active" value="1" ${f.active ? 'checked' : ''} /> ativo</label></div>
            <label>Critérios (um por linha; "nome|descrição") <textarea name="criteria" rows="4">${esc(f.criteria.map((c) => `${c.label}${c.description ? `|${c.description}` : ''}`).join('\n'))}</textarea></label><p class="pt-new-actions"><button class="btn">Salvar</button></p></form>`).join('')}
          <form class="pt-new" data-g-form="form"><h4 class="dash-h" style="margin-top:0">➕ Novo formulário</h4><div class="rep-filters ds-toolbar"><label style="flex:1">Nome * <input name="title" maxlength="120" required /></label>
            <label>Cargo <select name="position_id"><option value="">Padrão (todos os cargos)</option></select></label><label>Escala até <input name="scale_max" type="number" min="3" max="10" value="5" style="width:60px" /></label></div>
            <label>Critérios (um por linha; "nome|descrição") <textarea name="criteria" rows="4">${esc(fm.suggested.map((c) => `${c.label}|${c.description}`).join('\n'))}</textarea></label><p class="pt-new-actions"><button class="btn primary">Criar</button></p></form>` : ''}`;
      if (m.can_manage) { const sel = $('[data-g-form="form"]:not([data-id]) [name="position_id"]', box); window.rhPessoal?.fillPositions?.(sel); }
      if (st.review) showReview(st.review);
    } catch (err) { box.textContent = err.message; }
  }
  async function showReview(id) { st.review = id; const b = $('#gRevBox'); if (!b) return; try { b.innerHTML = reviewCard(await api(`/api/rh/avaliacoes/${id}`)); } catch (err) { b.textContent = err.message; } }
  const answersOf = (f) => { const fd = Object.fromEntries(new FormData(f)); return fd; };

  // ======================================================== 🗓️ Escalas
  async function renderEsc() {
    const box = $('#rhEsc');
    const m = meta();
    const unit = $('#gEscUnit')?.value ?? (m.units?.[0]?.id || '');
    const from = $('#gEscFrom')?.value || todayIso();
    const span = $('#gEscSpan')?.value || '7';
    const to = addDays(from, Number(span) - 1);
    try {
      const [v, sh] = await Promise.all([api(`/api/rh/escalas?unit_id=${unit}&from=${from}&to=${to}`), api('/api/rh/escalas/turnos')]);
      st.esc = { v, sh };
      const cell = (r, d) => { const c = r.cells[d]; if (!c) return '<td class="muted">·</td>'; const t = c.kind === 'turno' ? esc(c.code || c.shift_name || '') : c.kind === 'folga' ? 'F' : '—'; const warn = r.issues.some((x) => x.date === d); return `<td title="${esc(c.kind === 'turno' ? `${c.shift_name || ''} ${c.start_time}–${c.end_time}` : c.kind)}${c.leave ? ` · ${esc(v.leave_kinds[c.leave] || c.leave)}` : ''}" style="${warn ? 'background:#fde2e2' : c.leave ? 'background:#eef' : ''}" ${v.can_edit ? `data-g-cell="${r.employee_id}|${d}"` : ''}>${t}${c.leave ? '✈' : ''}</td>`; };
      box.innerHTML = `<div class="rep-filters ds-toolbar">
          <label>Unidade <select id="gEscUnit"><option value="">Todas</option>${(m.units || []).map((u) => `<option value="${u.id}"${String(u.id) === String(unit) ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
          <label>A partir de <input type="date" id="gEscFrom" value="${from}" /></label>
          <label>Visão <select id="gEscSpan"><option value="7"${span === '7' ? ' selected' : ''}>Semana</option><option value="31"${span === '31' ? ' selected' : ''}>Mês</option></select></label></div>
        ${window.avisoTetoHtml?.({ ...v, list: v.rows }, 'colaboradores', 'Aparecem em ordem alfabética; os totais por dia e os alertas contam só os que aparecem. Para ver os demais, escolha a unidade.') || ''}
        <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Colaborador</th>${v.dates.map((d) => `<th>${WD[new Date(`${d}T12:00:00Z`).getUTCDay()]}<br>${d.slice(8)}/${d.slice(5, 7)}</th>`).join('')}<th>Horas</th></tr>
          ${v.rows.map((r) => `<tr><td>${esc(r.name)}</td>${v.dates.map((d) => cell(r, d)).join('')}<td>${Math.floor(r.minutes / 60)}h${String(r.minutes % 60).padStart(2, '0')}</td></tr>`).join('') || `<tr><td colspan="${v.dates.length + 2}" class="muted">Nenhum colaborador.</td></tr>`}
          <tr><td class="muted">Escalados / folga</td>${v.dates.map((d) => `<td class="muted">${v.per_day[d].turno}/${v.per_day[d].folga}</td>`).join('')}<td></td></tr></table></div>
        ${v.issues.length ? `<h4 class="dash-h">⚠️ Conflitos e alertas</h4><ul class="small-note">${v.issues.map((x) => `<li><b>${esc(x.name)}</b>: ${esc(x.message)}</li>`).join('')}</ul>` : ''}
        <p class="muted small-note">${esc(v.note)} Regras atuais: descanso mínimo ${v.rules.min_rest_minutes ? `${v.rules.min_rest_minutes / 60}h` : 'não configurado'}; dias seguidos ${v.rules.max_consecutive_days || 'não configurado'}.${v.can_edit ? ' Clique num dia para trocar o turno.' : ''}</p>
        ${v.can_edit ? `<form class="pt-new" data-g-form="rot"><h4 class="dash-h" style="margin-top:0">🔁 Revezamento</h4><div class="rep-filters ds-toolbar">
            <label>De <input type="date" name="from" value="${from}" required /></label><label>Até <input type="date" name="to" value="${to}" required /></label>
            <label style="flex:1">Padrão (códigos dos turnos e F para folga) <input name="pattern" required placeholder="${esc(sh.list.slice(0, 1).map((s) => s.code || s.id).join(''))} ... F" /></label>
            <label class="check"><input type="checkbox" name="overwrite" value="1" checked /> substituir dias já lançados</label></div>
            <p class="small-note">${v.rows.map((r) => `<label class="check"><input type="checkbox" name="emp" value="${r.employee_id}" /> ${esc(r.name)} <input name="off_${r.employee_id}" type="number" min="0" max="27" value="0" style="width:48px" title="deslocamento no padrão" /></label>`).join(' ')}</p>
            <p class="pt-new-actions"><button class="btn primary">Aplicar revezamento</button></p></form>
          <h4 class="dash-h">Turnos</h4><ul class="small-note">${sh.list.map((s) => `<li><b>${esc(s.code || '')}</b> ${esc(s.name)} · ${s.start_time}–${s.end_time} · intervalo ${s.break_minutes} min${s.unit_name ? ` · ${esc(s.unit_name)}` : ''}</li>`).join('') || '<li>Nenhum turno.</li>'}</ul>
          <form class="rep-filters ds-toolbar" data-g-form="shift"><label>Nome * <input name="name" required maxlength="60" /></label><label>Código <input name="code" maxlength="4" style="width:50px" /></label><label>Início <input name="start_time" placeholder="07:00" required style="width:70px" /></label><label>Fim <input name="end_time" placeholder="15:20" required style="width:70px" /></label><label>Intervalo (min) <input name="break_minutes" type="number" min="0" value="60" style="width:70px" /></label>
            <label>Unidade <select name="unit_id"><option value="">Todas</option>${(m.units || []).map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label><button class="btn">➕ Turno</button></form>` : ''}
        ${m.can_manage && !m.restricted ? `<form class="rep-filters ds-toolbar" data-g-form="escrules"><label>Descanso mínimo entre turnos (h) <input name="min_rest_hours" value="${v.rules.min_rest_minutes ? v.rules.min_rest_minutes / 60 : ''}" style="width:60px" /></label><label>Máximo de dias seguidos <input name="max_consecutive_days" type="number" min="1" max="31" value="${v.rules.max_consecutive_days || ''}" style="width:60px" /></label><button class="btn">Salvar regras</button></form>` : ''}`;
      for (const id of ['gEscUnit', 'gEscFrom', 'gEscSpan']) $(`#${id}`).onchange = renderEsc;
    } catch (err) { box.textContent = err.message; }
  }
  const shiftByCode = (code) => st.esc.sh.list.find((s) => (s.code || '').toUpperCase() === String(code).toUpperCase() || String(s.id) === String(code));

  // ======================================================== 🏝️ Férias coletivas
  function collTable(members, excluded) {
    return `<table class="table com-table ds-table"><tr><th>Colaborador</th><th>Situação</th><th>Férias</th><th>Além do proporcional</th><th>Alertas</th></tr>${members.map((x) => `<tr><td>${esc(x.name)}</td>
      <td>${x.situation === 'proporcional' ? `Proporcional (${x.months} mês(es) → ${x.proportional_days} dias)` : 'Integral'}</td><td>${x.vacation_days} dia(s)</td><td>${x.extra_days || ''}</td><td><small>${(x.warnings || []).map(esc).join('<br>')}</small></td></tr>`).join('')}</table>
      ${excluded?.length ? `<p class="small-note"><b>Fora:</b> ${excluded.map((x) => `${esc(x.name)} (${esc(x.reason)})`).join('; ')}</p>` : ''}`;
  }
  async function renderColet() {
    const box = $('#rhColet');
    const m = meta();
    try {
      const r = await api('/api/rh/ferias-coletivas');
      const c = st.coll ? await api(`/api/rh/ferias-coletivas/${st.coll}`).catch(() => null) : null;
      box.innerHTML = `<ul class="small-note">${Object.values(r.refs).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        ${window.avisoTetoHtml?.(r, 'férias coletivas', 'Aparecem as de início mais recente.') || ''}
        ${r.list.length ? `<table class="table com-table ds-table"><tr><th>Nº</th><th>Período</th><th>Dias</th><th>Colaboradores</th><th>Situação</th><th></th></tr>${r.list.map((x) => `<tr><td>${x.id}</td><td>${brDate(x.start_date)} a ${brDate(x.end_date)}</td><td>${x.days}</td><td>${x.members || '—'}</td><td>${esc(x.status_label)}</td><td><button type="button" class="btn small" data-g-coll="${x.id}">Abrir</button></td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma férias coletiva.</p>'}
        ${c ? `<div class="pt-new"><h4 class="dash-h" style="margin-top:0">🏝️ Nº ${c.id}: ${brDate(c.start_date)} a ${brDate(c.end_date)} (${c.days} dias) — ${esc(c.status_label)}</h4>
          ${c.simulation ? `${c.simulation.warnings.map((w) => `<p>${tag('fr-al-soon', w.message)}</p>`).join('')}${collTable(c.simulation.members, c.simulation.excluded)}` : ''}${c.simulation_error ? `<p>${tag('fr-al-late', c.simulation_error)}</p>` : ''}
          ${c.members ? collTable(c.members) : ''}
          <p class="muted small-note">${esc(c.proportional_note)}</p>
          ${c.status !== 'cancelada' ? `<form class="rep-filters ds-toolbar" data-g-form="collcom" data-id="${c.id}"><label>Comunicado ao MTE em <input type="date" name="mte_notified_on" value="${c.mte_notified_on || ''}" ${c.small_business ? 'disabled title="ME/EPP: dispensada (LC 123 art. 51, V)"' : ''} /></label><label>Cópia aos sindicatos em <input type="date" name="union_notified_on" value="${c.union_notified_on || ''}" /></label><label>Aviso afixado em <input type="date" name="posted_on" value="${c.posted_on || ''}" /></label><button class="btn small">Salvar datas</button></form>` : ''}
          <p class="pt-new-actions"><button type="button" class="btn" data-g-coll-aviso="${c.id}">🖨️ Aviso para afixar</button>
            ${c.status === 'rascunho' && m.can_approve ? `<button type="button" class="btn primary" data-g-coll-ok="${c.id}">✅ Confirmar (gera as férias)</button>` : ''}
            ${c.status !== 'cancelada' && (c.status === 'rascunho' ? m.can_manage : m.can_approve) ? `<button type="button" class="btn" data-g-coll-x="${c.id}">🚫 Cancelar</button>` : ''}</p></div>` : ''}
        ${m.can_manage && !m.restricted ? `<form class="pt-new" data-g-form="coll"><h4 class="dash-h" style="margin-top:0">➕ Programar férias coletivas</h4><div class="rep-filters ds-toolbar">
            <label>Início * <input type="date" name="start_date" required /></label><label>Dias * (10 a 30) <input type="number" name="days" min="10" max="30" value="10" style="width:70px" /></label>
            <label>Empresa empregadora <select name="entity_id"><option value="">Todas</option>${(m.entities || []).map((x) => `<option value="${x.id}">${esc(x.fantasia || x.razao)}</option>`).join('')}</select></label>
            <label class="check"><input type="checkbox" name="small_business" value="1" /> ME/EPP (dispensa de comunicar ao MTE)</label></div>
            <p class="small-note"><b>Unidades</b> (nenhuma = todas): ${(m.units || []).map((u) => `<label class="check"><input type="checkbox" name="unit" value="${u.id}" /> ${esc(u.name)}</label>`).join(' ')}</p>
            <p class="small-note"><b>Setores</b> (nenhum = todos): ${(m.departments || []).map((d) => `<label class="check"><input type="checkbox" name="dep" value="${d.id}" /> ${esc(d.name)}</label>`).join(' ')}</p>
            <div id="gCollSim"></div>
            <p class="pt-new-actions"><button type="button" class="btn" data-g-coll-sim="1">🧮 Simular</button> <button class="btn primary">Salvar rascunho</button></p></form>` : ''}`;
    } catch (err) { box.textContent = err.message; }
  }
  const collBody = (f) => {
    const fd = new FormData(f);
    return { start_date: fd.get('start_date'), days: fd.get('days'), entity_id: fd.get('entity_id'), small_business: fd.get('small_business') ? 1 : 0, unit_ids: fd.getAll('unit'), department_ids: fd.getAll('dep') };
  };

  // ======================================================== 🩺 ASO
  async function renderAso() {
    const box = $('#rhAso');
    try {
      const r = await api('/api/rh/aso/alertas');
      box.innerHTML = `<p class="muted small-note">${esc(r.note)}</p>
        ${r.list.length ? `<table class="table com-table ds-table"><tr><th>Colaborador</th><th>Cargo</th><th>Periodicidade</th><th>Alerta</th></tr>${r.list.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.role_title || '—')}</td><td>${x.aso_months ? `${x.aso_months} meses` : '—'}</td><td>${tag(SEV[x.severity], x.message)}${x.role_change_id ? ` <button type="button" class="btn small" data-g-risco="${x.role_change_id}" data-v="sim">Muda o risco</button> <button type="button" class="btn small" data-g-risco="${x.role_change_id}" data-v="nao">Não muda</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum alerta de ASO.</p>'}
        ${meta().restricted ? '' : `<form class="rep-filters ds-toolbar" data-g-form="asorules"><label>ASO de retorno depois de afastamento de (dias) <input name="return_after_days" type="number" min="1" max="365" value="${r.rules.return_after_days ?? ''}" style="width:70px" placeholder="vazio" /></label><button class="btn">Salvar</button></form>`}
        <p class="muted small-note">Tipos: ${Object.values(r.kinds).map(esc).join(', ')}. O ASO é incluído na ficha do colaborador (📄 Documentos).</p>`;
    } catch (err) { box.textContent = err.message; }
  }

  // ======================================================== 🔒 Fechamento
  async function renderFech() {
    const box = $('#rhFech');
    const m = meta();
    const prev = (() => { const d = new Date(`${todayIso().slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
    try {
      const r = await api('/api/rh/fechamentos');
      box.innerHTML = `<p class="muted small-note">Depois de fechado, o ponto, os afastamentos/férias, o banco de horas e as solicitações do mês só mudam com reabertura justificada por quem gerencia o RH (fica registrado). Você também pode fechar ao baixar o CSV na aba 📤 Contabilidade.</p>
        ${!m.restricted ? `<form class="rep-filters ds-toolbar" data-g-form="close"><label>Mês <input type="month" name="mes" value="${prev}" required /></label>
          <label>Empresa empregadora <select name="entity_id"><option value="">Todas</option>${(m.entities || []).map((x) => `<option value="${x.id}">${esc(x.fantasia || x.razao)}</option>`).join('')}</select></label>
          <label style="flex:1">Observação <input name="note" maxlength="500" /></label><button class="btn primary">🔒 Fechar o mês</button></form>` : ''}
        ${window.avisoTetoHtml?.(r, 'fechamentos', 'Aparecem os dos meses mais recentes.') || ''}
        ${r.list.length ? `<table class="table com-table ds-table"><tr><th>Mês</th><th>Empresa</th><th>Situação</th><th>Fechado</th><th>Reaberto</th><th></th></tr>${r.list.map((c) => `<tr>
          <td>${c.ref_month.split('-').reverse().join('/')}</td><td>${esc(c.entity_label)}</td><td>${c.status === 'fechado' ? tag('fr-al-info', 'Fechado') : tag('fr-al-soon', 'Reaberto')}</td>
          <td>${brDT(c.closed_at)} · ${esc(c.closed_by_name || '')}${c.export_id ? ' · com exportação' : ''}</td>
          <td>${c.reopened_at ? `${brDT(c.reopened_at)} · ${esc(c.reopened_by_name || '')}<br><small>${esc(c.reopen_reason)}</small>` : ''}</td>
          <td>${c.status === 'fechado' && m.can_manage && !m.restricted ? `<button type="button" class="btn small" data-g-reopen="${c.id}">🔓 Reabrir</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum mês fechado.</p>'}`;
    } catch (err) { box.textContent = err.message; }
  }

  // ======================================================== 🙋 Minha área (acréscimos)
  async function eu(box) {
    try {
      const [mine, esc2] = await Promise.all([api('/api/rh/avaliacoes/minhas'), api('/api/rh/escalas/minha')]);
      const d = document.createElement('div');
      d.innerHTML = `${mine.as_employee.length ? `<h4 class="dash-h">⭐ Minhas avaliações</h4>${mine.as_employee.map(reviewCard).join('')}` : ''}
        ${mine.as_evaluator.filter((r) => r.can.manager || r.can.share).length ? `<h4 class="dash-h">⭐ Avaliar minha equipe</h4>${mine.as_evaluator.filter((r) => r.can.manager || r.can.share).map(reviewCard).join('')}` : ''}
        ${esc2.list?.length ? `<h4 class="dash-h">🗓️ Minha escala</h4><ul class="small-note">${esc2.list.map((x) => `<li>${WD[new Date(`${x.date}T12:00:00Z`).getUTCDay()]} ${brDate(x.date)}: ${x.kind === 'folga' ? 'Folga' : `${esc(x.shift_name || 'Turno')} ${x.start_time}–${x.end_time}`}</li>`).join('')}</ul>` : ''}`;
      box.appendChild(d);
    } catch { /* nada */ }
  }

  // ======================================================== ações
  const dlg = $('#rhDlg');
  const refreshAval = () => ($('#rhEu') && !$('#rhEu').classList.contains('hidden') ? window.rhPessoal?.go('rhEu') : renderAval());
  dlg?.addEventListener('click', async (ev) => {
    const t = ev.target;
    const fch = t.closest('a[href*="fechar=1"]');
    if (fch) { // 136: o aviso do padrão é assíncrono, então o download só segue depois do "Confirmar"
      ev.preventDefault();
      if (!await sure('Baixar o CSV e FECHAR o mês? Depois disso, ponto, afastamentos e solicitações do mês só mudam com reabertura justificada.')) return null;
      const a = document.createElement('a'); a.href = fch.href; if (fch.target) a.target = fch.target; if (fch.hasAttribute('download')) a.download = fch.getAttribute('download');
      document.body.appendChild(a); a.click(); a.remove(); return null;
    }
    const cy = t.closest('[data-g-cycle]'); if (cy) { st.cycle = cy.dataset.gCycle; st.review = null; return renderAval(); }
    const rv = t.closest('[data-g-rev]'); if (rv) return showReview(rv.dataset.gRev);
    const cc = t.closest('[data-g-cycle-close]'); if (cc) { if (!await sure('Encerrar o ciclo? Depois ninguém envia mais avaliações.')) return null; return act(() => api(`/api/rh/avaliacoes/ciclos/${cc.dataset.gCycleClose}/encerrar`, { method: 'POST' }), 'Ciclo encerrado', renderAval); }
    const sh = t.closest('[data-g-share]'); if (sh) return act(() => api(`/api/rh/avaliacoes/${sh.dataset.gShare}/compartilhar`, { method: 'POST' }), 'Feedback compartilhado', refreshAval);
    const ak = t.closest('[data-g-ack]'); if (ak) { const reply = await dsPrompt({ titulo: TITULO_DLG, texto: 'Quer deixar um comentário? (opcional)', rotulo: 'Observação', obrigatorio: false }) ?? ''; return act(() => api(`/api/rh/avaliacoes/${ak.dataset.gAck}/ciente`, { method: 'POST', body: { reply } }), 'Ciência registrada', refreshAval); }
    const ad = t.closest('[data-g-act-done]'); if (ad) return act(() => api(`/api/rh/avaliacoes/acoes/${ad.dataset.gActDone}`, { method: 'POST', body: { status: 'concluida' } }), 'Ação concluída', refreshAval);
    const ev2 = t.closest('[data-g-eval]');
    if (ev2) { const users = meta().users || []; const avId = await dsEscolher({ titulo: TITULO_DLG, texto: 'Novo avaliador:', opcoes: users.map((x) => ({ valor: x.id, rotulo: x.name })) }); const u = users.find((x) => String(x.id) === String(avId)); if (!u) return null; return act(() => api(`/api/rh/avaliacoes/${ev2.dataset.gEval}/avaliador`, { method: 'PUT', body: { evaluator_user_id: u.id } }), 'Avaliador trocado', () => showReview(ev2.dataset.gEval)); }
    const cl = t.closest('[data-g-cell]');
    if (cl) {
      const [empId, date] = cl.dataset.gCell.split('|');
      const codes = st.esc.sh.list.map((s) => s.code || s.id).join(', ');
      const v = await dsPrompt({ titulo: TITULO_DLG, texto: `${brDate(date)}: código do turno (${codes}), F = folga, vazio = limpar`, rotulo: 'Turno', tipo: 'text', obrigatorio: false }); if (v === null) return null;
      const s = v.trim() ? (v.trim().toUpperCase() === 'F' ? null : shiftByCode(v.trim())) : undefined;
      if (v.trim() && v.trim().toUpperCase() !== 'F' && !s) return dsToast('Turno não encontrado', 'warn');
      const entry = { employee_id: Number(empId), date, kind: s === undefined ? 'limpar' : s ? 'turno' : 'folga', shift_id: s?.id };
      return act(() => api('/api/rh/escalas', { method: 'POST', body: { entries: [entry] } }), null, renderEsc);
    }
    const co = t.closest('[data-g-coll]'); if (co) { st.coll = co.dataset.gColl; return renderColet(); }
    if (t.closest('[data-g-coll-sim]')) {
      const f = t.closest('form');
      return act(() => api('/api/rh/ferias-coletivas/simular', { method: 'POST', body: collBody(f) }), null, (r) => { $('#gCollSim').innerHTML = `${r.warnings.map((w) => `<p>${tag('fr-al-soon', w.message)}</p>`).join('')}${collTable(r.members, r.excluded)}<p class="muted small-note">${esc(r.proportional_note)}</p>`; });
    }
    const ok = t.closest('[data-g-coll-ok]'); if (ok) { if (!await sure('Confirmar as férias coletivas? As férias de cada colaborador serão lançadas como aprovadas.')) return null; return act(() => api(`/api/rh/ferias-coletivas/${ok.dataset.gCollOk}/confirmar`, { method: 'POST' }), 'Férias coletivas confirmadas', renderColet); }
    const cx = t.closest('[data-g-coll-x]'); if (cx) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento (as férias geradas são canceladas, nada é apagado):', rotulo: 'Motivo' }); if (!reason) return null; return act(() => api(`/api/rh/ferias-coletivas/${cx.dataset.gCollX}/cancelar`, { method: 'POST', body: { reason } }), 'Cancelada', renderColet); }
    const av = t.closest('[data-g-coll-aviso]');
    if (av) return act(() => api(`/api/rh/ferias-coletivas/${av.dataset.gCollAviso}/aviso`), null, (a) => printHtml(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(a.title)}</title></head><body style="font-family:sans-serif;max-width:720px;margin:40px auto"><h2>${esc(a.title)}</h2><p>${esc(a.body)}</p><p style="margin-top:60px">______________________________<br>Responsável</p><hr><small>${a.refs.map(esc).join('<br>')}</small></body></html>`)); // 144: quadro oculto, sem document.write
    const rk = t.closest('[data-g-risco]'); if (rk) { if (rk.dataset.v === 'nao' && !await sure('Confirmar que esta troca de cargo NÃO muda o risco ocupacional (conforme o PCMSO)? O alerta some.')) return null; return act(() => api(`/api/rh/trocas-cargo/${rk.dataset.gRisco}/risco`, { method: 'PUT', body: { risk_change: rk.dataset.v } }), 'Decisão registrada', renderAso); } // 112
    const ro = t.closest('[data-g-reopen]'); if (ro) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Justifique a reabertura (o que precisa ser corrigido e por quê):', rotulo: 'Justificativa' }); if (!reason) return null; return act(() => api(`/api/rh/fechamentos/${ro.dataset.gReopen}/reabrir`, { method: 'POST', body: { reason } }), 'Mês reaberto', renderFech); }
    return null;
  });
  dlg?.addEventListener('submit', async (ev) => {
    const f = ev.target.closest('[data-g-form]'); if (!f) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    const k = f.dataset.gForm;
    const body = Object.fromEntries(new FormData(f));
    if (k === 'self') return act(() => api(`/api/rh/avaliacoes/${f.dataset.id}/autoavaliacao`, { method: 'POST', body: answersOf(f) }), 'Autoavaliação enviada', refreshAval);
    if (k === 'manager') return act(() => api(`/api/rh/avaliacoes/${f.dataset.id}/gestor`, { method: 'POST', body: answersOf(f) }), 'Avaliação registrada', refreshAval);
    if (k === 'action') return act(() => api(`/api/rh/avaliacoes/${f.dataset.id}/acoes`, { method: 'POST', body }), 'Ação incluída', refreshAval);
    if (k === 'cycle') return act(() => api('/api/rh/avaliacoes/ciclos', { method: 'POST', body }), 'Ciclo aberto', (r) => { st.cycle = r.cycle.id; return renderAval(); });
    if (k === 'form') { if (f.dataset.id) body.active = f.active?.checked ? '1' : '0'; return act(() => api(f.dataset.id ? `/api/rh/avaliacoes/formularios/${f.dataset.id}` : '/api/rh/avaliacoes/formularios', { method: f.dataset.id ? 'PUT' : 'POST', body }), 'Formulário salvo', renderAval); }
    if (k === 'shift') return act(() => api('/api/rh/escalas/turnos', { method: 'POST', body }), 'Turno criado', renderEsc);
    if (k === 'escrules') return act(() => api('/api/rh/escalas/regras', { method: 'PUT', body }), 'Regras salvas', renderEsc);
    if (k === 'rot') {
      const fd = new FormData(f);
      const emps = fd.getAll('emp');
      const pattern = String(fd.get('pattern')).split(/[\s,;]+/).filter(Boolean).map((c) => (c.toUpperCase() === 'F' ? 'F' : shiftByCode(c)?.id ?? c));
      const offsets = Object.fromEntries(emps.map((id) => [id, Number(fd.get(`off_${id}`)) || 0]));
      return act(() => api('/api/rh/escalas/revezamento', { method: 'POST', body: { from: fd.get('from'), to: fd.get('to'), pattern, employee_ids: emps, offsets, overwrite: fd.get('overwrite') ? 1 : 0 } }), 'Revezamento aplicado', renderEsc);
    }
    if (k === 'coll') return act(() => api('/api/rh/ferias-coletivas', { method: 'POST', body: collBody(f) }), 'Rascunho salvo', (r) => { st.coll = r.id; return renderColet(); });
    if (k === 'collcom') return act(() => api(`/api/rh/ferias-coletivas/${f.dataset.id}`, { method: 'PUT', body }), 'Datas salvas', renderColet);
    if (k === 'asorules') return act(() => api('/api/rh/aso/regras', { method: 'PUT', body }), 'Regra salva', renderAso);
    if (k === 'close') { if (!await sure('Fechar o mês?')) return null; return act(() => api('/api/rh/fechamentos', { method: 'POST', body }), 'Mês fechado', renderFech); }
    return null;
  }, true);

  window.rhGestao = { go, cards, eu };
})();
