// Frota › 🔧 Ordens de serviço (Missão M09): OS com oficina, orçamento com itens, aprovação humana,
// execução (carro indisponível), conclusão com custo (rentabilidade) e conta a pagar opcional.
// Também mostra o histórico de OS no detalhe do veículo. Usa os utilitários globais de app.js:
// $, $$, api, esc, toast, frPane, fr. Documentação: docs/MANUTENCAO.md
(() => {
  // 134: diálogos do padrão SAL (public/ds.js) no lugar de alert/confirm/prompt do navegador
  const dsSure = (texto) => dsConfirm({ titulo: 'Confirmar', texto, confirmar: 'Confirmar' });
  const TITULO_DLG = 'Informe'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const dsFail = (m) => dsToast(String(m ?? ''), 'danger');
  const dsWarn = (m) => dsToast(String(m ?? ''), 'warn');
  const os = { meta: null, cur: null, pre: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brDT = (ts) => new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  const kmTxt = (n) => (n == null ? '—' : `${Number(n).toLocaleString('pt-BR')} km`);
  const money2 = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const opt = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const ST_CLASS = { aberta: 'fr-al-info', orcamento: 'fr-al-soon', aprovada: 'fr-al-info', em_execucao: 'fr-al-soon', concluida: '', cancelada: '' };
  const badge = (w) => `<span class="fr-al ${ST_CLASS[w.status] || ''}">${esc(w.status_label)}</span>${w.late ? ' <span class="fr-al fr-al-late">passou da previsão</span>' : ''}`;
  const el = () => $('#frOS');

  async function ensure(force = false) {
    if (!os.meta || force) os.meta = await api('/api/manutencao/meta');
    return os.meta;
  }
  function show() { if (typeof frPane === 'function') frPane('frOS'); }

  // ======================================================== lista
  async function onPane() {
    try { await ensure(true); } catch (err) { el().innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    renderList();
  }
  window.osOnPane = onPane;

  function renderList() {
    const m = os.meta;
    el().innerHTML = `
      <div class="pt-cards" id="osCards"></div>
      <div class="rep-filters">
        <label>Situação <select id="osStatus"><option value="abertas">Em aberto</option><option value="atrasadas">Passaram da previsão</option>${opt(m.status, '')}<option value="">Todas</option></select></label>
        <label>Procurar <input type="search" id="osQ" placeholder="Placa, nº da OS, oficina ou problema" /></label>
        ${m.can_edit ? '<button type="button" class="btn primary" data-os="nova">➕ Nova OS</button>' : ''}
      </div>
      <div class="table-wrap"><table class="table com-table" id="osTable"></table></div>
      <h4 class="dash-h">🛠️ Revisões chegando ou vencidas</h4>
      <div id="osRev"><p class="muted">Carregando…</p></div>
      <p class="muted small-note">Fluxo: <b>aberta</b> → <b>orçamento</b> (aguardando aprovação) → <b>aprovada</b> → <b>em execução</b> (o carro fica "Em manutenção" na Frota) → <b>concluída</b>; ou <b>cancelada</b>. Só quem tem a permissão <b>Aprova OS</b> aprova o orçamento (o Lion nunca aprova). Ao concluir, o custo entra nas manutenções do carro e na 📈 Rentabilidade; a conta a pagar, se gerada, fica <b>em aberto</b> no 💰 Financeiro até alguém dar baixa.</p>`;
    $('#osStatus').addEventListener('change', loadList);
    let t; $('#osQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadList, 300); });
    loadList();
    loadRev();
  }
  async function cards() {
    const s = await api('/api/manutencao/resumo');
    const c = (n, label, st, alert) => `<button type="button" class="pt-card ${alert && n ? 'pt-card-late' : ''}" data-os-st="${st}"><b>${n}</b><span>${label}</span></button>`;
    $('#osCards').innerHTML = c(s.abertas, 'OS em aberto', 'abertas') + c(s.aguardando_aprovacao, `Aguardando aprovação (${brl(s.aguardando_aprovacao_cents)})`, 'orcamento', true)
      + c(s.aprovadas, 'Aprovadas (a iniciar)', 'aprovada') + c(s.em_execucao, 'Na oficina', 'em_execucao') + c(s.atrasadas, 'Passaram da previsão', 'atrasadas', true)
      + `<div class="pt-card" style="cursor:default"><b>${brl(s.custo_mes_cents)}</b><span>Concluídas no mês (${s.concluidas_mes})</span></div>`;
    const n = s.aguardando_aprovacao + s.atrasadas;
    const cnt = $('#osCount'); if (cnt) { cnt.textContent = n; cnt.classList.toggle('hidden', !n); }
  }
  async function loadList() {
    const q = new URLSearchParams({ status: $('#osStatus').value, q: $('#osQ').value });
    try {
      const [resp] = await Promise.all([api(`/api/manutencao/os?${q}`), cards()]); const { list } = resp;
      $('#osTable').innerHTML = list.length ? `<tr><th>OS</th><th>Veículo</th><th>Tipo</th><th>Oficina</th><th>Situação</th><th>Orçamento</th><th>Datas</th></tr>${list.map((w) => `
        <tr class="fr-row" data-os-id="${w.id}"><td><b>${esc(w.code)}</b></td><td><b>${esc(w.plate)}</b> <small class="muted">${esc(w.vehicle_label)}</small></td>
        <td>${esc(w.kind_label)}</td><td>${esc(w.supplier_name || '—')}</td><td>${badge(w)}</td>
        <td>${w.status === 'concluida' ? brl(w.final_cost_cents) : brl(w.total_cents)}${w.approved_total_cents != null && w.status !== 'concluida' ? '<br><small class="muted">aprovado</small>' : ''}</td>
        <td><small>aberta ${brDate(w.opened_date)}${w.expected_return ? `<br>retorno ${brDate(w.expected_return)}` : ''}${w.finished_date ? `<br>concluída ${brDate(w.finished_date)}` : ''}</small></td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhuma ordem de serviço com esse filtro.</td></tr>';
      window.avisoTeto?.('#osTable', resp, 'ordens de serviço', 'As que estão em orçamento ou em execução vêm primeiro, depois as de número mais alto. Para achar as demais, escolha a situação ou procure pela placa, oficina, problema ou número — a procura olha todas.'); // 215 (P-212c)
    } catch (err) { $('#osTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function loadRev() {
    try {
      const { list } = await api('/api/manutencao/revisoes');
      $('#osRev').innerHTML = list.length ? `<table class="table com-table"><tr><th>Veículo</th><th>Revisão</th><th>Km atual</th><th></th></tr>${list.map((r) => `
        <tr><td><b>${esc(r.plate)}</b> <small class="muted">${esc(r.model)}</small></td><td><span class="fr-al ${r.level === 'vencido' ? 'fr-al-late' : 'fr-al-soon'}">${esc(r.text)}</span></td><td>${kmTxt(r.km)}</td>
        <td>${r.has_open_os ? '<small class="muted">já tem OS em aberto</small>' : os.meta.can_edit ? `<button type="button" class="btn small" data-os-rev="${r.vehicle_id}">➕ Abrir OS de revisão</button>` : ''}</td></tr>`).join('')}</table>`
        : '<p class="muted">✅ Nenhuma revisão chegando (o cálculo usa a última revisão e o intervalo de km/meses de cada carro, na Frota).</p>';
    } catch (err) { $('#osRev').textContent = err.message; }
  }

  // ======================================================== nova OS
  function formNew(pre = {}) {
    const m = os.meta;
    el().innerHTML = `<form class="pt-new" id="osNewForm" novalidate>
      <p><button type="button" class="link" data-os="lista">← Voltar</button></p>
      <h3 style="margin:4px 0">➕ Nova ordem de serviço</h3>
      <div class="rep-filters">
        <label>Veículo * <select name="vehicle_id" required><option value="">— escolha —</option>${m.vehicles.map((v) => `<option value="${v.id}"${Number(pre.vehicle_id) === v.id ? ' selected' : ''}>${esc(v.plate)} · ${esc([v.brand, v.model, v.year].filter(Boolean).join(' '))}</option>`).join('')}</select></label>
        <label>Tipo * <select name="kind">${opt(m.kinds, pre.kind || 'corretiva')}</select></label>
        <label>Km <input name="km" inputmode="numeric" placeholder="km atual" /></label>
        <label>Abertura <input type="date" name="opened_date" value="${m.today}" /></label>
        <label>Previsão de retorno <input type="date" name="expected_return" /></label>
      </div>
      ${supplierFields({})}
      <label>Descrição do problema / serviço pedido * <textarea name="problem" rows="3" maxlength="3000" required>${esc(pre.problem || '')}</textarea></label>
      <p class="pt-new-actions"><button class="btn primary">Abrir OS</button> <span class="muted" data-os-msg></span></p>
      ${m.vehicles.length ? '' : '<p class="muted">Nenhum veículo na frota: cadastre os carros em 🚗 Veículos antes.</p>'}
    </form>`;
    const f = $('#osNewForm');
    const v0 = m.vehicles.find((v) => v.id === Number(pre.vehicle_id));
    if (v0?.km != null) f.km.placeholder = String(v0.km);
    f.vehicle_id.onchange = () => { const v = m.vehicles.find((x) => x.id === Number(f.vehicle_id.value)); f.km.placeholder = v?.km != null ? String(v.km) : 'km atual'; };
    bindSupplier(f);
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { const w = await api('/api/manutencao/os', { method: 'POST', body: Object.fromEntries(new FormData(f)) }); toast(`${w.code} aberta`); renderDetail(w); }
      catch (err) { $('[data-os-msg]', f).textContent = err.message; }
    };
    show();
  }
  function supplierFields(w) {
    const m = os.meta;
    return `<div class="rep-filters">
      <label>Oficina (fornecedor cadastrado) <select name="supplier_id"><option value="">— outra / não cadastrada —</option>${m.suppliers.map((s) => `<option value="${s.id}"${w.supplier_id === s.id ? ' selected' : ''}>${esc(s.name)}${s.status !== 'aprovado' ? ' (em análise)' : ''}</option>`).join('')}</select></label>
      <label data-os-free>Nome da oficina <input name="supplier_name" maxlength="160" value="${esc(w.supplier_id ? '' : w.supplier_name || '')}" /></label>
      <label data-os-free>CNPJ da oficina <input name="supplier_doc" inputmode="numeric" maxlength="18" value="${esc(w.supplier_id ? '' : w.supplier_doc || '')}" placeholder="para gerar a conta a pagar" /></label>
    </div>`;
  }
  function bindSupplier(f) {
    const sync = () => $$('[data-os-free]', f).forEach((x) => x.classList.toggle('hidden', !!f.supplier_id.value));
    f.supplier_id.addEventListener('change', sync); sync();
  }
  const supplierBody = (f) => (f.supplier_id.value ? { supplier_id: f.supplier_id.value } : { supplier_id: '', supplier_name: f.supplier_name.value, supplier_doc: f.supplier_doc.value });

  // ======================================================== detalhe
  async function openOrder(id) {
    try { await ensure(); renderDetail(await api(`/api/manutencao/os/${id}`)); } catch (err) { dsFail(err.message); }
  }
  window.osOpen = async (id) => { try { await ensure(); } catch (err) { return dsFail(err.message); } if (!$('#frotaDlg').open) $('#frotaDlg').showModal(); return openOrder(id); };
  window.osNew = async (pre = {}) => { try { await ensure(true); } catch (err) { return dsFail(err.message); } if (!$('#frotaDlg').open) $('#frotaDlg').showModal(); formNew(pre); };

  function itemRow(it = {}) {
    return `<tr data-os-item><td><select name="kind">${opt(os.meta.item_kinds, it.kind || 'peca')}</select></td>
      <td><input name="description" maxlength="200" value="${esc(it.description || '')}" placeholder="Ex.: Pastilha de freio dianteira" /></td>
      <td><input name="qty" inputmode="decimal" style="width:70px" value="${it.qty != null ? String(it.qty).replace('.', ',') : '1'}" /></td>
      <td><input name="unit" inputmode="decimal" style="width:100px" value="${it.unit_cents != null ? money2(it.unit_cents) : ''}" placeholder="0,00" /></td>
      <td data-os-line>${it.total_cents != null ? brl(it.total_cents) : '—'}</td>
      <td><button type="button" class="btn small" data-os="tirar-item" title="Tirar do orçamento">✕</button></td></tr>`;
  }
  const num = (s) => { const v = String(s || '').replace(/[R$\s]/g, ''); return Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v); };
  function recalcItems() {
    let tot = 0;
    $$('[data-os-item]', el()).forEach((tr) => {
      const q = num($('[name=qty]', tr).value || '1'); const u = num($('[name=unit]', tr).value);
      const line = Number.isFinite(q) && Number.isFinite(u) ? Math.round(q * u * 100) : 0;
      tot += line; $('[data-os-line]', tr).textContent = brl(line);
    });
    const t = $('[data-os-total]', el()); if (t) t.textContent = brl(tot);
  }

  function renderDetail(w) {
    os.cur = w;
    const m = os.meta; const ed = w.can_edit && w.open;
    const info = (l, x) => `<div><small class="muted">${l}</small><br>${x ?? '—'}</div>`;
    const itemsEditable = ed && ['aberta', 'orcamento'].includes(w.status);
    el().innerHTML = `
      <p><button type="button" class="link" data-os="lista">← Voltar às ordens de serviço</button></p>
      <h3 style="margin:4px 0">🔧 ${esc(w.code)} · ${esc(w.plate)} <small class="muted">${esc(w.vehicle_label)}</small> ${badge(w)}</h3>
      <div class="fr-info">
        ${info('Tipo', esc(w.kind_label))}${info('Km', kmTxt(w.km))}${info('Oficina', `${esc(w.supplier_name || '—')}${w.supplier_doc ? `<br><small class="muted">${esc(w.supplier_doc)}</small>` : ''}`)}
        ${info('Abertura', brDate(w.opened_date))}${w.planned_date && !w.started_date ? info('Entrada prevista', brDate(w.planned_date)) : ''}${info('Previsão de retorno', brDate(w.expected_return))}${info('Entrada na oficina', brDate(w.started_date))}${info('Conclusão', brDate(w.finished_date))}
        ${info('Orçamento', brl(w.total_cents))}${info('Aprovado', w.approved_at ? `${brl(w.approved_total_cents)}<br><small class="muted">por ${esc(w.approved_by_name || '?')} em ${brDT(w.approved_at)}</small>` : '—')}
        ${w.status === 'concluida' ? info('Custo final', brl(w.final_cost_cents)) : ''}
        ${info('Aberta por', `${esc(w.created_by_name || '—')}<br><small class="muted">${brDT(w.created_at)}</small>`)}
      </div>
      <p class="small-note" style="white-space:pre-wrap"><b>Problema / serviço:</b> ${esc(w.problem)}</p>
      ${w.reject_reason && w.status === 'aberta' ? `<p class="fr-al fr-al-late">Orçamento reprovado: ${esc(w.reject_reason)}</p>` : ''}
      ${w.cancel_reason ? `<p class="fr-al fr-al-late">Cancelada: ${esc(w.cancel_reason)}</p>` : ''}
      ${w.final_note ? `<p class="small-note"><b>Observação da conclusão:</b> ${esc(w.final_note)}</p>` : ''}
      ${w.fin_entry ? `<p class="small-note">💰 Conta a pagar no Financeiro: ${brl(w.fin_entry.amount_cents)} · ${w.fin_entry.status === 'pago' ? `paga em ${brDate(w.fin_entry.paid_at)}` : w.fin_entry.status === 'cancelado' ? 'cancelada' : `em aberto${w.fin_entry.due_date ? `, vence ${brDate(w.fin_entry.due_date)}` : ''}`}</p>` : ''}

      ${ed ? `<details class="fr-box"><summary>✏️ Editar dados da OS</summary><form class="pt-new" data-os-form="editar">
        <div class="rep-filters"><label>Tipo <select name="kind">${opt(m.kinds, w.kind)}</select></label>
          <label>Km <input name="km" inputmode="numeric" value="${w.km ?? ''}" /></label>
          ${w.status !== 'em_execucao' ? `<label>Entrada prevista na oficina <input type="date" name="planned_date" value="${w.planned_date || ''}" /></label>` : ''}
          <label>Previsão de retorno <input type="date" name="expected_return" value="${w.expected_return || ''}" /></label></div>
        ${w.status === 'aprovada' ? '<p class="small-note muted">Com a entrada prevista, a OS aprovada aparece no 🗓️ Calendário da Frota e pode ser remarcada lá.</p>' : ''}
        ${['aberta', 'orcamento'].includes(w.status) ? supplierFields(w) : ''}
        <label>Descrição do problema <textarea name="problem" rows="3" maxlength="3000">${esc(w.problem)}</textarea></label>
        <p><button class="btn primary">Salvar</button></p></form></details>` : ''}

      <h4 class="dash-h">Orçamento</h4>
      ${itemsEditable ? `<form data-os-form="itens"><div class="table-wrap"><table class="table com-table" id="osItems">
          <tr><th>Tipo</th><th>Peça / serviço</th><th>Qtd</th><th>Valor unit. (R$)</th><th>Total</th><th></th></tr>
          ${(w.items.length ? w.items : [{}]).map(itemRow).join('')}
        </table></div>
        <p class="row wrap" style="gap:6px"><button type="button" class="btn" data-os="mais-item">➕ Item</button> <b>Total: <span data-os-total>${brl(w.total_cents)}</span></b>
          <button class="btn primary">💾 Salvar orçamento</button></p></form>`
        : w.items.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Tipo</th><th>Peça / serviço</th><th>Qtd</th><th>Valor unit.</th><th>Total</th></tr>
          ${w.items.map((i) => `<tr><td>${esc(i.kind_label)}</td><td>${esc(i.description)}</td><td>${String(i.qty).replace('.', ',')}</td><td>${brl(i.unit_cents)}</td><td>${brl(i.total_cents)}</td></tr>`).join('')}
          <tr><td colspan="4" style="text-align:right"><b>Total</b></td><td><b>${brl(w.total_cents)}</b></td></tr></table></div>` : '<p class="muted">Sem itens no orçamento.</p>'}
      <div id="osStockBox"></div>
      <div id="osRatingBox"></div>
      <div id="osWarrantyBox"></div>
      <div id="osReqBox"></div>

      <div class="row wrap" style="gap:6px;margin:10px 0">
        ${ed && w.status === 'aberta' ? '<button type="button" class="btn primary" data-os="enviar">📨 Enviar orçamento para aprovação</button>' : ''}
        ${w.status === 'orcamento' && w.can_approve ? `<button type="button" class="btn primary" data-os="aprovar">✅ Aprovar orçamento (${brl(w.total_cents)})</button> <button type="button" class="btn" data-os="reprovar">❌ Reprovar</button>` : ''}
        ${w.status === 'orcamento' && !w.can_approve ? '<span class="muted">Aguardando aprovação de quem tem a permissão "Aprova OS".</span>' : ''}
        ${ed ? '<button type="button" class="btn" data-os="cancelar">🚫 Cancelar OS</button>' : ''}
      </div>

      ${ed && w.status === 'aprovada' ? `<form class="pt-new rep-filters" data-os-form="iniciar"><strong>🔧 Mandar para a oficina</strong>
        <label>Entrada na oficina <input type="date" name="started_date" value="${m.today}" /></label>
        <label>Previsão de retorno <input type="date" name="expected_return" value="${w.expected_return || ''}" /></label>
        <button class="btn primary">Iniciar execução</button><small class="muted">O carro fica "Em manutenção" (indisponível) na Frota.</small></form>` : ''}

      ${ed && w.status === 'em_execucao' ? `<form class="pt-new" data-os-form="concluir"><strong>🏁 Concluir a OS</strong>
        <div class="rep-filters">
          <label>Conclusão <input type="date" name="finished_date" value="${m.today}" /></label>
          <label>Km na saída da oficina <input name="km" inputmode="numeric" placeholder="${w.km ?? ''}" /></label>
          <label>Custo final (R$) <input name="final_cost" inputmode="decimal" value="${money2(w.approved_total_cents)}" /></label>
        </div>
        <label>Observação (obrigatória se o custo passar do aprovado) <input name="final_note" maxlength="1000" /></label>
        ${m.can_fin ? `<div class="rep-filters"><label class="check"><input type="checkbox" name="conta_pagar" value="1" /> Lançar conta a pagar para a oficina no 💰 Financeiro (fica em aberto)</label>
          <label>Vencimento <input type="date" name="due_date" /></label></div>` : '<p class="muted small-note">A conta a pagar no Financeiro só pode ser lançada por quem tem acesso ao financeiro.</p>'}
        <p><button class="btn primary">Concluir</button></p></form>` : ''}

      <h4 class="dash-h">📎 Anexos <small class="muted">(orçamento em PDF, nota, fotos)</small></h4>
      <div>${w.files.map((f) => `<a href="/api/manutencao/os/${w.id}/anexos/${f.id}?view=1" target="_blank" rel="noopener">📎 ${esc(f.name)}</a> <small class="muted">${esc(f.kind_label)} · ${esc(f.user_name || '')} · ${brDT(f.at)}</small>`).join('<br>') || '<span class="muted">Nenhum anexo.</span>'}</div>
      ${w.can_edit ? `<form class="rep-filters" data-os-form="anexo"><label>Tipo <select name="kind">${opt(m.file_kinds, 'orcamento')}</select></label>
        <label>Arquivo <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" required /></label><button class="btn">Enviar</button></form>` : ''}

      <h4 class="dash-h">Histórico</h4>
      <ul class="fr-links">${w.history.map((h) => `<li><small class="muted">${brDT(h.at)} · ${esc(h.user_name || 'sistema')}</small><br>${esc(h.body)}</li>`).join('')}</ul>`;
    const f = $('[data-os-form="editar"]', el()); if (f && f.supplier_id) bindSupplier(f);
    window.estoqueOsBox?.(w, $('#osStockBox')); // M11: peças do estoque usadas nesta OS (public/compras.js)
    window.avaliacaoOsBox?.(w, $('#osRatingBox')); // avaliação da oficina na OS concluída (public/compras.js)
    window.garantiaOsBox?.(w, $('#osWarrantyBox')); // 101: garantia registrada nesta OS e alerta de defeito que voltou (public/frota-cuidados.js)
    window.ligOsBox?.(w, $('#osReqBox')); // 107: requisição de compra da peça em falta (public/ligacoes.js)
    show();
  }

  const act = async (fn, msg) => { try { const w = await fn(); if (w?.alcada && !w.alcada.concluida) { toast(`✍️ ${w.alcada.mensagem}`); window.refreshAlcadasBadge?.(); } else if (msg) toast(msg); renderDetail(w); window.refreshFrotaBadge?.(); } catch (err) { dsFail(err.message); } };
  document.addEventListener('click', async (e) => {
    const root = el(); if (!root || !root.contains(e.target)) return;
    const t = e.target;
    const row = t.closest('[data-os-id]'); if (row) return openOrder(Number(row.dataset.osId));
    const st = t.closest('[data-os-st]'); if (st) { $('#osStatus').value = st.dataset.osSt; return loadList(); }
    const rev = t.closest('[data-os-rev]'); if (rev) return formNew({ vehicle_id: Number(rev.dataset.osRev), kind: 'revisao', problem: 'Revisão periódica' });
    const b = t.closest('[data-os]'); if (!b) return;
    const w = os.cur; const a = b.dataset.os;
    if (a === 'lista') return onPane();
    if (a === 'nova') return formNew({});
    if (a === 'mais-item') { $('#osItems').insertAdjacentHTML('beforeend', itemRow({})); return; }
    if (a === 'tirar-item') { b.closest('[data-os-item]').remove(); recalcItems(); return; }
    if (a === 'enviar') return act(() => api(`/api/manutencao/os/${w.id}/enviar`, { method: 'POST' }), 'Enviado para aprovação');
    if (a === 'aprovar') {
      if (!await dsSure(`Aprovar o orçamento de ${brl(w.total_cents)} da ${w.code} (${w.plate}) com ${w.supplier_name || 'a oficina'}? Fica registrado que você aprovou.`)) return;
      return act(() => api(`/api/manutencao/os/${w.id}/aprovar`, { method: 'POST', body: { total_cents: w.total_cents } }), 'Orçamento aprovado');
    }
    if (a === 'reprovar') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo da reprovação (vai para o histórico):', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/manutencao/os/${w.id}/reprovar`, { method: 'POST', body: { reason } }), 'Orçamento reprovado'); }
    if (a === 'cancelar') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: `Cancelar a ${w.code}? Diga o motivo (nada é apagado):`, rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/manutencao/os/${w.id}/cancelar`, { method: 'POST', body: { reason } }), 'OS cancelada'); }
  });
  document.addEventListener('input', (e) => { if (e.target.closest('#osItems')) recalcItems(); });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-os-form]'); if (!f || !el()?.contains(f)) return;
    e.preventDefault();
    const w = os.cur; const kind = f.dataset.osForm;
    if (kind === 'editar') {
      const body = { kind: f.kind.value, km: f.km.value, expected_return: f.expected_return.value, problem: f.problem.value, ...(f.planned_date ? { planned_date: f.planned_date.value } : {}), ...(f.supplier_id ? supplierBody(f) : {}) };
      return act(() => api(`/api/manutencao/os/${w.id}`, { method: 'PUT', body }), 'OS salva');
    }
    if (kind === 'itens') {
      const items = $$('[data-os-item]', f).map((tr) => ({ kind: $('[name=kind]', tr).value, description: $('[name=description]', tr).value, qty: $('[name=qty]', tr).value, unit: $('[name=unit]', tr).value }))
        .filter((it) => it.description.trim() || it.unit.trim());
      return act(() => api(`/api/manutencao/os/${w.id}/itens`, { method: 'PUT', body: { items } }), 'Orçamento salvo');
    }
    if (kind === 'iniciar') return act(() => api(`/api/manutencao/os/${w.id}/iniciar`, { method: 'POST', body: Object.fromEntries(new FormData(f)) }), 'Em execução: carro indisponível na Frota');
    if (kind === 'concluir') {
      const body = Object.fromEntries(new FormData(f)); body.conta_pagar = f.conta_pagar?.checked ? '1' : '0';
      if (!await dsSure(`Concluir a ${w.code} com custo de R$ ${body.final_cost}?${body.conta_pagar === '1' ? ' Será lançada uma conta a pagar EM ABERTO no Financeiro.' : ''}`)) return;
      return act(() => api(`/api/manutencao/os/${w.id}/concluir`, { method: 'POST', body }), 'OS concluída');
    }
    if (kind === 'anexo') return act(() => api(`/api/manutencao/os/${w.id}/anexos`, { method: 'POST', body: new FormData(f) }), 'Anexo enviado');
  });

  // ======================================================== no detalhe do veículo (Frota)
  window.osVehicleBox = async (v, box) => {
    if (!box) return;
    try {
      await ensure();
      const { list } = await api(`/api/manutencao/os?status=&vehicle_id=${v.id}`);
      const total = list.filter((w) => w.status === 'concluida').reduce((s, w) => s + (w.final_cost_cents || 0), 0);
      box.innerHTML = `<h4 class="dash-h">🔧 Ordens de serviço${list.length ? ` <small class="muted">${list.length} · ${brl(total)} em OS concluídas</small>` : ''}</h4>
        ${os.meta.can_edit && v.status !== 'vendido' ? `<p><button type="button" class="btn" data-os-newv="${v.id}">➕ Abrir OS para ${esc(v.plate)}</button></p>` : ''}
        ${list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>OS</th><th>Tipo</th><th>Oficina</th><th>Situação</th><th>Valor</th><th>Datas</th></tr>${list.map((w) => `
          <tr class="fr-row" data-os-open="${w.id}"><td><b>${esc(w.code)}</b></td><td>${esc(w.kind_label)}</td><td>${esc(w.supplier_name || '—')}</td><td>${badge(w)}</td>
          <td>${w.status === 'concluida' ? brl(w.final_cost_cents) : brl(w.total_cents)}</td><td><small>${brDate(w.opened_date)}${w.finished_date ? ` → ${brDate(w.finished_date)}` : ''}</small></td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma ordem de serviço para este carro.</p>'}`;
      box.onclick = (e) => {
        const o = e.target.closest('[data-os-open]'); if (o) return openOrder(Number(o.dataset.osOpen));
        const n = e.target.closest('[data-os-newv]'); if (n) return formNew({ vehicle_id: Number(n.dataset.osNewv) });
      };
    } catch { box.innerHTML = ''; }
  };
})();
