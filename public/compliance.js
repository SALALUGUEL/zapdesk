// 🛡️ Compliance e riscos (Missão M20): matriz de riscos (probabilidade × impacto, mapa de calor 5×5, revisão
// periódica, tarefa de mitigação, histórico, sugestões genéricas como rascunho), políticas de retenção (o sistema só
// RELATA o que passou do prazo; nada é apagado nem anonimizado sozinho), registro de incidentes de segurança/LGPD
// (nada é enviado à ANPD) e segurança da equipe (quem tem verificação em duas etapas, regra "exigir", zerar).
// Também o 🔐 Segurança do próprio perfil (menu do seu nome): ligar/desligar a verificação em duas etapas — código pelo
// WhatsApp (recomendado, migração 080) ou aplicativo autenticador (TOTP).
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/COMPLIANCE.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const ask = (texto, padrao = '') => { const p = dsPrompt({ titulo: '🛡️ Compliance', texto: String(texto), rotulo: 'Resposta', obrigatorio: false }); const d = [...document.querySelectorAll('body > dialog.dlg')].pop(); d?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); const v = d?.querySelector('[data-v]'); if (v && padrao != null && padrao !== '') v.value = padrao; return p; };
  const sure = (texto, perigo = false) => { const p = dsConfirm({ titulo: '🛡️ Compliance', texto: String(texto), perigo }); [...document.querySelectorAll('body > dialog.dlg')].pop()?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); return p; };
  const cx = { meta: null, risk: null, riskFilter: { status: 'ativos' }, inc: null };
  const el = (id) => $(`#${id}`);
  const fail = (err) => dsToast(err.message, 'danger');
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const users = (cur, empty = '— ninguém —') => `<option value="">${esc(empty)}</option>${cx.meta.users.map((u) => `<option value="${u.id}"${Number(cur) === u.id ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}`;
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const dt = (ts) => (ts ? new Date((typeof ts === 'number' ? ts : Number(ts)) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const anyDate = (v) => (v == null ? '—' : typeof v === 'number' ? dt(v).slice(0, 10) : brDate(v));
  const LV_COLOR = { baixo: '#2e7d32', medio: '#b8860b', alto: '#e65100', critico: '#b42318' };
  const LV_BG = { baixo: '#e8f5e9', medio: '#fff8e1', alto: '#fff0e0', critico: '#fdecea' };
  const lvTag = (lv, label) => (lv ? `<span class="ds-badge ${({ baixo: 'ok', medio: 'warn', alto: 'p-orange', critico: 'danger' })[lv] || 'muted'}">${esc(label)}</span>` : `<span class="fr-al fr-al-info">${esc(label || 'Sem avaliação')}</span>`);
  const scaleOpts = (cur) => `<option value="">—</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}"${Number(cur) === n ? ' selected' : ''}>${n}</option>`).join('')}`;
  const act = async (fn, msg, after) => { try { const r = await fn(); if (msg) toast(msg); refreshBadge(); if (after) await after(r); } catch (err) { fail(err); } };

  function pane(id) {
    $$('#cmpTabs button').forEach((b) => b.classList.toggle('active', b.dataset.cmppane === id));
    $$('#cmpDlg .cmp-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#cmpDlg').scrollTop = 0;
  }
  async function open(tab) {
    try { cx.meta = await api('/api/compliance/meta'); } catch (err) { return dsToast(err.message, 'danger'); }
    if (!$('#cmpDlg').open) $('#cmpDlg').showModal();
    go(tab || 'cmpRiscos');
  }
  function go(tab) { pane(tab); ({ cmpRiscos: renderRisks, cmpRet: renderRetention, cmpInc: renderIncidents, cmpSeg: renderTeam })[tab]?.(); }

  // ======================================================== RISCOS
  function heatmapHtml(h) {
    // linhas: probabilidade 5 (alto) → 1; colunas: impacto 1 → 5
    let cells = '';
    for (let p = 5; p >= 1; p--) {
      cells += `<div class="cmp-hm-ax">${p}</div>`;
      for (let i = 1; i <= 5; i++) {
        const n = h.cells[p - 1][i - 1]; const lv = h.levels[p - 1][i - 1];
        cells += `<button type="button" class="cmp-hm-cell" data-hm="${p},${i}" title="Probabilidade ${p} × impacto ${i} = ${p * i} (${esc(cx.meta.levels[lv])}): ${n} risco(s)" style="background:color-mix(in srgb, ${LV_COLOR[lv]} 14%, var(--panel));border:1px solid color-mix(in srgb, ${LV_COLOR[lv]} 45%, transparent);color:${LV_COLOR[lv]};${n ? 'font-weight:700' : 'opacity:.75'}">${n || ''}</button>`;
      }
    }
    cells += `<div></div>${[1, 2, 3, 4, 5].map((i) => `<div class="cmp-hm-ax">${i}</div>`).join('')}`;
    return `<div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap">
      <div><div style="display:grid;grid-template-columns:28px repeat(5,44px);gap:3px;align-items:center">${cells}</div>
      <small class="muted">↑ probabilidade · impacto →</small></div>
      <div class="muted small-note" style="max-width:340px">Pontuação = probabilidade (1–5) × impacto (1–5).<br>${Object.entries(cx.meta.levels).map(([k, v]) => `${lvTag(k, v)} ${{ baixo: '1–4', medio: '5–9', alto: '10–19', critico: '20–25' }[k]}`).join(' ')}<br>Clique num quadrado para ver os riscos dele. Só riscos ativos (sem sugestões, encerrados e descartados).</div></div>
      <style>.cmp-hm-cell{height:36px;border-radius:6px;cursor:pointer;font-size:15px}.cmp-hm-ax{text-align:center;font-size:12px;color:var(--muted)}</style>`;
  }
  async function renderRisks() {
    const m = cx.meta; cx.risk = null;
    let h = { cells: Array.from({ length: 5 }, () => Array(5).fill(0)), levels: [] };
    try { h = await api('/api/compliance/riscos/mapa'); } catch (err) { el('cmpRiscos').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const f = cx.riskFilter;
    el('cmpRiscos').innerHTML = `${heatmapHtml(h)}
      <div class="rep-filters ds-toolbar" style="margin-top:10px">
        <label>Mostrar <select id="cmpRfS">${opt({ ativos: 'Ativos', sugestoes: 'Sugestões (rascunhos)', todos: 'Todos', encerrado: 'Encerrados', descartado: 'Descartados' }, f.status)}</select></label>
        <label>Categoria <select id="cmpRfC">${opt(m.categories, f.category, 'Todas')}</select></label>
        <label>Nível <select id="cmpRfL">${opt(m.levels, f.level, 'Todos')}</select></label>
        ${f.p ? `<span class="fr-al fr-al-info">P${f.p} × I${f.i} <button type="button" class="link" data-cmp="limpa-hm">✕</button></span>` : ''}
        ${m.can_manage ? '<button type="button" class="btn primary" data-cmp="novo-risco">➕ Novo risco</button> <button type="button" class="btn" data-cmp="sugestoes" title="Cria rascunhos genéricos (sem dados da empresa) para você avaliar, ajustar e aceitar ou descartar">💡 Carregar sugestões de riscos comuns de locadora</button>' : ''}
      </div><div id="cmpRiskForm"></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="cmpRTable"><tr><td class="muted">Carregando…</td></tr></table></div>
      <p class="muted small-note">Nada é apagado: risco que não vale mais é encerrado ou descartado e fica no histórico. Revisão vencida aparece em destaque e no Painel.</p>`;
    $('#cmpRfS').onchange = () => { f.status = $('#cmpRfS').value; loadRisks(); };
    $('#cmpRfC').onchange = () => { f.category = $('#cmpRfC').value; loadRisks(); };
    $('#cmpRfL').onchange = () => { f.level = $('#cmpRfL').value; loadRisks(); };
    loadRisks();
  }
  async function loadRisks() {
    try {
      const { list } = await api(`/api/compliance/riscos?${qs(cx.riskFilter)}`);
      $('#cmpRTable').innerHTML = list.length ? `<tr><th>Risco</th><th>Categoria</th><th>P × I</th><th>Nível</th><th>Responsável</th><th>Próxima revisão</th><th>Tarefa</th><th>Situação</th></tr>${list.map((r) => `
        <tr class="fr-row" data-cmp-risk="${r.id}"><td><b>${esc(r.code)}</b> ${esc(r.title)}${r.suggestion ? ' <span class="fr-al fr-al-soon">💡 sugestão</span>' : ''}</td><td><small>${esc(r.category_label)}</small></td>
        <td>${r.probability ? `${r.probability} × ${r.impact} = <b>${r.score}</b>` : '—'}</td><td>${lvTag(r.level, r.level_label)}</td><td><small>${esc(r.owner_name || '—')}</small></td>
        <td>${r.review_overdue ? `<span class="fr-al fr-al-late">⚠️ vencida ${brDate(r.next_review)}</span>` : `<small>${brDate(r.next_review)}</small>`}</td>
        <td><small>${r.task ? `📋 ${esc({ aberta: 'A fazer', andamento: 'Em andamento', aguardando: 'Aguardando', concluida: 'Concluída', cancelada: 'Cancelada' }[r.task.status] || r.task.status)}` : '—'}</small></td>
        <td><small>${esc(r.status_label)}</small></td></tr>`).join('')}`
        : `<tr><td class="muted">Nenhum risco ${cx.riskFilter.status === 'sugestoes' ? 'sugerido' : 'cadastrado'} com esses filtros.${cx.meta.can_manage && cx.riskFilter.status === 'ativos' ? ' Cadastre em ➕ Novo risco ou carregue as sugestões para avaliar.' : ''}</td></tr>`;
    } catch (err) { $('#cmpRTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  function riskForm(r) {
    const m = cx.meta; const edit = !!r;
    el('cmpRiskForm').innerHTML = `<form class="pt-new" id="cmpRiskF" data-id="${r?.id || ''}" novalidate><h3 style="margin:4px 0">${edit ? `✏️ ${esc(r.code)}` : '➕ Novo risco'}${r?.suggestion ? ' <span class="fr-al fr-al-soon">💡 sugestão — avalie antes de aceitar</span>' : ''}</h3>
      <div class="rep-filters ds-toolbar">
        <label style="flex:1 1 320px">Título * <input name="title" maxlength="200" required value="${esc(r?.title || '')}" style="width:100%" /></label>
        <label>Categoria * <select name="category">${opt(m.categories, r?.category, 'Escolha')}</select></label>
        <label title="1 = raro · 5 = quase certo">Probabilidade * <select name="probability">${scaleOpts(r?.probability)}</select></label>
        <label title="1 = insignificante · 5 = gravíssimo">Impacto * <select name="impact">${scaleOpts(r?.impact)}</select></label>
        <span id="cmpLvPrev"></span>
      </div>
      <label>Descrição <textarea name="description" rows="2" style="width:100%">${esc(r?.description || '')}</textarea></label>
      <label>Controles existentes e ações de mitigação <textarea name="controls" rows="2" style="width:100%">${esc(r?.controls || '')}</textarea></label>
      <div class="rep-filters ds-toolbar">
        <label>Responsável <select name="owner_id">${users(r?.owner_id)}</select></label>
        ${edit && !r.suggestion ? `<label>Situação <select name="status">${opt(Object.fromEntries(Object.entries(m.statuses).filter(([k]) => k !== 'sugestao')), r.status)}</select></label>` : ''}
        ${r?.suggestion ? `<label>Ao aceitar, situação <select name="status">${opt(Object.fromEntries(Object.entries(m.statuses).filter(([k]) => !['sugestao', 'encerrado', 'descartado'].includes(k))), 'aberto')}</select></label>` : ''}
        <label>Revisar a cada (meses) <input name="review_months" type="number" min="1" max="36" value="${r?.review_months || ''}" style="width:80px" /></label>
        <label>Próxima revisão <input name="next_review" type="date" value="${r?.next_review || ''}" /></label>
        ${!edit ? '<label><input type="checkbox" name="criar_tarefa" value="1" /> criar tarefa de mitigação para o responsável</label>' : ''}
      </div>
      ${edit ? '<label>Nota da alteração (vai para o histórico) <input name="note" maxlength="500" style="width:100%" /></label>' : ''}
      <p class="row"><button class="btn primary">${r?.suggestion ? '✅ Aceitar sugestão (entra na matriz)' : '💾 Salvar'}</button>${r?.suggestion ? ' <button type="button" class="btn" data-cmp="salvar-rascunho">💾 Salvar rascunho</button>' : ''} <button type="button" class="btn" data-cmp="fecha-form">Cancelar</button></p></form>`;
    const prev = () => { const f = $('#cmpRiskF'); const p = Number(f.probability.value); const i = Number(f.impact.value); const s = p * i; $('#cmpLvPrev').innerHTML = p && i ? `= <b>${s}</b> ${lvTag(s >= 20 ? 'critico' : s >= 10 ? 'alto' : s >= 5 ? 'medio' : 'baixo', m.levels[s >= 20 ? 'critico' : s >= 10 ? 'alto' : s >= 5 ? 'medio' : 'baixo'])}` : ''; };
    $('#cmpRiskF').addEventListener('change', prev); prev();
    $('#cmpRiskF').scrollIntoView({ block: 'nearest' });
  }
  async function openRisk(id) {
    try { cx.risk = await api(`/api/compliance/riscos/${id}`); } catch (err) { return fail(err); }
    const r = cx.risk; const m = cx.meta;
    const active = ['aberto', 'em_tratamento', 'mitigado', 'aceito'].includes(r.status);
    el('cmpRiscos').innerHTML = `<p><button type="button" class="link" data-cmp="riscos">← Voltar à matriz</button></p>
      <h3 style="margin:4px 0">${esc(r.code)} · ${esc(r.title)} ${lvTag(r.level, r.level_label)} ${r.suggestion ? '<span class="fr-al fr-al-soon">💡 sugestão (rascunho)</span>' : ''}</h3>
      <div class="rep-filters ds-toolbar"><div><small class="muted">Categoria</small><br>${esc(r.category_label)}</div><div><small class="muted">Probabilidade × impacto</small><br>${r.probability ? `${r.probability} × ${r.impact} = <b>${r.score}</b>` : '—'}</div>
        <div><small class="muted">Responsável</small><br>${esc(r.owner_name || '—')}</div><div><small class="muted">Situação</small><br>${esc(r.status_label)}</div>
        <div><small class="muted">Próxima revisão</small><br>${r.review_overdue ? `<span class="fr-al fr-al-late">⚠️ vencida ${brDate(r.next_review)}</span>` : brDate(r.next_review)}${r.review_months ? ` <small class="muted">(a cada ${r.review_months} mês(es))</small>` : ''}</div>
        <div><small class="muted">Última revisão</small><br>${r.last_reviewed_at ? dt(r.last_reviewed_at) : '—'}</div>
        <div><small class="muted">Tarefa</small><br>${r.task ? `📋 #${r.task.id} ${esc(r.task.title)} <small class="muted">(${esc(r.task.status)})</small>` : '—'}</div></div>
      ${r.description ? `<p style="white-space:pre-wrap">${esc(r.description)}</p>` : ''}
      ${r.controls ? `<p><b>Controles / mitigação:</b><br><span style="white-space:pre-wrap">${esc(r.controls)}</span></p>` : ''}
      ${m.can_manage ? `<p class="row"><button type="button" class="btn primary" data-cmp="editar-risco">${r.suggestion ? '✅ Avaliar e aceitar' : '✏️ Editar'}</button>
        ${active ? '<button type="button" class="btn" data-cmp="revisar-risco">🔁 Registrar revisão</button>' : ''}
        ${active && !(r.task && !['concluida', 'cancelada'].includes(r.task.status)) ? '<button type="button" class="btn" data-cmp="tarefa-risco">📋 Criar tarefa de mitigação</button>' : ''}
        ${r.status !== 'descartado' ? '<button type="button" class="btn" data-cmp="descartar-risco">🗑️ Descartar</button>' : ''}</p>` : ''}
      <div id="cmpRiskForm"></div>
      <h4>Histórico</h4><ul class="small-note">${r.history.map((x) => `<li>${dt(x.at)} · <b>${esc(x.user_name || 'sistema')}</b> · ${esc(x.action.replace(/_/g, ' '))}${x.detail ? ` <small class="muted">${esc(Object.entries(x.detail).map(([k, v]) => `${k}: ${v && typeof v === 'object' ? `${v.de ?? '—'} → ${v.para ?? '—'}` : v}`).join(' · '))}</small>` : ''}${x.note ? ` — ${esc(x.note)}` : ''}</li>`).join('') || '<li class="muted">—</li>'}</ul>`;
  }
  function reviewForm() {
    const r = cx.risk;
    el('cmpRiskForm').innerHTML = `<form class="pt-new" id="cmpRevF" novalidate><b>🔁 Revisão de ${esc(r.code)}</b>
      <div class="rep-filters ds-toolbar"><label>Probabilidade <select name="probability">${scaleOpts(r.probability)}</select></label><label>Impacto <select name="impact">${scaleOpts(r.impact)}</select></label>
      <label>Próxima revisão <input type="date" name="next_review" /> <small class="muted">${r.review_months ? `(vazio = daqui a ${r.review_months} mês(es))` : ''}</small></label></div>
      <label>O que foi conferido <input name="note" maxlength="1000" style="width:100%" /></label>
      <p class="row"><button class="btn primary">Registrar revisão</button> <button type="button" class="btn" data-cmp="fecha-form">Cancelar</button></p></form>`;
  }
  function taskForm() {
    const r = cx.risk;
    el('cmpRiskForm').innerHTML = `<form class="pt-new" id="cmpTaskF" novalidate><b>📋 Tarefa de mitigação</b> <small class="muted">(aparece em 📋 Tarefas para o responsável)</small>
      <div class="rep-filters ds-toolbar"><label style="flex:1 1 300px">Título <input name="task_title" maxlength="200" style="width:100%" placeholder="Mitigar risco ${esc(r.code)}: ${esc(r.title)}" /></label>
      <label>Responsável <select name="task_assignee_id">${users(r.owner_id, 'o responsável do risco / eu')}</select></label><label>Prazo <input type="date" name="task_due" /></label></div>
      <p class="row"><button class="btn primary">Criar tarefa</button> <button type="button" class="btn" data-cmp="fecha-form">Cancelar</button></p></form>`;
  }

  // ======================================================== RETENÇÃO
  async function renderRetention() {
    const m = cx.meta;
    let d;
    try { d = await api('/api/compliance/retencao'); } catch (err) { el('cmpRet').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    el('cmpRet').innerHTML = `<div class="pt-new" style="border-left:4px solid #b8860b"><b>⚖️ Prazos a confirmar com o contador e o jurídico (pendência P-17).</b>
      <br><small>Os prazos começam vazios de propósito. O sistema <b>só relata</b> o que passou do prazo para uma pessoa decidir caso a caso: nada é apagado, anonimizado ou arquivado automaticamente por estas políticas.
      ${d.lgpd_auto_on ? `<br>⚠️ A anonimização automática antiga de clientes (Ajustes › LGPD) está <b>ligada</b> (${d.lgpd_auto_months} meses) e continua funcionando como antes, separada destas políticas.` : '<br>A anonimização automática antiga de clientes (Ajustes › LGPD) está desligada.'}</small></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Categoria de dado</th><th>Prazo</th><th>Base legal</th><th>Ao vencer</th><th>Confirmado por</th><th></th></tr>
      ${d.list.map((p) => `<tr><td><b>${esc(p.label)}</b><br><small class="muted">conta: ${esc(p.basis)}</small>${p.reference ? `<br><small style="color:#9a5b00">📎 ${esc(p.reference)}</small>` : ''}</td>
        <td>${m.can_manage ? `<input data-ret-y="${p.category}" type="number" min="0" max="100" value="${p.years_part ?? ''}" style="width:60px" placeholder="anos" /> a <input data-ret-m="${p.category}" type="number" min="0" max="11" value="${p.months_part ?? ''}" style="width:55px" placeholder="meses" /> m` : (p.months ? `${p.years_part} ano(s) ${p.months_part ? `e ${p.months_part} mês(es)` : ''}` : '<span class="muted">não definido</span>')}</td>
        <td>${m.can_manage ? `<textarea data-ret-b="${p.category}" rows="2" style="width:220px" placeholder="ex.: confirmado com o contador em …">${esc(p.legal_basis || '')}</textarea>` : esc(p.legal_basis || '—')}</td>
        <td>${m.can_manage ? `<select data-ret-a="${p.category}">${opt(m.retention_actions, p.action)}</select>` : esc(p.action_label)}</td>
        <td>${m.can_manage ? `<input data-ret-c="${p.category}" maxlength="120" value="${esc(p.confirmed_by_name || '')}" placeholder="nome do contador/advogado" style="width:150px" />` : esc(p.confirmed_by_name || '—')}${p.updated_at ? `<br><small class="muted">salvo por ${esc(p.updated_by_name || '?')} em ${dt(p.updated_at)}</small>` : ''}</td>
        <td>${m.can_manage ? `<button type="button" class="btn small" data-ret-save="${p.category}">💾 Salvar</button>` : ''}</td></tr>`).join('')}</table></div>
      <p class="row"><button type="button" class="btn primary" data-cmp="relatorio">📋 Ver o que passou do prazo (relatório)</button></p>
      <div id="cmpRetRep"></div>`;
  }
  async function retentionReport() {
    let r;
    try { r = await api('/api/compliance/retencao/relatorio'); } catch (err) { return fail(err); }
    const isAdmin = cx.meta.is_admin;
    el('cmpRetRep').innerHTML = `<div class="pt-new"><b>📋 Relatório de retenção</b> <small class="muted">gerado em ${dt(r.generated_at)}</small><p class="muted small-note">${esc(r.note)}</p>
      ${r.list.map((p) => `<details ${p.total ? 'open' : ''} style="margin:6px 0"><summary><b>${esc(p.label)}</b> — ${p.months ? `prazo ${p.years_part} ano(s)${p.months_part ? ` e ${p.months_part} mês(es)` : ''}, corte em ${brDate(p.cutoff)}: <b>${p.total}</b> registro(s) além do prazo · ação prevista: ${esc(p.action_label)}` : '<span class="muted">prazo não definido (não calculado)</span>'}</summary>
        ${p.sources.map((s) => `<div style="margin:4px 0 4px 14px"><b>${esc(s.label)}:</b> ${s.count}${s.items.length ? `<ul class="small-note">${s.items.map((it) => `<li>${esc(it.ref)} ${it.label ? `· ${esc(it.label)}` : ''} · ${anyDate(it.date)}${it.kind === 'cliente' && isAdmin ? ` <button type="button" class="btn small" data-anon="${it.id}" data-anon-name="${esc(it.label)}">Anonimizar…</button>` : ''}</li>`).join('')}${s.count > s.items.length ? `<li class="muted">… e mais ${s.count - s.items.length}</li>` : ''}</ul>` : ''}</div>`).join('')}</details>`).join('')}
      <p class="muted small-note">Para agir, use a ação de cada registro no módulo de origem (por exemplo, em 📇 Clientes › Anonimizar, uma pessoa por vez, com confirmação). ${isAdmin ? 'O botão "Anonimizar…" acima chama a mesma ação do CRM, um cliente por vez, com confirmação e motivo.' : ''}</p></div>`;
  }

  // ======================================================== INCIDENTES
  async function renderIncidents(status = 'abertos') {
    const m = cx.meta;
    el('cmpInc').innerHTML = `<div class="rep-filters ds-toolbar"><label>Mostrar <select id="cmpIncS">${opt({ abertos: 'Abertos e em apuração', encerrado: 'Encerrados', todos: 'Todos' }, status)}</select></label>
      ${m.can_manage ? '<button type="button" class="btn primary" data-cmp="novo-inc">➕ Registrar incidente</button>' : ''}</div><div id="cmpIncForm"></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="cmpIncT"><tr><td class="muted">Carregando…</td></tr></table></div>
      <p class="muted small-note">Registro interno de incidentes de segurança e LGPD. <b>Nada é enviado</b>: a comunicação à ANPD e aos titulares é feita fora do sistema e aqui só se anota se foi feita e quando.</p>`;
    $('#cmpIncS').onchange = () => renderIncidents($('#cmpIncS').value);
    try {
      const { list } = await api(`/api/compliance/incidentes?${qs({ status: status === 'todos' ? 'todos' : status })}`);
      $('#cmpIncT').innerHTML = list.length ? `<tr><th>Incidente</th><th>Descoberto</th><th>Gravidade</th><th>Titulares</th><th>ANPD</th><th>Situação</th></tr>${list.map((i) => `
        <tr class="fr-row" data-cmp-inc="${i.id}"><td><b>${esc(i.code)}</b> ${esc(i.title)}</td><td>${brDate(i.detected_at)}</td><td>${esc(i.severity_label)}</td><td>${i.subjects_count ?? '—'}</td>
        <td>${esc(i.anpd_label)}${i.anpd_date ? ` (${brDate(i.anpd_date)})` : ''}</td><td>${esc(i.status_label)}</td></tr>`).join('')}` : '<tr><td class="muted">Nenhum incidente registrado.</td></tr>';
    } catch (err) { $('#cmpIncT').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  function incidentForm(i) {
    const m = cx.meta; const ro = !m.can_manage;
    el('cmpIncForm').innerHTML = `<form class="pt-new" id="cmpIncF" data-id="${i?.id || ''}" novalidate><h3 style="margin:4px 0">${i ? `${esc(i.code)} · ${esc(i.title)}` : '➕ Registrar incidente'}</h3>
      <fieldset ${ro ? 'disabled' : ''} style="border:0;padding:0;margin:0">
      <div class="rep-filters ds-toolbar"><label style="flex:1 1 300px">Título * <input name="title" maxlength="200" value="${esc(i?.title || '')}" style="width:100%" /></label>
        <label>Ocorreu em <input type="date" name="occurred_at" value="${i?.occurred_at || ''}" /></label><label>Descoberto em * <input type="date" name="detected_at" value="${i?.detected_at || cx.meta.today}" /></label>
        <label>Gravidade <select name="severity">${opt(m.severity, i?.severity || 'media')}</select></label><label>Responsável <select name="responsible_id">${users(i?.responsible_id)}</select></label></div>
      <label>O que aconteceu <textarea name="description" rows="2" style="width:100%">${esc(i?.description || '')}</textarea></label>
      <div class="rep-filters ds-toolbar"><label style="flex:1 1 260px">Dados afetados <textarea name="data_affected" rows="2" style="width:100%">${esc(i?.data_affected || '')}</textarea></label>
        <label style="flex:1 1 260px">Titulares afetados (quem) <textarea name="subjects" rows="2" style="width:100%">${esc(i?.subjects || '')}</textarea></label>
        <label>Quantos (estimado) <input type="number" min="0" name="subjects_count" value="${i?.subjects_count ?? ''}" style="width:90px" /></label></div>
      <label>Medidas tomadas <textarea name="measures" rows="2" style="width:100%">${esc(i?.measures || '')}</textarea></label>
      <div class="rep-filters ds-toolbar"><label>Comunicado à ANPD? <select name="anpd">${opt(m.yes_no, i?.anpd || 'a_avaliar')}</select></label><label>Data <input type="date" name="anpd_date" value="${i?.anpd_date || ''}" /></label>
        <label>Protocolo <input name="anpd_protocol" maxlength="120" value="${esc(i?.anpd_protocol || '')}" /></label>
        <label>Titulares comunicados? <select name="subjects_notified">${opt(m.yes_no, i?.subjects_notified || 'a_avaliar')}</select></label><label>Data <input type="date" name="subjects_notified_date" value="${i?.subjects_notified_date || ''}" /></label>
        ${i ? `<label>Situação <select name="status">${opt(m.incident_status, i.status)}</select></label>` : ''}</div>
      ${i ? '<label>Nota da alteração <input name="note" maxlength="500" style="width:100%" /></label>' : ''}
      </fieldset>
      <p class="row">${ro ? '' : '<button class="btn primary">💾 Salvar</button> '}<button type="button" class="btn" data-cmp="fecha-inc">Fechar</button></p>
      <small class="muted">Só registro: o sistema não envia nada à ANPD nem aos titulares.</small>
      ${i ? `<h4>Histórico</h4><ul class="small-note">${i.history.map((x) => `<li>${dt(x.at)} · <b>${esc(x.user_name || '')}</b> · ${esc(x.action)}${x.detail ? ` <small class="muted">${esc(Object.keys(x.detail).join(', '))}</small>` : ''}${x.note ? ` — ${esc(x.note)}` : ''}</li>`).join('')}</ul>` : ''}</form>`;
    $('#cmpIncF').scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== SEGURANÇA DA EQUIPE
  async function renderTeam() {
    let d;
    try { d = await api('/api/compliance/equipe'); } catch (err) { el('cmpSeg').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    el('cmpSeg').innerHTML = `<p><b>${d.counts.com_2fa} de ${d.counts.total}</b> pessoa(s) com verificação em duas etapas ligada (${d.counts.pct}%).${d.counts.admins_sem_2fa ? ` <span class="fr-al fr-al-soon">${d.counts.admins_sem_2fa} administrador(es) sem 2FA</span>` : ''}</p>
      <p class="muted small-note">Cada pessoa liga para si em <b>seu nome (canto de cima) › 🔐 Segurança</b> — o recomendado é <b>📱 receber o código pelo WhatsApp</b>. Para isso, cadastre o celular de cada pessoa em <b>Ajustes › Usuários</b> (coluna WhatsApp). A regra da empresa abaixo diz de quem é obrigatória.</p>
      ${d.is_admin ? `<div class="pt-new"><b>Regra da empresa</b> <select id="cmpPol">${opt(d.policies, d.policy)}</select> <button type="button" class="btn small" data-cmp="salvar-regra">Salvar</button>
        <br><small class="muted">Quando ligada, quem ainda não tem a verificação é <b>convidado</b> a configurar ao entrar (pode adiar). Ninguém fica trancado do lado de fora.</small></div>` : ''}
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Pessoa</th><th>Usuário</th><th>Perfil</th><th>2 etapas</th><th>Desde</th><th>Códigos de recuperação</th><th></th></tr>
      ${d.list.map((u) => `<tr><td>${esc(u.name)}</td><td><small>${esc(u.username)}</small></td><td><small>${u.role === 'admin' ? 'Administrador' : 'Operador'}</small></td>
        <td>${u.enabled ? `<span class="fr-al" style="background:#e8f5e9;color:#2e7d32">✅ ligada</span> <small>${u.method === 'whatsapp' ? '📱 WhatsApp' : '📲 aplicativo'}</small>` : '<span class="fr-al fr-al-info">desligada</span>'}${u.locked ? ' <span class="fr-al fr-al-late">bloqueada por tentativas</span>' : ''}</td>
        <td><small>${u.enabled_at ? dt(u.enabled_at) : '—'}</small></td><td><small>${u.enabled ? `${u.recovery_left} de 10` : '—'}</small></td>
        <td>${d.is_admin && (u.enabled || u.locked) && u.id !== state.me.id ? `<button type="button" class="btn small" data-reset="${u.id}" data-reset-name="${esc(u.name)}">Zerar 2FA…</button>` : ''}</td></tr>`).join('')}</table></div>
      <div id="cmpResetForm"></div>`;
  }
  function resetForm(id, name) {
    el('cmpResetForm').innerHTML = `<form class="pt-new" id="cmpResetF" data-id="${id}" novalidate><b>Zerar a verificação em duas etapas de ${esc(name)}</b>
      <p class="small-note">Use quando a pessoa perdeu ou trocou o celular e não tem os códigos de recuperação. Ela passa a entrar só com a senha e deve ligar de novo em 🔐 Segurança. Fica registrado na auditoria.</p>
      <div class="rep-filters ds-toolbar"><label>Sua senha (administrador) * <input type="password" name="password" autocomplete="current-password" /></label>
      <label style="flex:1 1 240px">Motivo <input name="reason" maxlength="200" placeholder="ex.: perdeu o celular" style="width:100%" /></label></div>
      <label><input type="checkbox" name="confirm" value="1" /> Confirmo que conferi a identidade de ${esc(name)} e quero zerar a verificação dela.</label>
      <p class="row"><button class="btn primary">Zerar</button> <button type="button" class="btn" data-cmp="fecha-reset">Cancelar</button></p></form>`;
  }

  // ======================================================== EVENTOS DO DIÁLOGO
  $('#cmpDlg').addEventListener('click', async (ev) => {
    const t = ev.target;
    const hm = t.closest('[data-hm]'); if (hm) { const [p, i] = hm.dataset.hm.split(','); Object.assign(cx.riskFilter, { p, i, status: 'ativos' }); return loadRisks(); }
    const rr = t.closest('[data-cmp-risk]'); if (rr) return openRisk(rr.dataset.cmpRisk);
    const ir = t.closest('[data-cmp-inc]'); if (ir) return api(`/api/compliance/incidentes/${ir.dataset.cmpInc}`).then(incidentForm).catch(fail);
    const sv = t.closest('[data-ret-save]');
    if (sv) {
      const c = sv.dataset.retSave;
      const body = { anos: $(`[data-ret-y="${c}"]`).value, meses: $(`[data-ret-m="${c}"]`).value, legal_basis: $(`[data-ret-b="${c}"]`).value, action: $(`[data-ret-a="${c}"]`).value, confirmed_by_name: $(`[data-ret-c="${c}"]`).value };
      return act(() => api(`/api/compliance/retencao/${c}`, { method: 'PUT', body }), 'Política salva', renderRetention);
    }
    const an = t.closest('[data-anon]');
    if (an) {
      if (!await sure(`ANONIMIZAR o cliente "${an.dataset.anonName}"?\n\nOs dados pessoais são apagados do cadastro (nome, documento, contatos) e os registros financeiros/contratuais ficam anonimizados. Não dá para desfazer.`)) return;
      const reason = await ask('Motivo (fica na auditoria):', 'Prazo de retenção vencido'); if (!reason) return;
      return act(() => api(`/api/crm/customers/${an.dataset.anon}/anonymize`, { method: 'POST', body: { reason } }), 'Cliente anonimizado', retentionReport);
    }
    const rs = t.closest('[data-reset]'); if (rs) return resetForm(rs.dataset.reset, rs.dataset.resetName);
    const b = t.closest('[data-cmp]'); if (!b) return;
    const a = b.dataset.cmp; const r = cx.risk;
    if (a === 'riscos') return renderRisks();
    if (a === 'limpa-hm') { delete cx.riskFilter.p; delete cx.riskFilter.i; return renderRisks(); }
    if (a === 'novo-risco') return riskForm(null);
    if (a === 'fecha-form') { el('cmpRiskForm').innerHTML = ''; return; }
    if (a === 'sugestoes') {
      if (!await sure('Carregar sugestões GENÉRICAS de riscos comuns de locadora?\n\nElas entram como RASCUNHO (💡 sugestão), sem probabilidade nem impacto, e só passam a contar na matriz depois que alguém avaliar e aceitar. Dá para descartar as que não se aplicam.')) return;
      return act(() => api('/api/compliance/riscos/sugestoes', { method: 'POST', body: {} }), null, (x) => { toast(`${x.created} sugestão(ões) criada(s) como rascunho`); cx.riskFilter = { status: 'sugestoes' }; renderRisks(); });
    }
    if (a === 'editar-risco') return riskForm(r);
    if (a === 'revisar-risco') return reviewForm();
    if (a === 'tarefa-risco') return taskForm();
    if (a === 'salvar-rascunho') { const f = $('#cmpRiskF'); const body = Object.fromEntries(new FormData(f)); delete body.status; for (const k of ['probability', 'impact']) if (!body[k]) delete body[k]; return act(() => api(`/api/compliance/riscos/${f.dataset.id}`, { method: 'PUT', body }), 'Rascunho salvo', (x) => openRisk(x.id)); }
    if (a === 'descartar-risco') { const reason = await ask('Descartar este risco? Ele fica guardado no histórico. Motivo:'); if (reason == null) return; return act(() => api(`/api/compliance/riscos/${r.id}/descartar`, { method: 'POST', body: { reason } }), 'Risco descartado', (x) => openRisk(x.id)); }
    if (a === 'relatorio') return retentionReport();
    if (a === 'novo-inc') return incidentForm(null);
    if (a === 'fecha-inc') { el('cmpIncForm').innerHTML = ''; return; }
    if (a === 'fecha-reset') { el('cmpResetForm').innerHTML = ''; return; }
    if (a === 'salvar-regra') return act(() => api('/api/compliance/equipe/regra-2fa', { method: 'PUT', body: { policy: $('#cmpPol').value } }), 'Regra salva', renderTeam);
  });
  $('#cmpDlg').addEventListener('submit', (ev) => {
    const f = ev.target; ev.preventDefault();
    const body = Object.fromEntries(new FormData(f));
    if (f.id === 'cmpRiskF') {
      const id = f.dataset.id;
      return act(() => (id ? api(`/api/compliance/riscos/${id}`, { method: 'PUT', body }) : api('/api/compliance/riscos', { method: 'POST', body })), 'Risco salvo', (x) => openRisk(x.id));
    }
    if (f.id === 'cmpRevF') return act(() => api(`/api/compliance/riscos/${cx.risk.id}/revisar`, { method: 'POST', body }), 'Revisão registrada', (x) => openRisk(x.id));
    if (f.id === 'cmpTaskF') return act(() => api(`/api/compliance/riscos/${cx.risk.id}/tarefa`, { method: 'POST', body }), 'Tarefa criada', (x) => openRisk(x.id));
    if (f.id === 'cmpIncF') {
      const id = f.dataset.id;
      return act(() => (id ? api(`/api/compliance/incidentes/${id}`, { method: 'PUT', body }) : api('/api/compliance/incidentes', { method: 'POST', body })), 'Incidente salvo', (x) => { renderIncidents(); setTimeout(() => incidentForm(x), 50); });
    }
    if (f.id === 'cmpResetF') {
      if (!body.confirm) return dsToast('Marque a confirmação.', 'warn');
      return act(() => api(`/api/compliance/equipe/${f.dataset.id}/zerar-2fa`, { method: 'POST', body: { password: body.password, reason: body.reason, confirm: true } }), 'Verificação em duas etapas zerada', renderTeam);
    }
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      await api('/api/compliance/meta');
      $('#btnCmp').classList.remove('hidden');
      const s = await api('/api/compliance/resumo');
      const n = (s.revisoes_vencidas || 0) + (s.incidentes_abertos || 0);
      const c = $('#cmpBadge'); c.textContent = n; c.classList.toggle('hidden', !n);
    } catch { $('#btnCmp').classList.add('hidden'); } // sem permissão: esconde o botão
  }
  $('#btnCmp').onclick = () => open();
  $('#cmpTabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-cmppane]'); if (b) go(b.dataset.cmppane); });

  // ======================================================== 🔐 SEGURANÇA DO PRÓPRIO PERFIL (2FA)
  const seg = { setup: null };
  const codesBox = (codes) => `<div class="pt-new"><b>🔑 Códigos de recuperação</b> — guarde num lugar seguro (fora do celular). Cada um vale <b>uma vez</b> e serve para entrar se você perder o celular.
    <pre id="segCodes" style="font-size:15px;line-height:1.6;user-select:all">${codes.map(esc).join('\n')}</pre>
    <p class="row"><button type="button" class="btn small" data-seg="copiar">📋 Copiar</button> <button type="button" class="btn small" data-seg="baixar">⬇️ Baixar .txt</button></p>
    <small class="muted">Eles não aparecem de novo. Se perder, gere novos aqui (os antigos deixam de valer).</small></div>`;
  // Ligar por WhatsApp (recomendado): celular cadastrado pelo administrador (mascarado, não troca aqui) ou digitado.
  const waStartForm = (s, trocar) => `<form id="segWaStartF" class="grid" novalidate>
      ${s.registered_phone_masked ? `<p>O código vai para o seu celular cadastrado: <b>${esc(s.registered_phone_masked)}</b>.<br><small class="muted">Número errado? Peça ao administrador para corrigir em Ajustes › Usuários.</small></p>`
        : '<label>Seu celular (WhatsApp) com DDD <input name="phone" inputmode="tel" autocomplete="tel" placeholder="65 99999-1234" required /></label>'}
      <label>Sua senha <input type="password" name="password" autocomplete="current-password" required /></label>
      ${trocar ? '<label>Código atual do aplicativo (ou de recuperação) <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="14" required /></label>' : ''}
      <button class="btn primary">📱 Mandar código pelo WhatsApp</button></form>`;
  async function renderSeg(extra = '') {
    let s;
    try { s = await api('/api/compliance/2fa'); } catch (err) { $('#segBody').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    seg.status = s;
    const wa = s.method === 'whatsapp';
    $('#segBody').innerHTML = `${s.setup_required ? `<p class="pt-new" style="border-left:4px solid #b8860b">A empresa <b>exige</b> que ${s.policy === 'admins' ? 'os administradores liguem' : 'todos liguem'} a verificação em duas etapas. Leva 1 minuto.${s.adiar ? ` ${s.adiar.restantes ? `No login, ainda dá para adiar ${s.adiar.restantes} vez(es)${s.adiar.ate ? ` até ${new Date(s.adiar.ate * 1000).toLocaleDateString('pt-BR')}` : ''}; depois disso, só entra configurando.` : 'Os adiamentos acabaram: no próximo login, só entra configurando.'}` : ''}${s.emergencia ? ' <b>(exigência suspensa agora pela válvula de emergência do servidor)</b>' : ''}</p>` : ''}
      <p><b>Verificação em duas etapas:</b> ${s.enabled ? `<span class="fr-al" style="background:#e8f5e9;color:#2e7d32">✅ ligada</span> ${wa ? `📱 pelo WhatsApp${s.phone_masked ? ` (${esc(s.phone_masked)})` : ''}` : '📲 pelo aplicativo autenticador'} · desde ${dt(s.enabled_at)} · ${s.recovery_left} código(s) de recuperação sobrando` : '<span class="fr-al fr-al-info">desligada</span>'}</p>
      <p class="muted small-note">Com ela ligada, além da senha você digita um código de 6 dígitos que chega no seu WhatsApp na hora de entrar. ${s.policy === 'todos' || (s.policy === 'admins' && state.me?.role === 'admin') ? 'Obrigatória para você pela regra da empresa.' : 'Para você, é opcional.'}</p>
      ${extra}
      ${!s.enabled && !seg.setup && !seg.wa ? `<p><b>Como você quer receber o código?</b></p>
        <div class="pt-new"><b>📱 Receber código pelo WhatsApp (recomendado)</b>${s.wa_disponivel === false ? '<p class="muted">Indisponível até o servidor terminar a atualização.</p>' : waStartForm(s, false)}</div>
        <details style="margin-top:10px"><summary class="small-note">Prefiro usar um aplicativo autenticador (Google Authenticator, Microsoft Authenticator, Authy…)</summary>
        <form id="segStartF" class="grid" novalidate><label>Sua senha <input type="password" name="password" autocomplete="current-password" required /></label><button class="btn">Ligar com aplicativo autenticador</button></form></details>` : ''}
      ${seg.wa ? `<form id="segWaConfF" class="grid" novalidate>
        <p>📱 Mandamos um código de 6 dígitos pelo WhatsApp para <b>${esc(seg.wa.phone_masked)}</b>. Vale por 5 minutos.</p>
        <label>Digite o código que chegou <input name="code" id="segWaCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required /></label>
        <p class="row"><button class="btn primary">Confirmar e ligar</button> <button type="button" class="btn" data-seg="wa-reenviar">Reenviar código</button> <button type="button" class="btn" data-seg="cancelar">Cancelar</button></p>
        <small class="muted">Não chegou? Confira se o número está certo e espere 1 minuto para reenviar.</small></form>` : ''}
      ${!s.enabled && seg.setup ? `<form id="segConfF" class="grid" novalidate>
        <p><b>1.</b> No aplicativo autenticador, toque em "adicionar" e leia o QR code${seg.setup.qr ? '' : ' (não foi possível gerar a imagem)'} — ou digite a chave manualmente:</p>
        ${seg.setup.qr ? `<img src="${seg.setup.qr}" alt="QR code para o aplicativo autenticador" width="200" height="200" style="image-rendering:pixelated;background:#fff;padding:6px;border-radius:8px" />` : ''}
        <p>Chave: <code id="segSecret" style="font-size:15px;user-select:all">${esc(seg.setup.secret_grouped)}</code><br><small class="muted">Conta: ${esc(seg.setup.issuer)} (${esc(seg.setup.account)}) · tipo: baseado em tempo · 6 dígitos · 30 s</small></p>
        <details><summary class="small-note">Link otpauth:// (para aplicativos que aceitam colar)</summary><code style="word-break:break-all;font-size:12px">${esc(seg.setup.uri)}</code></details>
        <label><b>2.</b> Digite o código de 6 dígitos que apareceu <input name="code" id="segCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required /></label>
        <p class="row"><button class="btn primary">Confirmar e ligar</button> <button type="button" class="btn" data-seg="cancelar">Cancelar</button></p></form>` : ''}
      ${s.enabled && !wa && !seg.wa && s.wa_disponivel !== false ? `<details class="pt-new"><summary><b>📱 Trocar para código pelo WhatsApp (recomendado)</b></summary><p class="small-note">Mais simples: o código chega no WhatsApp, sem precisar abrir aplicativo.</p>${waStartForm(s, true)}</details>` : ''}
      ${s.enabled && !seg.wa ? `<form id="segOffF" class="grid" novalidate><b>Desligar ou gerar novos códigos de recuperação</b>
        <label>Sua senha <input type="password" name="password" autocomplete="current-password" /></label>
        <label>${wa ? 'Código que chegou no WhatsApp' : 'Código do aplicativo'} (ou de recuperação) <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="14" /></label>
        ${wa ? '<p class="row"><button type="button" class="btn small" data-seg="wa-enviar">📱 Mandar código pelo WhatsApp</button></p>' : ''}
        <p class="row"><button type="button" class="btn" data-seg="novos">🔑 Gerar novos códigos</button> <button type="button" class="btn" data-seg="desligar">Desligar</button></p>
        <small class="muted">${wa ? 'Trocou de número? Peça ao administrador para atualizar o seu celular em Ajustes › Usuários.' : 'Perdeu o celular? Entre com um código de recuperação e ligue de novo no celular novo.'} Sem os códigos, peça ao administrador para zerar a sua verificação.</small></form>` : ''}
      ${s.setup_required ? '<p class="row"><button type="button" class="btn" data-seg="depois">Agora não</button></p>' : ''}`;
  }
  async function openSeguranca() {
    seg.setup = null; seg.wa = null;
    if (!$('#segDlg').open) $('#segDlg').showModal();
    renderSeg();
  }
  const segAct = async (fn, after) => { try { const r = await fn(); if (after) await after(r); } catch (err) { dsToast(err.message, 'danger'); } };
  $('#segDlg').addEventListener('submit', (ev) => {
    const f = ev.target; ev.preventDefault();
    const body = Object.fromEntries(new FormData(f));
    if (f.id === 'segStartF') return segAct(() => api('/api/compliance/2fa/iniciar', { method: 'POST', body }), (r) => { seg.setup = r; renderSeg().then(() => $('#segCode')?.focus()); });
    if (f.id === 'segConfF') return segAct(() => api('/api/compliance/2fa/confirmar', { method: 'POST', body }), (r) => { seg.setup = null; toast('Verificação em duas etapas ligada'); refreshBadge(); renderSeg(codesBox(r.recovery_codes)); });
    if (f.id === 'segWaStartF') return segAct(() => api('/api/compliance/2fa/whatsapp/iniciar', { method: 'POST', body }), (r) => { seg.wa = r; renderSeg().then(() => $('#segWaCode')?.focus()); });
    if (f.id === 'segWaConfF') return segAct(() => api('/api/compliance/2fa/whatsapp/confirmar', { method: 'POST', body }), (r) => { seg.wa = null; toast('Verificação em duas etapas pelo WhatsApp ligada'); refreshBadge(); renderSeg(codesBox(r.recovery_codes)); });
  });
  $('#segDlg').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-seg]'); if (!b) return;
    const a = b.dataset.seg;
    if (a === 'cancelar') { seg.setup = null; seg.wa = null; return renderSeg(); }
    if (a === 'wa-reenviar') return segAct(() => api('/api/compliance/2fa/whatsapp/reenviar', { method: 'POST', body: {} }), (r) => { seg.wa = r; toast('Código reenviado pelo WhatsApp'); });
    if (a === 'wa-enviar') return segAct(() => api('/api/compliance/2fa/whatsapp/enviar-codigo', { method: 'POST', body: {} }), (r) => toast(`Código enviado pelo WhatsApp para ${r.phone_masked}`));
    if (a === 'depois') { sessionStorage.setItem('seg2faAdiado', '1'); return $('#segDlg').close(); }
    if (a === 'copiar') { navigator.clipboard?.writeText($('#segCodes').textContent).then(() => toast('Códigos copiados')).catch(() => {}); return; }
    if (a === 'baixar') {
      const blob = new Blob([`Códigos de recuperação — ZapDesk SAL (${state.me?.username || ''})\nCada código vale uma vez.\n\n${$('#segCodes').textContent}\n`], { type: 'text/plain' });
      const u = URL.createObjectURL(blob); const l = document.createElement('a'); l.href = u; l.download = 'zapdesk-codigos-de-recuperacao.txt'; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000);
      return;
    }
    const f = $('#segOffF'); if (!f) return;
    const body = Object.fromEntries(new FormData(f));
    if (a === 'novos') return segAct(() => api('/api/compliance/2fa/novos-codigos', { method: 'POST', body }), (r) => renderSeg(codesBox(r.recovery_codes)));
    if (a === 'desligar') {
      if (!await sure('Desligar a verificação em duas etapas? Você passa a entrar só com a senha.')) return;
      return segAct(() => api('/api/compliance/2fa/desligar', { method: 'POST', body }), () => { toast('Verificação em duas etapas desligada'); renderSeg(); });
    }
  });
  // Regra da empresa "exigir 2FA": a exigência de verdade acontece no LOGIN (login2faSetup, abaixo). Aqui, dentro do
  // sistema (sessão já aberta, p.ex. depois de um adiamento), só lembra uma vez por sessão do navegador.
  async function checkRequired() {
    try {
      if (!state.me || sessionStorage.getItem('seg2faAdiado')) return;
      const s = await api('/api/compliance/2fa');
      if (s.setup_required) openSeguranca();
    } catch { /* sem a tabela ainda: nada a fazer */ }
  }
  setTimeout(refreshBadge, 5500);
  setTimeout(checkRequired, 3000);
  setInterval(refreshBadge, 600000);
  window.openCompliance = open;
  window.openSeguranca = openSeguranca;

  // ======================================================== 2FA OBRIGATÓRIA NO LOGIN (migração 082)
  // Quem a regra alcança e ainda não tem 2FA: escolhe 📱 WhatsApp (recomendado: celular → código → confirmar) ou o
  // aplicativo (QR/segredo → código) → códigos de recuperação → entra.
  // Carência curta: "Adiar" (contado e auditado no servidor). Sem sessão até terminar ou adiar.
  window.login2faSetup = (creds, data) => {
    let box = document.getElementById('login2fa');
    if (!box) { box = document.createElement('div'); box.id = 'login2fa'; box.className = 'card'; box.style.width = 'min(460px, 92vw)'; box.style.gridTemplateColumns = 'minmax(0, 1fr)'; box.style.overflowWrap = 'anywhere'; $('#loginForm').after(box); }
    $('#loginForm').classList.add('hidden');
    box.classList.remove('hidden');
    const st = { setup: null, wa: null, adiar: data.adiar || null };
    const adiarTxt = () => (st.adiar?.restantes
      ? `<button type="button" class="btn" data-l2="adiar">Adiar desta vez</button> <small class="muted">restam ${st.adiar.restantes} adiamento(s)${st.adiar.ate ? ` até ${new Date(st.adiar.ate * 1000).toLocaleDateString('pt-BR')}` : ` (por até ${st.adiar.dias || 7} dias a partir do 1º)`}</small>`
      : '<small class="muted">Os adiamentos acabaram: para entrar, configure agora.</small>');
    const err = (m) => { const e = box.querySelector('.error'); if (e) e.textContent = m || ''; };
    const post = (extra) => api('/api/login', { method: 'POST', body: { ...creds, ...extra } });
    function render(html) { box.innerHTML = `<h2>🔐 Verificação em duas etapas</h2>${html}<p class="error"></p><p><button type="button" class="btn small" data-l2="voltar">← Voltar ao login</button></p>`; }
    function intro() {
      render(`<p>${esc(data.error || 'A empresa exige a verificação em duas etapas para a sua conta.')}</p>
        <p><b>Como você quer receber o código?</b></p>
        <p><button type="button" class="btn primary" data-l2="wa" style="width:100%">📱 Receber código pelo WhatsApp (recomendado)</button></p>
        <p><button type="button" class="btn" data-l2="iniciar" style="width:100%">Aplicativo autenticador (Google Authenticator, Authy…)</button></p>
        <p class="row" style="flex-wrap:wrap;gap:8px">${adiarTxt()}</p>`);
    }
    function waPhoneStep() {
      render(`<form id="l2WaF" class="grid" novalidate>
        <p>📱 Toda vez que entrar, você recebe um código de 6 dígitos no WhatsApp e digita aqui.</p>
        ${data.wa_phone_masked ? `<p>O código vai para o seu celular cadastrado: <b>${esc(data.wa_phone_masked)}</b>.<br><small class="muted">Número errado? Peça ao administrador para corrigir em Ajustes › Usuários.</small></p>`
          : '<label>Seu celular (WhatsApp) com DDD <input name="phone" id="l2Phone" inputmode="tel" autocomplete="tel" placeholder="65 99999-1234" required /></label>'}
        <p class="row"><button class="btn primary">Mandar código pelo WhatsApp</button> <button type="button" class="btn" data-l2="inicio">Voltar</button></p></form>`);
      $('#l2Phone')?.focus();
    }
    function waCodeStep() {
      render(`<form id="l2WaConfF" class="grid" novalidate>
        <p>📱 Mandamos um código de 6 dígitos pelo WhatsApp para <b>${esc(st.wa.phone_masked)}</b>. Vale por 5 minutos.</p>
        <label>Digite o código que chegou <input name="code" id="l2WaCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required /></label>
        <p class="row"><button class="btn primary">Confirmar e entrar</button> <button type="button" class="btn" data-l2="wa-reenviar">Reenviar código</button></p>
        <small class="muted">Não chegou? Espere 1 minuto e clique em Reenviar. Se o WhatsApp do ZapDesk estiver fora do ar, use o aplicativo autenticador ou adie.</small></form>`);
      $('#l2WaCode')?.focus();
    }
    function qrStep() {
      const s = st.setup;
      render(`<form id="l2ConfF" class="grid" novalidate>
        <p><b>1.</b> No aplicativo, toque em "adicionar" e leia o QR code${s.qr ? '' : ' (não foi possível gerar a imagem)'} — ou digite a chave:</p>
        ${s.qr ? `<img src="${s.qr}" alt="QR code para o aplicativo autenticador" width="200" height="200" style="image-rendering:pixelated;background:#fff;padding:6px;border-radius:8px" />` : ''}
        <p>Chave: <code style="font-size:15px;user-select:all">${esc(s.secret_grouped)}</code><br><small class="muted">Conta: ${esc(s.issuer)} (${esc(s.account)}) · baseado em tempo · 6 dígitos · 30 s</small></p>
        <label><b>2.</b> Digite o código de 6 dígitos que apareceu <input name="code" id="l2Code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required /></label>
        <p class="row"><button class="btn primary">Confirmar e entrar</button></p></form>`);
      $('#l2Code')?.focus();
    }
    function codesStep(codes) {
      render(`<p>✅ Verificação em duas etapas ligada.</p>
        <div class="pt-new"><b>🔑 Códigos de recuperação</b> — guarde num lugar seguro (fora do celular). Cada um vale <b>uma vez</b> e serve para entrar se você perder o celular. <b>Eles não aparecem de novo.</b>
        <pre id="l2Codes" style="font-size:15px;line-height:1.6;user-select:all">${codes.map(esc).join('\n')}</pre>
        <p class="row"><button type="button" class="btn small" data-l2="copiar">📋 Copiar</button> <button type="button" class="btn small" data-l2="baixar">⬇️ Baixar .txt</button></p></div>
        <p class="row"><button type="button" class="btn primary" data-l2="entrar">Já guardei — entrar</button></p>`);
    }
    box.onclick = async (ev) => {
      const b = ev.target.closest('[data-l2]'); if (!b) return;
      const a = b.dataset.l2;
      try {
        if (a === 'voltar') { box.classList.add('hidden'); $('#loginForm').classList.remove('hidden'); $('#loginError').textContent = ''; return; }
        if (a === 'inicio') return intro();
        if (a === 'wa') return waPhoneStep();
        if (a === 'wa-reenviar') { const r = await post({ setup: 'whatsapp_reenviar' }); st.wa = r.setup_wa; err('Código reenviado pelo WhatsApp.'); return; }
        if (a === 'iniciar') { const r = await post({ setup: 'iniciar' }); st.setup = r.setup; if (r.adiar) st.adiar = r.adiar; return qrStep(); }
        if (a === 'adiar') {
          if (!await sure('Adiar a configuração desta vez? O adiamento fica registrado e é limitado.')) return;
          await post({ adiar: true }); location.reload(); return;
        }
        if (a === 'copiar') { navigator.clipboard?.writeText($('#l2Codes').textContent).catch(() => {}); return; }
        if (a === 'baixar') {
          const blob = new Blob([`Códigos de recuperação — ZapDesk SAL (${creds.username || ''})\nCada código vale uma vez.\n\n${$('#l2Codes').textContent}\n`], { type: 'text/plain' });
          const u = URL.createObjectURL(blob); const l = document.createElement('a'); l.href = u; l.download = 'zapdesk-codigos-de-recuperacao.txt'; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000);
          return;
        }
        if (a === 'entrar') { location.reload(); }
      } catch (e) { if (e.data?.adiar) st.adiar = e.data.adiar; err(e.message); }
    };
    box.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      try {
        if (ev.target.id === 'l2WaF') { const r = await post({ setup: 'whatsapp', setup_phone: fd.get('phone') || '' }); st.wa = r.setup_wa; return waCodeStep(); }
        const r = await post(ev.target.id === 'l2WaConfF' ? { setup_wa_code: fd.get('code') } : { setup_code: fd.get('code') });
        creds.password = ''; // a senha não fica guardada na tela depois de entrar
        codesStep(r.recovery_codes || []);
      } catch (e) { err(e.message); }
    };
    intro();
  };

  // ======================================================== LOGIN COM CÓDIGO PELO WHATSAPP (migração 080)
  // Chamado pelo public/app.js quando o servidor pede o código: mostra para onde foi, "Reenviar código" e
  // "Usar um código de recuperação". Para quem usa o aplicativo, só ajusta o texto da caixa.
  window.login2faHint = (data) => {
    const input = $('#loginCode');
    let hint = document.getElementById('login2faHint');
    if (!hint) { hint = document.createElement('div'); hint.id = 'login2faHint'; hint.className = 'small-note'; input.after(hint); }
    if (data.method !== 'whatsapp') {
      hint.classList.add('hidden');
      input.placeholder = 'Código de 6 dígitos do aplicativo (ou de recuperação)';
      return;
    }
    hint.classList.remove('hidden');
    if (!input.dataset.recuperacao) input.placeholder = 'Código de 6 dígitos que chegou no WhatsApp';
    hint.innerHTML = `${data.phone_masked ? `<p style="margin:4px 0">📱 Código ${data.wa_falhou ? 'não enviado' : 'enviado'} pelo WhatsApp para <b>${esc(data.phone_masked)}</b>.</p>` : ''}
      <p class="row" style="flex-wrap:wrap;gap:8px;margin:4px 0"><button type="button" class="btn small" data-lh="reenviar">Reenviar código</button>
      <a href="#" data-lh="recuperacao">Usar um código de recuperação</a></p>`;
    hint.onclick = async (ev) => {
      const b = ev.target.closest('[data-lh]'); if (!b) return;
      ev.preventDefault();
      if (b.dataset.lh === 'recuperacao') {
        input.dataset.recuperacao = '1';
        input.placeholder = 'Código de recuperação (XXXXX-XXXXX)'; input.value = ''; input.focus();
        $('#loginError').textContent = 'Digite um dos códigos de recuperação que você guardou (cada um vale uma vez).';
        return;
      }
      const f = $('#loginForm');
      try {
        await api('/api/login', { method: 'POST', body: { username: f.username.value, password: f.password.value, reenviar: true } });
        location.reload(); // não acontece: sem código o servidor sempre pede o código
      } catch (e) {
        $('#loginError').textContent = e.message;
        if (e.data?.need_2fa) window.login2faHint(e.data);
        input.focus();
      }
    };
  };
})();
