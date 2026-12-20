// Empresa ativa (multi-CNPJ) — migração 111 (docs/EMPRESAS.md › "Empresa ativa").
// - Seletor no topo para quem tem acesso a mais de uma empresa; trocar recarrega a página já na empresa escolhida.
// - Quem está com outra empresa que não a principal ativa não tem o atendimento do WhatsApp (as conversas são da
//   empresa principal): a lista de conversas some e fica um aviso; os módulos seguem pelo botão Módulos.
// - "🏢 Acessos a outras empresas" (menu do usuário) para quem pode liberar (empresas.acessos, na empresa principal).
(() => {
  const ea$ = (s, el = document) => el.querySelector(s);
  const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const call = async (url, opts = {}) => {
    const res = await fetch(url, { ...opts, headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Erro'), { data });
    return data;
  };
  const aviso = (t) => dsToast(t, 'ok');
  let estado = null;

  async function init() {
    try { estado = await call('/api/empresa-ativa'); } catch { return; }
    renderSeletor();
    if (estado.pode_liberar) addMenuAcessos();
  }

  function renderSeletor() {
    ea$('#tbEmpresa')?.remove();
    if (!estado || estado.empresas.length < 2) return;
    const right = ea$('#topbar .tb-right');
    if (!right) return;
    const wrap = document.createElement('label');
    wrap.id = 'tbEmpresa';
    wrap.className = 'tb-pill';
    wrap.title = 'Empresa ativa: os módulos mostram os dados desta empresa';
    wrap.innerHTML = `🏢 <select aria-label="Empresa ativa" style="font:inherit;color:inherit;background:transparent;border:0;max-width:220px">${estado.empresas.map((e) => `<option value="${e.id}" style="color:#000" ${e.id === estado.ativa.id ? 'selected' : ''}>${h(e.name)}${e.origem ? '' : ` (${e.role === 'admin' ? 'administrador' : 'atendente'})`}</option>`).join('')}</select>`;
    right.prepend(wrap);
    ea$('select', wrap).addEventListener('change', async (ev) => {
      const id = Number(ev.target.value);
      try {
        await call('/api/empresa-ativa', { method: 'POST', body: { company_id: id } });
        location.reload();
      } catch (e) { dsToast(e.message, 'danger'); ev.target.value = String(estado.ativa.id); }
    });
  }

  /** Sem o atendimento (empresa ativa não é a principal): esconde conversas e mostra o aviso. */
  async function semAtendimento() {
    try { if (typeof state === 'object') { state.users = await call('/api/users').catch(() => []); state.quick = []; state.departments = []; } } catch { /* segue */ }
    document.body.classList.add('sem-atendimento');
    for (const sel of ['#tabs', '#btnTeam', '#btnNew', '#tbChat', '#tbPresence', '.sidebar', '#reqBar']) { const el = ea$(sel); if (el) el.style.display = 'none'; }
    const empty = ea$('#emptyState');
    if (empty) {
      const nome = estado?.ativa?.name || 'esta empresa';
      const painel = ea$('.mod-painel .mod-topo', empty); // 128: com o painel de módulos (menu-modulos.js) o aviso entra no topo, sem apagar os cartões
      if (painel) { const p = painel.querySelector('p'); if (p) p.innerHTML = `<b>${h(nome)}</b>: o atendimento do WhatsApp e do chat do site é da empresa principal e não aparece aqui.${estado?.empresas?.length > 1 ? ' Para voltar ao atendimento, troque a empresa no topo.' : ''}`; }
      else empty.innerHTML = `<div style="max-width:460px;text-align:center;line-height:1.5"><div style="font-size:40px">🏢</div><strong>${h(nome)}</strong><p>O atendimento do WhatsApp e do chat do site é da empresa principal e não aparece aqui.</p><p class="muted">Use o botão <b>Módulos</b> para abrir Frota, Financeiro, Clientes e os demais módulos desta empresa.${estado?.empresas?.length > 1 ? ' Para voltar ao atendimento, troque a empresa no topo.' : ''}</p></div>`;
    }
  }

  // ---------------------------------------------------------------- acessos (empresa principal)
  function addMenuAcessos() {
    const menu = ea$('#meMenu');
    if (!menu || ea$('#meAcessosEmpresas')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'meAcessosEmpresas';
    b.textContent = '🏢 Acessos a outras empresas';
    const ref = ea$('#meSessoes');
    if (ref) ref.after(b); else menu.append(b);
    b.addEventListener('click', () => { menu.classList.add('hidden'); abrirAcessos(); });
  }

  function dialog() {
    let d = ea$('#eaDlg');
    if (d) return d;
    d = document.createElement('dialog');
    d.id = 'eaDlg';
    d.className = 'dlg';
    d.innerHTML = `<header class="dlg-head"><strong>🏢 Acessos a outras empresas</strong><button class="icon" type="button" id="eaClose">✕</button></header>
      <div class="dlg-body" style="padding:14px">
        <p class="muted">Quem recebe acesso escolhe a empresa ativa no topo. Lá ele tem o papel marcado aqui; as permissões avulsas valem só na empresa de origem. Para criar os usuários de um licenciado: libere a você mesmo o acesso como administrador, troque a empresa no topo e cadastre a equipe em Configurações › Usuários (eles ficam presos à empresa do licenciado).</p>
        <form id="eaForm" class="row wrap" style="gap:8px;align-items:end">
          <label>Usuário<br><select name="user_id" required></select></label>
          <label>Empresa<br><select name="company_id" required></select></label>
          <label>Papel lá<br><select name="role"><option value="agent">Atendente</option><option value="admin">Administrador</option></select></label>
          <button class="btn primary" type="submit">Liberar acesso</button>
        </form>
        <div id="eaList" style="margin-top:14px"></div>
      </div>`;
    document.body.append(d);
    ea$('#eaClose', d).addEventListener('click', () => d.close());
    ea$('#eaForm', d).addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = new FormData(ev.target);
      try {
        await call('/api/empresa-ativa/acessos', { method: 'POST', body: { user_id: Number(f.get('user_id')), company_id: Number(f.get('company_id')), role: f.get('role') } });
        aviso('Acesso liberado');
        carregar();
      } catch (e) { dsToast(e.message, 'danger'); }
    });
    return d;
  }

  async function carregar() {
    const d = dialog();
    let r;
    try { r = await call('/api/empresa-ativa/acessos'); } catch (e) { ea$('#eaList', d).textContent = e.message; return; }
    ea$('[name=user_id]', d).innerHTML = r.usuarios.map((u) => `<option value="${u.id}">${h(u.name)} (${h(u.username)}) · ${h(u.empresa || `empresa ${u.company_id}`)}</option>`).join('');
    ea$('[name=company_id]', d).innerHTML = r.empresas.map((c) => `<option value="${c.id}">${h(c.name)}</option>`).join('');
    const fmt = (t) => (t ? new Date(t * 1000).toLocaleDateString('pt-BR') : '');
    ea$('#eaList', d).innerHTML = r.acessos.length ? `<table class="tbl" style="width:100%"><thead><tr><th>Usuário</th><th>Origem</th><th>Acesso a</th><th>Papel</th><th>Liberado</th><th></th></tr></thead><tbody>${r.acessos.map((a) => `<tr style="${a.revoked_at ? 'opacity:.5' : ''}">
      <td>${h(a.user_name)} <small class="muted">${h(a.username)}</small></td><td>${h(a.origem_nome || '')}</td><td>${h(a.empresa_nome)}${a.empresa_ativa ? '' : ' <small>(inativa)</small>'}</td>
      <td>${a.role === 'admin' ? 'Administrador' : 'Atendente'}</td><td>${fmt(a.granted_at)}${a.liberado_por ? ` · ${h(a.liberado_por)}` : ''}${a.revoked_at ? `<br><small>retirado em ${fmt(a.revoked_at)}</small>` : ''}</td>
      <td>${a.revoked_at ? '' : `<button class="btn small" type="button" data-ea-retirar="${a.user_id}:${a.company_id}">Retirar</button>`}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum acesso liberado ainda.</p>';
    for (const b of d.querySelectorAll('[data-ea-retirar]')) {
      b.addEventListener('click', async () => {
        if (!(await dsConfirm({ titulo: 'Retirar acesso', texto: 'Retirar este acesso? As sessões que estavam nesta empresa voltam para a empresa de origem.', confirmar: 'Retirar', perigo: true }))) return;
        const [u, c] = b.dataset.eaRetirar.split(':');
        try { await call(`/api/empresa-ativa/acessos/${u}/${c}`, { method: 'DELETE' }); carregar(); } catch (e) { dsToast(e.message, 'danger'); }
      });
    }
  }
  function abrirAcessos() { const d = dialog(); d.showModal(); carregar(); }

  window.empresaAtivaInit = init;
  window.empresaAtivaSemAtendimento = semAtendimento;
  // 128: este script carrega depois do app.js; se o /api/me já voltou, o start() do app.js chamou os dois ganchos acima
  // ainda indefinidos (?.() não faz nada) e a lista de conversas ficava na tela de quem não tem o atendimento. Aplica agora.
  if (typeof state === 'object' && state?.me && !ea$('#app')?.classList.contains('hidden')) {
    init().finally(() => { if (state.me.atendimento === false && !document.body.classList.contains('sem-atendimento')) semAtendimento(); });
  }
})();
