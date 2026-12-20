// 🗂️ Documentos da empresa (SAL DOCS, migração 090): repositório central com pastas, versões, validade e alerta,
// etiqueta de confidencialidade, trilha de quem viu/baixou, tarefa de renovação, modelos com campos que geram PDF,
// relatório de retenção (só relata), BUSCA ÚNICA e VENCIMENTOS de todos os módulos (cada módulo com a própria
// permissão; o arquivo de outro módulo continua sendo aberto por ele) e, para o administrador, quem acessa.
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/SAL-DOCS.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const ask = (texto, padrao = '') => { const p = dsPrompt({ titulo: '🗂️ Documentos', texto: String(texto), rotulo: 'Resposta', obrigatorio: false }); const d = [...document.querySelectorAll('body > dialog.dlg')].pop(); d?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); const v = d?.querySelector('[data-v]'); if (v && padrao != null && padrao !== '') v.value = padrao; return p; };
  const note = (texto) => { const p = dsConfirm({ titulo: '🗂️ Documentos', texto: String(texto), confirmar: 'Entendi' }); const d = [...document.querySelectorAll('body > dialog.dlg')].pop(); d?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); const n = d?.querySelector('[data-n]'); if (n) n.hidden = true; return p; }; // aviso longo que precisa ser lido
  const sure = (texto, perigo = false) => { const p = dsConfirm({ titulo: '🗂️ Documentos', texto: String(texto), perigo }); [...document.querySelectorAll('body > dialog.dlg')].pop()?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); return p; };
  const gx = { meta: null, filter: { folder_id: '', q: '', category: '', vencimento: '', status: '' }, open: null };
  const el = (id) => $(`#${id}`);
  const fail = (err) => dsToast(err.message, 'danger');
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const list = (arr, cur, label, empty = '—') => `<option value="">${esc(empty)}</option>${arr.map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(label(x))}</option>`).join('')}`;
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const COLORS = { ok: ['#2e7d32', '#e8f5e9'], warn: ['#b8860b', '#fff8e1'], bad: ['#b42318', '#fdecea'], info: ['#3b5bdb', '#edf2ff'], off: ['#6b7280', '#f3f4f6'] };
  const tag = (kind, label) => { const [c, bg] = COLORS[kind] || COLORS.off; return `<span class="fr-al" style="background:${bg};color:${c};font-weight:600">${esc(label)}</span>`; };
  const EXP = { vencido: ['bad', 'Vencido'], vencendo: ['warn', 'Vence em breve'], ok: ['ok', 'Em dia'], sem_validade: ['off', 'Sem validade'] };
  const expTag = (s) => tag(...(EXP[s] || EXP.sem_validade));
  const CONF = { publico: 'info', interno: 'off', confidencial: 'warn', restrito: 'bad' };
  const confTag = (k) => tag(CONF[k] || 'off', { publico: 'Público', interno: 'Interno', confidencial: 'Confidencial', restrito: 'Restrito' }[k] || k);
  const card = (inner) => `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0">${inner}</div>`;
  const form = (f) => Object.fromEntries(new FormData(f).entries());
  const manage = () => !!gx.meta?.can_manage;

  function pane(id) {
    $$('#gedTabs button').forEach((b) => b.classList.toggle('active', b.dataset.gedpane === id));
    $$('#gedDlg .ged-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#gedDlg').scrollTop = 0;
  }
  async function open(tab) {
    try { gx.meta = await api('/api/ged/meta'); } catch (err) { return dsToast(err.message, 'danger'); }
    $$('#gedTabs [data-admin]').forEach((b) => b.classList.toggle('hidden', !gx.meta.is_admin));
    $$('#gedTabs [data-ret]').forEach((b) => b.classList.toggle('hidden', !gx.meta.can_retention));
    if (!$('#gedDlg').open) $('#gedDlg').showModal();
    go(tab || 'gedRepo');
  }
  function go(tab) { pane(tab); ({ gedRepo: renderRepo, gedBusca: renderSearch, gedVenc: renderExpiring, gedModelos: renderTemplates, gedRet: renderRetention, gedAcesso: renderAccess })[tab]?.(); }

  // ======================================================== REPOSITÓRIO
  async function renderRepo() {
    const box = el('gedRepo');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { [r, gx.meta.folders] = await Promise.all([api(`/api/ged/documentos?${qs(gx.filter)}`), api('/api/ged/pastas').then((x) => x.list)]); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const m = gx.meta; const f = gx.filter;
    const folders = m.folders.map((x) => `<button type="button" class="btn small${String(f.folder_id) === String(x.id) ? ' primary' : ''}" data-gd="pasta" data-id="${x.id}">📁 ${esc(x.name)} <small>${x.docs}</small></button>`).join(' ');
    const rows = r.list.map((d) => `<tr data-doc="${d.id}" style="cursor:pointer">
      <td><small class="muted">${esc(d.code)}</small><br><b>${esc(d.title)}</b>${d.counterparty ? `<br><small class="muted">${esc(d.counterparty)}</small>` : ''}</td>
      <td><small>${esc(d.category_label)}</small>${d.folder_name ? `<br><small class="muted">📁 ${esc(d.folder_name)}</small>` : ''}</td>
      <td><small>${brDate(d.expires_at)}</small><br>${expTag(d.expiry)}</td>
      <td>${confTag(d.confidentiality)}</td>
      <td><small>${d.current_version ? `v${d.current_version}` : tag('warn', 'sem arquivo')}</small>${d.status !== 'ativo' ? `<br>${tag('off', 'arquivado')}` : ''}</td>
      <td><small>${esc(d.responsible_name || '—')}</small></td></tr>`).join('');
    box.innerHTML = `<p class="muted small-note">Documentos da empresa que não moram em outro módulo (contratos com fornecedores, imóveis, licenças, apólices não veiculares, laudos, políticas). Documentos societários ficam em Empresas, certidões em Licitações, apólices da frota em Sinistros: use a 🔎 Busca única para achar tudo. Arquivos cifrados; cada arquivo novo é uma versão nova e a anterior fica guardada. Nada é apagado.</p>
      <div class="row wrap" style="gap:6px;margin:6px 0"><button type="button" class="btn small${!f.folder_id ? ' primary' : ''}" data-gd="pasta" data-id="">Todas</button> ${folders}
        <button type="button" class="btn small${f.folder_id === 'sem' ? ' primary' : ''}" data-gd="pasta" data-id="sem">Sem pasta</button>
        ${manage() ? '<button type="button" class="btn small" data-gd="nova-pasta">➕ Pasta</button>' : ''}
        ${manage() && !m.folders.length ? '<button type="button" class="btn small" data-gd="pastas-sugeridas">💡 Criar pastas sugeridas</button>' : ''}</div>
      <div class="row wrap" style="gap:6px;margin:6px 0">
        <input id="gedQ" placeholder="Buscar: título, número, fornecedor, DOC-00001" value="${esc(f.q)}" style="max-width:280px" />
        <select id="gedCat">${opt(m.categories, f.category, 'Todos os tipos')}</select>
        <select id="gedVen">${opt({ alerta: 'Vencidos e vencendo', vencido: 'Vencidos', vencendo: 'Vencendo', ok: 'Em dia', sem_validade: 'Sem validade' }, f.vencimento, 'Qualquer validade')}</select>
        <select id="gedSt">${opt({ arquivado: 'Arquivados', todos: 'Ativos e arquivados' }, f.status, 'Ativos')}</select>
        ${manage() ? '<button type="button" class="btn primary" data-gd="novo">➕ Novo documento</button>' : ''}
      </div>
      <div id="gedForm"></div><div id="gedDetail"></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Documento</th><th>Tipo / pasta</th><th>Validade</th><th>Etiqueta</th><th>Arquivo</th><th>Responsável</th></tr>
      ${rows || '<tr><td colspan="6" class="muted">Nenhum documento aqui.</td></tr>'}</table></div>`;
    $('#gedQ').onchange = () => { f.q = $('#gedQ').value; renderRepo(); };
    $('#gedCat').onchange = () => { f.category = $('#gedCat').value; renderRepo(); };
    $('#gedVen').onchange = () => { f.vencimento = $('#gedVen').value; renderRepo(); };
    $('#gedSt').onchange = () => { f.status = $('#gedSt').value; renderRepo(); };
    if (gx.open) showDetail(gx.open);
  }
  function docFields(d = {}) {
    const m = gx.meta;
    return `<label>Título*<input name="title" required value="${esc(d.title || '')}" /></label>
      <label>Tipo<select name="category">${opt(m.categories, d.category || 'outro')}</select></label>
      <label>Pasta<select name="folder_id">${list(m.folders, d.folder_id, (x) => x.name, '— sem pasta —')}</select></label>
      <label>Fornecedor / órgão / contraparte<input name="counterparty" value="${esc(d.counterparty || '')}" /></label>
      <label>Número do documento<input name="doc_number" value="${esc(d.doc_number || '')}" /></label>
      <label>CNPJ do grupo<select name="entity_id">${list(m.entities, d.entity_id, (x) => x.razao, '— nenhum —')}</select></label>
      <label>Unidade<select name="unit_id">${list(m.units, d.unit_id, (x) => x.name, '— todas —')}</select></label>
      <label>Emissão<input name="issued_at" type="date" value="${esc(d.issued_at || '')}" /></label>
      <label>Validade / fim da vigência<input name="expires_at" type="date" value="${esc(d.expires_at || '')}" /></label>
      <label>Avisar com (dias)<input name="alert_days" type="number" min="0" max="365" value="${esc(d.alert_days ?? 30)}" /></label>
      <label>Responsável<select name="responsible_id">${list(m.users, d.responsible_id, (x) => x.name, '— ninguém —')}</select></label>
      <label>Etiqueta<select name="confidentiality">${opt(m.confidentiality, d.confidentiality || 'interno')}</select></label>
      <label>Retenção (política do Compliance)<select name="retention_category">${opt(m.retention_categories, d.retention_category, '— não definida —')}</select></label>
      <label>Etiquetas livres<input name="tags" value="${esc(d.tags || '')}" placeholder="ex.: loja centro, 2026" /></label>
      <label style="grid-column:1/-1">Pessoas que podem ver (só para "Restrito")<select name="allowed_users" multiple size="4">${m.users.map((u) => `<option value="${u.id}"${(d.allowed_users || []).includes(u.id) ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      <label style="grid-column:1/-1">Descrição<textarea name="description" rows="2">${esc(d.description || '')}</textarea></label>`;
  }
  function docForm(d = null) {
    el('gedForm').innerHTML = card(`<form id="gedDocF" data-id="${d?.id || ''}" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px">
      <b style="grid-column:1/-1">${d ? `Editar ${esc(d.code)}` : 'Novo documento'}</b>${docFields(d || {})}
      ${d ? '' : `<label style="grid-column:1/-1">Arquivo (PDF ou imagem, até ${gx.meta.max_file_mb} MB; pode anexar depois)<input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" /></label>`}
      <div style="grid-column:1/-1" class="row"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-gd="cancelar">Cancelar</button></div></form>`);
    el('gedForm').scrollIntoView({ block: 'nearest' });
  }
  async function showDetail(id) {
    let d;
    try { d = await api(`/api/ged/documentos/${id}`); } catch (err) { gx.open = null; el('gedDetail').innerHTML = ''; return fail(err); }
    gx.open = d.id;
    const vers = d.versions.map((v) => `<tr><td>v${v.version}${v.version === d.current_version ? ' <small class="muted">(atual)</small>' : ''}</td><td><small>${esc(v.file_name || '')} · ${size(v.size)}</small><br><small class="muted" title="SHA-256">${esc(v.sha256.slice(0, 16))}…</small></td><td><small>${esc(v.note || '')}</small></td><td><small>${dt(v.created_at)}<br>${esc(v.user_name || '')}</small></td>
      <td><a class="btn small" target="_blank" rel="noopener" href="/api/ged/documentos/${d.id}/arquivo?view=1&versao=${v.version}">👁️ Ver</a> <a class="btn small" href="/api/ged/documentos/${d.id}/arquivo?versao=${v.version}">⬇️ Baixar</a></td></tr>`).join('');
    const ACT = { ver: '👁️ viu', baixar: '⬇️ baixou', negado: '⛔ acesso negado' };
    const trail = d.can_see_trail ? `<details style="margin-top:8px"><summary><b>Trilha de acesso</b> <small class="muted">(${d.access.length})</small></summary>
      <table class="table com-table ds-table"><tr><th>Quando</th><th>Quem</th><th>O quê</th><th>Versão</th><th>IP</th></tr>${d.access.map((a) => `<tr><td><small>${dt(a.at)}</small></td><td>${esc(a.user_name || '—')}</td><td>${ACT[a.action] || esc(a.action)}</td><td>${a.version ? `v${a.version}` : '—'}</td><td><small>${esc(a.ip || '')}</small></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Ninguém abriu ainda.</td></tr>'}</table></details>` : '';
    const active = d.status === 'ativo';
    el('gedDetail').innerHTML = card(`<div class="row wrap" style="justify-content:space-between;gap:6px"><div><small class="muted">${esc(d.code)} · ${esc(d.category_label)}</small><h3 style="margin:2px 0">${esc(d.title)}</h3>
      ${confTag(d.confidentiality)} ${expTag(d.expiry)} ${active ? '' : tag('off', `arquivado: ${d.archive_reason || ''}`)}</div>
      <button type="button" class="btn small" data-gd="fechar">✕</button></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:4px;margin:8px 0">
        <div><small class="muted">Contraparte</small><br>${esc(d.counterparty || '—')}</div><div><small class="muted">Número</small><br>${esc(d.doc_number || '—')}</div>
        <div><small class="muted">CNPJ</small><br>${esc(d.entity_name || '—')}</div><div><small class="muted">Unidade</small><br>${esc(d.unit_name || 'todas')}</div>
        <div><small class="muted">Emissão · validade</small><br>${brDate(d.issued_at)} · ${brDate(d.expires_at)} <small class="muted">(aviso ${d.alert_days} dias antes)</small></div>
        <div><small class="muted">Responsável</small><br>${esc(d.responsible_name || '—')}</div><div><small class="muted">Retenção</small><br>${esc(d.retention_label || 'não definida')}</div>
        <div><small class="muted">Cadastrado por</small><br>${esc(d.created_by_name || '—')} · ${dt(d.created_at)}</div>
        ${d.confidentiality === 'restrito' ? `<div style="grid-column:1/-1"><small class="muted">Podem ver</small><br>${esc(d.allowed_names.map((x) => x.name).join(', ') || 'só quem cadastrou, o responsável e o administrador')}</div>` : ''}
        ${d.description ? `<div style="grid-column:1/-1"><small class="muted">Descrição</small><br>${esc(d.description)}</div>` : ''}
        ${d.renewal_task ? `<div style="grid-column:1/-1">📋 Tarefa de renovação nº ${d.renewal_task.id}: ${esc(d.renewal_task.status)} · prazo ${brDate(d.renewal_task.due_date)}</div>` : ''}
      </div>
      ${d.can_manage ? `<div class="row wrap" style="gap:6px">${active ? `<button type="button" class="btn small" data-gd="editar">✏️ Editar</button> <button type="button" class="btn small" data-gd="versao">📎 Versão nova / renovar</button>
        ${d.expires_at ? '<button type="button" class="btn small" data-gd="tarefa">📋 Tarefa de renovação</button>' : ''} <button type="button" class="btn small" data-gd="arquivar">🗄️ Arquivar</button>` : '<button type="button" class="btn small" data-gd="reativar">↩️ Reativar</button>'}</div>` : ''}
      <div id="gedVerForm"></div>
      <table class="table com-table ds-table" style="margin-top:8px"><tr><th>Versão</th><th>Arquivo</th><th>Nota</th><th>Quando</th><th></th></tr>${vers || '<tr><td colspan="5" class="muted">Sem arquivo ainda.</td></tr>'}</table>${trail}`);
    el('gedDetail').dataset.doc = JSON.stringify(d);
    el('gedDetail').scrollIntoView({ block: 'nearest' });
  }
  const current = () => JSON.parse(el('gedDetail').dataset.doc || '{}');

  // ======================================================== BUSCA ÚNICA
  async function renderSearch() {
    const box = el('gedBusca');
    let info = { list: [] };
    try { info = await api('/api/ged/fontes'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    box.innerHTML = `<p class="muted small-note">Uma busca só em todos os módulos que você pode ver. Cada módulo continua com a própria permissão: o que você não pode abrir lá não aparece aqui. O arquivo é aberto pelo módulo de origem.</p>
      <p class="small-note">Você busca em: ${info.list.map((s) => tag('info', s.label)).join(' ') || '<span class="muted">nenhum módulo</span>'}${info.restricted ? `<br>${tag('warn', 'Restrito às suas unidades: OS e sinistros ficam fora (consulte pelo módulo)')}` : ''}</p>
      <form id="gedBuscaF" class="row" style="gap:6px"><input name="q" placeholder="Ex.: alvará, CND, contrato de aluguel, nome do fornecedor" style="max-width:360px" required minlength="2" /><button class="btn primary">🔎 Buscar</button></form>
      <div id="gedBuscaRes"></div>`;
  }
  async function doSearch(q) {
    const out = el('gedBuscaRes');
    out.innerHTML = '<p class="muted">Buscando…</p>';
    let r;
    try { r = await api(`/api/ged/busca?${qs({ q })}`); } catch (err) { out.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    out.innerHTML = r.groups.map((gr) => card(`<b>${esc(gr.label)}</b> <small class="muted">(${gr.items.length}${gr.items.length >= r.limit_per_source ? '+' : ''}) · abrir em ${esc(gr.open.path)}</small>
      <table class="table com-table ds-table">${gr.items.map((x) => `<tr><td>${esc(x.title)}${x.archived ? ` ${tag('off', 'arquivado')}` : ''}</td><td><small>${esc(x.owner || '')}</small></td><td><small>${esc(x.number || '')}</small></td>
        <td>${x.expires_at ? `<small>${brDate(x.expires_at)}</small> ${expTag(x.expiry)}` : ''}</td>
        <td>${gr.key === 'ged' ? `<button type="button" class="btn small" data-gd="abrir-doc" data-id="${x.id}">Abrir</button>` : gr.open.btn ? `<button type="button" class="btn small" data-gd="abrir-mod" data-btn="${esc(gr.open.btn)}">Ir ao módulo</button>` : ''}</td></tr>`).join('')}</table>`)).join('')
      || `<p class="muted">Nada encontrado para "${esc(r.q)}".</p>`;
  }

  // ======================================================== VENCIMENTOS
  async function renderExpiring(days = 60) {
    const box = el('gedVenc');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api(`/api/ged/vencimentos?dias=${days}`); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    box.innerHTML = `<p class="muted small-note">Documentos vencidos e que vencem nos próximos dias, de todos os módulos com validade que você pode ver (repositório, Empresas, RH, certidões das Licitações, apólices da frota, contratos de licença e certificados da Qualidade).</p>
      ${manage() ? '<div id="gedAviso"></div>' : ''}
      <div class="row" style="gap:6px">Próximos <select id="gedVDays">${[15, 30, 60, 90, 180].map((n) => `<option${n === r.days ? ' selected' : ''}>${n}</option>`).join('')}</select> dias · ${tag('bad', `${r.vencidos} vencido(s)`)} ${tag('warn', `${r.total - r.vencidos} vencendo`)}</div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Validade</th><th>Documento</th><th>De quem</th><th>Módulo</th><th></th></tr>
      ${r.list.map((x) => `<tr><td><small>${brDate(x.expires_at)}</small><br>${expTag(x.expiry)}</td><td>${esc(x.title)}${x.number ? `<br><small class="muted">${esc(x.number)}</small>` : ''}</td><td><small>${esc(x.owner || x.responsible || '')}</small></td><td><small>${esc(x.source_label)}</small></td>
        <td>${x.source === 'ged' ? `<button type="button" class="btn small" data-gd="abrir-doc" data-id="${x.id}">Abrir</button>` : x.open?.btn ? `<button type="button" class="btn small" data-gd="abrir-mod" data-btn="${esc(x.open.btn)}">Ir ao módulo</button>` : `<small class="muted">${esc(x.open?.path || '')}</small>`}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nada vencido nem vencendo nesse período. 👍</td></tr>'}</table></div>`;
    $('#gedVDays').onchange = () => renderExpiring(Number($('#gedVDays').value));
    if (manage()) renderAviso();
  }

  // 106: aviso automático de vencimento (tarefa ao responsável; desligado por padrão)
  async function renderAviso() {
    const box = el('gedAviso');
    if (!box) return;
    let c;
    try { c = await api('/api/ged/aviso-vencimento'); } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    box.innerHTML = card(`<b>🔔 Aviso automático de vencimento</b> ${c.ativo ? tag('ok', 'ligado') : tag('off', 'desligado')}
      <p class="muted small-note">Ligado, o sistema cria <b>uma tarefa</b> em 📋 Tarefas para o responsável quando o documento entra na antecedência (uma vez por documento e vencimento). Documentos do repositório usam o "aviso com N dias" de cada um e o responsável do documento (sem ele, o responsável padrão). Documento que já venceu não gera tarefa: use "📋 Tarefa de renovação". As tarefas saem em nome de quem salvou esta configuração.</p>
      <form id="gedAvisoF" class="row wrap" style="gap:8px;align-items:end">
        <label><input type="checkbox" name="ativo"${c.ativo ? ' checked' : ''} /> Ligar o aviso</label>
        <label>Antecedência (módulos)<input type="number" name="dias" min="1" max="180" value="${c.dias}" style="width:80px" /> dias</label>
        <label>Responsável padrão<select name="responsavel_id">${list(c.usuarios, c.responsavel_id, (u) => u.name, 'nenhum')}</select></label>
        <label><input type="checkbox" name="incluir_modulos"${c.incluir_modulos ? ' checked' : ''} /> Incluir os módulos (Empresas, RH, certidões, apólices, licenças, Qualidade) — só se o responsável padrão puder ver o módulo</label>
        <button class="btn primary">Salvar</button> ${c.ativo ? '<button type="button" class="btn" id="gedAvisoRun">▶️ Conferir agora</button>' : ''}
      </form>
      <small class="muted">${c.avisos_criados} aviso(s) criado(s)${c.ultimo_aviso_em ? ` · último em ${dt(c.ultimo_aviso_em)}` : ''}${c.ligado_por_nome ? ` · configurado por ${esc(c.ligado_por_nome)}` : ''}</small>`);
    $('#gedAvisoF').onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      try {
        await api('/api/ged/aviso-vencimento', { method: 'PUT', body: { ativo: f.ativo.checked, dias: Number(f.dias.value), responsavel_id: f.responsavel_id.value ? Number(f.responsavel_id.value) : null, incluir_modulos: f.incluir_modulos.checked } });
        renderAviso();
      } catch (err) { fail(err); }
    };
    const run = $('#gedAvisoRun');
    if (run) run.onclick = async () => {
      try {
        const r = await api('/api/ged/aviso-vencimento/rodar', { method: 'POST' });
        note(`Tarefas criadas: ${r.criadas}. Já avisados: ${r.ja_avisados}. Sem responsável: ${r.sem_responsavel}. Responsável sem permissão do módulo: ${r.sem_permissao}. Com tarefa aberta: ${r.com_tarefa_aberta}.${r.erros ? ` Erros: ${r.erros}.` : ''}`);
        renderAviso();
      } catch (err) { fail(err); }
    };
  }

  // ======================================================== MODELOS
  async function renderTemplates() {
    const box = el('gedModelos');
    let r;
    try { r = await api('/api/ged/modelos'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const m = gx.meta;
    box.innerHTML = `<p class="muted small-note">Modelos de declarações, notificações e termos. O texto é escrito pela empresa (nenhum modelo vem pronto) e gera um PDF guardado no repositório, com número e SHA-256. Nada é enviado: imprima, assine e envie. Campos automáticos: ${Object.entries(m.template_fields).map(([k, v]) => `<code title="${esc(v)}">{{${esc(k)}}}</code>`).join(' ')}. Campos livres (preenchidos ao gerar): <code>{{campo.nome_do_campo}}</code>. Use "# " para título e "## " para subtítulo; linha em branco separa parágrafos.</p>
      ${manage() ? '<button type="button" class="btn primary" data-gd="novo-modelo">➕ Novo modelo</button>' : ''}
      <div id="gedTplForm"></div><div id="gedGenForm"></div>
      <table class="table com-table ds-table"><tr><th>Modelo</th><th>Tipo</th><th>Campos livres</th><th></th></tr>
      ${r.list.map((t) => `<tr><td><b>${esc(t.name)}</b><br><small class="muted">por ${esc(t.user_name || '')} · ${dt(t.updated_at)}</small></td><td>${esc(t.category_label)}</td><td><small>${t.fields.map((f) => esc(f.replace('campo.', ''))).join(', ') || '—'}</small></td>
        <td>${manage() ? `<button type="button" class="btn small primary" data-gd="gerar" data-id="${t.id}">📄 Gerar PDF</button> <button type="button" class="btn small" data-gd="editar-modelo" data-id="${t.id}">✏️</button> <button type="button" class="btn small" data-gd="arquivar-modelo" data-id="${t.id}">🗄️</button>` : `<button type="button" class="btn small" data-gd="gerar" data-id="${t.id}">👁️ Prévia</button>`}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nenhum modelo ainda.</td></tr>'}</table>`;
    gx.templates = r.list;
  }
  function tplForm(t = null) {
    el('gedTplForm').innerHTML = card(`<form id="gedTplF" data-id="${t?.id || ''}" class="grid" style="gap:8px">
      <b>${t ? 'Editar modelo' : 'Novo modelo'}</b>
      <div class="row wrap" style="gap:8px"><label>Nome*<input name="name" required value="${esc(t?.name || '')}" /></label><label>Tipo<select name="category">${opt(gx.meta.template_categories, t?.category || 'declaracao')}</select></label></div>
      <label>Texto*<textarea name="body" rows="12" required style="font-family:monospace">${esc(t?.body || '')}</textarea></label>
      <div class="row"><button class="btn primary">Salvar modelo</button> <button type="button" class="btn" data-gd="cancelar-modelo">Cancelar</button></div></form>`);
  }
  function genForm(t) {
    const m = gx.meta;
    el('gedGenForm').innerHTML = card(`<form id="gedGenF" data-id="${t.id}" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px">
      <b style="grid-column:1/-1">📄 ${esc(t.name)}</b>
      <label>CNPJ do grupo<select name="entity_id">${list(m.entities, m.entities[0]?.id, (x) => x.razao, '— padrão —')}</select></label>
      ${t.fields.map((f) => `<label>${esc(f.replace('campo.', '').replace(/_/g, ' '))}*<input name="v:${esc(f.replace('campo.', ''))}" /></label>`).join('')}
      ${manage() ? `<label>Título do documento<input name="title" placeholder="${esc(t.name)} · data" /></label>
      <label>Pasta<select name="folder_id">${list(m.folders, null, (x) => x.name, '— sem pasta —')}</select></label>
      <label>Destinatário / contraparte<input name="counterparty" /></label>
      <label>Etiqueta<select name="confidentiality">${opt(m.confidentiality, 'interno')}</select></label>` : ''}
      <div style="grid-column:1/-1" class="row"><button type="button" class="btn" data-gd="previa">👁️ Prévia</button> ${manage() ? '<button class="btn primary">📄 Gerar e guardar o PDF</button>' : ''} <button type="button" class="btn" data-gd="cancelar-gerar">Cancelar</button></div>
      <div id="gedPrev" style="grid-column:1/-1"></div></form>`);
    el('gedGenForm').scrollIntoView({ block: 'nearest' });
  }
  const genBody = (f) => {
    const raw = form(f); const values = {};
    for (const [k, v] of Object.entries(raw)) if (k.startsWith('v:')) { values[k.slice(2)] = v; delete raw[k]; }
    return { ...raw, values };
  };

  // ======================================================== RETENÇÃO
  async function renderRetention() {
    const box = el('gedRet');
    let r;
    try { r = await api('/api/ged/retencao'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    box.innerHTML = `<p class="muted small-note">${esc(r.note)} Referência: fim da vigência (validade) ou, sem validade, a data do arquivamento. ${r.sem_categoria ? tag('warn', `${r.sem_categoria} documento(s) ativo(s) sem categoria de retenção`) : ''}</p>
      ${r.list.map((g) => card(`<b>${esc(g.label)}</b> · ${g.total} documento(s) · ${g.sem_politica ? tag('warn', 'prazo não definido no Compliance') : `prazo ${g.months} meses (${esc(g.action || '')})${g.legal_basis ? ` · ${esc(g.legal_basis)}` : ''}`}
        ${g.due.length ? `<table class="table com-table ds-table"><tr><th>Documento</th><th>Referência</th><th>Guardar até</th><th></th></tr>${g.due.map((x) => `<tr><td>${esc(x.code)} · ${esc(x.title)}</td><td>${brDate(x.reference_date)}</td><td>${tag('bad', brDate(x.retain_until))}</td><td><button type="button" class="btn small" data-gd="abrir-doc" data-id="${x.id}">Abrir</button></td></tr>`).join('')}</table>` : '<p class="muted">Nada passou do prazo.</p>'}`)).join('') || '<p class="muted">Nenhum documento com categoria de retenção.</p>'}`;
  }

  // ======================================================== ACESSO (administrador)
  async function renderAccess() {
    const box = el('gedAcesso');
    let r;
    try { r = await api('/api/ged/acesso'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const cell = (u, k) => (u.sempre ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${u[k] ? 'on' : ''}" data-gd="acesso" data-id="${u.id}" data-k="${k}">${u[k] ? '✅ Sim' : 'Não'}</button>`);
    box.innerHTML = `<p class="muted small-note">Quem acessa os documentos da empresa. "Gerenciar" inclui ver. "Confidencial" libera os documentos com essa etiqueta. Os "Restritos" só aparecem para as pessoas escolhidas em cada documento. O Lion (IA) nunca acessa.</p>
      <table class="table com-table ds-table"><tr><th>Pessoa</th><th>Ver</th><th>Gerenciar</th><th>Confidencial</th></tr>${r.list.map((u) => `<tr><td>${esc(u.name)}</td><td>${cell(u, 'ver')}</td><td>${cell(u, 'gerenciar')}</td><td>${cell(u, 'confidencial')}</td></tr>`).join('')}</table>`;
    gx.access = r.list;
  }

  // ======================================================== EVENTOS
  $('#gedTabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-gedpane]'); if (b) go(b.dataset.gedpane); });
  $('#gedDlg').addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-doc]');
    if (tr && !e.target.closest('button,a')) { gx.open = Number(tr.dataset.doc); return showDetail(gx.open); }
    const b = e.target.closest('[data-gd]');
    if (!b || b.tagName === 'FORM') return null;
    const a = b.dataset.gd;
    try {
      if (a === 'pasta') { gx.filter.folder_id = b.dataset.id; return renderRepo(); }
      if (a === 'nova-pasta') { const name = await ask('Nome da pasta'); if (!name) return null; await api('/api/ged/pastas', { method: 'POST', body: { name } }); toast('Pasta criada'); return renderRepo(); }
      if (a === 'pastas-sugeridas') { if (!await sure('Criar as pastas sugeridas (só a estrutura, sem documentos)?')) return null; const r = await api('/api/ged/pastas/sugeridas', { method: 'POST' }); toast(`${r.created} pasta(s) criada(s)`); return renderRepo(); }
      if (a === 'novo') return docForm();
      if (a === 'cancelar') { el('gedForm').innerHTML = ''; return null; }
      if (a === 'fechar') { gx.open = null; el('gedDetail').innerHTML = ''; return null; }
      if (a === 'editar') return docForm(current());
      if (a === 'versao') {
        el('gedVerForm').innerHTML = card(`<form id="gedVerF" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px"><b style="grid-column:1/-1">Versão nova (a atual fica guardada)</b>
          <label style="grid-column:1/-1">Arquivo*<input type="file" name="file" required accept="application/pdf,image/jpeg,image/png,image/webp" /></label>
          <label>Nova emissão<input type="date" name="issued_at" /></label><label>Nova validade<input type="date" name="expires_at" /></label><label style="grid-column:1/-1">Nota<input name="note" placeholder="ex.: renovação 2027" /></label>
          <div class="row"><button class="btn primary">Enviar versão</button></div></form>`);
        return null;
      }
      if (a === 'tarefa') { await api(`/api/ged/documentos/${gx.open}/tarefa-renovacao`, { method: 'POST', body: {} }); toast('Tarefa de renovação criada em 📋 Tarefas'); return showDetail(gx.open); }
      if (a === 'arquivar') { const reason = await ask('Motivo do arquivamento (o documento e os arquivos continuam guardados):'); if (!reason) return null; await api(`/api/ged/documentos/${gx.open}/arquivar`, { method: 'POST', body: { reason } }); toast('Documento arquivado'); refreshBadge(); return renderRepo(); }
      if (a === 'reativar') { await api(`/api/ged/documentos/${gx.open}/reativar`, { method: 'POST' }); toast('Documento reativado'); return renderRepo(); }
      if (a === 'abrir-doc') { gx.open = Number(b.dataset.id); gx.filter.status = 'todos'; go('gedRepo'); return null; }
      if (a === 'abrir-mod') { const btn = $(b.dataset.btn); if (!btn) return dsToast('Abra pelo menu do módulo.', 'warn'); $('#gedDlg').close(); btn.click(); return null; }
      if (a === 'novo-modelo') return tplForm();
      if (a === 'cancelar-modelo') { el('gedTplForm').innerHTML = ''; return null; }
      if (a === 'editar-modelo') return tplForm(gx.templates.find((t) => t.id === Number(b.dataset.id)));
      if (a === 'arquivar-modelo') { if (!await sure('Arquivar este modelo? Os documentos já gerados continuam guardados.')) return null; await api(`/api/ged/modelos/${b.dataset.id}/arquivar`, { method: 'POST' }); toast('Modelo arquivado'); return renderTemplates(); }
      if (a === 'gerar') return genForm(gx.templates.find((t) => t.id === Number(b.dataset.id)));
      if (a === 'cancelar-gerar') { el('gedGenForm').innerHTML = ''; return null; }
      if (a === 'previa') {
        const f = $('#gedGenF');
        const r = await api(`/api/ged/modelos/${f.dataset.id}/previa`, { method: 'POST', body: genBody(f) });
        el('gedPrev').innerHTML = `${r.missing.length ? `<p>${tag('warn', `Falta preencher: ${r.missing.map((x) => x.replace('campo.', '')).join(', ')}`)}</p>` : ''}<div style="border:1px solid #ddd;padding:16px;background:#fff;color:#111;font-family:Georgia,serif;line-height:1.5">${r.html}</div>`;
        return null;
      }
      if (a === 'acesso') {
        const u = gx.access.find((x) => x.id === Number(b.dataset.id));
        const k = b.dataset.k;
        const next = { ver: u.ver, gerenciar: u.gerenciar, confidencial: u.confidencial };
        next[k] = !u[k];
        if (k === 'ver' && !next.ver) { next.gerenciar = false; next.confidencial = false; }
        if (next[k] && !await sure(`Permitir que ${u.name} ${{ ver: 'VEJA os documentos da empresa', gerenciar: 'CADASTRE, altere e arquive documentos, modelos e veja a trilha de acesso', confidencial: 'veja e baixe documentos CONFIDENCIAIS' }[k]}?`)) return null;
        await api(`/api/ged/acesso/${u.id}`, { method: 'PUT', body: next });
        return renderAccess();
      }
    } catch (err) { return fail(err); }
    return null;
  });
  $('#gedDlg').addEventListener('submit', async (e) => {
    const f = e.target;
    e.preventDefault();
    try {
      if (f.id === 'gedDocF') {
        const id = f.dataset.id;
        const allowed = $$('select[name="allowed_users"] option:checked', f).map((o) => Number(o.value));
        if (id) {
          const body = form(f); body.allowed_users = allowed;
          await api(`/api/ged/documentos/${id}`, { method: 'PUT', body });
          toast('Documento salvo'); el('gedForm').innerHTML = ''; return renderRepo();
        }
        const fd = new FormData(f);
        fd.delete('allowed_users'); fd.append('allowed_users', JSON.stringify(allowed));
        if (!fd.get('file')?.size) fd.delete('file');
        const d = await api('/api/ged/documentos', { method: 'POST', body: fd });
        toast(`${d.code} cadastrado`); el('gedForm').innerHTML = ''; gx.open = d.id; refreshBadge(); return renderRepo();
      }
      if (f.id === 'gedVerF') {
        await api(`/api/ged/documentos/${gx.open}/versoes`, { method: 'POST', body: new FormData(f) });
        toast('Versão nova guardada'); refreshBadge(); return renderRepo();
      }
      if (f.id === 'gedBuscaF') return doSearch(form(f).q);
      if (f.id === 'gedTplF') {
        const id = f.dataset.id;
        await api(id ? `/api/ged/modelos/${id}` : '/api/ged/modelos', { method: id ? 'PUT' : 'POST', body: form(f) });
        toast('Modelo salvo'); el('gedTplForm').innerHTML = ''; return renderTemplates();
      }
      if (f.id === 'gedGenF') {
        const d = await api(`/api/ged/modelos/${f.dataset.id}/gerar`, { method: 'POST', body: genBody(f) });
        toast(`${d.code} gerado e guardado`); window.open(`/api/ged/documentos/${d.id}/arquivo?view=1`, '_blank', 'noopener');
        gx.open = d.id; return go('gedRepo');
      }
    } catch (err) { return fail(err); }
    return null;
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/ged/resumo');
      $('#btnGed').classList.remove('hidden');
      const n = (s.vencidos || 0) + (s.vencendo || 0);
      const c = $('#gedBadge'); c.textContent = n; c.classList.toggle('hidden', !n);
    } catch { $('#btnGed').classList.add('hidden'); } // sem permissão: esconde o botão
  }
  $('#btnGed').onclick = () => open();
  setTimeout(refreshBadge, 7000);
  setInterval(refreshBadge, 600000);
  window.openGed = open;
})();
