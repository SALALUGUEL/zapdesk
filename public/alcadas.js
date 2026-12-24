// ✍️ Alçadas de aprovação (Governança): níveis (gestor, controladoria, diretoria… mapeados a usuários ou a uma
// permissão), regras por tipo de operação e faixa de valor (1 ou 2 aprovações, autoaprovação), fila "Aguardando
// minha aprovação" e histórico de decisões. A aprovação continua sendo feita na tela de cada módulo (OS, compras,
// orçamento, precificação); esta tela mostra o que falta e quem decidiu. Sem regra cadastrada nada muda.
// Configurar exige "Governança: alçadas". Usa os utilitários globais de app.js: $, $$, api, esc, toast, state.
// Documentação: docs/ALCADAS.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '✍️ Alçadas'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const ax = { meta: null, levels: [], rules: [], editRule: null, editLevel: null, histTipo: '' };
  const el = (id) => $(`#${id}`);
  const fail = (err) => dsToast(err.message, 'danger');
  const brl = (c) => (c == null ? 'sem teto' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const dec = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const form = (f) => Object.fromEntries(new FormData(f).entries());
  const card = (inner) => `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0">${inner}</div>`;
  const grid = 'class="grid" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px"';
  const manage = () => !!ax.meta?.can_manage;
  const tag = (ok, label) => `<span class="ds-badge ${ok ? 'ok' : 'danger'}">${esc(label)}</span>`; // 136
  const optTipos = (cur, empty) => (empty ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(ax.meta.tipos).map(([k, t]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(t.label)}</option>`).join('');
  const optLevels = (cur, empty) => (empty ? `<option value="">${esc(empty)}</option>` : '') + ax.levels.filter((l) => l.active || l.id === cur).map((l) => `<option value="${l.id}"${l.id === cur ? ' selected' : ''}>${esc(l.name)}</option>`).join('');

  function pane(id) {
    $$('#alcTabs button').forEach((b) => b.classList.toggle('active', b.dataset.alcpane === id));
    $$('#alcDlg .alc-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#alcDlg').scrollTop = 0;
  }
  async function loadMeta() {
    ax.meta = await api('/api/alcadas/meta');
    $$('#alcTabs [data-manage]').forEach((b) => b.classList.toggle('hidden', !manage()));
  }
  async function open(tab) {
    try { await loadMeta(); } catch (err) { return dsToast(err.message, 'danger'); }
    if (!$('#alcDlg').open) $('#alcDlg').showModal();
    go(tab || 'alcFila');
  }
  function go(tab) { pane(tab); ({ alcFila: renderQueue, alcHist: renderHist, alcRegras: renderRules, alcNiveis: renderLevels })[tab]?.(); }

  // ======================================================== FILA
  async function renderQueue() {
    const box = el('alcFila');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/alcadas/fila'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const rows = r.list.map((q) => `<tr><td><small>${esc(q.tipo_label)}</small></td><td><b>${esc(q.label)}</b><br><small class="muted">abrir em ${esc(q.onde)}</small></td>
      <td>${brl(q.valor_cents)}</td><td>etapa ${q.etapa} de ${q.etapas}: <b>${esc(q.nivel)}</b><br><small class="muted">faixa ${esc(q.faixa)}</small></td>
      <td><small>${q.aprovacoes.map((a) => `✅ ${esc(a.level_name)}: ${esc(a.user_name)} (${dt(a.at)})`).join('<br>') || '—'}</small></td></tr>`).join('');
    box.innerHTML = `<p class="muted small-note">Itens que aguardam a SUA aprovação pelas regras de alçada desta empresa. A aprovação continua sendo feita no próprio módulo (o botão Aprovar de sempre); aqui você vê o que falta. Itens que você mesmo pediu não aparecem (exceto para administrador, ou quando a regra permite autoaprovação).</p>
      ${window.avisoTetoHtml?.(r, 'itens', `A fila olha os 500 pedidos mais antigos de cada tipo, e há mais do que isso em: ${(r.origens || []).join(', ')}. Aprove os que aparecem (ou os mais antigos, no módulo) para os seguintes entrarem na fila.`) || ''}
      ${r.list.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Tipo</th><th>Item</th><th>Valor</th><th>Sua etapa</th><th>Já aprovaram</th></tr>${rows}</table></div>` : '<p>Nada aguardando a sua aprovação. 🎉</p>'}`;
  }

  // ======================================================== HISTÓRICO
  async function renderHist() {
    const box = el('alcHist');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api(`/api/alcadas/historico${ax.histTipo ? `?tipo=${encodeURIComponent(ax.histTipo)}` : ''}`); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const reasons = { concluida: 'alçada cumprida', reprovada: 'reprovada', item_mudou: 'não conta mais (o item mudou)' };
    const rows = r.list.map((d) => `<tr${d.valido ? '' : ' style="opacity:.55"'}><td><small>${dt(d.at)}</small></td><td><small>${esc(d.tipo_label)}</small> #${d.ref_id}</td>
      <td>${d.decision === 'aprovado' ? tag(true, 'Aprovado') : tag(false, 'Reprovado')}${d.autoaprovada ? '<br><small title="Quem pediu também aprovou (segregação de funções: conferir na Diretoria)">✍️ autoaprovada</small>' : ''}</td><td>${d.step ? `etapa ${d.step}: ` : ''}${esc(d.level_name || '—')}</td>
      <td>${esc(d.user_name || '—')}</td><td>${brl(d.valor_cents)}</td><td><small>${esc(d.comment || '')}</small></td><td><small class="muted">${d.closed_reason ? esc(reasons[d.closed_reason] || d.closed_reason) : 'em andamento'}</small></td></tr>`).join('');
    box.innerHTML = `<div class="row wrap" style="gap:6px;margin:6px 0"><select id="alcHistTipo">${optTipos(ax.histTipo, 'Todos os tipos que posso ver')}</select></div>
      ${window.avisoTetoHtml?.(r, 'decisões', 'Aparecem as mais recentes. Para ver as demais, escolha o tipo.') || ''}
      ${r.list.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Quando</th><th>Item</th><th>Decisão</th><th>Nível</th><th>Quem</th><th>Valor</th><th>Comentário</th><th>Rodada</th></tr>${rows}</table></div>` : '<p class="muted">Nenhuma decisão registrada pelas alçadas ainda.</p>'}`;
    el('alcHistTipo').onchange = (e) => { ax.histTipo = e.target.value; renderHist(); };
  }

  // ======================================================== REGRAS
  async function renderRules() {
    const box = el('alcRegras');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    try { [ax.levels, ax.rules] = await Promise.all([api('/api/alcadas/niveis').then((r) => r.list), api('/api/alcadas/regras').then((r) => r.list)]); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const rows = ax.rules.map((r) => `<tr${r.active ? '' : ' style="opacity:.55"'}><td>${esc(r.tipo_label)}</td><td>${esc(r.faixa)}</td>
      <td>${esc(r.level1_name || '—')}${r.level2_id ? ` → ${esc(r.level2_name || '—')}` : ''}<br><small class="muted">${r.etapas} aprovação(ões)</small></td>
      <td>${r.allow_self ? tag(true, 'Pode') : tag(false, 'Não pode')}</td><td>${r.active ? 'Ativa' : 'Inativa'}</td>
      <td>${manage() ? `<button class="btn small" data-alc-rule="${r.id}">Editar</button> <button class="btn small" data-alc-rule-toggle="${r.id}">${r.active ? 'Desativar' : 'Reativar'}</button>` : ''}</td></tr>`).join('');
    const cur = ax.rules.find((r) => r.id === ax.editRule) || null;
    const editor = manage() ? (ax.levels.some((l) => l.active) ? card(`<b>${cur ? 'Editar regra' : 'Nova regra'}</b>
      <form id="alcRuleF" ${grid} data-id="${cur?.id || ''}">
        <label style="grid-column:1/-1">Tipo de operação<select name="tipo" required>${optTipos(cur?.tipo || 'os')}</select></label>
        <label>Valor de (R$)<input name="min" value="${esc(dec(cur?.min_cents ?? 0))}" inputmode="decimal" /></label>
        <label>Valor até (R$)<input name="max" value="${esc(dec(cur?.max_cents))}" inputmode="decimal" placeholder="vazio = sem teto" /></label>
        <label>1ª aprovação (nível)<select name="level1_id" required>${optLevels(cur?.level1_id, 'Escolha')}</select></label>
        <label>2ª aprovação (nível, opcional)<select name="level2_id">${optLevels(cur?.level2_id ?? null, '— só 1 aprovação —')}</select></label>
        <label>Autoaprovação<select name="allow_self"><option value="0"${cur?.allow_self ? '' : ' selected'}>Quem pediu NÃO aprova (padrão; administrador pode, marcado)</option><option value="1"${cur?.allow_self ? ' selected' : ''}>Quem pediu pode aprovar (liberação explícita; fica marcada "autoaprovada")</option></select></label>
        <label style="grid-column:1/-1">Observação<input name="notes" value="${esc(cur?.notes || '')}" maxlength="500" /></label>
        <div class="row" style="gap:6px"><button class="btn primary">${cur ? 'Salvar' : 'Cadastrar regra'}</button>${cur ? '<button type="button" class="btn" data-alc-rule-new>Cancelar</button>' : ''}</div>
      </form>
      <p class="muted small-note">As faixas de um mesmo tipo não se sobrepõem. Com 2 aprovações a ordem vale (1ª e depois 2ª) e são sempre duas pessoas diferentes, mesmo que o nível seja o mesmo. Quem aprova precisa também da permissão de aprovar do módulo.</p>`)
      : card('<p>Cadastre primeiro os <b>níveis</b> (aba 🏷️ Níveis): por exemplo Gestor do setor, Controladoria e Diretoria.</p>')) : '';
    const tipos = Object.entries(ax.meta.tipos).map(([, t]) => `<li><b>${esc(t.label)}</b>: valor = ${esc(t.valor)}; aprova-se em ${esc(t.onde)}</li>`).join('');
    box.innerHTML = `<p class="muted small-note">Sem regra cadastrada para um tipo e valor, uma pessoa com a permissão do módulo aprova (como antes). Com regra, o módulo só conclui a aprovação quando todas as etapas forem cumpridas. O Lion nunca aprova.</p>
      <p class="muted small-note"><b>Segregação de funções:</b> quem pediu não aprova a própria solicitação — vale para todos os tipos, mesmo sem regra cadastrada. Sem regra, outra pessoa com a permissão do módulo aprova; se ninguém mais tiver a permissão, a aprovação vai para um administrador (aparece aqui na fila dele). <b>Administrador</b> pode aprovar a própria, mas fica marcada <b>autoaprovada</b> e aparece em 🏛️ Diretoria › Autoaprovações para conferência.</p>
      ${ax.rules.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Tipo</th><th>Faixa</th><th>Etapas</th><th>Quem pediu (não admin) aprova?</th><th>Situação</th><th></th></tr>${rows}</table></div>` : '<p class="muted">Nenhuma regra cadastrada: nada muda nas aprovações.</p>'}
      ${editor}
      <details><summary class="muted">Tipos de operação com aprovação no sistema</summary><ul>${tipos}</ul><p class="muted small-note">Pagamentos/despesas e aditivos contratuais ainda não têm passo de aprovação no sistema; entram quando tiverem.</p></details>`;
  }

  // ======================================================== NÍVEIS
  async function renderLevels() {
    const box = el('alcNiveis');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    try { ax.levels = (await api('/api/alcadas/niveis')).list; } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const rows = ax.levels.map((l) => `<tr${l.active ? '' : ' style="opacity:.55"'}><td><b>${esc(l.name)}</b></td><td><small>${l.users.map((u) => esc(u.name)).join(', ') || '—'}</small></td>
      <td><small>${l.perm ? `<span title="código interno: ${esc(l.perm)}">${esc(permNome(l.perm_label || l.perm))}</span>` : '—'}</small></td><td>${l.active ? 'Ativo' : 'Inativo'}</td>
      <td>${manage() ? `<button class="btn small" data-alc-level="${l.id}">Editar</button> <button class="btn small" data-alc-level-toggle="${l.id}">${l.active ? 'Desativar' : 'Reativar'}</button>` : ''}</td></tr>`).join('');
    const cur = ax.levels.find((l) => l.id === ax.editLevel) || null;
    const perms = Object.entries(ax.meta.permissions || {}).map(([k, v]) => `<option value="${k}"${cur?.perm === k ? ' selected' : ''}>${esc(((n) => (n.length > 90 ? `${n.slice(0, 90)}…` : n))(permNome(v)))}</option>`).join('');
    const users = (ax.meta.users || []).map((u) => `<label style="display:inline-flex;gap:4px;margin-right:10px"><input type="checkbox" name="u" value="${u.id}"${cur?.user_ids.includes(u.id) ? ' checked' : ''} /> ${esc(u.name)}${u.role === 'admin' ? ' <small class="muted">(admin)</small>' : ''}</label>`).join('');
    box.innerHTML = `<p class="muted small-note">Um nível reúne quem pode cumprir uma etapa: as pessoas escolhidas e/ou quem tiver a permissão indicada.</p>
      ${ax.levels.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Nível</th><th>Pessoas</th><th>Ou quem tem a permissão</th><th>Situação</th><th></th></tr>${rows}</table></div>` : '<p class="muted">Nenhum nível cadastrado.</p>'}
      ${manage() ? card(`<b>${cur ? 'Editar nível' : 'Novo nível'}</b>
      <form id="alcLevelF" data-id="${cur?.id || ''}">
        <div ${grid}><label>Nome<input name="name" required maxlength="80" value="${esc(cur?.name || '')}" placeholder="Ex.: Controladoria" /></label>
        <label>Permissão (opcional)<select name="perm"><option value="">— nenhuma —</option>${perms}</select></label></div>
        <p style="margin:8px 0 4px"><b>Pessoas</b></p><div>${users}</div>
        <div class="row" style="gap:6px;margin-top:8px"><button class="btn primary">${cur ? 'Salvar' : 'Cadastrar nível'}</button>${cur ? '<button type="button" class="btn" data-alc-level-new>Cancelar</button>' : ''}</div>
      </form>`) : ''}`;
  }

  // ======================================================== AÇÕES
  $('#alcDlg').addEventListener('click', async (e) => {
    const t = e.target;
    try {
      const er = t.closest('[data-alc-rule]'); if (er) { ax.editRule = Number(er.dataset.alcRule); return renderRules(); }
      if (t.closest('[data-alc-rule-new]')) { ax.editRule = null; return renderRules(); }
      const tr = t.closest('[data-alc-rule-toggle]');
      if (tr) {
        const r = ax.rules.find((x) => x.id === Number(tr.dataset.alcRuleToggle));
        if (r.active && !await sure(`Desativar a regra de "${r.tipo_label}" (${r.faixa})? Nessa faixa as aprovações voltam a ser como antes.`)) return null;
        await api(`/api/alcadas/regras/${r.id}`, { method: 'PUT', body: { active: !r.active } });
        toast(r.active ? 'Regra desativada' : 'Regra reativada'); refreshBadge(); return renderRules();
      }
      const el2 = t.closest('[data-alc-level]'); if (el2) { ax.editLevel = Number(el2.dataset.alcLevel); return renderLevels(); }
      if (t.closest('[data-alc-level-new]')) { ax.editLevel = null; return renderLevels(); }
      const tl = t.closest('[data-alc-level-toggle]');
      if (tl) {
        const l = ax.levels.find((x) => x.id === Number(tl.dataset.alcLevelToggle));
        await api(`/api/alcadas/niveis/${l.id}`, { method: 'PUT', body: { active: !l.active } });
        toast(l.active ? 'Nível desativado' : 'Nível reativado'); return renderLevels();
      }
    } catch (err) { return fail(err); }
    return null;
  });
  $('#alcDlg').addEventListener('submit', async (e) => {
    const f = e.target;
    if (!['alcRuleF', 'alcLevelF'].includes(f.id)) return null;
    e.preventDefault();
    try {
      if (f.id === 'alcRuleF') {
        const body = form(f);
        const id = f.dataset.id;
        await api(id ? `/api/alcadas/regras/${id}` : '/api/alcadas/regras', { method: id ? 'PUT' : 'POST', body });
        toast('Regra salva'); ax.editRule = null; refreshBadge(); return renderRules();
      }
      if (f.id === 'alcLevelF') {
        const fd = new FormData(f);
        const body = { name: fd.get('name'), perm: fd.get('perm'), user_ids: fd.getAll('u').map(Number) };
        const id = f.dataset.id;
        await api(id ? `/api/alcadas/niveis/${id}` : '/api/alcadas/niveis', { method: id ? 'PUT' : 'POST', body });
        toast('Nível salvo'); ax.editLevel = null; return renderLevels();
      }
    } catch (err) { return fail(err); }
    return null;
  });
  $$('#alcTabs button').forEach((b) => { b.onclick = () => go(b.dataset.alcpane); });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/alcadas/resumo');
      $('#btnAlc').classList.toggle('hidden', !s.visivel);
      const c = $('#alcBadge'); c.textContent = s.fila; c.classList.toggle('hidden', !s.fila);
      c.title = `${s.fila} item(ns) aguardando a sua aprovação pelas alçadas`;
    } catch { $('#btnAlc').classList.add('hidden'); }
  }
  $('#btnAlc').onclick = () => open();
  setTimeout(refreshBadge, 4600); // 211 (P-206c): era 7500 ms — espera só para escalonar as consultas da abertura; encurtada
  setInterval(refreshBadge, 300000);
  window.openAlcadas = open;
  window.refreshAlcadasBadge = refreshBadge;
})();
