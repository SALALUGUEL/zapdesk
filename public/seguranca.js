// SAL SECURITY (migração 093): telas de segurança.
//  - Menu do seu nome › 🖥️ Minhas sessões e aparelhos: aparelhos conectados, encerrar um ou todos os outros.
//  - 🛡️ Compliance, abas novas: 🖥️ Sessões e senhas (sessões da equipe, política de senha, inatividade, alerta de
//    login em aparelho novo, quem está bloqueado e desbloquear), 👥 Perfis e acessos (modelos de perfil, aplicar a uma
//    pessoa, matriz usuário × permissão exportável), 📜 Auditoria (filtros e exportação) e 🧾 Pedidos LGPD do titular.
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/SEGURANCA.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '🛡️ Segurança da equipe'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const sx = { meta: null, lgpdMeta: null, audQ: { offset: 0 }, lgpdQ: { status: 'abertos' }, matrix: null };
  const fail = (e) => dsToast(e.message, 'danger');
  const dt = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const br = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${esc(k)}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const inatLabel = (m) => (m ? (m < 60 ? `${m} min` : m < 1440 ? `${m / 60} h` : '24 h') : 'Desligada (30 dias desde o login, como antes)');
  const sessRows = (list, mine) => list.map((s) => `<tr><td>${mine ? '' : `<b>${esc(s.user_name)}</b><br>`}${esc(s.aparelho)}${s.atual ? ' <span class="ds-badge ok">este aparelho</span>' : ''}</td>
    <td><small>${esc(s.ip || '—')}</small></td><td><small>${dt(s.created_at)}</small></td><td><small>${dt(s.last_seen)}</small></td>
    <td>${s.atual ? '' : `<button type="button" class="btn small" data-ses-end="${s.id}">Encerrar</button>`}</td></tr>`).join('');

  // ======================================================== MINHAS SESSÕES (cada pessoa)
  async function openMine() {
    if (!$('#sesDlg').open) $('#sesDlg').showModal();
    let r;
    try { r = await api('/api/seguranca/minhas-sessoes'); } catch (e) { $('#sesBody').innerHTML = `<p>${esc(e.message)}</p>`; return; }
    $('#sesBody').innerHTML = `<p class="muted small-note">Aparelhos e navegadores em que a sua conta está aberta agora. Não reconhece algum? Encerre e troque a sua senha.${r.inatividade_min ? ` A empresa encerra sessões paradas há mais de <b>${inatLabel(r.inatividade_min)}</b>.` : ''}</p>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Aparelho</th><th>IP</th><th>Entrou em</th><th>Último uso</th><th></th></tr>${sessRows(r.sessoes, true)}</table></div>
      ${r.sessoes.length > 1 ? '<p><button type="button" class="btn" data-ses-end="outras">🚪 Encerrar todas as outras sessões</button></p>' : ''}`;
  }
  $('#meSessoes').onclick = () => openMine();
  $('#sesBody').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-ses-end]'); if (!b) return;
    if (!await sure(b.dataset.sesEnd === 'outras' ? 'Encerrar todas as outras sessões? Esses aparelhos vão pedir login de novo.' : 'Encerrar esta sessão? O aparelho vai pedir login de novo.')) return;
    try { await api(`/api/seguranca/minhas-sessoes/${b.dataset.sesEnd}/encerrar`, { method: 'POST', body: {} }); toast('Sessão encerrada'); openMine(); } catch (e) { fail(e); }
  });

  // ======================================================== abas no Compliance
  async function loadMeta() {
    try { sx.meta = await api('/api/seguranca/meta'); } catch { sx.meta = null; }
    const m = sx.meta;
    const show = { cmpSess: m?.pode_ver, cmpAcessos: m?.pode_ver, cmpAud: m?.pode_ver, cmpLgpd: m?.pode_lgpd };
    $$('#cmpTabs .seg93-tab').forEach((b) => b.classList.toggle('hidden', !show[b.dataset.cmppane]));
    const n = m?.lgpd ? m.lgpd.vencidos || m.lgpd.abertos : 0;
    const badge = $('#cmpLgpdBadge'); badge.textContent = n || ''; badge.classList.toggle('hidden', !n);
  }
  $('#btnCmp').addEventListener('click', () => loadMeta());
  $('#cmpTabs').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-cmppane]'); if (!b) return;
    ({ cmpSess: renderSess, cmpAcessos: renderAcessos, cmpAud: renderAud, cmpLgpd: renderLgpd })[b.dataset.cmppane]?.();
  });

  // ======================================================== SESSÕES E SENHAS
  async function renderSess() {
    const el = $('#cmpSess');
    await loadMeta();
    if (!sx.meta?.pode_ver) { el.innerHTML = '<p>Sem permissão.</p>'; return; }
    const p = sx.meta.politica; const adm = sx.meta.admin;
    let sess = [], bloq = [];
    try { [sess, bloq] = await Promise.all([api('/api/seguranca/sessoes').then((r) => r.sessoes), api('/api/seguranca/bloqueados').then((r) => r.list)]); } catch (e) { el.innerHTML = `<p>${esc(e.message)}</p>`; return; }
    const people = [...new Map(sess.map((s) => [s.user_id, s.user_name])).entries()];
    el.innerHTML = `<h3>🔑 Política de senha e sessão</h3>
      <form id="segPolF" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px">
        <label>Tamanho mínimo da senha <input type="number" name="senha_min" min="6" max="64" value="${p.senha_min}" ${adm ? '' : 'disabled'} /></label>
        <label>Tentativas erradas antes do bloqueio <input type="number" name="tentativas" min="3" max="10" value="${p.tentativas}" ${adm ? '' : 'disabled'} /></label>
        <label>Minutos de bloqueio <input type="number" name="bloqueio_min" min="5" max="60" value="${p.bloqueio_min}" ${adm ? '' : 'disabled'} /></label>
        <label>Encerrar sessão parada há <select name="inatividade_min" ${adm ? '' : 'disabled'}>${sx.meta.inatividade_opcoes.map((m) => `<option value="${m}"${m === p.inatividade_min ? ' selected' : ''}>${esc(inatLabel(m))}</option>`).join('')}</select></label>
        <label class="check" style="grid-column:1/-1"><input type="checkbox" name="alerta_login" ${p.alerta_login ? 'checked' : ''} ${adm ? '' : 'disabled'} /> Avisar a pessoa pelo WhatsApp quando entrarem na conta dela por um aparelho novo</label>
        ${adm ? '<div><button class="btn primary">Salvar</button></div>' : ''}
      </form>
      <p class="muted small-note">A política vale só quando a senha é criada ou trocada: ninguém é trancado por uma senha antiga. Composição da senha, histórico e expiração ficam na aba ⚙️ Sistema. O aviso de aparelho novo vai para o celular cadastrado em Ajustes › Usuários (o mesmo da verificação em duas etapas) e precisa do WhatsApp do ZapDesk conectado; todo login por aparelho novo fica na auditoria, com ou sem aviso.</p>
      <h3>⛔ Bloqueados agora por tentativas</h3>
      ${bloq.length ? `<table class="table com-table ds-table"><tr><th>Pessoa</th><th>Falhas</th><th>Libera sozinho às</th><th></th></tr>${bloq.map((u) => `<tr><td>${esc(u.name)} <small class="muted">${esc(u.username)}</small></td><td>${u.falhas}</td><td>${dt(u.ate)}</td><td>${adm ? `<button type="button" class="btn small" data-seg-unlock="${u.user_id}">Desbloquear</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Ninguém bloqueado.</p>'}
      <h3>🖥️ Sessões abertas da equipe</h3>
      ${adm && people.length ? `<p class="row">Encerrar todas as sessões de <select id="segSessUser">${people.map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join('')}</select> <button type="button" class="btn" data-seg-endall>🚪 Encerrar</button></p>` : ''}
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Pessoa e aparelho</th><th>IP</th><th>Entrou em</th><th>Último uso</th><th></th></tr>${adm ? sessRows(sess, false) : sessRows(sess, false).replace(/<button[^>]*data-ses-end[^>]*>Encerrar<\/button>/g, '')}</table></div>`;
    const f = $('#segPolF');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        await api('/api/seguranca/politica', { method: 'PUT', body: { senha_min: Number(f.senha_min.value), tentativas: Number(f.tentativas.value), bloqueio_min: Number(f.bloqueio_min.value), inatividade_min: Number(f.inatividade_min.value), alerta_login: f.alerta_login.checked } });
        toast('Política salva'); renderSess();
      } catch (e) { fail(e); }
    };
    el.onclick = async (ev) => {
      const u = ev.target.closest('[data-seg-unlock]');
      const s = ev.target.closest('[data-ses-end]');
      const all = ev.target.closest('[data-seg-endall]');
      try {
        if (u) { await api(`/api/seguranca/bloqueados/${u.dataset.segUnlock}/desbloquear`, { method: 'POST', body: {} }); toast('Desbloqueado'); renderSess(); }
        if (s && await sure('Encerrar esta sessão? O aparelho vai pedir login de novo.')) { await api(`/api/seguranca/sessoes/${s.dataset.sesEnd}/encerrar`, { method: 'POST', body: {} }); toast('Sessão encerrada'); renderSess(); }
        if (all && await sure('Encerrar todas as sessões dessa pessoa? Ela vai precisar entrar de novo em todos os aparelhos.')) { const r = await api(`/api/seguranca/usuarios/${$('#segSessUser').value}/encerrar-sessoes`, { method: 'POST', body: {} }); toast(`${r.encerradas} sessão(ões) encerrada(s)`); renderSess(); }
      } catch (e) { fail(e); }
    };
  }

  // ======================================================== PERFIS E ACESSOS
  async function renderAcessos() {
    const el = $('#cmpAcessos');
    await loadMeta();
    if (!sx.meta?.pode_ver) { el.innerHTML = '<p>Sem permissão.</p>'; return; }
    const adm = sx.meta.admin;
    let pf, m;
    try { [pf, m] = await Promise.all([api('/api/seguranca/perfis'), api('/api/seguranca/matriz')]); } catch (e) { el.innerHTML = `<p>${esc(e.message)}</p>`; return; }
    sx.matrix = m; sx.profiles = pf;
    const all = [...pf.modelos, ...pf.proprios];
    const label = Object.fromEntries(m.permissions.map((p) => [p.key, p.label]));
    const pfCard = (p) => `<details class="bc-box"><summary><b>${esc(p.name)}</b>${p.custom ? ' <small class="muted">(da empresa)</small>' : ' <small class="muted">(modelo)</small>'} — ${esc(p.description || '')} <small class="muted">${p.permissions.length} permissão(ões) além do padrão</small></summary>
      <ul class="small-note">${p.permissions.map((k) => `<li title="código interno: ${esc(k)}">${esc(permNome(label[k] || k))}</li>`).join('') || '<li>Só as permissões padrão de todo atendente.</li>'}</ul>
      ${adm && p.custom ? `<button type="button" class="btn small" data-pf-edit="${p.id}">Editar</button> <button type="button" class="btn small" data-pf-arch="${p.id}">Arquivar</button>` : ''}
      ${adm && !p.custom ? `<button type="button" class="btn small" data-pf-copy="${p.key}">Copiar como perfil da empresa</button>` : ''}</details>`;
    const users = m.users.filter((u) => u.active && !u.admin);
    el.innerHTML = `<h3>👥 Perfis de permissão</h3>
      <p class="muted small-note">Os modelos são pontos de partida: confira a lista antes de aplicar. Aplicar troca as permissões avulsas da pessoa pelas do perfil (o antes e o depois ficam na auditoria). Administrador já tem todas.</p>
      ${all.map(pfCard).join('')}
      ${adm ? `<p class="row" style="flex-wrap:wrap;gap:8px">Aplicar <select id="pfSel">${all.map((p) => `<option value="${esc(p.key)}">${esc(p.name)}</option>`).join('')}</select> a <select id="pfUser">${users.map((u) => `<option value="${u.id}">${esc(u.name)}${u.perfil ? ` (hoje: ${esc(u.perfil)})` : ''}</option>`).join('')}</select>
        <button type="button" class="btn primary" data-pf-apply ${users.length ? '' : 'disabled'}>Aplicar</button> <button type="button" class="btn" data-pf-new>➕ Novo perfil da empresa</button></p><div id="pfForm"></div>` : ''}
      <h3>🔎 Quem tem acesso a quê</h3>
      <p class="row" style="gap:8px"><a class="btn" href="/api/seguranca/matriz/exportar?formato=csv">⬇️ CSV</a> <a class="btn" href="/api/seguranca/matriz/exportar?formato=xlsx">⬇️ Excel (XLSX)</a>
        <label>Filtrar permissão <input id="mxQ" placeholder="ex.: financeiro" /></label></p>
      <div class="table-wrap ds-table-wrap" style="max-height:60vh;overflow:auto"><table class="table com-table ds-table" id="mxT"></table></div>
      <p class="muted small-note">✅ = permissão avulsa · ☑️ = padrão de todo atendente · 👑 = administrador (todas). 🔒 = só pessoas (o Lion nunca recebe).</p>`;
    const drawMx = () => {
      const q = ($('#mxQ').value || '').toLowerCase();
      const ps = m.permissions.filter((p) => !q || p.key.includes(q) || p.label.toLowerCase().includes(q));
      const ic = { admin: '👑', avulsa: '✅', padrao: '☑️', '': '' };
      $('#mxT').innerHTML = `<tr><th>Permissão</th>${m.users.map((u) => `<th title="${esc(u.username)}">${esc(u.name)}${u.active ? '' : ' <small>(inativo)</small>'}<br><small class="muted">${esc(u.perfil || '')}</small></th>`).join('')}</tr>
        ${ps.map((p) => `<tr><td class="seg-perm-nome" title="código interno: ${esc(p.key)}">${esc(permNome(p.label))}${p.human_only ? ' 🔒' : ''}</td>${m.users.map((u) => `<td style="text-align:center">${ic[u.cells[p.key]]}</td>`).join('')}</tr>`).join('')}`;
    };
    drawMx();
    $('#mxQ').oninput = drawMx;
    el.onclick = async (ev) => {
      const t = ev.target;
      try {
        if (t.closest('[data-pf-apply]')) {
          const sel = $('#pfSel'); const u = $('#pfUser');
          if (!await sure(`Aplicar o perfil "${sel.selectedOptions[0].textContent}" a ${u.selectedOptions[0].textContent}? As permissões avulsas atuais dessa pessoa serão trocadas.`)) return;
          await api(`/api/seguranca/usuarios/${u.value}/aplicar-perfil`, { method: 'POST', body: { perfil: sel.value } }); toast('Perfil aplicado'); renderAcessos();
        }
        if (t.closest('[data-pf-new]')) pfForm(null, { name: '', description: '', permissions: [] });
        if (t.closest('[data-pf-copy]')) { const p = pf.modelos.find((x) => x.key === t.closest('[data-pf-copy]').dataset.pfCopy); pfForm(null, { ...p, name: `${p.name} (empresa)` }); }
        if (t.closest('[data-pf-edit]')) pfForm(Number(t.closest('[data-pf-edit]').dataset.pfEdit), pf.proprios.find((x) => x.id === Number(t.closest('[data-pf-edit]').dataset.pfEdit)));
        if (t.closest('[data-pf-arch]') && await sure('Arquivar este perfil? Quem já recebeu continua com as permissões.')) { await api(`/api/seguranca/perfis/${t.closest('[data-pf-arch]').dataset.pfArch}/arquivar`, { method: 'POST', body: {} }); renderAcessos(); }
      } catch (e) { fail(e); }
    };
    function pfForm(id, p) {
      const box = $('#pfForm');
      box.innerHTML = `<form id="pfF" class="grid pt-new"><label>Nome <input name="name" maxlength="60" value="${esc(p.name)}" required /></label>
        <label>Descrição <input name="description" maxlength="200" value="${esc(p.description || '')}" /></label>
        <div style="columns:2;max-height:300px;overflow:auto">${m.permissions.map((x) => `<label style="display:block"><input type="checkbox" name="perm" value="${esc(x.key)}" ${p.permissions.includes(x.key) ? 'checked' : ''} /> <span title="código interno: ${esc(x.key)}">${esc(permNome(x.label))}</span></label>`).join('')}</div>
        <p class="row"><button class="btn primary">Salvar perfil</button> <button type="button" class="btn" data-pf-cancel>Cancelar</button></p></form>`;
      box.querySelector('[data-pf-cancel]').onclick = (e) => { e.stopPropagation(); box.innerHTML = ''; };
      $('#pfF').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        const body = { name: f.name.value, description: f.description.value, permissions: [...f.querySelectorAll('[name=perm]:checked')].map((c) => c.value) };
        try { await api(id ? `/api/seguranca/perfis/${id}` : '/api/seguranca/perfis', { method: id ? 'PUT' : 'POST', body }); toast('Perfil salvo'); renderAcessos(); } catch (er) { fail(er); }
      };
    }
  }

  // ======================================================== AUDITORIA
  // 201: "Ação contém" mostra o nome do módulo; se o texto digitado for um desses nomes, vai o código (senão vai como foi digitado)
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const audAcaoCodigo = (texto, fc) => { const n = semAcento(texto); const cod = Object.keys(fc?.acoes_label || {}).find((c) => semAcento(fc.acoes_label[c]) === n); return cod || String(texto || '').trim(); };
  const audAcaoTela = (codigo, fc) => fc?.acoes_label?.[codigo] || codigo || '';
  async function renderAud() {
    const el = $('#cmpAud');
    let fc;
    try { fc = await api('/api/seguranca/auditoria/filtros'); } catch (e) { el.innerHTML = `<p>${esc(e.message)}</p>`; return; }
    const q = sx.audQ;
    el.innerHTML = `<form id="audF" class="rep-filters ds-toolbar">
        <label>De <input type="date" name="de" value="${esc(q.de || '')}" /></label>
        <label>Até <input type="date" name="ate" value="${esc(q.ate || '')}" /></label>
        <label>Pessoa <select name="user_id"><option value="">Todas</option>${fc.usuarios.map((u) => `<option value="${u.id}"${String(u.id) === String(q.user_id || '') ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
        <label>Quem fez <select name="actor_type">${opt({ user: 'Pessoa', lion: 'Lion (IA)', system: 'Sistema', gateway: 'Gateway' }, q.actor_type, 'Todos')}</select></label>
        <label>Ação contém <input name="acao" list="audAcoes" value="${esc(audAcaoTela(q.acao, fc))}" placeholder="ex.: Frota, Segurança, Faturamento" /></label>
        <datalist id="audAcoes">${fc.acoes.map((a) => `<option value="${esc(fc.acoes_label?.[a] || a)}">`).join('')}</datalist>
        <label>Registro <select name="entidade">${opt(Object.fromEntries(fc.entidades.map((e) => [e, fc.entidades_label?.[e] || e]).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))), q.entidade, 'Todos')}</select></label>
        <label>Nº do registro <input name="entidade_id" value="${esc(q.entidade_id || '')}" inputmode="numeric" style="width:90px" /></label>
        <button class="btn primary">Filtrar</button> <button type="button" class="btn" data-aud-exp="csv">⬇️ CSV</button> <button type="button" class="btn" data-aud-exp="xlsx">⬇️ Excel</button>
      </form><div id="audList"></div>
      <p class="muted small-note">Horários de Cuiabá. A exportação traz até 10.000 linhas com os filtros escolhidos (com as mesmas colunas em leitura comum e, no fim, as colunas técnicas) e fica registrada na própria auditoria. Senhas, códigos e documentos nunca são gravados aqui.</p>`;
    const f = $('#audF');
    // 201: no campo "Ação contém" a pessoa escolhe o nome do módulo (ex.: Frota); o filtro continua indo com o código de sempre
    const read = () => { for (const k of ['de', 'ate', 'user_id', 'actor_type', 'acao', 'entidade', 'entidade_id']) q[k] = f[k].value; q.acao = audAcaoCodigo(q.acao, fc); };
    f.onsubmit = (e) => { e.preventDefault(); read(); q.offset = 0; loadAud(); };
    f.querySelectorAll('[data-aud-exp]').forEach((b) => { b.onclick = () => { read(); location.href = `/api/seguranca/auditoria/exportar?${qs({ ...q, offset: '', formato: b.dataset.audExp })}`; }; });
    loadAud();
  }
  async function loadAud() {
    const q = sx.audQ;
    let r;
    try { r = await api(`/api/seguranca/auditoria?${qs({ ...q, limit: window.sisItensPorPagina?.(100) || 100 })}`); } catch (e) { $('#audList').innerHTML = `<p>${esc(e.message)}</p>`; return; }
    const ator = { user: '👤', lion: '🦁', system: '⚙️', gateway: '🔌' };
    const quem = { user: 'Pessoa', lion: 'Lion (IA)', system: 'Sistema', gateway: 'Gateway' };
    // 201 (P-200b): leitura comum — ação com nome de tela, registro com nome comum, detalhe em "Campo: valor"; o texto
    // gravado (código da ação, tabela e JSON) fica recolhido em "Ver detalhe técnico". Nada muda no que é gravado.
    const detalhe = (a) => {
      const itens = Array.isArray(a.detail_itens) ? a.detail_itens : [];
      const lista = itens.length ? `<ul class="aud-det">${itens.map((i) => `<li><b>${esc(i.rotulo)}:</b> ${esc(i.valor)}</li>`).join('')}</ul>` : '<span class="muted">—</span>';
      return `${lista}<details class="aud-tec"><summary>Ver detalhe técnico</summary><div class="aud-tec-corpo"><div>Ação: <code>${esc(a.action)}</code></div>${a.entity ? `<div>Registro: <code>${esc(a.entity)}${a.entity_id ? ` #${esc(a.entity_id)}` : ''}</code></div>` : ''}${a.detail ? `<pre>${esc(String(a.detail).slice(0, 4000))}</pre>` : ''}</div></details>`;
    };
    $('#audList').innerHTML = `<p class="muted">${r.total} registro(s)${r.total > r.limit ? ` — mostrando ${r.offset + 1} a ${Math.min(r.offset + r.limit, r.total)}` : ''}</p>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table aud-tabela"><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Registro</th><th>Detalhe</th></tr>
      ${r.list.map((a) => `<tr><td data-l="Quando"><small>${esc(a.quando || dt(a.at))}</small></td><td data-l="Quem">${ator[a.actor_type] || ''} ${esc(a.actor_name || (a.actor_id && a.actor_type === 'user' ? `Pessoa nº ${a.actor_id}` : quem[a.actor_type] || 'Sistema'))}</td><td data-l="Ação"><b>${esc(a.action_label || 'Registro')}</b></td>
        <td data-l="Registro"><small>${esc(a.entity_label || '')}${a.entity_ref ? ` — ${esc(a.entity_ref)}` : (a.entity_id ? ` nº ${esc(a.entity_id)}` : '')}</small></td><td data-l="Detalhe" class="aud-det-cel">${detalhe(a)}</td></tr>`).join('')}</table></div>
      <p class="row">${r.offset > 0 ? '<button type="button" class="btn small" data-aud-pg="-1">← Anteriores</button>' : ''} ${r.offset + r.limit < r.total ? '<button type="button" class="btn small" data-aud-pg="1">Próximos →</button>' : ''}</p>`;
    $('#audList').querySelectorAll('[data-aud-pg]').forEach((b) => { b.onclick = () => { q.offset = Math.max(0, q.offset + Number(b.dataset.audPg) * r.limit); loadAud(); }; });
  }

  // ======================================================== PEDIDOS LGPD DO TITULAR
  async function renderLgpd() {
    const el = $('#cmpLgpd');
    try { sx.lgpdMeta = await api('/api/seguranca/lgpd/meta'); } catch (e) { el.innerHTML = `<p>${esc(e.message)}</p>`; return; }
    const m = sx.lgpdMeta; const q = sx.lgpdQ;
    el.innerHTML = `<div class="rep-filters ds-toolbar">
        <label>Mostrar <select id="lgS">${opt({ abertos: 'Abertos', ...m.status }, q.status, 'Todos')}</select></label>
        <label>Tipo <select id="lgT">${opt(m.tipos, q.tipo, 'Todos')}</select></label>
        <label>Buscar <input id="lgQ" value="${esc(q.q || '')}" placeholder="titular ou protocolo" /></label>
        <button type="button" class="btn primary" data-lg-new>➕ Registrar pedido</button></div>
      <div id="lgForm"></div><div id="lgList"></div>
      <p class="muted small-note">Lei 13.709/2018 (LGPD), art. 18. Prazo <b>legal</b> só para confirmação e acesso completos: até 15 dias do requerimento (art. 19, II). Para os outros tipos a lei remete a regulamento (art. 18, § 5º): o prazo mostrado é <b>interno da empresa</b> (${m.prazo_interno_dias} dias, ajustável pelo administrador). O atendimento é gratuito. O sistema não envia nada ao titular: registre aqui a resposta dada pelo canal combinado. Fonte: <a href="${esc(m.fonte)}" target="_blank" rel="noopener">planalto.gov.br</a></p>`;
    $('#lgS').onchange = () => { q.status = $('#lgS').value; loadLgpd(); };
    $('#lgT').onchange = () => { q.tipo = $('#lgT').value; loadLgpd(); };
    $('#lgQ').onchange = () => { q.q = $('#lgQ').value; loadLgpd(); };
    el.querySelector('[data-lg-new]').onclick = () => newForm();
    loadLgpd();
  }
  async function loadLgpd() {
    let r;
    try { r = await api(`/api/seguranca/lgpd/pedidos?${qs(sx.lgpdQ)}`); } catch (e) { $('#lgList').innerHTML = `<p>${esc(e.message)}</p>`; return; }
    $('#lgList').innerHTML = r.list.length ? `${window.avisoTetoHtml?.(r, 'pedidos de titulares', 'Os em aberto vêm primeiro, pelo prazo. Para achar os demais, escolha a situação ou procure — a procura olha todos.') || ''}<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Protocolo</th><th>Titular</th><th>Tipo</th><th>Recebido</th><th>Prazo</th><th>Responsável</th><th>Situação</th></tr>
      ${r.list.map((x) => `<tr class="fr-row" data-lg-open="${x.id}"><td><b>${esc(x.code)}</b></td><td>${esc(x.titular_nome)}</td><td><small>${esc(x.tipo_label)}</small></td><td><small>${br(x.recebido_em)} · ${esc(x.canal_label)}</small></td>
        <td>${x.vencido ? `<span class="fr-al fr-al-late">⚠️ vencido ${br(x.prazo)}</span>` : x.vence_hoje ? `<span class="fr-al fr-al-soon">vence hoje</span>` : `<small>${br(x.prazo)}</small>`}<br><small class="muted">${x.prazo_base === 'legal_art19' ? 'legal' : 'interno'}</small></td>
        <td><small>${esc(x.responsavel_nome || '—')}</small></td><td>${esc(x.status_label)}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum pedido.</p>';
    $('#lgList').querySelectorAll('[data-lg-open]').forEach((tr) => { tr.onclick = () => openReq(Number(tr.dataset.lgOpen)); });
  }
  const users = (cur) => `<option value="">— ninguém —</option>${sx.lgpdMeta.usuarios.map((u) => `<option value="${u.id}"${Number(cur) === u.id ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}`;
  function newForm() {
    const m = sx.lgpdMeta;
    $('#lgForm').innerHTML = `<form id="lgF" class="grid pt-new" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px">
      <label>Tipo <select name="tipo" required>${opt(m.tipos, '', '— escolha —')}</select></label>
      <label>Nome do titular <input name="titular_nome" maxlength="120" required /></label>
      <label>CPF/CNPJ (só os 4 últimos dígitos ficam guardados) <input name="titular_doc" inputmode="numeric" /></label>
      <label>Contato para resposta <input name="titular_contato" maxlength="120" placeholder="e-mail ou telefone" /></label>
      <label>Chegou por <select name="canal" required>${opt(m.canais, '', '— escolha —')}</select></label>
      <label>Recebido em <input type="date" name="recebido_em" /></label>
      <label>Nº do cliente no CRM (opcional) <input name="customer_id" inputmode="numeric" /></label>
      <label>Responsável <select name="responsavel_id">${users('')}</select></label>
      <label style="grid-column:1/-1">O que o titular pediu <textarea name="descricao" rows="3" maxlength="2000"></textarea></label>
      <p class="row"><button class="btn primary">Registrar</button> <button type="button" class="btn" data-lg-cancel>Cancelar</button></p></form>`;
    $('#lgForm [data-lg-cancel]').onclick = () => { $('#lgForm').innerHTML = ''; };
    $('#lgF').onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try { const r = await api('/api/seguranca/lgpd/pedidos', { method: 'POST', body }); toast(`Pedido ${r.code} registrado — prazo ${br(r.prazo)}`); $('#lgForm').innerHTML = ''; loadLgpd(); loadMeta(); } catch (er) { fail(er); }
    };
  }
  async function openReq(id) {
    let x;
    try { x = await api(`/api/seguranca/lgpd/pedidos/${id}`); } catch (e) { return fail(e); }
    const m = sx.lgpdMeta;
    const podeAnon = m.pode_executar && x.aberto && x.customer_id && ['anonimizacao', 'eliminacao', 'revogacao', 'oposicao'].includes(x.tipo);
    $('#lgForm').innerHTML = `<div class="pt-new"><h3>${esc(x.code)} — ${esc(x.titular_nome)}</h3>
      <p>${esc(x.tipo_label)} · chegou por ${esc(x.canal_label)} em ${br(x.recebido_em)} · prazo <b>${br(x.prazo)}</b> (${esc(x.prazo_label)}) · ${esc(x.status_label)}</p>
      <p><small>Documento final: ${esc(x.titular_doc_final || '—')} · Contato: ${esc(x.titular_contato || '—')} · Cliente: ${x.customer_id ? `#${x.customer_id} ${esc(x.customer_name || '')}` : 'não ligado'}${x.customer_id && m.pode_executar ? ` · <a href="/api/crm/customers/${x.customer_id}/lgpd-report" target="_blank" rel="noopener">📄 Relatório do titular (CRM)</a>` : ''}</small></p>
      ${x.descricao ? `<p style="white-space:pre-wrap">${esc(x.descricao)}</p>` : ''}
      <p>Identidade: ${x.identidade_conferida ? `✅ conferida — ${esc(x.identidade_nota || '')}` : '⚠️ ainda não conferida'}</p>
      ${x.aberto ? `<form id="lgU" class="grid">
        <label>Responsável <select name="responsavel_id">${users(x.responsavel_id)}</select></label>
        <label>Nº do cliente no CRM <input name="customer_id" value="${esc(x.customer_id || '')}" inputmode="numeric" /></label>
        ${x.identidade_conferida ? '' : '<label>Como a identidade foi conferida (preencha para marcar como conferida) <input name="identidade_nota" maxlength="300" /></label>'}
        <label>Resposta dada ao titular (ou razões do indeferimento) <textarea name="resposta" rows="3" maxlength="4000">${esc(x.resposta || '')}</textarea></label>
        <label>Situação <select name="status">${opt(m.status, x.status)}</select></label>
        <label>Nota no histórico <input name="nota" maxlength="1000" /></label>
        <p class="row"><button class="btn primary">Salvar</button>${podeAnon ? ' <button type="button" class="btn danger" data-lg-anon>🧹 Anonimizar o cliente</button>' : ''} <button type="button" class="btn" data-lg-close>Fechar</button></p></form>`
        : `<p><b>Resposta:</b> ${esc(x.resposta || '—')}</p><form id="lgN" class="row"><input name="nota" maxlength="1000" placeholder="Acrescentar nota" /> <button class="btn">Anotar</button> <button type="button" class="btn" data-lg-close>Fechar</button></form>`}
      ${x.pode_portabilidade && x.customer_id && m.pode_executar ? `<p class="small-note">📦 Portabilidade (art. 18, V; art. 19, § 3º): cópia estruturada dos dados do titular — cadastro, reservas, contratos, faturas e conversas resumidas.
        ${x.identidade_conferida ? `<a class="btn small" href="/api/seguranca/lgpd/pedidos/${x.id}/portabilidade?formato=json">Baixar JSON</a> <a class="btn small" href="/api/seguranca/lgpd/pedidos/${x.id}/portabilidade?formato=csv">Baixar CSV</a>` : '<b>Confira a identidade antes de gerar.</b>'}
        <br><span class="muted">Não entram anotações e restrições internas nem oportunidades de venda (segredo comercial). Nada é enviado: a equipe entrega ao titular.</span></p>` : ''}
      ${x.pede_comunicacao ? `<details ${x.comunicacao_pendente ? 'open' : ''}><summary>📣 Comunicação a quem recebeu os dados (art. 18, § 6º) — ${x.comunicacoes.length ? `${x.comunicacoes.length} registrada(s)` : '<b>nenhuma registrada</b>'}</summary>
        <p class="small-note muted">A lei manda informar, de imediato, quem recebeu os dados sobre a correção, eliminação, anonimização ou bloqueio, para que repitam o procedimento — salvo se for comprovadamente impossível ou implicar esforço desproporcional. O sistema só registra; quem comunica é a equipe.</p>
        ${x.comunicacoes.length ? `<ul class="small-note">${x.comunicacoes.map((c) => `<li><b>${esc(c.destinatario)}</b> · ${esc(c.procedimento_label)} · ${esc(c.situacao_label)}${c.comunicado_em ? ` em ${br(c.comunicado_em)}` : ''}${c.meio_label ? ` por ${esc(c.meio_label)}` : ''}${c.justificativa ? ` — ${esc(c.justificativa)}` : ''}${c.nota ? ` (${esc(c.nota)})` : ''} <span class="muted">· ${esc(c.created_by_name || '')}</span></li>`).join('')}</ul>` : ''}
        <form id="lgC" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:6px">
          <label>Quem recebeu os dados <input name="destinatario" maxlength="160" list="lgDest" required /></label><datalist id="lgDest"></datalist>
          <label>Procedimento <select name="procedimento">${opt(m.procedimentos || {}, { correcao: 'correcao', anonimizacao: 'anonimizacao', eliminacao: 'eliminacao', revogacao: 'eliminacao', oposicao: 'bloqueio' }[x.tipo])}</select></label>
          <label>Situação <select name="situacao">${opt(m.com_situacao || {}, 'comunicado')}</select></label>
          <label>Por onde <select name="meio">${opt(m.com_meios || {}, '', '—')}</select></label>
          <label>Comunicado em <input type="date" name="comunicado_em" /></label>
          <label>Justificativa (se impossível/desproporcional) <input name="justificativa" maxlength="1000" /></label>
          <label>Nota <input name="nota" maxlength="500" /></label>
          <p class="row"><button class="btn">Registrar comunicação</button></p></form></details>` : ''}
      <details><summary>Histórico (${x.eventos.length})</summary><ul class="small-note">${x.eventos.map((e) => `<li>${dt(e.at)} — ${esc(e.user_name || 'sistema')}: ${esc(e.note || e.kind)}</li>`).join('')}</ul></details></div>`;
    $('#lgForm').querySelectorAll('[data-lg-close]').forEach((b) => { b.onclick = () => { $('#lgForm').innerHTML = ''; }; });
    const u = $('#lgU');
    if (u) {
      u.onsubmit = async (e) => {
        e.preventDefault();
        const body = {};
        if (String(u.responsavel_id.value) !== String(x.responsavel_id || '')) body.responsavel_id = u.responsavel_id.value || null;
        if (String(u.customer_id.value) !== String(x.customer_id || '')) body.customer_id = u.customer_id.value || null;
        if (u.identidade_nota?.value) { body.identidade_conferida = true; body.identidade_nota = u.identidade_nota.value; }
        if (u.resposta.value !== (x.resposta || '')) body.resposta = u.resposta.value;
        if (u.status.value !== x.status) body.status = u.status.value;
        if (u.nota.value) body.nota = u.nota.value;
        try { await api(`/api/seguranca/lgpd/pedidos/${x.id}`, { method: 'PUT', body }); toast('Pedido atualizado'); loadLgpd(); loadMeta(); openReq(x.id); } catch (er) { fail(er); }
      };
      const an = u.querySelector('[data-lg-anon]');
      if (an) an.onclick = async () => {
        if (!await sure(`Anonimizar o cliente #${x.customer_id}? Nome, documento, contatos e endereço serão apagados e isso NÃO pode ser desfeito. Faturas, recibos e lançamentos contábeis continuam guardados (guarda legal).`)) return;
        try { await api(`/api/seguranca/lgpd/pedidos/${x.id}/anonimizar`, { method: 'POST', body: { confirm: true } }); toast('Cliente anonimizado'); openReq(x.id); } catch (er) { fail(er); }
      };
    }
    const c = $('#lgC'); // 105
    if (c) {
      api('/api/seguranca/lgpd/destinatarios').then((r) => { const dl = $('#lgDest'); if (dl) dl.innerHTML = r.list.map((d) => `<option value="${esc(d)}">`).join(''); }).catch(() => {});
      c.onsubmit = async (e) => {
        e.preventDefault();
        const body = Object.fromEntries([...new FormData(c).entries()].filter(([, v]) => v !== ''));
        try { await api(`/api/seguranca/lgpd/pedidos/${x.id}/comunicacoes`, { method: 'POST', body }); toast('Comunicação registrada'); openReq(x.id); } catch (er) { fail(er); }
      };
    }
    const n = $('#lgN');
    if (n) n.onsubmit = async (e) => { e.preventDefault(); try { await api(`/api/seguranca/lgpd/pedidos/${x.id}`, { method: 'PUT', body: { nota: n.nota.value } }); openReq(x.id); } catch (er) { fail(er); } };
  }
})();
