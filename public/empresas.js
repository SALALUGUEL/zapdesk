// Empresas do grupo (CNPJs) e unidades (Missão M07). Aba "🏢 Empresas e unidades" em Ajustes.
// Usa os utilitários globais de app.js: $, $$, api, esc, toast.
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const ask = (texto, padrao = '') => { const p = dsPrompt({ titulo: '🏢 Empresas e unidades', texto: String(texto), rotulo: 'Resposta', obrigatorio: false }); const d = [...document.querySelectorAll('body > dialog.dlg')].pop(); d?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); const v = d?.querySelector('[data-v]'); if (v && padrao != null && padrao !== '') v.value = padrao; return p; };
  const sure = (texto, perigo = false) => { const p = dsConfirm({ titulo: '🏢 Empresas e unidades', texto: String(texto), perigo }); [...document.querySelectorAll('body > dialog.dlg')].pop()?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); return p; };
  const em = { meta: null, list: [], units: [], users: [], cur: null, view: 'list', unitEdit: null, partnerEdit: null };
  const root = () => $('#emRoot');
  const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
  const fmtCnpj = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : esc(v || ''); };
  const opts = (obj, cur, empty) => (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const ufOpts = (cur) => `<option value=""></option>${em.meta.ufs.map((u) => `<option${u === cur ? ' selected' : ''}>${u}</option>`).join('')}`;
  const BADGE = {
    vencido: '<span class="badge" style="background:#c0392b;color:#fff">vencido</span>',
    vencendo: '<span class="badge">vence em breve</span>',
    ok: '<span class="badge ok">em dia</span>',
    sem_validade: '<span class="muted">sem validade</span>',
  };
  const fail = (err) => dsToast(err.message, 'danger');
  const formBody = (form) => Object.fromEntries(new FormData(form));

  async function load() {
    try {
      em.meta = await api('/api/empresas/meta');
      if (!em.meta.can_manage) { root().innerHTML = '<p class="muted">Você não tem a permissão para cadastrar empresas do grupo e unidades.</p>'; return; }
      const [{ list }, u, venc] = await Promise.all([api('/api/empresas'), api('/api/empresas/unidades'), api('/api/empresas/documentos/vencendo')]);
      em.list = list; em.units = u.list; em.users = u.users; em.expiring = venc.list;
      if (em.view === 'entity' && em.cur) await openEntity(em.cur.id); else renderList();
    } catch (err) { root().innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  }

  // ---------- escopo por unidade (migração 059) ----------
  /** Quem é "restrito às suas unidades": vê só os carros das unidades dele (e OS, sinistros, combustível, pedágios, logística e multas desses carros). */
  function renderScope() {
    const inUnit = new Set(em.units.flatMap((x) => (x.active ? x.user_ids : [])));
    const people = em.users.filter((u) => u.role !== 'admin' && (u.active || u.restricted) && (inUnit.has(u.id) || u.restricted));
    if (!people.length) return '';
    const unitsOf = (id) => em.units.filter((x) => x.active && x.user_ids.includes(id)).map((x) => esc(x.name)).join(', ') || '<span class="muted">nenhuma unidade ativa: não verá carro nenhum</span>';
    return `<h4>🔒 Restritos às suas unidades</h4>
      <p class="muted small-note">Marcado, o funcionário só vê os carros das unidades dele e os registros desses carros (manutenção, sinistros, combustível, pedágios, entregas e multas). Carro sem unidade não aparece para ele. Administradores sempre veem tudo.</p>
      <div class="table-wrap"><table class="table com-table"><tr><th>Funcionário</th><th>Unidades</th><th>Restrito</th></tr>
        ${people.map((u) => `<tr><td>${esc(u.name)}${u.active ? '' : ' <span class="muted">inativo</span>'}</td><td>${unitsOf(u.id)}</td>
          <td><label style="flex-direction:row;align-items:center;gap:4px"><input type="checkbox" data-em-restrict="${u.id}" ${u.restricted ? 'checked' : ''}> só as suas unidades</label></td></tr>`).join('')}
      </table></div>`;
  }

  // ---------- lista ----------
  function renderList() {
    em.view = 'list'; em.cur = null;
    const exp = em.expiring || [];
    root().innerHTML = `
      ${exp.length ? `<h4>⚠️ Documentos vencidos ou vencendo em até ${em.meta.expiring_days} dias</h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Empresa</th><th>Documento</th><th>Validade</th><th></th></tr>
        ${exp.map((d) => `<tr class="clickable" data-em-open="${d.entity_id}"><td>${esc(d.fantasia || d.razao)}</td><td>${esc(d.type_label)}${d.number ? ` nº ${esc(d.number)}` : ''}</td><td>${brDate(d.expires_at)}</td><td>${BADGE[d.status]}</td></tr>`).join('')}</table></div>` : ''}
      <h4>Empresas (CNPJs)</h4>
      <div class="table-wrap"><table class="table com-table" id="emTable"><tr><th>Razão social</th><th>CNPJ</th><th>Regime hoje</th><th></th></tr>
        ${em.list.map((e) => `<tr class="clickable${e.active ? '' : ' inactive'}" data-em-open="${e.id}"><td><b>${esc(e.razao)}</b>${e.fantasia ? `<br><small class="muted">${esc(e.fantasia)}</small>` : ''}</td>
          <td>${fmtCnpj(e.cnpj)}</td><td>${esc(em.meta.regimes[e.regime] || '—')}</td>
          <td>${e.is_default ? '<span class="badge ok">padrão</span>' : ''}${e.active ? '' : ' <span class="muted">inativa</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nenhuma empresa cadastrada.</td></tr>'}
      </table></div>
      <div class="pt-new-actions"><button type="button" class="btn primary" id="emNew">➕ Nova empresa (CNPJ)</button></div>
      <h4>Unidades / filiais</h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Unidade</th><th>Empresa</th><th>Cidade</th><th>Carros</th><th>Funcionários</th><th></th></tr>
        ${em.units.map((x) => `<tr class="${x.active ? '' : 'inactive'}"><td><b>${esc(x.name)}</b>${x.code ? ` <small class="muted">${esc(x.code)}</small>` : ''}</td>
          <td>${esc(x.entity_fantasia || x.entity_razao || '—')}</td><td>${esc([x.cidade, x.uf].filter(Boolean).join('/') || '—')}</td>
          <td>${x.vehicles || 0}</td>
          <td>${x.user_ids.map((id) => { const u = em.users.find((y) => y.id === id); return u ? `${esc(u.name)}${u.restricted ? ' 🔒' : ''}` : '?'; }).join(', ') || '<span class="muted">ninguém</span>'}</td>
          <td><button type="button" class="btn small" data-em-unit="${x.id}">✏️ Editar</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma unidade cadastrada.</td></tr>'}
      </table></div>
      ${renderScope()}
      <form id="emUnitForm" class="pt-new"></form>
      <div id="emHoras"></div>`;
    renderUnitForm(em.unitEdit);
    loadHoras();
    $$('#emRoot [data-em-open]').forEach((tr) => tr.onclick = () => openEntity(Number(tr.dataset.emOpen)).catch(fail));
    $('#emNew').onclick = () => renderEntity(null);
    $$('#emRoot [data-em-restrict]').forEach((c) => c.onchange = async () => {
      try {
        await api(`/api/empresas/usuarios/${c.dataset.emRestrict}/restrito`, { method: 'PUT', body: { restricted: c.checked } });
        toast(c.checked ? 'Funcionário restrito às suas unidades' : 'Funcionário volta a ver todas as unidades'); await load();
      } catch (err) { c.checked = !c.checked; fail(err); }
    });
    $$('#emRoot [data-em-unit]').forEach((b) => b.onclick = () => { renderUnitForm(em.units.find((x) => x.id === Number(b.dataset.emUnit))); $('#emUnitForm [name=name]').focus(); });
  }

  function renderUnitForm(un) {
    em.unitEdit = un || null;
    const f = $('#emUnitForm');
    f.innerHTML = `<h4>${un ? `Editar unidade: ${esc(un.name)}` : '➕ Nova unidade'}</h4>
      <div class="lc-grid">
        <label>Nome <input name="name" maxlength="120" required value="${esc(un?.name || '')}"></label>
        <label>Código <input name="code" maxlength="20" value="${esc(un?.code || '')}" placeholder="ex.: VG, CBA"></label>
        <label>Empresa (CNPJ) <select name="entity_id"><option value="">— nenhuma —</option>${em.list.filter((e) => e.active || e.id === un?.entity_id).map((e) => `<option value="${e.id}"${un?.entity_id === e.id ? ' selected' : ''}>${esc(e.fantasia || e.razao)} · ${fmtCnpj(e.cnpj)}</option>`).join('')}</select></label>
        <label>Cidade <input name="cidade" maxlength="100" value="${esc(un?.cidade || '')}"></label>
        <label>UF <select name="uf">${ufOpts(un?.uf || '')}</select></label>
        <label>Telefone <input name="telefone" maxlength="40" value="${esc(un?.telefone || '')}"></label>
        <label class="lc-wide">Endereço <input name="endereco" maxlength="300" value="${esc(un?.endereco || '')}"></label>
        ${un ? `<label><span><input type="checkbox" name="active" ${un.active ? 'checked' : ''}> Unidade ativa</span></label>` : ''}
        <div class="lc-wide"><b>Funcionários desta unidade</b><div class="pn-multi" style="display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:4px">
          ${em.users.filter((u) => u.active || un?.user_ids.includes(u.id)).map((u) => `<label style="flex-direction:row;align-items:center;gap:4px"><input type="checkbox" name="user_ids" value="${u.id}" ${un?.user_ids.includes(u.id) ? 'checked' : ''}> ${esc(u.name)}</label>`).join('') || '<span class="muted">Nenhum usuário.</span>'}
        </div></div>
      </div>
      <div class="pt-new-actions"><button class="btn primary">💾 ${un ? 'Salvar unidade' : 'Criar unidade'}</button>${un ? ' <button type="button" class="btn" id="emUnitCancel">Cancelar</button>' : ''}</div>`;
    $('#emUnitCancel')?.addEventListener('click', () => renderUnitForm(null));
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      const body = { name: fd.get('name'), code: fd.get('code'), entity_id: fd.get('entity_id'), cidade: fd.get('cidade'), uf: fd.get('uf'), telefone: fd.get('telefone'), endereco: fd.get('endereco'), user_ids: fd.getAll('user_ids').map(Number) };
      if (un) body.active = fd.get('active') === 'on';
      try {
        if (un) await api(`/api/empresas/unidades/${un.id}`, { method: 'PUT', body }); else await api('/api/empresas/unidades', { method: 'POST', body });
        toast(un ? 'Unidade salva' : 'Unidade criada'); em.unitEdit = null; await load();
      } catch (err) { fail(err); }
    };
  }

  // ---------- empresa ----------
  async function openEntity(id) { renderEntity(await api(`/api/empresas/${id}`)); }

  function renderEntity(e) {
    em.view = 'entity'; em.cur = e;
    const m = em.meta;
    const field = (name, label, attrs = '') => `<label>${label} <input name="${name}" value="${esc(e?.[name] || '')}" ${attrs}></label>`;
    const pe = em.partnerEdit && e ? e.partners.find((p) => p.id === em.partnerEdit) : null;
    root().innerHTML = `
      <div class="pt-new-actions"><button type="button" class="btn" id="emBack">← Voltar</button></div>
      <form id="emEntityForm" class="pt-new">
        <h4>${e ? esc(e.razao) : 'Nova empresa do grupo'} ${e?.is_default ? '<span class="badge ok">padrão</span>' : ''}</h4>
        <div class="lc-grid">
          <label class="lc-wide">Razão social <input name="razao" maxlength="200" required value="${esc(e?.razao || '')}"></label>
          ${field('fantasia', 'Nome fantasia', 'maxlength="200"')}
          <label>CNPJ <input name="cnpj" required value="${e ? fmtCnpj(e.cnpj) : ''}" placeholder="00.000.000/0000-00"></label>
          ${field('ie', 'Inscrição estadual', 'maxlength="30"')}
          ${field('im', 'Inscrição municipal', 'maxlength="30"')}
          ${field('cnae', 'CNAE principal', 'maxlength="20"')}
          ${field('telefone', 'Telefone', 'maxlength="40"')}
          ${field('email', 'E-mail', 'maxlength="200" type="email"')}
          <label class="lc-wide">Endereço <input name="endereco" maxlength="300" value="${esc(e?.endereco || '')}"></label>
          ${field('cidade', 'Cidade', 'maxlength="100"')}
          <label>UF <select name="uf">${ufOpts(e?.uf || '')}</select></label>
          ${field('cep', 'CEP', 'maxlength="9"')}
          <label><span><input type="checkbox" name="is_default" ${e?.is_default || (!e && !em.list.length) ? 'checked' : ''} ${e?.is_default ? 'disabled' : ''}> Empresa padrão</span></label>
          ${e ? `<label><span><input type="checkbox" name="active" ${e.active ? 'checked' : ''} ${e.is_default ? 'disabled' : ''}> Ativa</span></label>` : ''}
        </div>
        ${e?.is_default ? '<p class="muted small-note">Para trocar a empresa padrão, abra a outra empresa e marque "Empresa padrão" nela.</p>' : ''}
        <div class="pt-new-actions"><button class="btn primary">💾 ${e ? 'Salvar empresa' : 'Cadastrar empresa'}</button></div>
      </form>
      ${e ? `
      <h4>Regime tributário por período <small class="muted">hoje: ${esc(e.regime_label || 'não informado')}</small></h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>A partir de</th><th>Regime</th><th>Observação</th><th></th></tr>
        ${e.regimes.map((r) => `<tr><td>${brDate(r.valid_from)}</td><td>${esc(r.label)}</td><td>${esc(r.note || '')}${r.ibs_cbs_note ? `<br><small class="muted">IBS/CBS: ${esc(r.ibs_cbs_note)}</small>` : ''}</td>
          <td><button type="button" class="icon" data-em-rdel="${r.id}" title="Retirar">✕</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nenhum regime informado.</td></tr>'}
      </table></div>
      <form id="emRegimeForm" class="pt-new"><div class="lc-grid">
        <label>Regime <select name="regime" required>${opts(m.regimes, '', '— escolha —')}</select></label>
        <label>A partir de <input type="date" name="valid_from" required></label>
        <label>Observação <input name="note" maxlength="1000"></label>
        <label>Transição IBS/CBS (nota) <input name="ibs_cbs_note" maxlength="2000"></label>
      </div><div class="pt-new-actions"><button class="btn">➕ Incluir regime</button></div></form>

      <h4>Quadro societário <small class="muted">soma das participações ativas: ${String(e.share_sum).replace('.', ',')}%</small></h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Nome</th><th>CPF/CNPJ</th><th>Qualificação</th><th>Participação</th><th>Período</th><th></th></tr>
        ${e.partners.map((p) => `<tr class="${p.active ? '' : 'inactive'}"><td>${esc(p.name)}</td><td>${fmtCnpj(p.doc)}</td><td>${esc(p.role_label)}</td><td>${String(p.share_pct).replace('.', ',')}%</td>
          <td>${p.since ? brDate(p.since) : ''}${p.until ? ` até ${brDate(p.until)}` : ''}</td>
          <td><button type="button" class="btn small" data-em-pedit="${p.id}">✏️</button> ${p.active ? `<button type="button" class="btn small" data-em-poff="${p.id}">Desativar</button>` : `<button type="button" class="btn small" data-em-pon="${p.id}">Reativar</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhum sócio informado.</td></tr>'}
      </table></div>
      <form id="emPartnerForm" class="pt-new"><b>${pe ? `Editar: ${esc(pe.name)}` : 'Incluir sócio / representante'}</b><div class="lc-grid">
        <label>Nome <input name="name" maxlength="200" required value="${esc(pe?.name || '')}"></label>
        <label>CPF ou CNPJ <input name="doc" required value="${pe ? fmtCnpj(pe.doc) : ''}"></label>
        <label>Qualificação <select name="role">${opts(m.partner_roles, pe?.role || 'socio')}</select></label>
        <label>Participação (%) <input name="share_pct" type="number" min="0" max="100" step="0.01" value="${pe ? pe.share_pct : ''}"></label>
        <label>Desde <input type="date" name="since" value="${esc(pe?.since || '')}"></label>
        <label>Até <input type="date" name="until" value="${esc(pe?.until || '')}"></label>
      </div><div class="pt-new-actions"><button class="btn">${pe ? '💾 Salvar sócio' : '➕ Incluir sócio'}</button>${pe ? ' <button type="button" class="btn" id="emPartnerCancel">Cancelar</button>' : ''}</div></form>

      <h4>Documentos societários e licenças</h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Tipo</th><th>Número</th><th>Emissão</th><th>Validade</th><th>Arquivo</th><th></th></tr>
        ${e.documents.map((d) => `<tr><td>${esc(d.type_label)}${d.note ? `<br><small class="muted">${esc(d.note)}</small>` : ''}</td><td>${esc(d.number || '')}</td><td>${brDate(d.issued_at)}</td>
          <td>${d.expires_at ? brDate(d.expires_at) : ''} ${BADGE[d.status] || ''}</td>
          <td>${d.has_file ? `<a href="/api/empresas/documentos/${d.id}/arquivo?view=1" target="_blank" rel="noopener" data-em-file>📎 ${esc(d.file_name || 'arquivo')}</a>` : '<span class="muted">—</span>'}</td>
          <td><button type="button" class="icon" data-em-ddel="${d.id}" title="Arquivar documento">🗄️</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhum documento.</td></tr>'}
      </table></div>
      <form id="emDocForm" class="pt-new"><div class="lc-grid">
        <label>Tipo <select name="type" required>${opts(m.doc_types, '', '— escolha —')}</select></label>
        <label>Número <input name="number" maxlength="100"></label>
        <label>Emissão <input type="date" name="issued_at"></label>
        <label>Validade <input type="date" name="expires_at"></label>
        <label class="lc-wide">Observação <input name="note" maxlength="1000"></label>
        <label class="lc-wide">Arquivo (PDF ou imagem, até 10 MB, opcional) <input type="file" name="file" accept="application/pdf,image/*"></label>
      </div><div class="pt-new-actions"><button class="btn">➕ Incluir documento</button></div></form>
      ${e.units.length ? `<p class="muted small-note">Unidades desta empresa: ${e.units.map((x) => esc(x.name)).join(', ')}</p>` : ''}` : ''}`;

    $('#emBack').onclick = () => { em.partnerEdit = null; em.view = 'list'; em.cur = null; load(); };
    $('#emEntityForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target; const body = formBody(f);
      if (!f.is_default.disabled) body.is_default = f.is_default.checked;
      if (e && f.active && !f.active.disabled) body.active = f.active.checked;
      try {
        const r = e ? await api(`/api/empresas/${e.id}`, { method: 'PUT', body }) : await api('/api/empresas', { method: 'POST', body });
        toast(e ? 'Empresa salva' : 'Empresa cadastrada');
        em.list = (await api('/api/empresas')).list;
        renderEntity(r);
      } catch (err) { fail(err); }
    };
    if (!e) return;
    const act = async (p, msg) => { try { renderEntity(await p); if (msg) toast(msg); } catch (err) { fail(err); } };
    $('#emRegimeForm').onsubmit = (ev) => { ev.preventDefault(); act(api(`/api/empresas/${e.id}/regimes`, { method: 'POST', body: formBody(ev.target) }), 'Regime incluído'); };
    $$('#emRoot [data-em-rdel]').forEach((b) => b.onclick = async () => { if (await sure('Retirar este regime do histórico?')) act(api(`/api/empresas/${e.id}/regimes/${b.dataset.emRdel}`, { method: 'DELETE' })); });
    $('#emPartnerForm').onsubmit = (ev) => {
      ev.preventDefault();
      const body = formBody(ev.target);
      const id = em.partnerEdit;
      em.partnerEdit = null;
      act(id ? api(`/api/empresas/${e.id}/socios/${id}`, { method: 'PUT', body }) : api(`/api/empresas/${e.id}/socios`, { method: 'POST', body }));
    };
    $('#emPartnerCancel')?.addEventListener('click', () => { em.partnerEdit = null; renderEntity(e); });
    $$('#emRoot [data-em-pedit]').forEach((b) => b.onclick = () => { em.partnerEdit = Number(b.dataset.emPedit); renderEntity(e); $('#emPartnerForm [name=name]').focus(); });
    $$('#emRoot [data-em-poff]').forEach((b) => b.onclick = () => act(api(`/api/empresas/${e.id}/socios/${b.dataset.emPoff}`, { method: 'PUT', body: { active: false } })));
    $$('#emRoot [data-em-pon]').forEach((b) => b.onclick = () => act(api(`/api/empresas/${e.id}/socios/${b.dataset.emPon}`, { method: 'PUT', body: { active: true } })));
    $('#emDocForm').onsubmit = (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      if (!fd.get('file')?.size) fd.delete('file');
      act(api(`/api/empresas/${e.id}/documentos`, { method: 'POST', body: fd }), 'Documento incluído');
    };
    $$('#emRoot [data-em-ddel]').forEach((b) => b.onclick = async () => { if (await sure('Arquivar este documento? Ele sai da lista e dos alertas, mas fica guardado (com o arquivo) e registrado na auditoria.')) act(api(`/api/empresas/documentos/${b.dataset.emDdel}`, { method: 'DELETE' })); });
  }

  // ---------- ⏰ calendário de horas úteis (migração 108, src/horas-uteis.js) ----------
  async function loadHoras() {
    const box = $('#emHoras'); if (!box) return;
    let h;
    try { h = await api('/api/horas-uteis'); } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const ro = h.pode_alterar ? '' : ' disabled';
    const fx = (w) => (h.expediente?.dias?.[w] || []).map(([a, b]) => `${a}-${b}`).join(', ');
    box.innerHTML = `<h4>⏰ Calendário de horas úteis</h4>
      <p class="muted small-note">Usado só pelas opções abaixo (todas desligadas por padrão). Sem expediente salvo, nada muda: os prazos continuam em tempo corrido. Faixas por dia, separadas por vírgula (ex.: <code>08:00-12:00, 13:00-18:00</code>); vazio = sem expediente. Fuso de Cuiabá.</p>
      <form id="emHorasForm" class="pt-new"><div class="rep-filters">
        ${h.weekdays.map((d, w) => `<label>${esc(d)} <input name="d${w}" value="${esc(fx(w))}" placeholder="sem expediente" style="width:170px"${ro}></label>`).join('')}
        <label><input type="checkbox" name="nac"${!h.expediente || h.expediente.feriados_nacionais ? ' checked' : ''}${ro}> considerar feriados nacionais de data fixa</label>
      </div>${h.pode_alterar ? '<div class="pt-new-actions"><button class="btn primary">💾 Salvar expediente</button></div>' : ''}</form>
      <p class="small-note">${h.configured ? '✅ Expediente salvo.' : '⚠️ Expediente ainda não salvo.'} Nacionais considerados: ${h.nacionais.map((x) => `${brDate(x.date).slice(0, 5)} ${esc(x.name)}`).join(' · ')}.</p>
      <h5>Opções</h5>
      ${Object.entries(h.opcoes).map(([k, o]) => `<label style="display:block"><input type="checkbox" data-hu-opt="${k}"${o.ligada ? ' checked' : ''}${ro || (!h.configured ? ' disabled' : '')}> ${esc(o.label)}</label>`).join('')}
      <h5>Feriados da empresa (estaduais/municipais e dias sem expediente)</h5>
      <div class="table-wrap"><table class="table com-table"><tr><th>Data</th><th>Descrição</th><th>Vale para</th><th></th></tr>
        ${h.feriados.map((f) => `<tr><td>${brDate(f.date)}${f.end_date ? ` a ${brDate(f.end_date)}` : ''}</td><td>${esc(f.description)}${f.source ? ` <small class="muted">${esc(f.source)}</small>` : ''}</td><td>${esc(f.vale_para)}</td>
          <td>${h.pode_alterar ? `<button type="button" class="btn small" data-hu-arq="${f.id}">Arquivar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nenhum feriado cadastrado.</td></tr>'}
      </table></div>
      ${h.pode_alterar ? `<form id="emHorasFer" class="pt-new"><div class="rep-filters">
        <label>Data <input type="date" name="date" required></label><label>Até (opcional) <input type="date" name="end_date"></label>
        <label style="flex:1">Descrição <input name="description" maxlength="200" required placeholder="ex.: Aniversário de Cuiabá"></label>
        <label>Fonte (lei/decreto) <input name="source" maxlength="200"></label>
        <label><input type="checkbox" name="juridico"> vale também para os prazos do Jurídico</label>
      </div><div class="pt-new-actions"><button class="btn">➕ Incluir feriado</button></div></form>` : ''}`;
    if (!h.pode_alterar) return;
    $('#emHorasForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target; const dias = {};
      for (let w = 0; w < 7; w++) dias[w] = String(f[`d${w}`].value || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => x.split('-').map((y) => y.trim()));
      try { await api('/api/horas-uteis/expediente', { method: 'PUT', body: { dias, feriados_nacionais: f.nac.checked } }); toast('Expediente salvo'); loadHoras(); } catch (err) { fail(err); }
    };
    $$('#emHoras [data-hu-opt]').forEach((c) => c.onchange = async () => {
      try { await api('/api/horas-uteis/opcoes', { method: 'PUT', body: { [c.dataset.huOpt]: c.checked } }); toast('Opção salva'); } catch (err) { c.checked = !c.checked; fail(err); }
    });
    $('#emHorasFer').onsubmit = async (ev) => {
      ev.preventDefault();
      const body = formBody(ev.target); body.juridico = ev.target.juridico.checked;
      try { await api('/api/horas-uteis/feriados', { method: 'POST', body }); toast('Feriado incluído'); loadHoras(); } catch (err) { fail(err); }
    };
    $$('#emHoras [data-hu-arq]').forEach((b) => b.onclick = async () => {
      const reason = await ask('Motivo do arquivamento (fica na auditoria):'); if (reason === null) return;
      try { await api(`/api/horas-uteis/feriados/${b.dataset.huArq}/arquivar`, { method: 'POST', body: { reason } }); loadHoras(); } catch (err) { fail(err); }
    });
  }

  const tab = document.querySelector('#adminTabs [data-pane="paneEmpresas"]');
  if (tab) tab.addEventListener('click', () => { em.view = 'list'; em.unitEdit = null; em.partnerEdit = null; load(); });
  window.openEmpresas = load;
})();
