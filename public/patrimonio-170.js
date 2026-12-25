// 🏗️ Patrimônio da frota, OS e compras (frente 170): telas com os campos do LOCAVIA sobre /api/frota-patrimonio.
// Abas: Rascunhos financeiros (aprovação humana) · Alienação · Venda de veículos · NF de entrada · OS/Sinistro/Plano
// (campos complementares por número) · Cadastros. Usa api/esc/state de app.js e o padrão visual de public/ds.js.
// Documentação: docs/PATRIMONIO-FROTA-170.md
(() => {
  const btn = document.getElementById('btnPat170');
  if (!btn) return;
  const API = '/api/frota-patrimonio';
  const P = { meta: null, tab: 'rasc' };
  const money = (c) => dsMoney(c || 0);
  const d8 = (iso) => (iso ? dsDate(iso) : '—');
  const err = (e) => dsToast(e.message || String(e), 'danger');
  const sure = (texto, perigo = false) => dsConfirm({ titulo: '🏗️ Patrimônio', texto, perigo });
  const reason = (rotulo = 'Motivo') => dsPrompt({ titulo: '🏗️ Patrimônio', rotulo, min: 3 });
  const opts = (map, cur = '', vazio = '— escolha —') => `<option value="">${vazio}</option>${Object.entries(map || {}).map(([k, v]) => `<option value="${esc(k)}"${String(cur) === String(k) ? ' selected' : ''}>${esc(v)}</option>`).join('')}`;
  const rowsOpts = (rows, cur = '', label = (r) => r.name) => `<option value="">—</option>${(rows || []).filter((r) => r.active !== 0 || String(r.id) === String(cur)).map((r) => `<option value="${r.id}"${String(cur) === String(r.id) ? ' selected' : ''}>${esc(label(r))}</option>`).join('')}`;
  const can = (p) => !!P.meta?.can?.[p];
  const table = (head, rows, vazio = 'Nada por aqui.') => `<div class="ds-table-wrap"><table class="ds-table p170-table"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.join('') : `<tr><td colspan="${head.length}" class="ds-muted">${vazio}</td></tr>`}</tbody></table></div>`;
  // campos: [chave, rótulo, tipo, extra]; tipo: text|date|money|number|pct|check|select|textarea
  const field = (f, v) => {
    const [k, rot, tipo = 'text', extra = {}] = f;
    const val = v ?? '';
    let ctl;
    if (tipo === 'select') ctl = `<select name="${k}">${extra.html ? extra.html(val) : opts(extra.map, val)}</select>`;
    else if (tipo === 'check') ctl = `<input type="checkbox" name="${k}" value="1"${Number(val) ? ' checked' : ''}>`;
    else if (tipo === 'textarea') ctl = `<textarea name="${k}" rows="3">${esc(val)}</textarea>`;
    else if (tipo === 'date') ctl = `<input type="date" name="${k}" value="${esc(String(val).slice(0, 10))}">`;
    else if (tipo === 'money') ctl = `<input name="${k}" inputmode="decimal" placeholder="0,00" value="${val === '' || val == null ? '' : esc(String(val))}">`;
    else ctl = `<input name="${k}" ${tipo === 'number' || tipo === 'pct' ? 'inputmode="decimal"' : ''} value="${esc(val)}">`;
    return dsFormCampo(esc(rot), ctl, { obrigatorio: !!extra.req, cheio: tipo === 'textarea' || extra.full, dica: extra.dica ? esc(extra.dica) : '' });
  };
  const readForm = (form) => {
    const out = {};
    for (const el of form.querySelectorAll('[name]')) out[el.name] = el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.value;
    return out;
  };
  const c2v = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));

  const dlg = document.createElement('dialog');
  dlg.id = 'p170Dlg';
  dlg.className = 'dlg com-dlg p170-dlg';
  const TABS = [['rasc', '🧾 Rascunhos financeiros'], ['alien', '🏦 Alienação'], ['venda', '🏷️ Venda de veículos'], ['nf', '📑 NF de entrada'], ['comp', '🔧 OS · Sinistro · Plano · Compra'], ['cad', '🗂️ Cadastros']];
  dlg.innerHTML = `<header class="dlg-head"><strong>🏗️ Patrimônio da frota, OS e compras</strong><button class="icon" type="button" data-close aria-label="Fechar">✕</button></header>
    <nav class="ds-tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" class="ds-tab" role="tab" data-p170tab="${k}">${l}</button>`).join('')}</nav>
    <div class="p170-body" id="p170Body"></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  const body = () => dlg.querySelector('#p170Body');
  dlg.querySelectorAll('[data-p170tab]').forEach((b) => (b.onclick = () => go(b.dataset.p170tab)));

  function go(tab) {
    P.tab = tab;
    dlg.querySelectorAll('[data-p170tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.p170tab === tab)));
    dsLoading(body());
    ({ rasc: renderDrafts, alien: renderAlien, venda: renderVendas, nf: renderNf, comp: renderComp, cad: renderCad })[tab]().catch((e) => dsError(body(), e, () => go(tab)));
  }
  async function open(tab) {
    try { P.meta = await api(`${API}/meta`); } catch (e) { return err(e); }
    if (!dlg.open) dlg.showModal();
    return go(tab || P.tab);
  }

  // ------------------------------------------------------------------ rascunhos
  async function renderDrafts(status = 'rascunho') {
    const el = body();
    if (!can('financeiro.ver') && !can('financeiro.aprovar_rascunhos')) { dsEmpty(el, { icone: '🔒', titulo: 'Sem acesso', texto: 'Ver os rascunhos precisa de "Financeiro: ver".' }); return; }
    const res = await api(`${API}/rascunhos?status=${encodeURIComponent(status)}`);
    const list = res.list || res;
    const aprova = can('financeiro.aprovar_rascunhos');
    el.innerHTML = `<p class="ds-hint">Contas a pagar e a receber geradas por alienação, NF de entrada, ordem de compra, OS, venda de veículo e sinistro ficam aqui como <b>rascunho</b>. Nada entra no Financeiro sem a aprovação de uma pessoa com "Financeiro: aprovar rascunhos".</p>
      <div class="ds-toolbar"><label>Situação <select id="p170DrSt">${opts(P.meta.draft_status, status, 'Todas')}</select></label>
      ${aprova ? '<button class="btn" type="button" id="p170DrOk">Aprovar selecionados</button><button class="btn ghost" type="button" id="p170DrNo">Descartar selecionados</button>' : ''}</div>
      ${window.avisoTetoHtml?.(res, 'rascunhos financeiros', 'Vêm pela data de vencimento. Aprove ou descarte os que aparecem, ou escolha a situação, para os demais entrarem na lista.') || ''}
      ${table(['', 'Origem', 'Parcela', 'Para/de', 'Vencimento', 'Valor', 'Situação'], list.map((d) => `<tr><td>${d.status === 'rascunho' && aprova ? `<input type="checkbox" data-dr="${d.id}" aria-label="Selecionar">` : ''}</td>
        <td>${esc(P.meta.origins[d.origin] || d.origin)} #${d.origin_id}</td><td>${esc(d.label || '')}<br><small class="ds-muted">${esc(d.description || '')}</small></td>
        <td>${esc(d.name || '')}<br><small class="ds-muted">${esc(fmtDocJs(d.doc))} · ${d.audience === 'cliente' ? 'a receber' : 'a pagar'}</small></td><td>${d8(d.due_date)}</td><td class="ds-num">${money(d.amount_cents)}</td>
        <td>${dsBadge(P.meta.draft_status[d.status] || d.status, d.status === 'aprovado' ? 'ok' : d.status === 'descartado' ? 'muted' : 'warn')}${d.fin_entry_id ? `<br><small>lançamento #${d.fin_entry_id}</small>` : ''}</td></tr>`), 'Nenhum rascunho.')}`;
    el.querySelector('#p170DrSt').onchange = (e) => renderDrafts(e.target.value);
    const sel = () => [...el.querySelectorAll('[data-dr]:checked')].map((c) => Number(c.dataset.dr));
    const ok = el.querySelector('#p170DrOk');
    if (ok) ok.onclick = async () => { const ids = sel(); if (!ids.length) return dsToast('Selecione os rascunhos', 'warn'); if (!(await sure(`Aprovar ${ids.length} rascunho(s)? Eles viram lançamentos em aberto no Financeiro.`))) return; try { await api(`${API}/rascunhos/aprovar`, { method: 'POST', body: { ids } }); dsToast('Aprovados e lançados no Financeiro'); renderDrafts(status); } catch (e) { err(e); } };
    const no = el.querySelector('#p170DrNo');
    if (no) no.onclick = async () => { const ids = sel(); if (!ids.length) return dsToast('Selecione os rascunhos', 'warn'); const r = await reason('Motivo do descarte'); if (!r) return; try { await api(`${API}/rascunhos/descartar`, { method: 'POST', body: { ids, reason: r } }); dsToast('Descartados'); renderDrafts(status); } catch (e) { err(e); } };
  }

  // ------------------------------------------------------------------ alienação
  async function renderAlien() {
    const el = body();
    if (!can('frota.alienacao')) { dsEmpty(el, { icone: '🔒', titulo: 'Sem acesso', texto: 'Precisa da permissão "Frota: contratos de alienação".' }); return; }
    const [rAl, types] = await Promise.all([api(`${API}/alienacao?com_total=1`), api(`${API}/alienacao/tipos`)]); const list = rAl.list; // 222 (P-221a)
    el.innerHTML = `<div class="ds-toolbar"><button class="btn" type="button" id="p170AlNew">+ Novo contrato</button><button class="btn ghost" type="button" id="p170AlRel">Relatório de endividamento</button></div>
      ${types.length ? '' : '<p class="ds-alert">Cadastre antes um tipo de alienação na aba Cadastros (ex.: CDC, Leasing).</p>'}
      ${window.avisoTetoHtml?.(rAl, 'contratos de alienação', 'Aparecem os cadastrados mais recentemente.') || ''}
      ${table(['Nº', 'Tipo', 'Instituição', 'Veículos', 'Situação', ''], list.map((c) => `<tr><td>${esc(c.number)}</td><td>${esc(c.type_name)}</td><td>${esc(c.supplier_name || '—')}</td><td>${esc(c.plates || '—')}</td><td>${dsBadge(c.status_label)}</td><td><button class="btn small" type="button" data-al="${c.id}">Abrir</button></td></tr>`), 'Nenhum contrato.')}`;
    el.querySelector('#p170AlNew').onclick = () => alienForm(null, types);
    el.querySelector('#p170AlRel').onclick = async () => { try { const r = await api(`${API}/alienacao/relatorio`); dsAlert({ titulo: 'Endividamento', texto: (r.rows || r.list || []).map((x) => `${x.number}${x.status === 'quitado' ? ' (quitado, com parcela em aberto)' : ''} · ${x.supplier_name || ''}: rascunho ${money(x.rascunho_cents)} · em aberto ${money(x.em_aberto_cents)} · pago ${money(x.pago_cents)}`).join('\n') || 'Sem contratos.' }); } catch (e) { err(e); } };
    el.querySelectorAll('[data-al]').forEach((b) => (b.onclick = () => alienDetail(b.dataset.al, types)));
  }
  const AL_FIELDS = (types) => [
    ['type_id', 'Tipo de alienação', 'select', { req: true, html: (v) => rowsOpts(types, v) }], ['number', 'Nº do contrato', 'text', { req: true }], ['amortization', 'Tipo de amortização', 'select', { map: { price: 'Price', sac: 'SAC' } }],
    ['supplier_doc', 'Instituição/fornecedor (CNPJ)', 'text', { req: true }], ['supplier_name', 'Nome da instituição', 'text'], ['n_installments', 'Número de parcelas', 'number', { req: true }],
    ['start_date', 'Início', 'date'], ['end_date', 'Término', 'date'], ['first_due', '1º vencimento', 'date', { req: true }], ['payment_method', 'Forma de pagamento', 'select', { map: P.meta.methods }],
    ['installment_value', 'Valor da parcela', 'money'], ['rate', 'Taxa mensal (%)', 'pct', { dica: 'ex.: 1,25' }], ['iof_value', 'Valor IOF', 'money'], ['other_value', 'Outras despesas', 'money'], ['guarantee_value', 'Valor garantia', 'money'],
    ['has_down', 'Possui entrada', 'check'], ['down_supplier_doc', 'Fornecedor da entrada (CNPJ/CPF)', 'text'], ['down_value', 'Valor da entrada', 'money'], ['down_due', 'Vencimento da entrada', 'date'],
    ['has_residual', 'Possui residual', 'check'], ['residual_value', 'Valor residual', 'money'], ['residual_due', 'Vencimento do residual', 'date'],
    ['nature_principal', 'Natureza de gastos — principal', 'text'], ['nature_interest', 'Natureza — juros', 'text'], ['nature_iof', 'Natureza — IOF', 'text'], ['nature_other', 'Natureza — outras despesas', 'text'], ['notes', 'Observações', 'textarea'],
  ];
  function alienForm(c, types) {
    const el = body();
    const v = c ? { ...c, down_value: c2v(c.down_cents), residual_value: c2v(c.residual_cents), installment_value: c2v(c.installment_cents), iof_value: c2v(c.iof_cents), other_value: c2v(c.other_cents), guarantee_value: c2v(c.guarantee_cents), rate: c.rate_pct ?? '' } : { amortization: 'price' };
    el.innerHTML = `<form class="ds-form" id="p170AlF">${dsFormSecao(c ? `Contrato ${esc(c.number)}` : 'Novo contrato de alienação')}${AL_FIELDS(types).map((f) => field(f, v[f[0]])).join('')}
      ${c ? '' : field(['plates', 'Veículos (placas separadas por vírgula; valor = valor de compra)', 'text', { full: true }], '')}
      <div class="ds-form-actions"><button class="btn ghost" type="button" data-back>Voltar</button><button class="btn">Salvar</button></div></form>`;
    el.querySelector('[data-back]').onclick = () => (c ? alienDetail(c.id, types) : renderAlien());
    el.querySelector('#p170AlF').onsubmit = async (e) => {
      e.preventDefault();
      const b = readForm(e.target);
      if (b.plates !== undefined) { b.vehicles = String(b.plates).split(/[,;\s]+/).filter(Boolean).map((plate) => ({ plate })); delete b.plates; }
      try { const r = await api(c ? `${API}/alienacao/${c.id}` : `${API}/alienacao`, { method: c ? 'PUT' : 'POST', body: b }); dsToast('Contrato salvo'); alienDetail(r.id, types); } catch (x) { err(x); }
    };
  }
  async function alienDetail(id, types) {
    const el = body();
    const c = await api(`${API}/alienacao/${id}`);
    const t = c.simulation.totals;
    const act = (k, l, cls = 'ghost') => `<button class="btn ${cls}" type="button" data-alact="${k}">${l}</button>`;
    el.innerHTML = `<div class="ds-toolbar"><button class="btn ghost" type="button" data-back>← Contratos</button>
      ${c.status === 'aberto' ? act('edit', 'Editar') + act('gerar', 'Gerar pagamentos (rascunho)', '') + act('cancelar', 'Cancelar') : ''}${c.status === 'pagamento_gerado' ? act('reabrir', 'Reabrir contrato') + act('encerrar', 'Encerrar') : ''}${['aberto', 'pagamento_gerado'].includes(c.status) ? act('quitar', 'Quitação antecipada') : ''}${c.status === 'quitado' && P.meta?.is_admin ? act('desfazer', 'Desfazer quitação') : ''}</div>
      <h3 class="ds-h">Contrato ${esc(c.number)} ${dsBadge(c.status_label)} <small class="ds-muted">${esc(c.type?.name || '')} · ${esc(c.amortization_label)}</small></h3>
      <div class="ds-kpis">${[['Financiado líquido', t.financiado_liquido_cents], ['Financiado bruto', t.financiado_bruto_cents], ['Total parcelas', t.total_parcelas_cents], ['Juros', t.juros_cents], ['Entrada', t.entrada_cents], ['Residual', t.residual_cents], ['IOF', t.iof_cents], ['Garantia', t.garantia_cents]]
        .map(([l, v]) => `<div class="ds-kpi"><span class="ds-kpi-label">${l}</span><span class="ds-kpi-value">${money(v)}</span></div>`).join('')}<div class="ds-kpi"><span class="ds-kpi-label">Taxa mensal</span><span class="ds-kpi-value">${t.taxa_mensal_pct == null ? '—' : `${String(t.taxa_mensal_pct).replace('.', ',')}%`}</span></div></div>
      ${c.simulation.warnings.map((w) => `<p class="ds-alert">${esc(w)}</p>`).join('')}
      <h4 class="ds-section-title">Objetos (veículos)</h4>
      ${table(['Placa', 'Modelo', 'Tipo', 'Valor', ''], c.vehicles.map((v) => `<tr><td>${esc(v.plate || '—')}</td><td>${esc(v.model || '')}</td><td>${v.role === 'garantia' ? 'Garantia adicional' : 'Financiado'}</td><td class="ds-num">${money(v.value_cents)}</td><td>${c.status === 'aberto' ? `<button class="btn small ghost" type="button" data-alrm="${v.id}">Retirar</button>` : ''}</td></tr>`), 'Sem veículos.')}
      ${c.status === 'aberto' ? `<form class="ds-toolbar" id="p170AlV"><label>Placa(s) <input name="plates" placeholder="ABC1D23, DEF4G56"></label><label>Valor (vazio = valor de compra) <input name="value" inputmode="decimal"></label><label>Tipo <select name="role"><option value="financiado">Financiado</option><option value="garantia">Garantia adicional</option></select></label><button class="btn small">Adicionar</button></form>` : ''}
      <h4 class="ds-section-title">Parcelas balão</h4>
      ${table(['Parcela', 'Vencimento', 'Valor'], c.balloons.map((b) => `<tr><td>${b.n}</td><td>${d8(b.due_date)}</td><td class="ds-num">${money(b.amount_cents)}</td></tr>`), 'Sem parcela balão.')}
      ${c.status === 'aberto' ? '<form class="ds-toolbar" id="p170AlB"><label>Nº da parcela <input name="n" inputmode="numeric" size="4"></label><label>Vencimento <input type="date" name="due_date"></label><label>Valor <input name="value" inputmode="decimal"></label><button class="btn small">Adicionar balão</button></form>' : ''}
      <h4 class="ds-section-title">Simulação</h4>
      ${table(['Parcela', 'Vencimento', 'Valor', 'Juros', 'Amortização', 'Balão', 'Saldo'], c.simulation.rows.map((r) => `<tr><td>${r.n}</td><td>${d8(r.vencimento)}</td><td class="ds-num">${money(r.parcela)}</td><td class="ds-num">${money(r.juros)}</td><td class="ds-num">${money(r.amortizacao)}</td><td class="ds-num">${r.balao ? money(r.balao) : ''}</td><td class="ds-num">${money(r.saldo)}</td></tr>`), 'Informe parcelas, 1º vencimento e taxa (ou parcela) para simular.')}
      <h4 class="ds-section-title">Pagamentos gerados</h4>
      ${table(['Parcela', 'Vencimento', 'Valor', 'Situação'], c.drafts.map((d) => `<tr><td>${esc(d.label)}</td><td>${d8(d.due_date)}</td><td class="ds-num">${money(d.amount_cents)}</td><td>${dsBadge(P.meta.draft_status[d.status])}</td></tr>`), 'Ainda não gerados.')}
      <h4 class="ds-section-title">Anexos</h4>${c.files.map((f) => `<a href="${API}/alienacao/${c.id}/anexos/${f.id}?view=1" target="_blank" rel="noopener">${esc(f.name)}</a>`).join(' · ') || '<span class="ds-muted">Nenhum.</span>'}
      <form id="p170AlA" class="ds-toolbar"><input type="file" name="file" accept=".pdf,image/*"><button class="btn small">Anexar</button></form>`;
    el.querySelector('[data-back]').onclick = () => renderAlien();
    const again = () => alienDetail(c.id, types);
    el.querySelectorAll('[data-alact]').forEach((b) => (b.onclick = async () => {
      const k = b.dataset.alact;
      try {
        if (k === 'edit') return alienForm(c, types);
        if (k === 'gerar') { if (!(await sure('Gerar as parcelas como RASCUNHO de contas a pagar? O Financeiro aprova depois.'))) return; await api(`${API}/alienacao/${c.id}/gerar-pagamentos`, { method: 'POST' }); }
        if (k === 'reabrir') { const r = await reason('Por que reabrir?'); if (!r) return; await api(`${API}/alienacao/${c.id}/reabrir`, { method: 'POST', body: { reason: r } }); }
        if (k === 'cancelar') { const r = await reason('Motivo do cancelamento'); if (!r) return; await api(`${API}/alienacao/${c.id}/cancelar`, { method: 'POST', body: { reason: r } }); }
        if (k === 'encerrar') { if (!(await sure('Encerrar o contrato?'))) return; await api(`${API}/alienacao/${c.id}/encerrar`, { method: 'POST' }); }
        if (k === 'quitar') {
          const dt = await dsPrompt({ titulo: 'Quitação', rotulo: 'Data da quitação', tipo: 'date' }); if (!dt) return;
          const vl = await dsPrompt({ titulo: 'Quitação', rotulo: 'Valor de quitação (R$) — digite 0 se nada foi pago', tipo: 'text' }); if (vl == null) return;
          const r = await api(`${API}/alienacao/${c.id}/quitar`, { method: 'POST', body: { date: dt, value: vl } });
          if (r.parcelas_em_aberto_no_financeiro?.length) dsAlert({ titulo: 'Atenção', texto: `${r.parcelas_em_aberto_no_financeiro.length} parcela(s) já lançada(s) continuam em aberto no Financeiro. Cancele-as lá se foram quitadas.`, tipo: 'warn' });
        }
        if (k === 'desfazer') { // 182: só o administrador, com motivo, enquanto a conta da quitação não estiver paga
          const r = await dsPrompt({ titulo: 'Desfazer quitação', texto: 'A conta gerada pela quitação é cancelada (se ainda não foi paga) e o contrato volta a ficar em aberto. Fica no registro de auditoria.', rotulo: 'Motivo (pelo menos 5 letras)', min: 5, confirmar: 'Desfazer quitação', perigo: true }); if (!r) return;
          await api(`${API}/alienacao/${c.id}/desfazer-quitacao`, { method: 'POST', body: { reason: r } });
        }
        dsToast('Feito'); again();
      } catch (x) { err(x); }
    }));
    el.querySelectorAll('[data-alrm]').forEach((b) => (b.onclick = async () => { try { await api(`${API}/alienacao/${c.id}/veiculos/${b.dataset.alrm}`, { method: 'DELETE' }); again(); } catch (x) { err(x); } }));
    const fv = el.querySelector('#p170AlV');
    if (fv) fv.onsubmit = async (e) => { e.preventDefault(); const b = readForm(fv); try { await api(`${API}/alienacao/${c.id}/veiculos`, { method: 'POST', body: { vehicles: b.plates.split(/[,;\s]+/).filter(Boolean).map((plate) => ({ plate, value: b.value, role: b.role })) } }); again(); } catch (x) { err(x); } };
    const fb = el.querySelector('#p170AlB');
    if (fb) fb.onsubmit = async (e) => { e.preventDefault(); const b = readForm(fb); try { await api(`${API}/alienacao/${c.id}/baloes`, { method: 'PUT', body: { balloons: [...c.balloons.map((x) => ({ n: x.n, due_date: x.due_date, amount_cents: x.amount_cents })), b] } }); again(); } catch (x) { err(x); } };
    el.querySelector('#p170AlA').onsubmit = async (e) => { e.preventDefault(); try { await api(`${API}/alienacao/${c.id}/anexos`, { method: 'POST', body: new FormData(e.target) }); again(); } catch (x) { err(x); } };
  }

  // ------------------------------------------------------------------ venda de veículos
  async function renderVendas() {
    const el = body();
    if (!can('frota.ver')) { dsEmpty(el, { icone: '🔒', titulo: 'Sem acesso' }); return; }
    const [aVenda, vendas] = await Promise.all([api(`${API}/a-venda`), api(`${API}/vendas`)]);
    el.innerHTML = `<p class="ds-hint">Carro "à venda" = desmobilização com a pré-venda concluída (Frota › Renovação e venda › abrir a desmobilização › checklist). Aprovar a venda deixa o carro "Vendido" e gera as contas a receber em rascunho.</p>
      <h4 class="ds-section-title">Carros à venda</h4>
      ${table(['', 'Placa', 'Veículo', 'Km', 'Desconto técnico', 'Valor de venda'], aVenda.map((v) => `<tr><td><input type="checkbox" data-av="${v.vehicle_id}" aria-label="Incluir"></td><td>${esc(v.plate)}</td><td>${esc([v.brand, v.model, v.year].filter(Boolean).join(' '))}</td><td>${v.km ?? '—'}</td><td class="ds-num">${money(v.tech_discount_cents)}</td><td><input data-avv="${v.vehicle_id}" inputmode="decimal" placeholder="0,00" size="10" value="${c2v(v.asking_cents)}"></td></tr>`), 'Nenhum carro à venda.')}
      ${can('frota.editar') && aVenda.length ? `<form class="ds-form" id="p170VdF">${dsFormSecao('Nova venda com os carros marcados')}
        ${[['customer_doc', 'CPF/CNPJ do cliente', 'text', { req: true }], ['customer_name', 'Cliente', 'text', { req: true }], ['customer_trade_name', 'Nome fantasia'], ['sale_date', 'Data da venda', 'date', { req: true }], ['interest_value', 'Valor de juros', 'money'], ['revenue_nature', 'Natureza da receita'], ['seller_name', 'Vendedor'], ['media_type', 'Tipo de mídia', 'select', { map: P.meta.desmob.media }],
          ['pay_method', 'Forma de pagamento', 'select', { map: P.meta.methods }], ['pay_installments', 'Parcelas', 'number'], ['pay_first_due', '1º vencimento', 'date'], ['notes', 'Observações', 'textarea']].map((f) => field(f, f[0] === 'sale_date' ? P.meta.today : f[0] === 'pay_installments' ? 1 : '')).join('')}
        <div class="ds-form-actions"><button class="btn">Criar venda</button></div></form>` : ''}
      <h4 class="ds-section-title">Vendas</h4>
      ${table(['Nº', 'Cliente', 'Placas', 'Data', 'Total', 'Situação', ''], vendas.map((s) => `<tr><td>${esc(s.number_label)}</td><td>${esc(s.customer_name)}</td><td>${esc(s.plates || '')}</td><td>${d8(s.sale_date)}</td><td class="ds-num">${money(s.total_vehicles_cents + (s.interest_cents || 0))}</td><td>${dsBadge(s.status_label)}</td><td><button class="btn small" type="button" data-vd="${s.id}">Abrir</button></td></tr>`), 'Nenhuma venda.')}`;
    const f = el.querySelector('#p170VdF');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      const b = readForm(f);
      const items = [...el.querySelectorAll('[data-av]:checked')].map((c) => ({ vehicle_id: Number(c.dataset.av), value: el.querySelector(`[data-avv="${c.dataset.av}"]`).value }));
      if (!items.length) return dsToast('Marque os carros vendidos', 'warn');
      const total = items.reduce((a, i) => a + Math.round(Number(String(i.value).replace(/\./g, '').replace(',', '.')) * 100 || 0), 0) + Math.round(Number(String(b.interest_value || '0').replace(/\./g, '').replace(',', '.')) * 100 || 0);
      const payments = b.pay_method ? [{ method: b.pay_method, value: (total / 100).toFixed(2), installments: b.pay_installments || 1, first_due: b.pay_first_due || b.sale_date }] : [];
      try { const s = await api(`${API}/vendas`, { method: 'POST', body: { ...b, items, payments } }); dsToast(`Venda ${s.number_label} criada`); vendaDetail(s.id); } catch (x) { err(x); }
    };
    el.querySelectorAll('[data-vd]').forEach((b) => (b.onclick = () => vendaDetail(b.dataset.vd)));
  }
  async function vendaDetail(id) {
    const el = body();
    const s = await api(`${API}/vendas/${id}`);
    el.innerHTML = `<div class="ds-toolbar"><button class="btn ghost" type="button" data-back>← Vendas</button><a class="btn ghost" href="${API}/vendas/${s.id}/imprimir" target="_blank" rel="noopener">Imprimir</a>
      ${s.status === 'aberta' && can('frota.vender') ? '<button class="btn" type="button" data-vact="aprovar">Aprovar venda</button>' : ''}${s.status === 'aberta' ? '<button class="btn ghost" type="button" data-vact="cancelar">Cancelar</button>' : ''}${s.status === 'aprovada' && can('frota.vender') ? '<button class="btn ghost" type="button" data-vact="devolucao">Devolução de venda</button>' : ''}</div>
      <h3 class="ds-h">Venda ${esc(s.number_label)} ${dsBadge(s.status_label)}</h3>
      <p>${esc(s.customer_name)} · ${esc(s.customer_doc)} · ${d8(s.sale_date)} · total <b>${money(s.total_cents)}</b></p>
      ${table(['Placa', 'Veículo', 'Chassi', 'Valor'], s.items.map((i) => `<tr><td>${esc(i.plate)}</td><td>${esc([i.brand, i.model, i.year].filter(Boolean).join(' '))}</td><td>${esc(i.chassis || '')}</td><td class="ds-num">${money(i.value_cents)}</td></tr>`))}
      <h4 class="ds-section-title">Formas de pagamento</h4>${table(['Forma', 'Valor', 'Parcelas', '1º vencimento'], s.payments.map((p) => `<tr><td>${esc(P.meta.methods[p.method] || p.method)}</td><td class="ds-num">${money(p.value_cents)}</td><td>${p.installments}</td><td>${d8(p.first_due)}</td></tr>`), 'A definir (uma parcela na data da venda).')}
      <h4 class="ds-section-title">Contas a receber (rascunho)</h4>${table(['Nº documento', 'Vencimento', 'Valor', 'Situação'], s.drafts.map((d) => `<tr><td>${esc(d.label)}</td><td>${d8(d.due_date)}</td><td class="ds-num">${money(d.amount_cents)}</td><td>${dsBadge(P.meta.draft_status[d.status])}</td></tr>`), 'Geradas ao aprovar.')}`;
    el.querySelector('[data-back]').onclick = () => renderVendas();
    el.querySelectorAll('[data-vact]').forEach((b) => (b.onclick = async () => {
      try {
        if (b.dataset.vact === 'aprovar') { if (!(await sure(`Aprovar a venda de ${money(s.total_cents)}? Os carros ficam "Vendido" e as contas a receber vão para aprovação no Financeiro.`))) return; await api(`${API}/vendas/${s.id}/aprovar`, { method: 'POST', body: { confirm_cents: s.total_cents } }); }
        else { const r = await reason(b.dataset.vact === 'cancelar' ? 'Motivo do cancelamento' : 'Motivo da devolução'); if (!r) return; await api(`${API}/vendas/${s.id}/${b.dataset.vact}`, { method: 'POST', body: { reason: r } }); }
        dsToast('Feito'); vendaDetail(s.id);
      } catch (x) { err(x); }
    }));
  }

  // ------------------------------------------------------------------ NF de entrada
  // 224 (P-223a): CNPJ/CPF com pontuação (o formatador das outras telas); o que não tem 11 ou 14 dígitos sai como veio
  const docBr = (d) => ([11, 14].includes(String(d || '').replace(/\D/g, '').length) && typeof fmtDocJs === 'function' ? fmtDocJs(d) : String(d || ''));
  async function renderNf() {
    const el = body();
    if (!can('compras.nf_entrada') && !can('compras.gerenciar') && !can('financeiro.ver')) { dsEmpty(el, { icone: '🔒', titulo: 'Sem acesso' }); return; }
    const rNf = await api(`${API}/nf-entrada?com_total=1`); const list = rNf.list; // 221 (P-219a)
    el.innerHTML = `${can('compras.nf_entrada') ? `<form class="ds-toolbar" id="p170NfX"><label>Importar XML da NF-e <input type="file" name="file" accept=".xml,text/xml" required></label><button class="btn">Importar</button><button class="btn ghost" type="button" id="p170NfNew">+ Lançar manualmente</button></form>` : ''}
      ${window.avisoTetoHtml?.(rNf, 'notas de entrada', 'Aparecem as de entrada mais recente. O arquivo de Impressos (Cadastros LOCAVIA) leva todas.') || ''}
      ${table(['Nº/Série', 'Fornecedor', 'Entrada', 'Valor', 'Impostos', 'Situação', ''], list.map((n) => `<tr><td>${esc(n.number)}-${esc(n.series)}</td><td>${esc(n.supplier_name)}<br><small class="ds-muted">${esc(docBr(n.supplier_doc))}</small></td><td>${d8(n.entry_date)}</td><td class="ds-num">${money(n.doc_cents)}</td><td class="ds-num">${money(n.taxes_cents)}</td><td>${dsBadge(n.status_label, n.status === 'lancada' ? 'ok' : n.status === 'cancelada' ? 'muted' : 'warn')}</td><td><button class="btn small" type="button" data-nf="${n.id}">Abrir</button></td></tr>`), 'Nenhuma nota.')}`;
    const fx = el.querySelector('#p170NfX');
    if (fx) {
      fx.onsubmit = async (e) => { e.preventDefault(); try { const n = await api(`${API}/nf-entrada/xml`, { method: 'POST', body: new FormData(fx) }); dsToast('XML importado: confira e confirme'); nfDetail(n.id); } catch (x) { err(x); } };
      el.querySelector('#p170NfNew').onclick = () => nfForm();
    }
    el.querySelectorAll('[data-nf]').forEach((b) => (b.onclick = () => nfDetail(b.dataset.nf)));
  }
  const NF_FIELDS = () => [['number', 'Nº do documento', 'text', { req: true }], ['series', 'Série', 'text', { req: true }], ['supplier_doc', 'Fornecedor (CNPJ/CPF)', 'text', { req: true }], ['supplier_name', 'Fornecedor', 'text', { req: true }],
    ['issue_date', 'Data de emissão', 'date', { req: true }], ['entry_date', 'Data de entrada', 'date', { req: true }], ['bookkeeping_date', 'Data de escrituração', 'date', { req: true }], ['due_date', 'Data de vencimento', 'date'],
    ['model', 'Modelo do documento', 'select', { map: P.meta.compras.nf_models }], ['species', 'Espécie do documento'], ['doc_value', 'Valor do documento', 'money', { req: true }], ['discount_value', 'Valor do desconto', 'money'], ['addition_value', 'Valor do acréscimo', 'money'], ['freight_value', 'Valor do frete', 'money'],
    ['access_key', 'Chave de acesso (44 dígitos)', 'text', { full: true }], ['product_type', 'Tipo', 'select', { map: P.meta.compras.product_types }], ['freight_mode', 'Modalidade de frete', 'select', { map: P.meta.compras.freight }], ['split_discount', 'Ratear desconto nos itens', 'check'], ['notes', 'Observações', 'textarea']];
  function nfForm() {
    const el = body();
    el.innerHTML = `<form class="ds-form" id="p170NfF">${dsFormSecao('Nota fiscal de entrada', 'Itens: um por linha no formato descrição; quantidade; valor unitário; CFOP. Impostos por item e itens da OC: abra a nota depois de salvar.')}
      ${NF_FIELDS().map((f) => field(f, ['entry_date', 'bookkeeping_date'].includes(f[0]) ? P.meta.today : '')).join('')}
      ${field(['items_text', 'Itens', 'textarea', { req: true }], '')}
      <div class="ds-form-actions"><button class="btn ghost" type="button" data-back>Voltar</button><button class="btn">Salvar nota</button></div></form>`;
    el.querySelector('[data-back]').onclick = () => renderNf();
    el.querySelector('#p170NfF').onsubmit = async (e) => {
      e.preventDefault();
      const b = readForm(e.target);
      b.items = String(b.items_text || '').split('\n').map((l) => l.split(';').map((x) => x.trim())).filter((p) => p[0]).map(([description, qty, unit, cfop]) => ({ description, qty: qty || 1, unit: unit || '0', cfop }));
      delete b.items_text;
      try { const n = await api(`${API}/nf-entrada`, { method: 'POST', body: b }); dsToast('Nota lançada'); nfDetail(n.id); } catch (x) { err(x); }
    };
  }
  async function nfDetail(id) {
    const el = body();
    const n = await api(`${API}/nf-entrada/${id}`);
    const ed = n.can_edit && n.status !== 'cancelada';
    const live = n.drafts.filter((d) => d.status !== 'descartado').length;
    el.innerHTML = `<div class="ds-toolbar"><button class="btn ghost" type="button" data-back>← Notas</button>
      ${ed && n.status === 'conferencia' ? '<button class="btn" type="button" data-nact="confirmar">Confirmar conferência</button>' : ''}${ed && n.status === 'lancada' && !live ? '<button class="btn" type="button" data-nact="gerar">Gerar pagamento (rascunho)</button>' : ''}
      ${ed && live ? '<button class="btn ghost" type="button" data-nact="estornar">Estornar pagamento</button>' : ''}${ed && !live ? '<button class="btn ghost" type="button" data-nact="oc">Adicionar itens da OC</button>' : ''}${ed ? '<button class="btn ghost" type="button" data-nact="cancelar">Cancelar nota</button>' : ''}</div>
      <h3 class="ds-h">NF ${esc(n.number)}-${esc(n.series)} ${dsBadge(n.status_label)} <small class="ds-muted">${esc(n.supplier_name)} · ${esc(docBr(n.supplier_doc))}</small></h3>
      ${n.warnings.map((w) => `<p class="ds-alert">⚠️ ${esc(w)}</p>`).join('')}
      <p>Emissão ${d8(n.issue_date)} · Entrada ${d8(n.entry_date)} · Escrituração ${d8(n.bookkeeping_date)} · Documento <b>${money(n.doc_cents)}</b> · Desconto ${money(n.discount_cents)} · Acréscimo ${money(n.addition_cents)}${n.access_key ? `<br><small>Chave ${esc(n.access_key)}</small>` : ''}${n.nature_text ? `<br><small>Natureza: ${esc(n.nature_text)}</small>` : ''}</p>
      <h4 class="ds-section-title">Impostos</h4>${table(['Imposto', 'Base', 'Valor', 'Total retido'], Object.values(n.taxes).filter((t) => t.base_cents || t.value_cents || t.withheld_cents).map((t) => `<tr><td>${esc(t.label)}</td><td class="ds-num">${money(t.base_cents)}</td><td class="ds-num">${money(t.value_cents)}</td><td class="ds-num">${money(t.withheld_cents)}</td></tr>`), 'Sem impostos informados.')}
      <h4 class="ds-section-title">Itens</h4>${table(['Produto/serviço', 'Nº OC', 'Nº OS', 'Qtde', 'Unitário', 'Desconto', 'Total', 'CFOP', 'Impostos'], n.items.map((i) => `<tr><td>${esc(i.description)}${i.ncm ? `<br><small>NCM ${esc(i.ncm)}</small>` : ''}</td><td>${i.oc_number ? `PC-${String(i.oc_number).padStart(5, '0')}` : ''}</td><td>${i.os_number ? `OS-${String(i.os_number).padStart(5, '0')}` : ''}</td><td>${String(i.qty).replace('.', ',')}</td><td class="ds-num">${money(i.unit_cents)}</td><td class="ds-num">${money(i.discount_cents)}</td><td class="ds-num">${money(i.total_cents)}</td><td>${esc(i.cfop || '')}</td><td>${i.taxes.map((t) => `${esc(P.meta.compras.taxes[t.tax])} ${String(t.rate ?? '').replace('.', ',')}% ${money(t.value_cents)}${t.mode === 'retencao' ? ' (ret.)' : ''}`).join('<br>')}</td></tr>`))}
      <h4 class="ds-section-title">Formas de pagamento</h4>${table(['Forma', 'Valor', 'Parcelas', '1º vencimento', 'Obs.'], n.payments.map((p) => `<tr><td>${esc(P.meta.methods[p.method] || p.method)}</td><td class="ds-num">${money(p.value_cents)}</td><td>${p.installments}</td><td>${d8(p.first_due)}</td><td>${esc(p.notes || '')}</td></tr>`), 'Sem formas: uma parcela no vencimento.')}
      <h4 class="ds-section-title">Pagamentos</h4>${table(['Parcela', 'Vencimento', 'Valor', 'Situação'], n.drafts.map((d) => `<tr><td>${esc(d.label)}</td><td>${d8(d.due_date)}</td><td class="ds-num">${money(d.amount_cents)}</td><td>${dsBadge(P.meta.draft_status[d.status])}</td></tr>`), 'Ainda não gerados.')}
      <h4 class="ds-section-title">Anexos</h4>${n.files.map((f) => `<a href="${API}/anexos/nf_entrada/${n.id}/${f.id}" target="_blank" rel="noopener">${esc(f.name)}</a>`).join(' · ') || '<span class="ds-muted">Nenhum.</span>'}`;
    el.querySelector('[data-back]').onclick = () => renderNf();
    el.querySelectorAll('[data-nact]').forEach((b) => (b.onclick = async () => {
      const k = b.dataset.nact;
      try {
        if (k === 'confirmar') await api(`${API}/nf-entrada/${n.id}`, { method: 'PUT', body: { confirm: true } });
        if (k === 'gerar') { if (!(await sure('Gerar as contas a pagar desta nota como RASCUNHO?'))) return; await api(`${API}/nf-entrada/${n.id}/gerar-pagamentos`, { method: 'POST' }); }
        if (k === 'estornar' || k === 'cancelar') { const r = await reason(k === 'cancelar' ? 'Motivo do cancelamento' : 'Motivo do estorno'); if (!r) return; await api(`${API}/nf-entrada/${n.id}/${k}`, { method: 'POST', body: { reason: r } }); }
        if (k === 'oc') { const pid = await dsPrompt({ titulo: 'Itens da ordem de compra', rotulo: 'Nº interno da requisição/OC (id)', tipo: 'text' }); if (!pid) return; await api(`${API}/nf-entrada/${n.id}/itens-oc`, { method: 'POST', body: { purchase_id: pid } }); }
        dsToast('Feito'); nfDetail(n.id);
      } catch (x) { err(x); }
    }));
  }

  // ------------------------------------------------------------------ OS / sinistro / plano / compra por número
  async function renderComp() {
    const el = body();
    // 195 (P-192e): a OS é achada pelo NÚMERO DA OS (OS-00012) ou pela PLACA — a tela pedia o número interno (id) do registro.
    el.innerHTML = `<p class="ds-hint">Campos do LOCAVIA que completam telas que já existem na SAL. A ordem de serviço é achada pelo número da OS (ex.: OS-00012) ou pela placa do carro; nos demais registros, informe o número do registro.</p>
      <form class="ds-toolbar" id="p170CpF"><label>Registro <select name="k"><option value="os">Ordem de serviço</option><option value="sin">Sinistro</option><option value="plano">Plano de manutenção</option><option value="compra">Requisição / OC</option><option value="desm">Desmobilização</option></select></label><label><span data-cp-rot>Número da OS ou placa</span> <input name="id" required size="14" maxlength="20" placeholder="OS-00012 ou ABC1D23" autocomplete="off"></label><button class="btn">Abrir</button></form><div id="p170CpOut"></div>`;
    const form = el.querySelector('#p170CpF');
    const ajustar = () => {
      const eOs = form.elements.k.value === 'os'; const inp = form.elements.id;
      form.querySelector('[data-cp-rot]').textContent = eOs ? 'Número da OS ou placa' : 'Número do registro';
      inp.placeholder = eOs ? 'OS-00012 ou ABC1D23' : 'ex.: 12'; inp.inputMode = eOs ? 'text' : 'numeric'; inp.size = eOs ? 14 : 6;
    };
    form.elements.k.onchange = () => { form.elements.id.value = ''; ajustar(); };
    form.onsubmit = async (e) => {
      e.preventDefault(); const b = readForm(form); const o = el.querySelector('#p170CpOut');
      try {
        if (b.k !== 'os') return await ({ sin: sinPanel, plano: planoPanel, compra: compraPanel, desm: desmPanel })[b.k](b.id);
        const r = await api(`${API}/os-busca?q=${encodeURIComponent(b.id)}`);
        if (!r.list.length) return dsEmpty(o, { icone: '🔎', titulo: 'Nenhuma ordem de serviço encontrada', texto: r.por === 'numero' ? 'Confira o número da OS (ex.: OS-00012) ou procure pela placa do carro.' : 'Nenhuma OS para esta placa. Confira a placa ou procure pelo número da OS.' });
        if (r.list.length === 1) return await osPanel(r.list[0].id);
        o.innerHTML = `<p class="ds-hint">${r.list.length} ordens de serviço ${r.por === 'placa' ? 'desta placa' : 'com este número'} (as mais novas primeiro). Escolha uma:</p>${table(['OS', 'Placa', 'Tipo', 'Situação', 'Aberta em', 'Oficina', ''], r.list.map((w) => `<tr><td><b>${esc(w.code)}</b></td><td>${esc(w.plate)}</td><td>${esc(w.kind_label)}</td><td>${dsBadge(w.status)}</td><td>${esc(String(w.opened_date || '').split('-').reverse().join('/'))}</td><td>${esc(w.supplier_name || '—')}</td><td><button type="button" class="btn small" data-cp-os="${w.id}">Abrir</button></td></tr>`))}`;
        o.querySelectorAll('[data-cp-os]').forEach((bt) => (bt.onclick = () => osPanel(bt.dataset.cpOs).catch((x) => dsError(o, x))));
      } catch (x) { dsError(o, x); }
    };
  }
  const out = () => body().querySelector('#p170CpOut');
  const saveForm = (form, url, method, after) => { form.onsubmit = async (e) => { e.preventDefault(); try { await api(url, { method, body: readForm(form) }); dsToast('Salvo'); after(); } catch (x) { err(x); } }; };
  async function osPanel(id) {
    const w = await api(`${API}/os/${id}`);
    const m = P.meta.os;
    out().innerHTML = `<h3 class="ds-h">${esc(w.code)} · ${esc(w.plate)} ${dsBadge(w.status)}</h3>
      <form class="ds-form" id="p170OsF">${[['maint_type', 'Tipo de manutenção', 'select', { map: m.maint_types }], ['doc_number', 'Nº documento'], ['claim_number', 'Nº sinistro'], ['customer_approval', 'Aprovação do cliente', 'select', { map: m.approval }], ['km_current', 'Km atual', 'number'], ['contract_ref', 'Contrato (referência)'], ['fin_ref_date', 'Data referência (financeiro)', 'date'], ['fin_first_due', '1º vencimento', 'date']].map((f) => field(f, w[f[0]])).join('')}
      <div class="ds-form-actions"><button class="btn">Salvar dados da OS</button></div></form>
      <h4 class="ds-section-title">Itens</h4>${table(['Item', 'Tipo', 'Grupo de despesa', 'Qtde', 'Total', 'Reembolsável'], w.items.map((i) => `<tr><td>${esc(i.description)}</td><td>${esc(m.service_kinds[i.service_kind] || '')}</td><td>${esc(i.expense_group_name || '')}</td><td>${String(i.qty).replace('.', ',')}</td><td class="ds-num">${money(i.total_cents)}</td><td>${i.reimbursable ? `Sim (${money(i.reimburse_cents ?? i.total_cents)})` : 'Não'}</td></tr>`))}
      <div class="ds-toolbar"><button class="btn ghost" type="button" data-os="gerar-compra">Gerar requisição de compra</button><button class="btn ghost" type="button" data-os="gerar-pagamentos">Gerar pagamentos (rascunho)</button><button class="btn ghost" type="button" data-os="liberar-faturamento">Liberar para faturamento</button><button class="btn ghost" type="button" data-os="replicar">Replicar</button></div>
      <p class="ds-hint">As formas de pagamento da OS externa e a lista completa de itens são lançadas na tela da OS, em 🔧 Manutenção (ela continua a principal). Aqui ficam só os campos que completam a OS.</p>`;
    saveForm(out().querySelector('#p170OsF'), `${API}/os/${w.id}`, 'PUT', () => osPanel(w.id));
    out().querySelectorAll('[data-os]').forEach((b) => (b.onclick = async () => { try { const r = await api(`${API}/os/${w.id}/${b.dataset.os}`, { method: 'POST', body: {} }); dsToast('Feito'); osPanel(r.id && b.dataset.os === 'replicar' ? r.id : w.id); } catch (x) { err(x); } }));
  }
  async function sinPanel(id) {
    const [s, types] = await Promise.all([api(`${API}/sinistros/${id}`), api(`${API}/sinistro-tipos`)]);
    const e = s.extra;
    const UF = Object.fromEntries('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ').map((u) => [u, u]));
    out().innerHTML = `<h3 class="ds-h">${esc(s.code)} · ${esc(s.plate)} ${dsBadge(s.status_label)}</h3>
      <form class="ds-form" id="p170SnF">${[['claim_type_id', 'Tipo de sinistro', 'select', { html: (v) => rowsOpts(types, v) }], ['internal_user', 'Sinistro de usuário interno', 'check'], ['insurer_text', 'Seguradora'],
        ['place_street', 'Logradouro'], ['place_number', 'Número'], ['place_ref', 'Referência'], ['place_district', 'Bairro'], ['place_city', 'Cidade'], ['place_uf', 'UF', 'select', { map: UF }],
        ['victim', 'Houve vítima', 'check'], ['fatal_victim', 'Houve vítima fatal', 'check'], ['guilt_declaration', 'Declaração de culpa', 'check'],
        ['driver_cnh', 'CNH do condutor'], ['driver_cnh_organ', 'Órgão'], ['driver_cnh_validity', 'Validade da CNH', 'date'], ['driver_cep', 'CEP'], ['driver_street', 'Logradouro (condutor)'], ['driver_number', 'Número'], ['driver_complement', 'Complemento'], ['driver_district', 'Bairro'], ['driver_city', 'Cidade'], ['driver_uf', 'UF', 'select', { map: UF }], ['driver_phone', 'Telefone'], ['driver_mobile', 'Celular']].map((f) => field(f, e[f[0]])).join('')}
      <div class="ds-form-actions"><button class="btn">Salvar dados do sinistro</button></div></form>
      <h4 class="ds-section-title">Terceiros</h4>${table(['Nome', 'CPF/CNPJ', 'Placa', 'Modelo', 'Telefone', 'Seguro'], s.third_parties_full.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.doc || '')}</td><td>${esc(p.plate || '')}</td><td>${esc(p.model || '')}</td><td>${esc(fmtTel(p.phone))}</td><td>${p.has_insurance ? esc(`${p.insurer} / ${p.policy}`) : 'Não'}</td></tr>`), 'Nenhum.')}
      <h4 class="ds-section-title">Testemunhas</h4>${table(['Nome', 'CPF', 'Telefone'], s.witnesses.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.doc || '')}</td><td>${esc(fmtTel(p.phone))}</td></tr>`), 'Nenhuma.')}
      <h4 class="ds-section-title">Faturamento do sinistro</h4>${table(['Cobrar de', 'Nome', 'Valor', 'Vencimento', 'Situação'], s.billings.map((b) => `<tr><td>${esc(P.meta.sinistros.bill_targets[b.target])}</td><td>${esc(b.name)}</td><td class="ds-num">${money(b.value_cents)}</td><td>${d8(b.due_date)}</td><td>${esc(b.status)}${b.draft_status ? ` · ${esc(b.draft_status)}` : ''}</td></tr>`), 'Nenhum.')}
      ${can('sinistros.decidir') ? `<form class="ds-toolbar" id="p170SnB"><label>Cobrar de <select name="target">${opts(P.meta.sinistros.bill_targets)}</select></label><label>Nome <input name="name"></label><label>CPF/CNPJ <input name="doc"></label><label>Valor <input name="value" inputmode="decimal"></label><label>Vencimento <input type="date" name="due_date"></label><button class="btn small">Gerar cobrança (rascunho)</button></form>` : ''}
      <div class="ds-toolbar"><a class="btn ghost" href="${API}/sinistros/${s.id}/imprimir" target="_blank" rel="noopener">Imprimir</a>${['encerrado', 'cancelado'].includes(s.status) ? '<button class="btn ghost" type="button" data-sn="reabrir">Reabrir</button>' : ''}<button class="btn ghost" type="button" data-sn="recuperar">Veículo recuperado</button></div>`;
    saveForm(out().querySelector('#p170SnF'), `${API}/sinistros/${s.id}`, 'PUT', () => sinPanel(s.id));
    const fb = out().querySelector('#p170SnB');
    if (fb) fb.onsubmit = async (ev) => { ev.preventDefault(); const b = readForm(fb); const c = Math.round(Number(String(b.value).replace(/\./g, '').replace(',', '.')) * 100); if (!(await sure(`Gerar cobrança de ${money(c)} em rascunho?`))) return; try { await api(`${API}/sinistros/${s.id}/faturamento`, { method: 'POST', body: { ...b, confirm_cents: c } }); sinPanel(s.id); } catch (x) { err(x); } };
    out().querySelectorAll('[data-sn]').forEach((b) => (b.onclick = async () => {
      try {
        if (b.dataset.sn === 'reabrir') { const r = await reason('Motivo da reabertura'); if (!r) return; await api(`${API}/sinistros/${s.id}/reabrir`, { method: 'POST', body: { reason: r } }); }
        else { const sup = await dsPrompt({ titulo: 'Veículo recuperado', rotulo: 'Levado para (oficina/fornecedor)', tipo: 'text' }); if (!sup) return; await api(`${API}/sinistros/${s.id}/recuperar`, { method: 'POST', body: { supplier: sup } }); }
        dsToast('Feito'); sinPanel(s.id);
      } catch (x) { err(x); }
    }));
  }
  async function planoPanel(id) {
    const p = await api(`${API}/planos/${id}`);
    out().innerHTML = `<h3 class="ds-h">Plano ${esc(p.name)}</h3>
      <form class="ds-form" id="p170PlF">${[['km_every', 'KM previsto', 'number'], ['months_every', 'Periodicidade (meses)', 'number'], ['tol_km_min', 'Tolerância km mínimo', 'number'], ['tol_km_max', 'Tolerância km máximo', 'number'], ['tol_months_min', 'Tolerância período mínimo (meses)', 'number'], ['tol_months_max', 'Tolerância período máximo (meses)', 'number']].map((f) => field(f, p[f[0]])).join('')}
        ${field(['models', 'Modelos de veículos (um por linha: marca; modelo)', 'textarea'], p.models.map((m) => `${m.brand || ''}; ${m.model}`).join('\n'))}
        <div class="ds-form-actions"><button class="btn">Salvar plano</button></div></form>
      ${table(['Item', 'Tipo', 'Qtde', 'Valor médio', 'Km', 'Meses', 'Ativo'], p.items.map((i) => `<tr><td>${esc(i.name)}</td><td>${esc(i.item_type_label || '')}</td><td>${i.qty ?? ''}</td><td class="ds-num">${i.avg_cents != null ? money(i.avg_cents) : ''}</td><td>${i.every_km ?? ''}</td><td>${i.every_months ?? ''}</td><td>${i.active ? 'Sim' : 'Não'}</td></tr>`))}
      <p><a class="btn ghost" href="${API}/preventiva/agenda.csv">Baixar posição geral (CSV)</a></p>`;
    out().querySelector('#p170PlF').onsubmit = async (e) => {
      e.preventDefault();
      const b = readForm(e.target);
      const models = String(b.models || '').split('\n').map((l) => l.split(';').map((x) => x.trim())).filter((x) => x.join('')).map(([brand, model]) => (model ? { brand, model } : { model: brand }));
      try { await api(`${API}/planos/${p.id}`, { method: 'PUT', body: { ...p, ...b, models, items: p.items.filter((i) => i.active).map((i) => ({ id: i.id, name: i.name, kind: i.kind, every_km: i.every_km, every_months: i.every_months, warn_km: i.warn_km, warn_days: i.warn_days, qty: i.qty, item_type: i.item_type, avg_value: i.avg_cents != null ? i.avg_cents / 100 : '', catalog_id: i.catalog_id || '', stock_item_id: i.stock_item_id || '', expense_group_id: i.expense_group_id || '' })) } }); dsToast('Plano salvo'); planoPanel(p.id); } catch (x) { err(x); }
    };
  }
  async function compraPanel(id) {
    const c = await api(`${API}/compras/${id}`);
    const groups = await api(`${API}/aux/grupos`);
    out().innerHTML = `<h3 class="ds-h">${esc(c.po_code || c.code)} ${dsBadge(c.status)}</h3>
      <form class="ds-form" id="p170CoF">${field(['purchase_type', 'Tipo de compra', 'select', { map: P.meta.compras.purchase_types }], c.purchase_type)}
        ${c.items.map((i, k) => field([`g${k}`, `${i.description} — grupo de despesa`, 'select', { html: (v) => rowsOpts(groups, v) }], i.expense_group_id) + field([`cc${k}`, 'Categoria de cobrança'], i.charge_category)).join('')}
        <div class="ds-form-actions"><button class="btn">Salvar</button></div></form>
      <div class="ds-toolbar"><a class="btn ghost" href="${API}/compras/${c.id}/imprimir" target="_blank" rel="noopener">Imprimir</a><button class="btn ghost" type="button" data-co="gerar-pagamentos">Gerar pagamento (rascunho)</button><button class="btn ghost" type="button" data-co="replicar">Replicar</button></div>
      ${table(['Parcela', 'Vencimento', 'Valor', 'Situação'], c.drafts.map((d) => `<tr><td>${esc(d.label)}</td><td>${d8(d.due_date)}</td><td class="ds-num">${money(d.amount_cents)}</td><td>${dsBadge(P.meta.draft_status[d.status])}</td></tr>`), 'Pagamentos ainda não gerados.')}`;
    out().querySelector('#p170CoF').onsubmit = async (e) => { e.preventDefault(); const b = readForm(e.target); try { await api(`${API}/compras/${c.id}`, { method: 'PUT', body: { purchase_type: b.purchase_type, items: c.items.map((i, k) => ({ id: i.id, expense_group_id: b[`g${k}`], charge_category: b[`cc${k}`], catalog_id: i.catalog_id || '' })) } }); dsToast('Salvo'); compraPanel(c.id); } catch (x) { err(x); } };
    out().querySelectorAll('[data-co]').forEach((b) => (b.onclick = async () => { try { const r = await api(`${API}/compras/${c.id}/${b.dataset.co}`, { method: 'POST', body: {} }); dsToast('Feito'); compraPanel(b.dataset.co === 'replicar' ? r.id : c.id); } catch (x) { err(x); } }));
  }
  async function desmPanel(id) {
    const [d, types] = await Promise.all([api(`${API}/desmobilizacao/${id}`), api(`${API}/tipos-venda`)]);
    out().innerHTML = `<h3 class="ds-h">Desmobilização #${d.id} · ${esc(d.plate)} ${dsBadge(d.situacao_locavia)}</h3>
      <p>Desconto técnico: <b>${money(d.tech_discount_cents)}</b> · Valor total de manutenção: ${money(d.vehicle_data.valor_total_manutencao_cents)} · Possui sinistro: ${d.vehicle_data.possui_sinistro ? 'Sim' : 'Não'}</p>
      <form class="ds-form" id="p170DmF">${[['sale_type_id', 'Tipo de venda', 'select', { html: (v) => rowsOpts(types, v) }], ['end_date', 'Data término', 'date'], ['expected_done_date', 'Data prevista de conclusão', 'date'], ['ext_maint_start', 'Manutenção externa — início', 'date'], ['ext_maint_end', 'Manutenção externa — término', 'date']].map((f) => field(f, d[f[0]])).join('')}
        ${Object.entries(d.checks).map(([k, c]) => field([k, `${c.label}${c.date ? ` (${dsDate(c.date)})` : ''}`, 'check'], c.done ? 1 : 0)).join('')}
        <div class="ds-form-actions"><button class="btn">Salvar pré-venda</button></div></form>
      <form class="ds-form" id="p170DmD">${field(['discounts', 'Desconto técnico (um por linha: descrição; valor)', 'textarea'], d.discounts.map((x) => `${x.description}; ${c2v(x.value_cents)}`).join('\n'))}<div class="ds-form-actions"><button class="btn ghost">Salvar descontos</button></div></form>
      <div class="ds-toolbar">${d.ready_at ? '<button class="btn ghost" type="button" data-dm="reabrir">Reabrir pré-venda</button>' : '<button class="btn" type="button" data-dm="liberar-venda">Concluir pré-venda (à venda)</button>'}</div>`;
    saveForm(out().querySelector('#p170DmF'), `${API}/desmobilizacao/${d.id}`, 'PUT', () => desmPanel(d.id));
    out().querySelector('#p170DmD').onsubmit = async (e) => { e.preventDefault(); const t = readForm(e.target).discounts; const discounts = String(t || '').split('\n').map((l) => l.split(';').map((x) => x.trim())).filter((x) => x[0]).map(([description, value]) => ({ description, value })); try { await api(`${API}/desmobilizacao/${d.id}/descontos`, { method: 'PUT', body: { discounts } }); desmPanel(d.id); } catch (x) { err(x); } };
    out().querySelectorAll('[data-dm]').forEach((b) => (b.onclick = async () => {
      try {
        if (b.dataset.dm === 'reabrir') { const r = await reason('Motivo da reabertura'); if (!r) return; await api(`${API}/desmobilizacao/${d.id}/reabrir`, { method: 'POST', body: { reason: r } }); }
        else {
          try { await api(`${API}/desmobilizacao/${d.id}/liberar-venda`, { method: 'POST', body: {} }); } catch (x) {
            if (x.data?.code !== 'PENDENCIAS') throw x;
            const j = await dsPrompt({ titulo: 'Pendências na pré-venda', rotulo: 'Justificativa para liberar mesmo assim', dica: (x.data.pendencias || []).slice(0, 6).join('; '), min: 5 }); if (!j) return;
            await api(`${API}/desmobilizacao/${d.id}/liberar-venda`, { method: 'POST', body: { justification: j } });
          }
        }
        dsToast('Feito'); desmPanel(d.id);
      } catch (x) { err(x); }
    }));
  }

  // ------------------------------------------------------------------ cadastros
  const CADS = [
    ['aux/grupos', 'Grupos de despesa', [['name', 'Descrição', 'text', { req: true }], ['code', 'Código'], ['active', 'Ativo', 'check']]],
    ['aux/tipos-documento', 'Tipos de documento', [['name', 'Descrição', 'text', { req: true }], ['number_pattern', 'Padrão do número'], ['active', 'Ativo', 'check']]],
    ['alienacao/tipos', 'Tipos de alienação', [['name', 'Descrição', 'text', { req: true }], ['nature_principal', 'Natureza de gastos', 'text', { req: true }], ['nature_interest', 'Natureza de gastos juros', 'text', { req: true }], ['weekend_friday', 'Antecipa vencimento de fim de semana para sexta', 'check'], ['plate_optional', 'Não exigir placa', 'check'], ['active', 'Ativo', 'check']], 'frota.alienacao'],
    ['classificacoes', 'Classificação de veículos', [['name', 'Descrição', 'text', { req: true }], ['virtual_plate', 'Placa virtual', 'check'], ['implement', 'Implemento', 'check'], ['yellow_green', 'Linha amarela/verde', 'check'], ['active', 'Ativo', 'check']]],
    ['servicos', 'Serviços (catálogo)', [['reference', 'Referência'], ['name', 'Descrição', 'text', { req: true }], ['classification', 'Classificação', 'select', { mapKey: 'service_classes' }], ['expense_group_id', 'Grupo de despesas', 'group', { req: true }], ['eval_class', 'Classe de avaliação'], ['integration_key', 'Integração (chave)'], ['active', 'Ativo', 'check']]],
    ['unidades-medida', 'Unidades de medida', [['name', 'Descrição', 'text', { req: true }], ['abbr', 'Abreviação', 'text', { req: true }], ['fractional', 'Permite fracionamento', 'check'], ['active', 'Ativo', 'check']]],
    ['tipos-venda', 'Tipos de venda', [['name', 'Descrição', 'text', { req: true }], ['active', 'Ativo', 'check']]],
    ['checklist-modelos', 'Itens de checagem / equipamentos (modelo)', [['name', 'Item', 'text', { req: true }], ['kind', 'Tipo', 'select', { map: { checagem: 'Item de checagem', equipamento: 'Equipamento' } }], ['active', 'Ativo', 'check']]],
    ['sinistro-tipos', 'Tipos de sinistro', [['name', 'Descrição', 'text', { req: true }], ['is_theft', 'Roubo', 'check'], ['is_claim', 'Sinistro', 'check'], ['is_total_loss', 'Perda total', 'check'], ['active', 'Ativo', 'check']]],
    ['naturezas', 'Natureza da operação', [['name', 'Descrição', 'text', { req: true }], ['cfop', 'CFOP'], ['active', 'Ativo', 'check']]],
  ];
  async function renderCad(i = 0) {
    const el = body();
    const [url, titulo, fields] = CADS[i];
    let rows;
    try { rows = await api(`${API}/${url}`); } catch (e) { rows = null; el.innerHTML = ''; }
    const groups = fields.some((f) => f[2] === 'group') ? await api(`${API}/aux/grupos`).catch(() => []) : [];
    const fs = fields.map((f) => (f[3]?.mapKey ? [f[0], f[1], 'select', { map: P.meta.os[f[3].mapKey] }] : f[2] === 'group' ? [f[0], f[1], 'select', { req: true, html: (v) => rowsOpts(groups, v) }] : f));
    const show = (f, r) => (f[2] === 'check' ? (Number(r[f[0]]) ? 'Sim' : 'Não') : f[0] === 'expense_group_id' ? esc(r.expense_group_name || '') : f[3]?.map ? esc(f[3].map[r[f[0]]] || r[f[0]] || '') : esc(r[f[0]] ?? ''));
    el.innerHTML = `<div class="ds-toolbar"><label>Tabela <select id="p170CadSel">${CADS.map((c, k) => `<option value="${k}"${k === i ? ' selected' : ''}>${esc(c[1])}</option>`).join('')}</select></label></div>
      ${rows == null ? '<p class="ds-muted">Sem acesso a esta tabela.</p>' : `${table([...fs.map((f) => esc(f[1])), ''], rows.map((r) => `<tr>${fs.map((f) => `<td>${show(f, r)}</td>`).join('')}<td><button class="btn small ghost" type="button" data-cad="${r.id}">Editar</button></td></tr>`), 'Nenhum registro.')}
      <form class="ds-form" id="p170CadF">${dsFormSecao(`Incluir em ${esc(titulo)}`)}${fs.map((f) => field(f, f[0] === 'active' ? 1 : '')).join('')}<input type="hidden" name="__id" value=""><div class="ds-form-actions"><button class="btn">Salvar</button></div></form>`}`;
    el.querySelector('#p170CadSel').onchange = (e) => renderCad(Number(e.target.value));
    const f = el.querySelector('#p170CadF');
    if (!f) return;
    el.querySelectorAll('[data-cad]').forEach((b) => (b.onclick = () => {
      const r = rows.find((x) => String(x.id) === b.dataset.cad);
      for (const [k] of fs) { const inp = f.querySelector(`[name="${k}"]`); if (!inp) continue; if (inp.type === 'checkbox') inp.checked = !!Number(r[k]); else inp.value = r[k] ?? ''; }
      f.querySelector('[name="__id"]').value = r.id; f.querySelector('.ds-section-title').textContent = `Editar #${r.id}`; f.scrollIntoView({ block: 'nearest' });
    }));
    f.onsubmit = async (e) => {
      e.preventDefault();
      const b = readForm(f); const id = b.__id; delete b.__id;
      try { await api(`${API}/${url}${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: b }); dsToast('Salvo'); renderCad(i); } catch (x) { err(x); }
    };
  }

  async function refresh() {
    try {
      if (!state.me) return;
      const m = await api(`${API}/meta`);
      const any = ['frota.alienacao', 'financeiro.aprovar_rascunhos', 'compras.nf_entrada', 'frota.vender', 'frota.editar', 'manutencao.editar', 'sinistros.editar'].some((p) => m.can[p]);
      btn.classList.toggle('hidden', !any);
    } catch { btn.classList.add('hidden'); }
  }
  btn.onclick = () => open();
  setTimeout(refresh, 4750); // 211 (P-206c): era 7600 ms — espera só para escalonar as consultas da abertura; encurtada
  window.openPatrimonio170 = open;
})();
