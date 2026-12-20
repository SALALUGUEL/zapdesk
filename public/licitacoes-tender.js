// SAL TENDER — complementos da tela 🏛️ Licitações (docs/LICITACOES.md, migração 095):
// - na licitação: prazos sugeridos (Lei 14.133), checklist de habilitação ligado às certidões e aos documentos
//   das Empresas, composição de preço da proposta;
// - no contrato: saldo, empenhos, medições mensais (envio, atesto do fiscal, nota) e atestados de capacidade técnica;
// - abas 📅 Agenda (com arquivo .ics) e 🔎 PNCP (busca na API pública e importa como oportunidade).
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, frD, frAlerts, lc, lcMoney, lcCents, lcPane,
// openLcBid, openLcCon, refreshLcBadge.
(() => {
  const fail = (err) => dsToast(err.message, 'danger');
  const ed = () => !!lc.meta?.can_edit;
  const pct = (bp) => `${(bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
  const SIT = { ok: 'fr-al-info', pendente: 'fr-al-soon', vence_antes: 'fr-al-late', vencido: 'fr-al-late', sem_documento: 'fr-al-late', nao_aplica: '' };
  const sit = (s) => `<span class="fr-al ${SIT[s.code] || ''}">${esc(s.text)}</span>`;
  const per = (p) => p.split('-').reverse().join('/');

  // =========================================================== licitação
  async function bid(x) {
    const box = $('#lcBidExtra'); if (!box) return;
    box.innerHTML = `<h4 class="dash-h">⏱️ Prazos</h4><div id="lcTzPrazos"><p class="muted">Carregando…</p></div>
      <h4 class="dash-h">✅ Habilitação (documentos exigidos)</h4><div id="lcTzHab"><p class="muted">Carregando…</p></div>
      <h4 class="dash-h">🧮 Composição de preço da proposta</h4><div id="lcTzComp"><p class="muted">Carregando…</p></div>`;
    prazos(x); hab(x.id); comp(x.id);
  }

  async function prazos(x) {
    const el = $('#lcTzPrazos');
    try {
      const r = await api(`/api/licitacoes/licitacoes/${x.id}/prazos-sugeridos`);
      const lab = { impugnation_due: 'Impugnação', clarification_due: 'Esclarecimento', appeal_due: 'Recurso', counter_appeal_due: 'Contrarrazões' };
      const keys = Object.keys(r.suggested);
      el.innerHTML = `${keys.length ? `<table class="table com-table"><tr><th>Prazo</th><th>Cadastrado</th><th>Sugestão</th></tr>${keys.map((k) => `<tr><td>${lab[k]}</td><td>${frD(r.current[k])}</td><td>${frD(r.suggested[k])}${r.suggested_feriados?.[k] && r.suggested_feriados[k] !== r.suggested[k] ? `<br><small class="muted">com feriados: ${frD(r.suggested_feriados[k])}</small>` : ''}</td></tr>`).join('')}</table>` : ''}
        ${r.aviso_feriados ? `<p class="muted small-note">${esc(r.aviso_feriados)}</p>` : ''}
        <p class="muted small-note">${esc(r.aviso)} Fonte: ${esc(r.source)}. A intenção de recorrer é manifestada na própria sessão.</p>
        <p class="fr-actions">${ed() && keys.some((k) => !r.current[k]) ? '<button type="button" class="btn" data-tz-apply>Usar a sugestão nos prazos vazios</button>' : ''}
        ${ed() ? '<button type="button" class="btn" data-tz-counter>Calcular contrarrazões…</button>' : ''}</p>`;
      el.onclick = async (e) => {
        if (e.target.closest('[data-tz-apply]')) {
          const body = Object.fromEntries(keys.filter((k) => !r.current[k]).map((k) => [k, r.suggested[k]]));
          try { lc.cur = await api(`/api/licitacoes/licitacoes/${x.id}`, { method: 'PUT', body }); toast('Prazos gravados'); renderLcBid(); refreshLcBadge(); } catch (err) { fail(err); }
        }
        if (e.target.closest('[data-tz-counter]')) {
          const d = (await cxPrompt({ titulo: 'Licitações', rotulo: 'Data em que fomos intimados da interposição do recurso (DD/MM/AAAA):' })); if (!d) return;
          try {
            const s = await api(`/api/licitacoes/licitacoes/${x.id}/prazos-sugeridos?interposicao=${encodeURIComponent(d)}`);
            if (s.suggested.counter_appeal_due && (await dsConfirm({ titulo: 'Licitações', texto: `Contrarrazões até ${frD(s.suggested.counter_appeal_due)} (sugestão; confira feriados). Gravar?` }))) {
              lc.cur = await api(`/api/licitacoes/licitacoes/${x.id}`, { method: 'PUT', body: { counter_appeal_due: s.suggested.counter_appeal_due } }); renderLcBid(); refreshLcBadge();
            }
          } catch (err) { fail(err); }
        }
      };
    } catch (err) { el.textContent = err.message; }
  }

  async function hab(bidId, data = null) {
    const el = $('#lcTzHab');
    let r;
    try { r = data || await api(`/api/licitacoes/licitacoes/${bidId}/habilitacao`); } catch (err) { el.textContent = err.message; return; }
    const m = lc.meta; const s = r.summary;
    const srcOpts = (cur) => `<option value="">— sem documento ligado —</option>${r.sources.map((o) => `<option value="${o.type}:${o.id}" ${cur && cur.type === o.type && cur.id === o.id ? 'selected' : ''}>${o.type === 'certidao' ? '🗂️' : '🏢'} ${esc(o.label)}${o.valid_until ? ` (até ${frD(o.valid_until)})` : ''}</option>`).join('')}`;
    el.innerHTML = `<p>${s.total ? `${s.pronto ? '<span class="fr-al fr-al-info">✅ Pronto para a sessão</span>' : ''} ${s.ok} conferido(s) · ${s.pendente} pendente(s)${s.vence_antes ? ` · <b>${s.vence_antes} vence(m) antes da sessão</b>` : ''}${s.vencido ? ` · <b>${s.vencido} vencido(s)</b>` : ''}${s.sem_documento ? ` · ${s.sem_documento} sem documento` : ''}${s.nao_aplica ? ` · ${s.nao_aplica} não se aplica` : ''}` : 'Nenhum item ainda.'}
        ${r.entity_name ? ` <small class="muted">· CNPJ: ${esc(r.entity_name)}</small>` : ''}</p>
      ${r.items.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Seção</th><th>Documento exigido</th><th>Documento ligado</th><th>Situação</th>${ed() ? '<th></th>' : ''}</tr>${r.items.map((i) => `
        <tr><td><small>${esc(i.section_label)}</small></td><td>${esc(i.description)}${i.edital_ref ? `<br><small class="muted">${esc(i.edital_ref)}</small>` : ''}${i.notes ? `<br><small>${esc(i.notes)}</small>` : ''}</td>
        <td>${ed() ? `<select data-tz-src="${i.id}" style="max-width:260px">${srcOpts(i.source)}</select>` : esc(i.source?.label || '—')}${i.source?.url ? ` <a href="${i.source.url}" target="_blank" rel="noopener">📄</a>` : ''}</td>
        <td>${sit(i.situation)}</td>
        ${ed() ? `<td><select data-tz-st="${i.id}">${Object.entries(m.req_status).map(([k, l]) => `<option value="${k}" ${k === i.status ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select> <button type="button" class="link" data-tz-del="${i.id}" title="Remover">✕</button></td>` : ''}</tr>`).join('')}</table></div>` : ''}
      <p class="muted small-note">Documentos são <b>ligados</b>, não copiados: 🗂️ certidões desta tela e 🏢 documentos societários de Empresas (o arquivo fica lá). O sistema confere se cada um estará válido no dia da sessão. A lista-base segue os arts. 62 a 69 da Lei 14.133/2021; o <b>edital</b> define o que vale — ajuste.</p>
      ${ed() ? `<p class="fr-actions"><button type="button" class="btn" data-tz-default>📋 Acrescentar a lista-base</button></p>
        <form class="rep-filters fr-form" data-tz-add><label>Seção <select name="section">${Object.entries(m.req_sections).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
        <label>Documento exigido <input name="description" required placeholder="ex.: Declaração de disponibilidade da frota" /></label><label>Item do edital <input name="edital_ref" style="width:110px" /></label>
        <button class="btn primary">Acrescentar</button></form>` : ''}`;
    const reload = (x) => { hab(bidId, x); refreshLcBadge(); };
    el.onchange = async (e) => {
      const src = e.target.closest('[data-tz-src]'); const st = e.target.closest('[data-tz-st]');
      try {
        if (src) { const [type, id] = src.value ? src.value.split(':') : [null, null]; reload(await api(`/api/licitacoes/habilitacao/${src.dataset.tzSrc}`, { method: 'PUT', body: { source_type: type, source_id: id ? Number(id) : null } })); }
        if (st) reload(await api(`/api/licitacoes/habilitacao/${st.dataset.tzSt}`, { method: 'PUT', body: { status: st.value } }));
      } catch (err) { fail(err); }
    };
    el.onclick = async (e) => {
      try {
        if (e.target.closest('[data-tz-default]')) { const x = await api(`/api/licitacoes/licitacoes/${bidId}/habilitacao/padrao`, { method: 'POST' }); toast(`${x.added} item(ns) acrescentado(s)`); reload(x); }
        const del = e.target.closest('[data-tz-del]');
        if (del && (await dsConfirm({ titulo: 'Licitações', texto: 'Remover este item do checklist?' }))) reload(await api(`/api/licitacoes/habilitacao/${del.dataset.tzDel}`, { method: 'DELETE' }));
      } catch (err) { fail(err); }
    };
    el.onsubmit = async (e) => {
      e.preventDefault();
      try { reload(await api(`/api/licitacoes/licitacoes/${bidId}/habilitacao`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) })); } catch (err) { fail(err); }
    };
  }

  async function comp(bidId, data = null) {
    const el = $('#lcTzComp');
    let r;
    try { r = data || await api(`/api/licitacoes/licitacoes/${bidId}/composicao`); } catch (err) { el.textContent = err.message; return; }
    const m = lc.meta; const res = r.result;
    const val = (i) => (i.pct_bp != null ? pct(i.pct_bp) : lcMoney(i.value_cents));
    el.innerHTML = `${r.items.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Tipo</th><th>Descrição</th><th>Valor</th>${ed() ? '<th></th>' : ''}</tr>${r.items.map((i) => `
        <tr><td><small>${esc(i.kind_label.split(' (')[0])}</small></td><td>${esc(i.description)}</td><td>${val(i)}</td>${ed() ? `<td><button type="button" class="link" data-tz-cedit="${i.id}">editar</button> <button type="button" class="link" data-tz-cdel="${i.id}">✕</button></td>` : ''}</tr>`).join('')}</table></div>` : '<p class="muted">Nenhum custo lançado. O sistema não sugere valores: lance os custos reais da SAL para esta proposta.</p>'}
      ${r.missing.length && r.items.length ? `<p class="fr-al fr-al-soon">Para calcular, informe na licitação: ${esc(r.missing.join(' e '))} (✏️ Editar).</p>` : ''}
      ${r.error ? `<p class="fr-al fr-al-late">${esc(r.error)}</p>` : ''}
      ${res ? `<div class="fr-info">
        <div><small class="muted">Custo por veículo/mês</small><br>${lcMoney(res.custo_veiculo_mes_cents)}</div>
        <div><small class="muted">Preço por veículo/mês</small><br><b>${lcMoney(res.preco_veiculo_mes_cents)}</b></div>
        <div><small class="muted">Tributos (${pct(r.tributos_bp)}) / margem (${pct(r.margem_bp)}) por veículo/mês</small><br>${lcMoney(res.tributos_veiculo_mes_cents)} / ${lcMoney(res.margem_veiculo_mes_cents)}</div>
        <div><small class="muted">Mensal (${r.vehicles} veículos)</small><br>${lcMoney(res.mensal_cents)}</div>
        <div><small class="muted">Global (${r.months} meses)</small><br><b>${lcMoney(res.global_cents)}</b></div>
        <div><small class="muted">Frente ao estimado</small><br>${res.vs_estimado_pct == null ? '—' : `${res.vs_estimado_pct > 0 ? '+' : ''}${res.vs_estimado_pct.toLocaleString('pt-BR')}%`}</div>
        <div><small class="muted">Nosso valor hoje</small><br>${lcMoney(r.our_cents)}</div></div>` : ''}
      <p class="muted small-note">Custo por veículo/mês = custos mensais por veículo + custos únicos ÷ meses + custos mensais do contrato ÷ veículos. Preço = custo ÷ (1 − tributos% − margem%): os percentuais incidem sobre o preço. Confira a planilha exigida no edital.</p>
      ${ed() ? `<form class="rep-filters fr-form" data-tz-cost><label>Tipo <select name="kind">${Object.entries(m.cost_kinds).map(([k, l]) => `<option value="${k}" title="${esc(l)}">${esc(l.split(' (')[0])}</option>`).join('')}</select></label>
        <label>Descrição <input name="description" required /></label><label>Valor (R$ ou %) <input name="value" inputmode="decimal" required style="width:110px" /></label><button class="btn primary">Lançar</button></form>
        ${res ? `<p class="fr-actions"><button type="button" class="btn primary" data-tz-apply-price>Usar ${lcMoney(res.global_cents)} como nosso valor</button></p>` : ''}` : ''}`;
    const done = (x) => comp(bidId, x);
    el.onsubmit = async (e) => {
      e.preventDefault();
      const b = Object.fromEntries(new FormData(e.target)); if (/_pct$/.test(b.kind)) b.pct = b.value;
      try { done(await api(`/api/licitacoes/licitacoes/${bidId}/composicao`, { method: 'POST', body: b })); } catch (err) { fail(err); }
    };
    el.onclick = async (e) => {
      try {
        const del = e.target.closest('[data-tz-cdel]'); if (del && (await dsConfirm({ titulo: 'Licitações', texto: 'Remover este custo?' }))) done(await api(`/api/licitacoes/composicao/${del.dataset.tzCdel}`, { method: 'DELETE' }));
        const edt = e.target.closest('[data-tz-cedit]');
        if (edt) {
          const i = r.items.find((x) => x.id === Number(edt.dataset.tzCedit));
          const v = (await cxPrompt({ titulo: 'Licitações', texto: `Novo valor para "${i.description}" (${i.pct_bp != null ? '%' : 'R$'}):`, rotulo: 'Resposta', valor: i.pct_bp != null ? String(i.pct_bp / 100).replace('.', ',') : lcCents(i.value_cents) })); if (v == null) return;
          done(await api(`/api/licitacoes/composicao/${i.id}`, { method: 'PUT', body: i.pct_bp != null ? { pct: v } : { value: v } }));
        }
        if (e.target.closest('[data-tz-apply-price]') && (await dsConfirm({ titulo: 'Licitações', texto: 'Gravar o preço global da composição como "nosso valor" desta licitação?' }))) {
          done(await api(`/api/licitacoes/licitacoes/${bidId}/composicao/aplicar`, { method: 'POST' }));
          lc.cur = await api(`/api/licitacoes/licitacoes/${bidId}`); toast('Nosso valor atualizado'); renderLcBid();
        }
      } catch (err) { fail(err); }
    };
  }

  // =========================================================== contrato
  function con(c) {
    const box = $('#lcConExtra'); if (!box || !c.balance) return;
    const m = lc.meta; const b = c.balance;
    box.innerHTML = `<h4 class="dash-h">💰 Saldo do contrato</h4>
      <div class="fr-info"><div><small class="muted">Valor total</small><br>${lcMoney(b.total_cents)}</div><div><small class="muted">Faturado (notas)</small><br>${lcMoney(b.billed_cents)}</div>
        <div><small class="muted">Saldo contratual</small><br><b>${lcMoney(b.remaining_cents)}</b>${b.months_left != null ? `<br><small class="muted">≈ ${String(b.months_left).replace('.', ',')} mês(es)</small>` : ''}</div>
        <div><small class="muted">Saldo dos empenhos</small><br>${b.commitments_balance_cents == null ? '—' : lcMoney(b.commitments_balance_cents)}</div></div>

      <h4 class="dash-h">🧾 Empenhos</h4>
      ${c.commitments.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Nota de empenho</th><th>Tipo</th><th>Data</th><th>Valor</th><th>Anulado</th><th>Usado</th><th>Saldo</th>${ed() ? '<th></th>' : ''}</tr>${c.commitments.map((e) => `
        <tr><td>${esc(e.number)}${e.fiscal_year ? ` <small class="muted">(${e.fiscal_year})</small>` : ''}</td><td>${esc(e.kind_label)}</td><td>${frD(e.issued_at)}</td><td>${lcMoney(e.amount_cents)}</td><td>${lcMoney(e.cancelled_cents)}</td><td>${lcMoney(e.used_cents)}</td>
        <td>${e.balance_cents < 0 ? `<span class="pt-late">${lcMoney(e.balance_cents)}</span>` : lcMoney(e.balance_cents)}</td>${ed() ? `<td><button type="button" class="link" data-tz-ne="${e.id}">reforço/anulação</button></td>` : ''}</tr>`).join('')}</table></div>` : '<p class="muted">Nenhum empenho lançado.</p>'}
      ${ed() ? `<form class="rep-filters fr-form" data-tz-ne-add><label>Nº da nota de empenho <input name="number" required placeholder="2027NE000123" /></label>
        <label>Tipo <select name="kind">${Object.entries(m.commitment_kinds).map(([k, l]) => `<option value="${k}" ${k === 'estimativo' ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label>Data <input type="date" name="issued_at" value="${m.today}" /></label><label>Valor (R$) <input name="amount" inputmode="decimal" required style="width:120px" /></label><button class="btn primary">Lançar empenho</button></form>` : ''}

      <h4 class="dash-h">📏 Medições mensais</h4>
      ${c.measurements.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Competência</th><th>Veículos / veículos-dia</th><th>Bruto</th><th>Glosa</th><th>Líquido</th><th>Situação</th>${ed() ? '<th></th>' : ''}</tr>${c.measurements.map((x) => `
        <tr><td>${per(x.period)}</td><td>${x.vehicles ?? '—'} / ${x.vehicle_days ?? '—'} <small class="muted">(${x.days_in_period} dias)</small></td><td>${lcMoney(x.gross_cents)}</td>
        <td>${x.glosa_cents ? `${lcMoney(x.glosa_cents)}<br><small class="muted">${esc(x.glosa_reason || '')}</small>` : '—'}</td><td><b>${lcMoney(x.net_cents)}</b></td>
        <td>${esc(x.status_label)}${x.attested_by ? `<br><small class="muted">${esc(x.attested_by)} · ${frD(x.attested_at)}</small>` : x.sent_at ? `<br><small class="muted">enviada ${frD(x.sent_at)}</small>` : ''}</td>
        ${ed() ? `<td>${x.status === 'rascunho' ? `<button type="button" class="link" data-tz-ms="${x.id}:enviada">enviar ao fiscal</button>` : ''}
          ${x.status === 'enviada' ? `<button type="button" class="link" data-tz-ms="${x.id}:atestada">atestada</button> <button type="button" class="link" data-tz-ms="${x.id}:rascunho">voltar</button>` : ''}
          ${x.status === 'atestada' ? `<button type="button" class="link" data-tz-nf="${x.id}">lançar nota</button>` : ''}
          ${['rascunho', 'enviada', 'atestada'].includes(x.status) ? ` <button type="button" class="link" data-tz-ms="${x.id}:cancelada">cancelar</button>` : ''}</td>` : ''}</tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma medição. Se o órgão pede medição mensal, lance aqui: ela passa pelo fiscal e vira a nota.</p>'}
      ${ed() && c.status === 'vigente' ? `<form class="rep-filters fr-form" data-tz-ms-add><label>Competência <input name="period" placeholder="MM/AAAA" required style="width:90px" /></label>
        <label title="Soma dos dias em que cada veículo esteve à disposição">Veículos-dia <input name="vehicle_days" inputmode="numeric" style="width:90px" placeholder="${c.vehicles ? `${c.vehicles}×dias` : ''}" /></label>
        <label>Bruto (R$) <input name="gross" inputmode="decimal" style="width:110px" placeholder="vazio = pró-rata" /></label><label>Glosa (R$) <input name="glosa" inputmode="decimal" style="width:90px" /></label>
        <label>Motivo da glosa <input name="glosa_reason" /></label><button class="btn primary">Lançar medição</button></form>
        <p class="muted small-note">Sem valor bruto, o sistema sugere o pró-rata: mensal × veículos-dia ÷ (veículos do contrato × dias do mês). Confira a regra de medição do contrato.</p>` : ''}

      <h4 class="dash-h">🏅 Atestados de capacidade técnica</h4>
      ${c.attestations.length ? `<ul class="fr-links">${c.attestations.map((a) => `<li>${esc(a.name || 'Atestado')}${a.number ? ` nº ${esc(a.number)}` : ''} · ${frD(a.issued_at)} ${a.has_file ? `<a href="/api/licitacoes/certidoes/${a.id}/arquivo?view=1" target="_blank" rel="noopener">📄 abrir</a>` : ''}</li>`).join('')}</ul>` : '<p class="muted">Nenhum atestado deste contrato.</p>'}
      ${ed() ? `<form class="rep-filters fr-form" data-tz-at><label>Nome <input name="name" value="Atestado ${esc(c.organ).slice(0, 60)}" /></label><label>Emitido em <input type="date" name="issued_at" value="${m.today}" /></label>
        <label>Arquivo <input type="file" name="file" accept="application/pdf,image/*" /></label><button class="btn primary">Guardar atestado</button></form>
        <p class="muted small-note">Fica também em 🗂️ Certidões (tipo atestado) para ligar no checklist de habilitação das próximas licitações.</p>` : ''}`;
    const reload = (x) => { lc.cur = x; renderLcCon(); refreshLcBadge(); };
    box.onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      try {
        if (f.matches('[data-tz-ne-add]')) reload(await api(`/api/licitacoes/contratos/${c.id}/empenhos`, { method: 'POST', body: Object.fromEntries(new FormData(f)) }));
        if (f.matches('[data-tz-ms-add]')) reload(await api(`/api/licitacoes/contratos/${c.id}/medicoes`, { method: 'POST', body: Object.fromEntries(new FormData(f)) }));
        if (f.matches('[data-tz-at]')) {
          const fd = new FormData(f); fd.append('kind', 'atestado'); fd.append('contract_id', String(c.id)); if (!fd.get('file')?.size) fd.delete('file');
          await api('/api/licitacoes/certidoes', { method: 'POST', body: fd }); toast('Atestado guardado'); reload(await api(`/api/licitacoes/contratos/${c.id}`));
        }
      } catch (err) { fail(err); }
    };
    box.onclick = async (e) => {
      try {
        const ms = e.target.closest('[data-tz-ms]');
        if (ms) {
          const [id, status] = ms.dataset.tzMs.split(':'); const body = { status };
          if (status === 'atestada') { body.attested_by = (await cxPrompt({ titulo: 'Licitações', rotulo: 'Quem atestou (fiscal do contrato)?', valor: c.inspector_name || '' })); if (!body.attested_by) return; }
          if (status === 'cancelada' && !(await dsConfirm({ titulo: 'Licitações', texto: 'Cancelar esta medição?' }))) return;
          reload(await api(`/api/licitacoes/medicoes/${id}`, { method: 'PUT', body }));
        }
        const nf = e.target.closest('[data-tz-nf]');
        if (nf) {
          const number = (await cxPrompt({ titulo: 'Licitações', rotulo: 'Número da nota fiscal:' })); if (number == null) return;
          let commitment_id = null;
          if (c.commitments.length) {
            const opt = await cxEscolher({ titulo: 'Nota da medição', rotulo: 'Empenho da nota', opcoes: [{ value: '', label: 'Nenhum empenho' }, ...c.commitments.map((x, i) => ({ value: String(i + 1), label: `${x.number} — saldo ${lcMoney(x.balance_cents)}` }))], valor: '1', obrigatorio: false });
            if (opt) commitment_id = c.commitments[Number(opt) - 1]?.id || null;
          }
          reload(await api(`/api/licitacoes/medicoes/${nf.dataset.tzNf}/nota`, { method: 'POST', body: { number, commitment_id } })); toast('Nota lançada');
        }
        const ne = e.target.closest('[data-tz-ne]');
        if (ne) {
          const x = c.commitments.find((k) => k.id === Number(ne.dataset.tzNe));
          const amount = (await cxPrompt({ titulo: 'Licitações', texto: `Valor TOTAL do empenho ${x.number} com reforço (R$):`, rotulo: 'Resposta', valor: lcCents(x.amount_cents) })); if (amount == null) return;
          const cancelled = (await cxPrompt({ titulo: 'Licitações', rotulo: 'Valor anulado (R$):', valor: lcCents(x.cancelled_cents) })); if (cancelled == null) return;
          reload(await api(`/api/licitacoes/empenhos/${x.id}`, { method: 'PUT', body: { amount, cancelled } }));
        }
      } catch (err) { fail(err); }
    };
  }

  // =========================================================== abas Agenda e PNCP
  const AREA = { licitacao: '📑', contrato: '📄', certidao: '🗂️' };
  async function agenda() {
    const el = $('#lcAgendaList'); const dias = $('#lcAgendaDias').value;
    try {
      const r = await api(`/api/licitacoes/calendario?dias=${dias}`);
      $('#lcAgendaIcs').href = `/api/licitacoes/calendario.ics?dias=${Math.max(Number(dias), 180)}`;
      let last = '';
      el.innerHTML = r.list.length ? `<table class="table com-table">${r.list.map((e) => {
        const head = e.date !== last ? `<tr><th colspan="3">${frD(e.date)} · ${new Date(`${e.date}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' })}</th></tr>` : '';
        last = e.date;
        return `${head}<tr class="fr-row" data-tz-open="${e.area}:${e.id}"><td>${e.time || ''}</td><td>${AREA[e.area] || ''} ${esc(e.label)}</td><td>${esc(e.title)}</td></tr>`;
      }).join('')}</table>` : '<p class="muted">Nada na agenda neste período.</p>';
    } catch (err) { el.textContent = err.message; }
  }
  async function buscarPncp() {
    const el = $('#lcPncpList');
    el.innerHTML = '<p class="muted">Consultando o PNCP…</p>';
    try {
      const r = await api(`/api/licitacoes/pncp/buscar?uf=${encodeURIComponent($('#lcPncpUf').value)}&q=${encodeURIComponent($('#lcPncpQ').value)}`);
      el.innerHTML = `<p class="muted small-note">${r.list.length} de ${r.total_open} contratação(ões) com proposta em aberto em ${esc(r.uf)} até ${frD(r.until)}${r.truncated ? ' (lidas só as primeiras páginas: refine a busca)' : ''}.</p>
        ${r.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Órgão</th><th>Objeto</th><th>Modalidade / nº</th><th>Propostas até</th><th>Estimado</th><th></th></tr>${r.list.map((x) => `
          <tr><td><b>${esc(x.organ)}</b>${x.unit ? `<br><small class="muted">${esc(x.unit)}</small>` : ''}${x.city ? `<br><small class="muted">${esc(x.city)}/${esc(x.uf || '')}</small>` : ''}</td>
          <td><small>${esc(x.object.slice(0, 220))}</small></td><td>${esc(x.modality || '')}<br><small class="muted">${esc(x.number || '')}${x.srp ? ' · SRP' : ''}</small></td>
          <td>${x.closing ? `${frD(x.closing.slice(0, 10))} ${x.closing.slice(11, 16)}` : '—'}</td><td>${lcMoney(x.estimated_cents)}</td>
          <td>${x.pncp_url ? `<a href="${esc(x.pncp_url)}" target="_blank" rel="noopener noreferrer">PNCP ↗</a><br>` : ''}${x.imported_bid_id ? `<button type="button" class="link" data-tz-bid="${x.imported_bid_id}">já importada</button>` : ed() ? `<button type="button" class="btn" data-tz-imp="${esc(x.pncp_id)}">Importar</button>` : ''}</td></tr>`).join('')}</table></div>` : ''}`;
    } catch (err) { el.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  }

  const tabs = $('#lcTabs');
  if (tabs) {
    tabs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-lpane]'); if (!b) return;
      if (b.dataset.lpane === 'lcAgenda') agenda();
    });
    $('#lcAgendaDias').addEventListener('change', agenda);
    $('#lcAgendaList').addEventListener('click', (e) => {
      const r = e.target.closest('[data-tz-open]'); if (!r) return;
      const [area, id] = r.dataset.tzOpen.split(':');
      if (area === 'licitacao') openLcBid(Number(id)); else if (area === 'contrato') openLcCon(Number(id)); else { lcPane('lcCerts'); loadLcCerts(); }
    });
    $('#lcPncpForm').addEventListener('submit', (e) => { e.preventDefault(); buscarPncp(); });
    $('#lcPncpList').addEventListener('click', async (e) => {
      const open = e.target.closest('[data-tz-bid]'); if (open) return openLcBid(Number(open.dataset.tzBid));
      const imp = e.target.closest('[data-tz-imp]'); if (!imp) return;
      imp.disabled = true;
      try { const b = await api('/api/licitacoes/pncp/importar', { method: 'POST', body: { pncp_id: imp.dataset.tzImp } }); toast(b.already ? 'Já estava importada' : 'Importada em Prospecção'); openLcBid(b.id); } catch (err) { imp.disabled = false; fail(err); }
    });
  }

  window.lcTender = { bid, con };
})();

// =========================================================== 146: contrato público → pedido de reserva no Comercial
// Botão "Gerar reserva" no contrato VIGENTE cujo órgão está ligado a um cliente PJ do CRM (143). Cria um pedido de
// reserva "Aguardando análise" (nunca locação nem contrato definitivo): cliente = órgão ligado, referência ao contrato,
// período e categoria/modelo escolhidos aqui. Só para quem edita licitações E cria reservas (o servidor confere).
// API: GET/POST /api/licitacoes/contratos/:id/reserva (src/licitacoes/reserva.js). Estilos: public/css/frota-r3.css.
(() => {
  const st = { opts: null, aberto: false };
  const dt = (s) => (s ? new Date(s * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
  const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cuiaba' });
  const badge = (r) => dsBadge(r.status_label, ['confirmada'].includes(r.status) ? 'ok' : ['rejeitada', 'cancelada', 'expirada'].includes(r.status) ? 'muted' : 'warn');

  function lista(o) {
    if (!o.reservations.length) return '';
    return `<p class="small-note"><b>Pedidos gerados deste contrato</b></p><ul class="r3-res-list">${o.reservations.map((r) => `<li><button type="button" class="link" data-r3-resv="${r.id}">${esc(r.code)}</button> ${badge(r)} <small class="muted">${dt(r.start_at)} → ${dt(r.end_at)}</small></li>`).join('')}</ul>`;
  }
  function form(o) {
    const c = o.contract;
    const grupos = [...new Set(o.models.map((m) => m.category))];
    const ini = c.start_date && c.start_date > hoje() ? c.start_date : hoje();
    return `<form class="ds-form" data-r3-form novalidate>
      <label class="ds-field"><span class="ds-req">Categoria e modelo</span><select name="model_id" required><option value="">Escolha…</option>${grupos.map((g) => `<optgroup label="${esc(g)}">${o.models.filter((m) => m.category === g).map((m) => `<option value="${m.id}" data-cat="${m.category_id}">${esc(g)} · ${esc(m.label)}</option>`).join('')}</optgroup>`).join('')}</select><span class="ds-hint">Da Tabela de preços. A cotação sai pela tabela; o preço do contrato com o órgão é conferido pelo Comercial na análise.</span></label>
      <label class="ds-field"><span class="ds-req">Quilometragem</span><select name="km_package" required><option value="">Escolha…</option>${o.km_packages.map((k) => `<option value="${esc(k.value)}">${esc(k.label)}</option>`).join('')}</select></label>
      <label class="ds-field"><span class="ds-req">Retirada (data)</span><input type="date" name="start_date" required value="${esc(ini)}" ${c.start_date ? `min="${esc(c.start_date)}"` : ''} ${c.end_date ? `max="${esc(c.end_date)}"` : ''} /></label>
      <label class="ds-field"><span class="ds-req">Retirada (hora)</span><input type="time" name="start_time" required value="08:00" /></label>
      <label class="ds-field"><span class="ds-req">Devolução (data)</span><input type="date" name="end_date" required ${c.start_date ? `min="${esc(c.start_date)}"` : ''} ${c.end_date ? `max="${esc(c.end_date)}"` : ''} /></label>
      <label class="ds-field"><span class="ds-req">Devolução (hora)</span><input type="time" name="end_time" required value="08:00" /></label>
      ${o.units.length ? `<label class="ds-field"><span class="${o.unit_required ? 'ds-req' : ''}">Unidade</span><select name="unit_id" ${o.unit_required ? 'required' : ''}>${o.unit_required ? '<option value="">Escolha…</option>' : '<option value="">Sem unidade</option>'}${o.units.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>` : ''}
      <label class="ds-field" style="grid-column:1/-1">Observações para o Comercial <textarea name="notes" rows="2" maxlength="1500" placeholder="Ex.: secretaria, motorista, local de entrega"></textarea></label>
      <p class="ds-hint" style="grid-column:1/-1">Vigência do contrato: ${br(c.start_date)} a ${br(c.end_date)}. O pedido nasce “Aguardando análise”: aprovação, cobrança e saída do carro seguem pelo Comercial.</p>
      <div class="ds-form-actions"><button type="button" class="btn" data-r3-cancel>Cancelar</button><button class="btn primary">Gerar pedido de reserva</button></div>
    </form>`;
  }
  function render(box) {
    const o = st.opts; const c = o.contract;
    box.innerHTML = `<section class="ds-section r3-res"><h4 class="dash-h">🚗 Pedido de reserva a partir do contrato</h4>
      ${o.blocker ? `<div class="ds-alert warn"><strong>Ainda não dá para gerar.</strong> ${esc(o.blocker)}${!o.customer && c.status === 'vigente' ? ' <button type="button" class="btn small" data-r3-ligar>🔗 Ligar órgão ao cliente…</button>' : ''}</div>`
        : st.aberto ? form(o) : `<p class="muted small-note">Cliente do pedido: <b>${esc(o.customer.name)}</b>${o.customer.doc ? ` · CNPJ ${esc(o.customer.doc)}` : ''}. Cria um pedido “Aguardando análise” no Comercial — nunca uma locação direta.</p><p><button type="button" class="btn primary" data-r3-abrir>🚗 Gerar reserva…</button></p>`}
      ${lista(o)}</section>`;
  }
  async function carregar(c, box) {
    try { st.opts = await api(`/api/licitacoes/contratos/${c.id}/reserva`); render(box); }
    catch (err) { box.innerHTML = ''; if (!err.data || err.data.code !== 'SEM_PERMISSAO') dsToast(err.message, 'danger'); } // sem permissão: o bloco não aparece
  }
  window.lcReserva = (c, box) => {
    if (!box || !lc.meta?.can_edit) { if (box) box.innerHTML = ''; return; }
    st.aberto = false; st.opts = null;
    carregar(c, box);
  };
  document.addEventListener('click', async (e) => {
    const box = e.target.closest('#lcConRes'); if (!box || !st.opts) return;
    if (e.target.closest('[data-r3-abrir]')) { st.aberto = true; render(box); return void box.querySelector('[name=model_id]')?.focus(); }
    if (e.target.closest('[data-r3-cancel]')) { st.aberto = false; return render(box); }
    if (e.target.closest('[data-r3-ligar]')) return lcConForm(lc.cur);
    const rv = e.target.closest('[data-r3-resv]');
    if (rv) { $('#lcDlg').close(); await openCom({ pane: 'comList' }); return void openComDetail(Number(rv.dataset.r3Resv)).catch((err) => dsToast(err.message, 'danger')); }
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('#lcConRes [data-r3-form]'); if (!f) return;
    e.preventDefault();
    if (!f.checkValidity()) { f.reportValidity(); return; }
    const body = Object.fromEntries(new FormData(f));
    const op = f.model_id.selectedOptions[0]; body.category_id = op?.dataset.cat || '';
    if (`${body.end_date}T${body.end_time}` <= `${body.start_date}T${body.start_time}`) return dsToast('A devolução precisa ser depois da retirada', 'warn');
    const o = st.opts;
    const ok = await dsConfirm({ titulo: 'Gerar pedido de reserva', confirmar: 'Gerar pedido',
      texto: `Cliente: ${o.customer.name}\nContrato: ${o.contract.organ}${o.contract.number ? ` · ${o.contract.number}` : ''}\nVeículo: ${op.textContent}\nRetirada: ${br(body.start_date)} ${body.start_time}\nDevolução: ${br(body.end_date)} ${body.end_time}\n\nO pedido fica “Aguardando análise” no Comercial.` });
    if (!ok) return;
    const btn = f.querySelector('button.primary');
    try {
      const out = await dsBusy(btn, api(`/api/licitacoes/contratos/${o.contract.id}/reserva`, { method: 'POST', body }));
      dsToast(`Pedido ${out.reservation.code} criado: ${out.reservation.status_label}`);
      st.opts.reservations = out.reservations; st.aberto = false; render(f.closest('#lcConRes'));
    } catch (err) { dsToast(err.message, 'danger'); }
  });
})();
