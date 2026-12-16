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
      if (!confirm(`${on ? 'Ligar' : 'Desligar'} o perfil "${label}" no site para ${d.name}?`)) { c.checked = !on; return; }
      try { await api(`/api/portal/perfis/clientes/${d.id}/${c.dataset.ptProf}`, { method: 'PUT', body: { active: on } }); toast('Perfil atualizado'); window.ptCrmBox(d, box, reload); } catch (err) { alert(err.message); c.checked = !on; }
    }));
    box.querySelectorAll('[data-pt-drv]').forEach((b) => (b.onclick = async () => {
      const grant = b.dataset.v === '1';
      if (grant && !confirm('Liberar o acesso deste motorista ao site? O código de entrada vai para o WhatsApp cadastrado dele.')) return;
      try { await api(`/api/portal/perfis/clientes/${d.id}/motoristas/${b.dataset.ptDrv}`, { method: 'PUT', body: { grant } }); toast(grant ? 'Acesso liberado' : 'Acesso revogado'); window.ptCrmBox(d, box, reload); } catch (err) { alert(err.message); }
    }));
  };

  window.ptOwnerBox = async (v, box, canEdit) => {
    if (!box) return;
    let o;
    try { o = await api(`/api/portal/proprietario/veiculos/${v.id}`); } catch { box.innerHTML = ''; return; }
    box.innerHTML = `<h4 class="dash-h">🤝 Proprietário / investidor</h4>
      <p>${o.owner ? `<b>${esc(o.owner.name)}</b> ${esc(fmtDocJs(o.owner.doc))} · parceria desde ${brDate(o.owner_since)} · portal do proprietário ${o.portal_active ? '✅ ligado' : '⚪ desligado (ligue no cadastro do CRM)'}` : '<span class="muted">Carro próprio da SAL (sem proprietário/investidor).</span>'}</p>
      <p class="small-note muted">O proprietário vê no site só a rentabilidade dos carros dele. Regras de repasse ainda não definidas (P-19).</p>
      ${canEdit ? `<form class="rep-filters fr-form" data-pt-owner>
        <label>CPF/CNPJ do proprietário (cadastro do CRM) <input name="doc" inputmode="numeric" value="${o.owner ? esc(fmtDocJs(o.owner.doc)) : ''}" placeholder="vazio = sem proprietário" /></label>
        <label>Início da parceria <input type="date" name="since" value="${esc(o.owner_since || '')}" /></label>
        <button class="btn">Salvar proprietário</button></form>` : ''}`;
    const f = box.querySelector('[data-pt-owner]');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(f));
      if (!body.doc && o.owner && !confirm('Tirar o proprietário deste carro? Ele deixa de ver o carro no site.')) return;
      try { await api(`/api/portal/proprietario/veiculos/${v.id}`, { method: 'PUT', body }); toast('Proprietário salvo'); window.ptOwnerBox(v, box, canEdit); } catch (err) { alert(err.message); }
    };
  };
})();
