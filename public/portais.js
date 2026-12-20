// Portais SAL FLEET CLIENT, DRIVER e OWNER (Missão M19) — lado da equipe.
// • No cadastro do CRM: bloco "🌐 Portais do site" para ligar/desligar o perfil de cliente de frota e de proprietário,
//   ver os motoristas (condutores) com acesso ao site e liberar/revogar o acesso de cada um.
// • No detalhe do veículo (Frota): proprietário/investidor do carro (parceria), pelo CPF/CNPJ de um cadastro do CRM.
// Tudo é ação humana e fica na auditoria. Usa os utilitários globais de app.js: $, api, esc, toast, fmtDocJs, fmtDT2.
// Documentação: docs/PORTAIS.md
(() => {
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');

  window.ptCrmBox = async (d, box, reload) => {
    if (!box) return;
    let p;
    try { p = await api(`/api/portal/perfis/clientes/${d.id}`); } catch (err) { box.innerHTML = `<b>🌐 Portais do site</b> <span class="muted">${esc(err.message)}</span>`; return; }
    const prof = (k, label, help) => {
      const x = p.profiles[k];
      return `<li><label><input type="checkbox" data-pt-prof="${k}" ${x.active ? 'checked' : ''} ${p.has_doc ? '' : 'disabled'}> <b>${esc(label)}</b></label>
        <br><small class="muted">${esc(help)}${x.active && x.enabled_at ? ` · ligado em ${fmtDT2(x.enabled_at)}` : ''}${!x.active && x.disabled_at ? ` · desligado em ${fmtDT2(x.disabled_at)}` : ''}</small></li>`;
    };
    box.innerHTML = `<b>🌐 Portais do site</b> <small class="muted">(Minha conta, com o CPF/CNPJ do cadastro)</small>
      ${p.single_company ? '' : '<p class="small-note muted">O site atende só a empresa principal: os perfis desta empresa não aparecem no site.</p>'}
      ${p.has_doc ? '' : '<p class="small-note">Informe o CPF/CNPJ do cliente para ligar um perfil.</p>'}
      <p class="small-note muted">Conta no site: ${p.account ? `${p.account.active ? 'ativa' : 'bloqueada'}${p.account.last_login_at ? ` · último acesso ${fmtDT2(p.account.last_login_at)}` : ' · nunca entrou'}` : 'ainda não entrou'}</p>
      <ul class="com-hist">
        ${prof('frota', 'Cliente de frota', 'vê carros com ele, contratos, faturas visíveis, multas, pedágios repassados, agenda e cadastra motoristas')}
        ${prof('proprietario', 'Proprietário / investidor', `vê a rentabilidade dos carros ligados a ele na Frota (${p.owned_vehicles.length} carro(s)${p.owned_vehicles.length ? `: ${p.owned_vehicles.map((v) => esc(v.plate)).join(', ')}` : ''})`)}
      </ul>
      ${p.drivers.length ? `<b>Motoristas (condutores) e acesso ao site</b>
        <ul class="com-hist">${p.drivers.map((x) => `<li>${x.active ? '' : '<s>'}<b>${esc(x.name)}</b> ${esc(fmtDocJs(x.cpf))}${x.vehicle_plate ? ` · carro ${esc(x.vehicle_plate)}` : ''}${x.source === 'portal' ? ' <small class="muted">(cadastrado pelo cliente no site)</small>' : ''}${x.active ? '' : '</s>'}
          ${x.has_doc ? ` <a href="/api/portal/perfis/motoristas/${x.id}/cnh" target="_blank" rel="noopener">📄 CNH</a>` : ''}
          <br><small class="muted">${x.portal_access ? `✅ acesso liberado${x.portal_granted_at ? ` em ${fmtDT2(x.portal_granted_at)}` : ''}${x.portal_granted_by?.startsWith('conta:') ? ' pelo cliente' : x.portal_granted_by ? ' pela equipe' : ''}` : x.portal_revoked_at ? `acesso revogado em ${fmtDT2(x.portal_revoked_at)}` : 'sem acesso ao site'}</small>
          ${x.active && p.profiles.frota.active ? ` <button type="button" class="btn small" data-pt-drv="${x.id}" data-v="${x.portal_access ? 0 : 1}">${x.portal_access ? 'Revogar acesso' : 'Liberar acesso'}</button>` : ''}</li>`).join('')}</ul>` : ''}`;
    box.querySelectorAll('[data-pt-prof]').forEach((c) => (c.onchange = async () => {
      const on = c.checked;
      const label = c.dataset.ptProf === 'frota' ? 'cliente de frota' : 'proprietário';
      if (!(await dsConfirm({ titulo: 'Portais do site', texto: `${on ? 'Ligar' : 'Desligar'} o perfil "${label}" no site para ${d.name}?` }))) { c.checked = !on; return; }
      try { await api(`/api/portal/perfis/clientes/${d.id}/${c.dataset.ptProf}`, { method: 'PUT', body: { active: on } }); toast('Perfil atualizado'); window.ptCrmBox(d, box, reload); } catch (err) { dsToast(err.message, 'danger'); c.checked = !on; }
    }));
    box.querySelectorAll('[data-pt-drv]').forEach((b) => (b.onclick = async () => {
      const grant = b.dataset.v === '1';
      if (grant && !(await dsConfirm({ titulo: 'Portais do site', texto: 'Liberar o acesso deste motorista ao site? O código de entrada vai para o WhatsApp cadastrado dele.' }))) return;
      try { await api(`/api/portal/perfis/clientes/${d.id}/motoristas/${b.dataset.ptDrv}`, { method: 'PUT', body: { grant } }); toast(grant ? 'Acesso liberado' : 'Acesso revogado'); window.ptCrmBox(d, box, reload); } catch (err) { dsToast(err.message, 'danger'); }
    }));
  };

  window.ptOwnerBox = async (v, box, canEdit) => {
    if (!box) return;
    let o;
    try { o = await api(`/api/portal/proprietario/veiculos/${v.id}`); } catch { box.innerHTML = ''; return; }
    box.innerHTML = `<h4 class="dash-h">🤝 Proprietário / investidor</h4>
      <p>${o.owner ? `<b>${esc(o.owner.name)}</b> ${esc(fmtDocJs(o.owner.doc))} · parceria desde ${brDate(o.owner_since)} · portal do proprietário ${o.portal_active ? '✅ ligado' : '⚪ desligado (ligue no cadastro do CRM)'}` : '<span class="muted">Carro próprio da SAL (sem proprietário/investidor).</span>'}</p>
      <p class="small-note muted">O proprietário vê no site a rentabilidade dos carros dele, "o que seria devido" pela regra cadastrada abaixo (estimativa, não gera pagamento; sem regra = a definir, P-19) e os documentos que você liberar.</p>
      ${canEdit ? `<form class="rep-filters fr-form" data-pt-owner>
        <label>CPF/CNPJ do proprietário (cadastro do CRM) <input name="doc" inputmode="numeric" value="${o.owner ? esc(fmtDocJs(o.owner.doc)) : ''}" placeholder="vazio = sem proprietário" /></label>
        <label>Início da parceria <input type="date" name="since" value="${esc(o.owner_since || '')}" /></label>
        <button class="btn">Salvar proprietário</button></form>` : ''}`;
    const f = box.querySelector('[data-pt-owner]');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(f));
      if (!body.doc && o.owner && !(await dsConfirm({ titulo: 'Portais do site', texto: 'Tirar o proprietário deste carro? Ele deixa de ver o carro no site.' }))) return;
      try { await api(`/api/portal/proprietario/veiculos/${v.id}`, { method: 'PUT', body }); toast('Proprietário salvo'); window.ptOwnerBox(v, box, canEdit); } catch (err) { dsToast(err.message, 'danger'); }
    };
    if (o.owner) ownerExtras(v, box, canEdit); // 119
  };

  // 119: regra da parceria do carro (do contrato; sem padrão), documentos que o proprietário vê e relatório do mês
  async function ownerExtras(v, box, canEdit) {
    const div = document.createElement('div');
    box.appendChild(div);
    let r; let d;
    try { [r, d] = await Promise.all([api(`/api/portal/proprietario/veiculos/${v.id}/repasse`), api(`/api/portal/proprietario/veiculos/${v.id}/documentos`)]); } catch { return; }
    const g = r.regra;
    div.innerHTML = `<p><b>Regra da parceria:</b> ${g ? `${String(g.owner_percent).replace('.', ',')}% da ${esc(g.base_label.toLowerCase())}${g.notes ? ` · ${esc(g.notes)}` : ''}` : '<span class="muted">a definir (P-19) — cadastre conforme o contrato deste carro</span>'}</p>
      ${canEdit ? `<form class="rep-filters fr-form" data-pt-regra>
        <label>Base <select name="base"><option value="">— sem regra —</option>${Object.entries(r.bases).map(([k, l]) => `<option value="${k}"${g?.base === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label>% do proprietário <input name="owner_percent" inputmode="decimal" value="${g ? String(g.owner_percent).replace('.', ',') : ''}" style="width:80px" /></label>
        <label>Contrato / observação <input name="notes" maxlength="500" value="${esc(g?.notes || '')}" /></label>
        <button class="btn">Salvar regra</button></form>` : ''}
      <p><b>Documentos que o proprietário vê no site</b></p>
      <ul class="plain">${d.list.map((x) => `<li><label><input type="checkbox" data-pt-docvis="${x.id}" ${x.owner_visible ? 'checked' : ''} ${canEdit ? '' : 'disabled'}> ${esc(x.kind_label)}${x.number ? ` nº ${esc(x.number)}` : ''}${x.due_date ? ` · vence ${brDate(x.due_date)}` : ''}${x.file_name ? '' : ' <small class="muted">(sem arquivo: não aparece)</small>'}</label></li>`).join('') || '<li class="muted">Nenhum documento válido cadastrado neste carro.</li>'}</ul>
      <p><label>Relatório do que seria devido (todos os proprietários) <input type="month" data-pt-mes value="${new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 7)}"></label> <button type="button" class="btn small" data-pt-rel>Ver</button></p>
      <div data-pt-relbox></div>`;
    const f = div.querySelector('[data-pt-regra]');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`/api/portal/proprietario/veiculos/${v.id}/repasse`, { method: 'PUT', body: Object.fromEntries(new FormData(f)) }); toast('Regra salva'); window.ptOwnerBox(v, box, canEdit); } catch (err) { dsToast(err.message, 'danger'); }
    };
    div.querySelectorAll('[data-pt-docvis]').forEach((c) => c.onchange = async () => {
      try { await api(`/api/portal/proprietario/documentos/${c.dataset.ptDocvis}`, { method: 'PUT', body: { visivel: c.checked } }); toast(c.checked ? 'Liberado ao proprietário' : 'Oculto do proprietário'); } catch (err) { c.checked = !c.checked; dsToast(err.message, 'danger'); }
    });
    div.querySelector('[data-pt-rel]').onclick = async () => {
      const out = div.querySelector('[data-pt-relbox]');
      const money = (c) => (c == null ? 'a definir' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
      try {
        const rel = await api(`/api/portal/proprietario/repasse?mes=${encodeURIComponent(div.querySelector('[data-pt-mes]').value)}`);
        out.innerHTML = `<p class="small-note muted">${esc(rel.aviso)}</p><div class="table-wrap"><table class="table com-table"><tr><th>Proprietário</th><th>Carro</th><th>Base</th><th>Seria devido</th></tr>
          ${rel.owners.flatMap((o) => o.list.map((x, i) => `<tr><td>${i ? '' : `<b>${esc(o.name)}</b><br><small class="muted">total ${money(o.total_devido_cents)}</small>`}</td><td>${esc(x.plate)}</td><td>${x.base_cents == null ? '—' : money(x.base_cents)}</td><td>${money(x.devido_cents)}</td></tr>`)).join('') || '<tr><td colspan="4" class="muted">Nenhum proprietário com portal ligado.</td></tr>'}</table></div>`;
      } catch (err) { out.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
    };
  }
})();
