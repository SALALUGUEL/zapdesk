// 🤝 Licenciados e franquias (Missão M22): cadastro de licenciados (razão social, CNPJ, contato, responsável cifrado,
// plano, situação, contrato, documentos cifrados e histórico), planos (módulos incluídos e limites; valores
// "definir (P-22)" até a SAL decidir), territórios com aviso de conflito (duas licenças ativas na mesma cidade) e
// indicadores de uso × limite (somente leitura), mais o relatório do que seria devido (nenhuma cobrança é gerada).
// Só aparece para a matriz (SAL) com "Licenciamento: ver"; alterar exige "Licenciamento: gerenciar".
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/LICENCIAMENTO.md
(() => {
  const lx = { meta: null, open: null, filter: { status: '', q: '' }, planEdit: null };
  const el = (id) => $(`#${id}`);
  const fail = (err) => dsToast(err.message, 'danger');
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const COLORS = { ok: ['#2e7d32', '#e8f5e9'], warn: ['#b8860b', '#fff8e1'], bad: ['#b42318', '#fdecea'], info: ['#3b5bdb', '#edf2ff'], off: ['#6b7280', '#f3f4f6'] };
  const tag = (kind, label) => { const [c, bg] = COLORS[kind] || COLORS.off; return `<span class="fr-al" style="background:${bg};color:${c};font-weight:600">${esc(label)}</span>`; };
  const ST_KIND = { prospeccao: 'info', ativo: 'ok', suspenso: 'warn', encerrado: 'off' };
  const p22 = (s) => (s && /definir/.test(s) ? tag('warn', s) : esc(s)); // valor ainda não definido pela SAL (pendência P-22 do dono)
  const form = (f) => Object.fromEntries(new FormData(f).entries());
  const card = (inner) => `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0">${inner}</div>`;
  const limit = (x) => (x.max == null ? `${x.used} <small class="muted">/ limite: ${esc(lx.meta?.p22 || 'a definir pela SAL')}</small>` : `${x.used} / ${x.max} ${x.over ? tag('bad', 'acima do limite') : x.at_limit ? tag('warn', 'no limite') : ''}`);
  const manage = () => !!lx.meta?.can_manage;

  function pane(id) {
    $$('#licenTabs button').forEach((b) => b.classList.toggle('active', b.dataset.licenpane === id));
    $$('#licenDlg .licen-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#licenDlg').scrollTop = 0;
  }
  async function open(tab) {
    try { lx.meta = await api('/api/licenciamento/meta'); } catch (err) { return dsToast(err.message, 'danger'); }
    if (!$('#licenDlg').open) $('#licenDlg').showModal();
    go(tab || 'licenLista');
  }
  function go(tab) { pane(tab); ({ licenLista: renderList, licenPlanos: renderPlans, licenTerr: renderTerritories, licenInd: renderIndicators, licenRegras: renderRules })[tab]?.(); }
  const planOpts = (cur) => `<option value="">— sem plano —</option>${lx.meta.plans.filter((p) => p.status === 'ativo' || p.id === Number(cur)).map((p) => `<option value="${p.id}"${p.id === Number(cur) ? ' selected' : ''}>${esc(p.name)}${p.status !== 'ativo' ? ' (arquivado)' : ''}</option>`).join('')}`;

  // ======================================================== LICENCIADOS
  async function renderList() {
    const box = el('licenLista');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api(`/api/licenciamento/licenciados?${qs(lx.filter)}`); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const rows = r.list.map((l) => `<tr data-lic="${l.id}" style="cursor:pointer">
      <td><b>${esc(l.nome_fantasia || l.razao_social)}</b>${l.nome_fantasia ? `<br><small class="muted">${esc(l.razao_social)}</small>` : ''}</td>
      <td><small>${esc(l.cnpj)}</small></td>
      <td>${tag(ST_KIND[l.status], l.status_label)}${l.contract_expired ? ` ${tag('bad', 'contrato vencido')}` : ''}</td>
      <td>${esc(l.plan_name || '—')}</td>
      <td><small>${l.territories.map((t) => `${esc(t.cidade)}/${esc(t.uf)}`).join(', ') || '—'}</small>${l.conflicts.length ? `<br>${tag('bad', `⚠️ ${l.conflicts.length} conflito(s)`)}` : ''}</td>
      <td><small>${brDate(l.contract_start)} → ${brDate(l.contract_end)}</small></td>
      <td>${l.limits.any_over ? tag('bad', 'acima do limite') : ''}</td></tr>`).join('');
    box.innerHTML = `<p class="muted small-note">Cada licenciado ganha uma empresa própria e isolada na plataforma (sem login por enquanto). Dados pessoais do responsável ficam cifrados. Nenhuma cobrança é gerada aqui.</p>
      <div class="row wrap" style="gap:6px;margin:6px 0">
        <input id="licenQ" placeholder="Buscar por nome ou CNPJ" value="${esc(lx.filter.q)}" style="max-width:240px" />
        <select id="licenSt">${opt(lx.meta.status, lx.filter.status, 'Todas as situações')}</select>
        ${manage() ? '<button type="button" class="btn primary" data-lc="novo">➕ Novo licenciado</button>' : ''}
      </div>
      <div id="licenForm"></div><div id="licenDetail"></div>
      <div class="table-wrap"><table class="table com-table"><tr><th>Licenciado</th><th>CNPJ</th><th>Situação</th><th>Plano</th><th>Território</th><th>Contrato</th><th></th></tr>
      ${rows || '<tr><td colspan="7" class="muted">Nenhum licenciado cadastrado.</td></tr>'}</table></div>`;
    $('#licenQ').onchange = () => { lx.filter.q = $('#licenQ').value; renderList(); };
    $('#licenSt').onchange = () => { lx.filter.status = $('#licenSt').value; renderList(); };
    if (lx.open) showDetail(lx.open);
  }
  function licForm(l = null) {
    const r = l?.responsavel || {};
    el('licenForm').innerHTML = card(`<form id="licenF" data-id="${l?.id || ''}" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px">
      <b style="grid-column:1/-1">${l ? 'Editar licenciado' : 'Novo licenciado'}</b>
      <label>Razão social*<input name="razao_social" required value="${esc(l?.razao_social || '')}" /></label>
      <label>Nome fantasia<input name="nome_fantasia" value="${esc(l?.nome_fantasia || '')}" /></label>
      <label>CNPJ*<input name="cnpj" required value="${esc(l?.cnpj || '')}" /></label>
      <label>E-mail da empresa<input name="email" type="email" value="${esc(l?.email || '')}" /></label>
      <label>Telefone da empresa<input name="telefone" value="${esc(l?.telefone || '')}" /></label>
      <label>Plano<select name="plan_id">${planOpts(l?.plan_id)}</select></label>
      <label>Início do contrato<input name="contract_start" type="date" value="${esc(l?.contract_start || '')}" /></label>
      <label>Fim do contrato<input name="contract_end" type="date" value="${esc(l?.contract_end || '')}" /></label>
      <b style="grid-column:1/-1">Responsável <small class="muted">(guardado cifrado; não vai para relatórios nem logs)</small></b>
      <label>Nome<input name="responsavel_nome" autocomplete="off" value="${esc(r.nome || '')}" /></label>
      <label>CPF<input name="responsavel_cpf" autocomplete="off" value="${esc(r.cpf || '')}" /></label>
      <label>E-mail<input name="responsavel_email" type="email" autocomplete="off" value="${esc(r.email || '')}" /></label>
      <label>Telefone<input name="responsavel_telefone" autocomplete="off" value="${esc(r.telefone || '')}" /></label>
      <label style="grid-column:1/-1">Observações<textarea name="notes" rows="2">${esc(l?.notes || '')}</textarea></label>
      <div style="grid-column:1/-1" class="row"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-lc="cancelar-form">Cancelar</button></div>
    </form>`);
    el('licenForm').scrollIntoView({ block: 'nearest' });
  }
  async function showDetail(id) {
    let l;
    try { l = await api(`/api/licenciamento/licenciados/${id}`); } catch (err) { lx.open = null; return fail(err); }
    lx.open = l.id;
    const r = l.responsavel || {};
    const statusBtns = manage() ? Object.entries(lx.meta.status).filter(([k]) => k !== l.status).map(([k, v]) => `<button type="button" class="btn small" data-lc="situacao" data-st="${k}">→ ${esc(v)}</button>`).join(' ') : '';
    const terr = l.territories.map((t) => `<li>${esc(t.cidade)}/${esc(t.uf)} ${l.conflicts.some((c) => c.cidade === t.cidade && c.uf === t.uf) ? tag('bad', `conflito com ${l.conflicts.filter((c) => c.cidade === t.cidade && c.uf === t.uf).map((c) => c.other_name).join(', ')}`) : ''} ${manage() ? `<button type="button" class="link" data-lc="rm-terr" data-id="${t.id}">remover</button>` : ''}</li>`).join('');
    const docs = l.documents.map((d) => `<tr><td>${esc(d.title)}</td><td><small>${esc(d.file_name || '')}</small></td><td><small>${dt(d.created_at)}${d.created_by_name ? ` · ${esc(d.created_by_name)}` : ''}</small></td><td>${d.status === 'ativo' ? '' : tag('off', 'arquivado')}</td>
      <td><a class="btn small" href="/api/licenciamento/documentos/${d.id}/arquivo?view=1" target="_blank" rel="noopener">📄 Abrir</a> ${manage() && d.status === 'ativo' ? `<button type="button" class="link" data-lc="arq-doc" data-id="${d.id}">arquivar</button>` : ''}</td></tr>`).join('');
    const plan = l.plan;
    el('licenDetail').innerHTML = card(`<div class="row" style="justify-content:space-between"><b>${esc(l.nome_fantasia || l.razao_social)}</b> <button type="button" class="link" data-lc="fechar">✕ fechar</button></div>
      <p class="muted small-note">${esc(l.razao_social)} · CNPJ ${esc(l.cnpj)} · ${tag(ST_KIND[l.status], l.status_label)} · empresa nº ${l.tenant_company_id} na plataforma${l.contract_expired ? ` · ${tag('bad', 'contrato vencido')}` : ''}</p>
      <p>Contato: ${esc(l.email || '—')} · ${esc(fmtTel(l.telefone) || '—')} · Contrato ${brDate(l.contract_start)} → ${brDate(l.contract_end)}</p>
      <p>Responsável: ${esc(r.nome || '—')}${r.cpf ? ` · CPF ${esc(r.cpf)}` : ''}${r.email ? ` · ${esc(r.email)}` : ''}${r.telefone ? ` · ${esc(fmtTel(r.telefone))}` : ''}</p>
      ${l.notes ? `<p class="muted">${esc(l.notes)}</p>` : ''}
      ${manage() ? `<div class="row wrap" style="gap:6px"><button type="button" class="btn small" data-lc="editar">✏️ Editar</button> ${statusBtns}</div>` : ''}
      <h4 class="pane-title">📑 Plano</h4>
      ${plan ? `<p><b>${esc(plan.name)}</b> · ${plan.modules.length} módulo(s) · adesão ${p22(plan.adhesion_fee_text)} · mensalidade ${p22(plan.monthly_fee_text)} · royalty ${p22(plan.royalty_text)}</p>
        <p><small class="muted">${plan.modules_labels.map(esc).join(' · ') || 'nenhum módulo marcado'}</small></p>` : '<p class="muted">Sem plano.</p>'}
      <p>Uso × limite: usuários ${limit(l.limits.users)} · carros ${limit(l.limits.vehicles)} · unidades ${limit(l.limits.units)}</p>
      <h4 class="pane-title">🗺️ Território</h4>
      <ul style="margin:4px 0 4px 18px">${terr || '<li class="muted">nenhuma cidade</li>'}</ul>
      ${manage() ? `<form id="licenTerrF" class="row wrap" style="gap:6px"><input name="cidade" placeholder="Cidade (várias: separe com ;)" style="max-width:260px" /><select name="uf" required>${lx.meta.ufs.map((u) => `<option>${u}</option>`).join('')}</select><label class="small-note"><input type="checkbox" name="todo_estado" value="1" /> ${esc(lx.meta.whole_uf_label || 'Todo o estado')}</label><button class="btn small">➕ Incluir</button></form>
        <p class="muted small-note">Exclusividade territorial: ${esc(lx.meta.terr_modes?.[lx.meta.territory_mode] || 'Só avisar')} (aba 🛡️ Regras).</p>` : ''}
      <h4 class="pane-title">📎 Documentos <small class="muted">(cifrados)</small></h4>
      ${docs ? `<div class="table-wrap"><table class="table com-table">${docs}</table></div>` : '<p class="muted">Nenhum documento.</p>'}
      ${manage() ? `<form id="licenDocF" class="row wrap" style="gap:6px"><input name="title" placeholder="Título (ex.: contrato assinado)" required style="max-width:240px" /><input type="file" name="file" accept="application/pdf,image/*" required /><button class="btn small">📎 Anexar</button></form>` : ''}
      <h4 class="pane-title">🕘 Histórico</h4>
      <ul style="margin:4px 0 4px 18px">${l.events.map((e) => `<li><small>${dt(e.at)}${e.user_name ? ` · ${esc(e.user_name)}` : ''}</small> — ${esc(e.body)}</li>`).join('')}</ul>`);
    lx.current = l;
    el('licenDetail').scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== PLANOS
  async function renderPlans() {
    const box = el('licenPlanos');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/licenciamento/planos?status='); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    lx.plans = r.list;
    const lim = (v) => (v == null ? `<small class="muted">${esc(lx.meta.p22)}</small>` : v);
    box.innerHTML = `<p class="muted small-note">Valores, royalties e cláusulas são definidos pela SAL. Enquanto não forem, aparecem como "${esc(lx.meta.p22)}" — o sistema não sugere nenhum valor.</p>
      ${manage() ? '<button type="button" class="btn primary" data-lc="novo-plano">➕ Novo plano</button>' : ''}
      <div id="licenPlanF"></div>
      <div class="table-wrap"><table class="table com-table"><tr><th>Plano</th><th>Módulos</th><th>Usuários</th><th>Carros</th><th>Unidades</th><th>Adesão</th><th>Mensalidade</th><th>Royalty</th><th>Licenciados</th><th></th></tr>
      ${r.list.map((p) => `<tr><td><b>${esc(p.name)}</b> ${p.status !== 'ativo' ? tag('off', 'arquivado') : ''}${p.limit_mode === 'bloquear' ? ` ${tag('warn', 'bloqueia acima do limite')}` : ''}${p.description ? `<br><small class="muted">${esc(p.description)}</small>` : ''}</td>
        <td><small title="${esc(p.modules_labels.join(', '))}">${p.modules.length}</small></td><td>${lim(p.max_users)}</td><td>${lim(p.max_vehicles)}</td><td>${lim(p.max_units)}</td>
        <td>${p22(p.adhesion_fee_text)}</td><td>${p22(p.monthly_fee_text)}</td><td>${p22(p.royalty_text)}</td><td>${p.licensees}</td>
        <td>${manage() && p.status === 'ativo' ? `<button type="button" class="btn small" data-lc="editar-plano" data-id="${p.id}">Editar</button> <button type="button" class="link" data-lc="arq-plano" data-id="${p.id}">arquivar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="10" class="muted">Nenhum plano cadastrado.</td></tr>'}</table></div>
      <h4 class="pane-title">💵 O que seria devido (relatório)</h4><div id="licenRoy"><p class="muted">Carregando…</p></div>`;
    try {
      const roy = await api('/api/licenciamento/royalties');
      el('licenRoy').innerHTML = `<p class="muted small-note">${esc(roy.note)}</p>${roy.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Licenciado ativo</th><th>Plano</th><th>Mensalidade</th><th>Royalty</th></tr>
        ${roy.list.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.plan_name || '—')}</td><td>${p22(x.monthly_fee_text)}</td><td>${p22(x.royalty_text)}</td></tr>`).join('')}</table></div>
        <p>${roy.total_monthly_cents == null ? tag('warn', `Total: ${lx.meta.p22}`) : `Total das mensalidades definidas: <b>${(roy.total_monthly_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</b>`}${roy.pending_values ? ` · ${roy.pending_values} sem valor definido` : ''}</p>` : '<p class="muted">Nenhum licenciado ativo.</p>'}`;
    } catch (err) { el('licenRoy').innerHTML = `<p>${esc(err.message)}</p>`; }
    royMensal(); // 119
  }
  // 119: relatório MENSAL do que seria devido (mensalidade, adesão no mês do início, royalty sobre a base informada)
  async function royMensal(mes) {
    const host = el('licenRoy');
    if (!host) return;
    let box = el('licenRoyMes');
    if (!box) { box = document.createElement('div'); box.id = 'licenRoyMes'; host.after(box); }
    const m = mes || new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 7);
    let r;
    try { r = await api(`/api/licenciamento/devido?mes=${encodeURIComponent(m)}`); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    box.innerHTML = `<h4 class="pane-title">📅 Por mês</h4>
      <div class="rep-filters"><label>Mês <input type="month" id="licenRoyM" value="${esc(r.month)}" /></label> <a class="btn small" href="/api/licenciamento/devido.csv?mes=${encodeURIComponent(r.month)}">⬇️ CSV</a></div>
      <p class="muted small-note">${esc(r.note)}</p>
      ${r.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Licenciado</th><th>Mensalidade</th><th>Adesão</th><th>Royalty</th><th>Base do mês</th><th>Total calculável</th></tr>
      ${r.list.map((x) => `<tr><td><b>${esc(x.name)}</b><br><small class="muted">${esc(x.plan_name || '—')}</small></td><td>${p22(x.monthly_fee_text)}</td><td>${p22(x.adhesion_fee_text)}</td>
        <td>${p22(x.royalty_text)}${x.royalty_pct != null ? `<br><small class="muted">${String(x.royalty_pct).replace('.', ',')}%${x.royalty_base_label ? ` sobre ${esc(x.royalty_base_label)}` : ''}</small>` : ''}</td>
        <td>${manage() ? `<input data-roybase="${x.id}" inputmode="decimal" style="width:110px" value="${x.base_cents == null ? '' : (x.base_cents / 100).toFixed(2).replace('.', ',')}" placeholder="informar" title="${esc(x.base_note || 'Base do royalty no mês (ex.: faturamento declarado)')}" />` : (x.base_cents == null ? '—' : brl(x.base_cents))}</td>
        <td>${brl(x.total_cents)}${x.complete ? '' : ` ${tag('warn', 'incompleto')}`}</td></tr>`).join('')}</table></div>
      <p>Total calculável: <b>${brl(r.total_cents)}</b>${r.incompletos ? ` · ${r.incompletos} com valor a definir/informar` : ''}</p>` : '<p class="muted">Nenhum licenciado ativo.</p>'}`;
    el('licenRoyM').onchange = (e) => royMensal(e.target.value);
    box.querySelectorAll('[data-roybase]').forEach((i) => i.onchange = async () => {
      try { await api(`/api/licenciamento/devido/${i.dataset.roybase}/base`, { method: 'PUT', body: { mes: r.month, base: i.value } }); royMensal(r.month); } catch (err) { dsToast(err.message, 'danger'); }
    });
  }
  function planForm(p = null) {
    const mods = new Set(p?.modules || []);
    const val = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
    el('licenPlanF').innerHTML = card(`<form id="licenPlanForm" data-id="${p?.id || ''}" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px">
      <b style="grid-column:1/-1">${p ? 'Editar plano' : 'Novo plano'}</b>
      <label>Nome*<input name="name" required value="${esc(p?.name || '')}" /></label>
      <label style="grid-column:span 2">Descrição<input name="description" value="${esc(p?.description || '')}" /></label>
      <fieldset style="grid-column:1/-1;border:1px solid var(--line,#ddd);border-radius:8px;padding:6px 10px"><legend>Módulos incluídos</legend>
        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:2px">${Object.entries(lx.meta.modules).map(([k, v]) => `<label><input type="checkbox" name="mod" value="${k}"${mods.has(k) ? ' checked' : ''} /> ${esc(v)}</label>`).join('')}</div></fieldset>
      <label>Limite de usuários<input name="max_users" inputmode="numeric" placeholder="${esc(lx.meta.p22)}" value="${p?.max_users ?? ''}" /></label>
      <label>Limite de carros<input name="max_vehicles" inputmode="numeric" placeholder="${esc(lx.meta.p22)}" value="${p?.max_vehicles ?? ''}" /></label>
      <label>Limite de unidades<input name="max_units" inputmode="numeric" placeholder="${esc(lx.meta.p22)}" value="${p?.max_units ?? ''}" /></label>
      <label>Ao passar do limite<select name="limit_mode">${opt(lx.meta.limit_modes || { avisar: 'Só avisar (padrão)' }, p?.limit_mode || 'avisar')}</select></label>
      <b style="grid-column:1/-1">Valores <small class="muted">(a SAL preenche; vazio = ${esc(lx.meta.p22)})</small></b>
      <label>Taxa de adesão (R$)<input name="adhesion_fee" inputmode="decimal" placeholder="${esc(lx.meta.p22)}" value="${val(p?.adhesion_fee_cents)}" /></label>
      <label>Mensalidade (R$)<input name="monthly_fee" inputmode="decimal" placeholder="${esc(lx.meta.p22)}" value="${val(p?.monthly_fee_cents)}" /></label>
      <label>Royalty (%)<input name="royalty_pct" inputmode="decimal" placeholder="${esc(lx.meta.p22)}" value="${p?.royalty_pct ?? ''}" /></label>
      <label>Base do royalty<input name="royalty_base" placeholder="${esc(lx.meta.p22)}" value="${esc(p?.royalty_base || '')}" /></label>
      <label style="grid-column:1/-1">Observações comerciais<textarea name="terms_note" rows="2">${esc(p?.terms_note || '')}</textarea></label>
      <div style="grid-column:1/-1" class="row"><button class="btn primary">Salvar plano</button> <button type="button" class="btn" data-lc="cancelar-plano">Cancelar</button></div>
    </form>`);
  }

  // ======================================================== TERRITÓRIOS
  async function renderTerritories() {
    const box = el('licenTerr');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/licenciamento/territorios'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    box.innerHTML = `<p class="muted small-note">Cada cidade com quem a tem. Duas licenças <b>ativas</b> na mesma cidade (ou uma com a UF inteira) geram conflito. Exclusividade: <b>${esc(lx.meta.terr_modes?.[r.mode] || 'Só avisar')}</b> (mude na aba 🛡️ Regras; o modelo comercial ainda vai ser definido pela SAL). Para incluir ou remover cidades, abra o licenciado.</p>
      ${r.conflicts ? `<p>${tag('bad', `⚠️ ${r.conflicts} cidade(s) com conflito`)}</p>` : `<p>${tag('ok', 'Nenhum conflito de território')}</p>`}
      <div class="table-wrap"><table class="table com-table"><tr><th>Cidade</th><th>UF</th><th>Licenciados</th><th></th></tr>
      ${r.list.map((c) => `<tr><td>${esc(c.cidade)}</td><td>${esc(c.uf)}</td><td>${c.licensees.map((x) => `${esc(x.name)} ${tag(ST_KIND[x.status], x.status_label)}`).join('<br>')}</td><td>${c.conflict ? tag('bad', 'conflito') : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nenhuma cidade cadastrada.</td></tr>'}</table></div>`;
  }

  // ======================================================== INDICADORES
  async function renderIndicators() {
    const box = el('licenInd');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/licenciamento/indicadores'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const kpi = (label, v, kind = '') => `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:8px 12px;min-width:130px"><small class="muted">${esc(label)}</small><div style="font-size:1.4em;font-weight:700${kind === 'bad' && v ? ';color:#b42318' : ''}">${v}</div></div>`;
    box.innerHTML = `<div class="row wrap" style="gap:8px">${kpi('Ativos', r.ativos)}${kpi('Prospecção', r.prospeccao)}${kpi('Suspensos', r.suspensos)}${kpi('Encerrados', r.encerrados)}${kpi('Planos ativos', r.planos)}${kpi('Conflitos de território', r.conflitos_territorio, 'bad')}${kpi('Acima do limite', r.acima_do_limite, 'bad')}${kpi('Contratos vencidos', r.contratos_vencidos, 'bad')}</div>
      <p class="muted small-note">Somente leitura: usuários ativos, carros em operação e unidades ativas na empresa de cada licenciado, comparados com os limites do plano. O bloqueio ao passar do limite é opção de cada plano (padrão: só avisar) — veja a aba 🛡️ Regras.</p>
      <div class="table-wrap"><table class="table com-table"><tr><th>Licenciado</th><th>Situação</th><th>Plano</th><th>Módulos</th><th>Usuários</th><th>Carros</th><th>Unidades</th></tr>
      ${r.list.map((x) => `<tr><td>${esc(x.name)}</td><td>${tag(ST_KIND[x.status], x.status_label)}</td><td>${esc(x.plan_name || '—')}</td><td>${x.modules}</td><td>${limit(x.limits.users)}</td><td>${limit(x.limits.vehicles)}</td><td>${limit(x.limits.units)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhum licenciado ativo ou suspenso.</td></tr>'}</table></div>`;
  }

  // ======================================================== REGRAS (126): opções desligadas por padrão
  async function renderRules() {
    const box = el('licenRegras');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let o, lim, exc, ov;
    try {
      [o, lim, exc, ov] = await Promise.all([api('/api/licenciamento/opcoes'), api('/api/licenciamento/limites'), api('/api/licenciamento/excecoes'), api('/api/licenciamento/sobreposicoes')]);
    } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    lx.rules = o;
    const dis = o.can_manage ? '' : ' disabled';
    const limCell = (s) => (s.max == null ? `${s.used} <small class="muted">/ ${esc(lx.meta.p22)}</small>` : `${s.used} / ${s.max}${s.extra ? ` <small class="muted">(+${s.extra} exceção)</small>` : ''} ${s.at_limit ? tag(s.mode === 'bloquear' ? 'bad' : 'warn', s.mode === 'bloquear' ? 'bloqueado' : 'no limite') : ''}`);
    box.innerHTML = `<p class="muted small-note">${esc(o.note)}</p>
      ${card(`<form id="licenOptF" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:8px">
        <label>Sobreposição de território com licenciado ativo<select name="territorio_modo"${dis}>${opt(o.territorio_modos, o.territorio_modo)}</select></label>
        <label style="align-self:end"><input type="checkbox" name="bloquear_modulos" value="1"${o.bloquear_modulos ? ' checked' : ''}${dis} /> Bloquear os módulos fora do plano para a equipe dos licenciados <small class="muted">(nunca afeta a SAL nem o atendimento)</small></label>
        ${o.can_manage ? '<div style="grid-column:1/-1"><button class="btn primary">Salvar opções</button></div>' : ''}
      </form>
      <details><summary class="small-note">Rotas afetadas</summary><p class="small-note muted">Limites: ${o.rotas_limite.map((x) => `${esc(x.rota)} (${esc(x.recurso)})`).join(' · ')}</p>
        <p class="small-note muted">Módulos: ${o.rotas_modulo.map((x) => `${esc(x.rota)} → ${esc(x.modulo_label)}${x.so_alteracoes ? ' (só alterações)' : ''}`).join(' · ')}</p></details>`)}
      <h4 class="pane-title">📏 Limites do plano (plano + exceções)</h4>
      <p class="muted small-note">"Ao passar do limite" é escolhido em cada plano (aba 📑 Planos). Só avisar = o cadastro segue e a SAL é avisada no registro de auditoria; bloquear = a equipe do licenciado recebe a mensagem e não cadastra.</p>
      <div class="table-wrap"><table class="table com-table"><tr><th>Licenciado</th><th>Plano</th><th>Usuários</th><th>Carros</th><th>Unidades</th><th>Ao passar</th></tr>
      ${lim.list.map((x) => `<tr><td>${esc(x.name)} ${tag(ST_KIND[x.status], x.status_label)}</td><td>${esc(x.plan_name || '—')}</td>${x.limits.map((s) => `<td>${limCell(s)}</td>`).join('')}<td>${esc(o.limit_modes[x.limits[0].mode])}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhum licenciado ativo ou suspenso.</td></tr>'}</table></div>
      <h4 class="pane-title">🔓 Exceções ao limite</h4>
      ${o.can_except ? `<form id="licenExcF" class="row wrap" style="gap:6px"><select name="licensee_id" required>${lim.list.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>
        <select name="resource">${opt(o.resources, 'users')}</select><input name="extra" inputmode="numeric" placeholder="Quantos a mais" required style="max-width:120px" />
        <label class="small-note">Válida até <input type="date" name="valid_until" /></label><input name="reason" placeholder="Motivo (obrigatório)" required style="min-width:240px" /><button class="btn small">Liberar exceção</button></form>` : '<p class="muted small-note">Só o administrador da SAL libera exceção.</p>'}
      ${window.avisoTetoHtml?.(exc, 'exceções de limite', 'As em vigor vêm primeiro.') || ''}<div class="table-wrap"><table class="table com-table"><tr><th>Licenciado</th><th>Recurso</th><th>A mais</th><th>Validade</th><th>Motivo</th><th>Quem</th><th></th></tr>
      ${exc.list.map((e) => `<tr><td>${esc(e.licensee_name)}</td><td>${esc(e.resource_label)}</td><td>+${e.extra}</td><td>${e.valid_until ? brDate(e.valid_until) : 'até revogar'}</td><td>${esc(e.reason)}${e.revoked_at ? `<br><small class="muted">revogada: ${esc(e.revoke_reason || '')}</small>` : ''}</td>
        <td><small>${esc(e.created_by_name || '')} · ${dt(e.created_at)}</small></td><td>${e.vigente ? tag('ok', 'vigente') : tag('off', e.revoked_at ? 'revogada' : 'vencida')} ${e.vigente && o.can_except ? `<button type="button" class="link" data-lc="revogar-exc" data-id="${e.id}">revogar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhuma exceção.</td></tr>'}</table></div>
      <h4 class="pane-title">🗺️ Sobreposições de território</h4>
      <p>${ov.conflitos ? tag('bad', `${ov.conflitos} conflito(s) entre ativos`) : tag('ok', 'Nenhum conflito entre ativos')} ${ov.potenciais ? tag('warn', `${ov.potenciais} potencial(is)`) : ''} · modo: <b>${esc(ov.modo_label)}</b> · <a href="/api/licenciamento/sobreposicoes.csv">⬇️ CSV</a></p>
      <div class="table-wrap"><table class="table com-table"><tr><th>UF</th><th>Área</th><th>Licenciado A</th><th>Licenciado B</th><th>Tipo</th></tr>
      ${ov.list.map((x) => `<tr><td>${esc(x.uf)}</td><td>${esc(x.area)}</td><td>${esc(x.a.name)} <small class="muted">(${esc(x.a.territorio)})</small> ${tag(ST_KIND[x.a.status], x.a.status_label)}</td><td>${esc(x.b.name)} <small class="muted">(${esc(x.b.territorio)})</small> ${tag(ST_KIND[x.b.status], x.b.status_label)}</td><td>${x.tipo === 'conflito' ? tag('bad', 'conflito') : tag('warn', 'potencial')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhuma sobreposição.</td></tr>'}</table></div>`;
  }

  // ======================================================== EVENTOS
  $$('#licenTabs button').forEach((b) => { b.onclick = () => go(b.dataset.licenpane); });
  $('#licenDlg').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-lc]');
    if (!b) { const row = ev.target.closest('[data-lic]'); if (row) showDetail(row.dataset.lic); return; }
    const a = b.dataset.lc;
    if (a === 'novo') return licForm();
    if (a === 'cancelar-form') { el('licenForm').innerHTML = ''; return; }
    if (a === 'fechar') { lx.open = null; el('licenDetail').innerHTML = ''; return; }
    if (a === 'editar') return licForm(lx.current);
    if (a === 'situacao') {
      const st = b.dataset.st;
      let reason = '';
      if (['suspenso', 'encerrado'].includes(st)) { reason = (await cxPrompt({ titulo: 'Licenciados', texto: `Motivo para ${lx.meta.status[st].toLowerCase()}:`, rotulo: 'Resposta' })) || ''; if (!reason.trim()) return; } else if (!(await dsConfirm({ titulo: 'Licenciados', texto: `Mudar a situação para ${lx.meta.status[st]}?` }))) return;
      try {
        const r = await api(`/api/licenciamento/licenciados/${lx.open}/situacao`, { method: 'POST', body: { status: st, reason } });
        toast('Situação alterada'); if (r.warnings?.length) dsToast(r.warnings.join('\n'), 'warn');
        refreshBadge(); return renderList();
      } catch (err) { return fail(err); }
    }
    if (a === 'rm-terr') {
      if (!(await dsConfirm({ titulo: 'Licenciados', texto: 'Remover esta cidade do território? (fica registrado no histórico)' }))) return;
      try { await api(`/api/licenciamento/territorios/${b.dataset.id}/remover`, { method: 'POST', body: {} }); toast('Cidade removida'); refreshBadge(); return showDetail(lx.open); } catch (err) { return fail(err); }
    }
    if (a === 'arq-doc') {
      if (!(await dsConfirm({ titulo: 'Licenciados', texto: 'Arquivar este documento? (o arquivo é mantido)' }))) return;
      try { await api(`/api/licenciamento/documentos/${b.dataset.id}/arquivar`, { method: 'POST', body: {} }); toast('Documento arquivado'); return showDetail(lx.open); } catch (err) { return fail(err); }
    }
    if (a === 'revogar-exc') {
      const reason = (await cxPrompt({ titulo: 'Licenciados', rotulo: 'Motivo da revogação:' })) || '';
      if (!reason.trim()) return;
      try { await api(`/api/licenciamento/excecoes/${b.dataset.id}/revogar`, { method: 'POST', body: { reason } }); toast('Exceção revogada'); return renderRules(); } catch (err) { return fail(err); }
    }
    if (a === 'novo-plano') return planForm();
    if (a === 'cancelar-plano') { el('licenPlanF').innerHTML = ''; return; }
    if (a === 'editar-plano') return planForm(lx.plans.find((p) => p.id === Number(b.dataset.id)));
    if (a === 'arq-plano') {
      if (!(await dsConfirm({ titulo: 'Licenciados', texto: 'Arquivar este plano?' }))) return;
      try { await api(`/api/licenciamento/planos/${b.dataset.id}/arquivar`, { method: 'POST', body: {} }); toast('Plano arquivado'); lx.meta = await api('/api/licenciamento/meta'); return renderPlans(); } catch (err) { return fail(err); }
    }
  });
  $('#licenDlg').addEventListener('submit', async (ev) => {
    const f = ev.target; ev.preventDefault();
    try {
      if (f.id === 'licenF') {
        const body = form(f);
        const id = f.dataset.id;
        const r = await api(id ? `/api/licenciamento/licenciados/${id}` : '/api/licenciamento/licenciados', { method: id ? 'PUT' : 'POST', body });
        toast(id ? 'Licenciado salvo' : 'Licenciado cadastrado'); el('licenForm').innerHTML = ''; lx.open = r.id; refreshBadge(); return renderList();
      }
      if (f.id === 'licenOptF') {
        const raw = form(f);
        await api('/api/licenciamento/opcoes', { method: 'PUT', body: { territorio_modo: raw.territorio_modo, bloquear_modulos: raw.bloquear_modulos === '1' } });
        toast('Opções salvas'); lx.meta = await api('/api/licenciamento/meta'); return renderRules();
      }
      if (f.id === 'licenExcF') {
        await api('/api/licenciamento/excecoes', { method: 'POST', body: form(f) });
        toast('Exceção liberada (registrada no histórico e na auditoria)'); return renderRules();
      }
      if (f.id === 'licenTerrF') {
        const r = await api(`/api/licenciamento/licenciados/${lx.open}/territorios`, { method: 'POST', body: form(f) });
        toast(r.itens?.length > 1 ? `${r.itens.length} cidades incluídas` : 'Território incluído'); if (r.warnings?.length) dsToast(r.warnings.join('\n'), 'warn'); refreshBadge(); return showDetail(lx.open);
      }
      if (f.id === 'licenDocF') {
        const fd = new FormData(f);
        await api(`/api/licenciamento/licenciados/${lx.open}/documentos`, { method: 'POST', body: fd });
        toast('Documento anexado (cifrado)'); return showDetail(lx.open);
      }
      if (f.id === 'licenPlanForm') {
        const raw = form(f);
        delete raw.mod;
        const body = { ...raw, modules: $$('input[name="mod"]:checked', f).map((x) => x.value) };
        const id = f.dataset.id;
        await api(id ? `/api/licenciamento/planos/${id}` : '/api/licenciamento/planos', { method: id ? 'PUT' : 'POST', body });
        toast('Plano salvo'); lx.meta = await api('/api/licenciamento/meta'); return renderPlans();
      }
    } catch (err) { return fail(err); }
    return null;
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/licenciamento/resumo');
      $('#btnLicenciados').classList.remove('hidden');
      const n = (s.conflitos_territorio || 0) + (s.acima_do_limite || 0) + (s.contratos_vencidos || 0);
      const c = $('#licenBadge'); c.textContent = n; c.classList.toggle('hidden', !n);
    } catch { $('#btnLicenciados').classList.add('hidden'); } // fora da matriz ou sem permissão: esconde o botão
  }
  $('#btnLicenciados').onclick = () => open();
  setTimeout(refreshBadge, 4250); // 211 (P-206c): era 6500 ms — espera só para escalonar as consultas da abertura; encurtada
  setInterval(refreshBadge, 600000);
  window.openLicenciamento = open;
})();
