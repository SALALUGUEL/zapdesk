// 🪑 Patrimônio: bens não veiculares (equipamentos, móveis, informática, imóveis/benfeitorias, ferramentas) com código
// patrimonial, CNPJ dono, unidade, responsável, anexos cifrados; depreciação linear mensal (tabela mês a mês e
// "Gerar lançamentos do mês" na Contabilidade, só por ação humana); baixa/venda com ganho/perda de capital;
// transferências com termo de responsabilidade; inventário por unidade; etiquetas com QR; relatórios CSV.
// Aparece com "Patrimônio: ver"; alterar exige "Patrimônio: gerenciar". Usa os utilitários globais de app.js:
// $, $$, api, esc, toast, state. Documentação: docs/PATRIMONIO.md
(() => {
  // 134: diálogos do padrão SAL (public/ds.js) no lugar de alert/confirm/prompt do navegador
  const dsSure = (texto) => dsConfirm({ titulo: 'Confirmar', texto, confirmar: 'Confirmar' });
  const TITULO_DLG = 'Informe'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const dsFail = (m) => dsToast(String(m ?? ''), 'danger');
  const dsWarn = (m) => dsToast(String(m ?? ''), 'warn');
  const px = { meta: null, open: null, filter: { q: '', status: 'ativos', category_id: '', unit_id: '' }, period: '', entity: '', inv: null, cur: null, movFilter: { kind: '', q: '' } };
  const el = (id) => $(`#${id}`);
  const fail = (err) => dsFail(err.message);
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const optList = (list, cur, empty, label = (x) => x.label || x.name) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + list.map((x) => `<option value="${x.id}"${String(x.id) === String(cur ?? '') ? ' selected' : ''}>${esc(label(x))}</option>`).join('');
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const brMonth = (p) => (p ? p.split('-').reverse().join('/') : '—');
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const dec = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));
  const COLORS = { ok: ['#2e7d32', '#e8f5e9'], warn: ['#b8860b', '#fff8e1'], bad: ['#b42318', '#fdecea'], info: ['#3b5bdb', '#edf2ff'], off: ['#6b7280', '#f3f4f6'] };
  const tag = (kind, label) => { const [c, bg] = COLORS[kind] || COLORS.off; return `<span class="fr-al" style="background:${bg};color:${c};font-weight:600">${esc(label)}</span>`; };
  const ST_KIND = { em_uso: 'ok', manutencao: 'warn', ocioso: 'info', baixado: 'off', vendido: 'off' };
  const INV_KIND = { pendente: 'off', conferido: 'ok', nao_encontrado: 'bad' };
  const form = (f) => Object.fromEntries(new FormData(f).entries());
  const card = (inner) => `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0">${inner}</div>`;
  const grid = 'class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px"';
  const manage = () => !!px.meta?.can_manage;
  const prevMonth = () => { const d = new Date(`${px.meta.today}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };
  const gain = (c) => (c == null ? '—' : c >= 0 ? `<b style="color:#2e7d32">ganho de ${brl(c)}</b>` : `<b style="color:#b42318">perda de ${brl(-c)}</b>`);

  function pane(id) {
    $$('#patTabs button').forEach((b) => b.classList.toggle('active', b.dataset.patpane === id));
    $$('#patDlg .pat-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#patDlg').scrollTop = 0;
  }
  async function loadMeta() { px.meta = await api('/api/patrimonio/meta'); if (!px.period) px.period = prevMonth(); }
  async function open(tab) {
    try { await loadMeta(); } catch (err) { return dsFail(err.message); }
    if (!$('#patDlg').open) $('#patDlg').showModal();
    go(tab || 'patBens');
  }
  function go(tab) { pane(tab); ({ patBens: renderAssets, patDep: renderDep, patMov: renderMov, patInv: renderInv, patRel: renderRel })[tab]?.(); }

  // ======================================================== BENS
  async function renderAssets() {
    const box = el('patBens');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api(`/api/patrimonio/bens?${qs(px.filter)}`); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const m = px.meta;
    const rows = r.list.map((a) => `<tr data-asset="${a.id}" style="cursor:pointer">
      <td><b>${esc(a.code)}</b></td><td>${esc(a.description)}${a.serial_number ? `<br><small class="muted">série ${esc(a.serial_number)}</small>` : ''}</td>
      <td><small>${esc(a.category_name || '—')}</small></td><td><small>${esc(a.unit_name || '—')}${a.location ? ` · ${esc(a.location)}` : ''}</small></td>
      <td><small>${esc(a.responsible || '—')}</small></td><td>${tag(ST_KIND[a.status], a.status_label)}</td>
      <td><small>${brDate(a.acquired_at)}</small><br>${brl(a.acquisition_cents)}</td><td><b>${brl(a.book_value_cents)}</b></td></tr>`).join('');
    const total = r.list.reduce((s, a) => s + (a.active ? a.book_value_cents : 0), 0);
    box.innerHTML = `<p class="muted small-note">Bens que não são veículos (os carros ficam na 🚗 Frota). Código patrimonial sequencial; valor contábil = custo − depreciação dos meses completos. Nada é apagado: bem que sai vira "baixado" ou "vendido".</p>
      <div class="row wrap" style="gap:6px;margin:6px 0">
        <input id="patQ" placeholder="Buscar: descrição, código, série, local" value="${esc(px.filter.q)}" style="max-width:260px" />
        <select id="patSt"><option value="ativos"${px.filter.status === 'ativos' ? ' selected' : ''}>Ativos</option><option value="baixados"${px.filter.status === 'baixados' ? ' selected' : ''}>Baixados e vendidos</option><option value="todos"${px.filter.status === 'todos' ? ' selected' : ''}>Todos</option>${opt(m.status, px.filter.status)}</select>
        <select id="patCat">${optList(m.categories, px.filter.category_id, 'Todas as categorias')}</select>
        <select id="patUn">${optList(m.units, px.filter.unit_id, 'Todas as unidades')}</select>
        ${manage() ? '<button type="button" class="btn primary" data-pt="novo">➕ Novo bem</button>' : ''}
        <a class="btn" href="/api/patrimonio/etiquetas?${qs({ unit_id: px.filter.unit_id })}" target="_blank" rel="noopener">🏷️ Etiquetas${px.filter.unit_id ? ' da unidade' : ''}</a>
      </div>
      ${!m.categories.length && manage() ? card('Ainda não há categorias. Cadastre em <b>📉 Depreciação › Categorias</b> (há categorias sugeridas, com as taxas da Receita só como referência).') : ''}
      <div id="patForm"></div><div id="patDetail"></div>
      ${window.avisoTetoHtml?.(r, 'bens', 'Aparecem os de número mais alto. Para achar os demais, escolha a situação, a categoria ou a unidade, ou procure pela descrição, código, série ou local — a procura olha todos.') || ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Código</th><th>Descrição</th><th>Categoria</th><th>Unidade / local</th><th>Responsável</th><th>Situação</th><th>Aquisição</th><th>Valor contábil</th></tr>
      ${rows || '<tr><td colspan="8" class="muted">Nenhum bem encontrado.</td></tr>'}</table></div>
      <p class="muted">${r.list.length} bem(ns)${total ? ` · valor contábil dos ativos listados: <b>${brl(total)}</b>` : ''}</p>`;
    $('#patQ').onchange = () => { px.filter.q = $('#patQ').value; renderAssets(); };
    $('#patSt').onchange = () => { px.filter.status = $('#patSt').value; renderAssets(); };
    $('#patCat').onchange = () => { px.filter.category_id = $('#patCat').value; renderAssets(); };
    $('#patUn').onchange = () => { px.filter.unit_id = $('#patUn').value; renderAssets(); };
    if (px.open) showAsset(px.open);
  }
  function assetForm(a = null) {
    const m = px.meta;
    const lock = a?.financial_locked;
    const dis = lock ? ' disabled title="Já há lançamento de depreciação na Contabilidade"' : '';
    el('patForm').innerHTML = card(`<form id="patF" data-id="${a?.id || ''}" ${grid}>
      <b style="grid-column:1/-1">${a ? `Editar ${esc(a.code)}` : 'Novo bem'}</b>
      <label style="grid-column:1/-1">Descrição*<input name="description" required value="${esc(a?.description || '')}" placeholder="Ex.: Notebook Dell Latitude 5440" /></label>
      <label>Categoria<select name="category_id">${optList(m.categories.filter((c) => c.active || c.id === a?.category_id), a?.category_id, '— escolha —', (c) => `${c.name} (${c.useful_life_months} meses)`)}</select></label>
      <label>CNPJ dono<select name="entity_id">${optList(m.entities, a?.entity_id ?? (m.entities.find((e) => e.is_default)?.id || ''), '— nenhum —')}</select></label>
      ${a ? '' : `<label>Unidade<select name="unit_id">${optList(m.units, '', '— nenhuma —')}</select></label>
      <label>Responsável (usuário)<select name="responsible_user_id">${optList(m.users, '', '— nenhum —')}</select></label>
      <label>… ou nome do responsável<input name="responsible_name" placeholder="se não for usuário do sistema" /></label>
      <label>Localização<input name="location" placeholder="Ex.: Recepção, sala 2" /></label>`}
      <label>Data de aquisição*<input name="acquired_at" type="date" required value="${esc(a?.acquired_at || '')}"${dis} /></label>
      <label>Valor de aquisição (R$)*<input name="acquisition_value" inputmode="decimal" required value="${dec(a?.acquisition_cents)}"${dis} /></label>
      <label>Vida útil (meses)<input name="useful_life_months" type="number" min="1" max="1200" value="${esc(a?.useful_life_months || '')}" placeholder="vazio = padrão da categoria"${dis} /></label>
      <label>Valor residual (R$)<input name="residual_value" inputmode="decimal" value="${a ? dec(a.residual_cents) : ''}" placeholder="vazio = % padrão da categoria"${dis} /></label>
      <label>Início da depreciação<input name="depr_start" type="month" value="${esc(a?.depr_start || '')}" title="vazio = mês seguinte à aquisição"${dis} /></label>
      <label>Fornecedor<input name="supplier" value="${esc(a?.supplier || '')}" /></label>
      <label>Nota fiscal<input name="invoice_ref" value="${esc(a?.invoice_ref || '')}" placeholder="nº / série" /></label>
      <label>Número de série<input name="serial_number" value="${esc(a?.serial_number || '')}" /></label>
      <label>Pedido de compra<select name="purchase_id">${optList(m.purchases, a?.purchase_id, '— nenhum —')}</select></label>
      <label style="grid-column:1/-1">Observações<textarea name="notes" rows="2">${esc(a?.notes || '')}</textarea></label>
      ${lock ? '<p class="muted small-note" style="grid-column:1/-1">🔒 Valor, data, vida útil, residual e início travados: há lançamento de depreciação na Contabilidade (descarte o rascunho ou estorne lá para mudar).</p>' : ''}
      <div style="grid-column:1/-1" class="row"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-pt="cancelar-form">Cancelar</button></div>
    </form>`);
    el('patForm').scrollIntoView({ block: 'nearest' });
  }
  async function showAsset(id) {
    let a;
    try { a = await api(`/api/patrimonio/bens/${id}`); } catch (err) { px.open = null; return fail(err); }
    px.open = a.id; px.cur = a;
    const m = px.meta;
    const active = a.active;
    const stBtns = manage() && active ? Object.entries(m.status).filter(([k]) => ['em_uso', 'manutencao', 'ocioso'].includes(k) && k !== a.status).map(([k, v]) => `<button type="button" class="btn small" data-pt="situacao" data-st="${k}">→ ${esc(v)}</button>`).join(' ') : '';
    const files = a.files.map((f) => `<tr><td>${esc(f.kind_label)}</td><td><small>${esc(f.file_name || '')}</small></td><td><small>${dt(f.created_at)}${f.user_name ? ` · ${esc(f.user_name)}` : ''}</small></td><td>${f.archived_at ? tag('off', 'arquivado') : ''}</td>
      <td><a class="btn small" href="/api/patrimonio/arquivos/${f.id}?view=1" target="_blank" rel="noopener">📄 Abrir</a> ${manage() && !f.archived_at ? `<button type="button" class="link" data-pt="arq-file" data-id="${f.id}">arquivar</button>` : ''}</td></tr>`).join('');
    const sch = a.schedule.map((s) => `<tr><td>${brMonth(s.period)}</td><td>${brl(s.amount_cents)}</td><td>${brl(s.accumulated_cents)}</td><td>${brl(s.book_value_cents)}</td><td>${s.entry_code ? tag(s.entry_status === 'lancado' ? 'ok' : 'info', `${s.entry_code} · ${s.entry_status === 'lancado' ? 'lançado' : 'rascunho'}`) : ''}</td></tr>`).join('');
    const moves = a.movements.map((mv) => `<li><small>${brDate(mv.date)} · ${dt(mv.at)}${mv.user_name ? ` · ${esc(mv.user_name)}` : ''}</small> — <b>${esc(mv.kind_label)}</b>
      ${mv.kind === 'transferencia' ? `: ${esc(mv.from_unit_name || '—')} → ${esc(mv.to_unit_name || '—')} · ${esc(mv.from_responsible || '—')} → ${esc(mv.to_responsible || '—')}${mv.to_location ? ` · ${esc(mv.to_location)}` : ''} <a href="/api/patrimonio/bens/${a.id}/termo?mov=${mv.id}" target="_blank" rel="noopener">📄 termo</a>` : ''}
      ${mv.kind === 'situacao' ? `: ${esc(mv.from_status_label || '')} → ${esc(mv.to_status_label || '')}` : ''}${mv.note ? ` · ${esc(mv.note)}` : ''}</li>`).join('');
    el('patDetail').innerHTML = card(`<div class="row" style="justify-content:space-between"><b>${esc(a.code)} · ${esc(a.description)}</b> <button type="button" class="link" data-pt="fechar">✕ fechar</button></div>
      <p>${tag(ST_KIND[a.status], a.status_label)} · ${esc(a.category_name || 'sem categoria')} · ${esc(a.entity_name || 'sem CNPJ dono')}</p>
      <p>Unidade: <b>${esc(a.unit_name || '—')}</b> · Local: ${esc(a.location || '—')} · Responsável: <b>${esc(a.responsible || '—')}</b></p>
      <p>Aquisição ${brDate(a.acquired_at)} por <b>${brl(a.acquisition_cents)}</b>${a.supplier ? ` · ${esc(a.supplier)}` : ''}${a.invoice_ref ? ` · NF ${esc(a.invoice_ref)}` : ''}${a.serial_number ? ` · série ${esc(a.serial_number)}` : ''}${a.purchase_label ? ` · pedido ${esc(a.purchase_label)}` : ''}</p>
      <p>Vida útil ${a.useful_life_months} meses (${brMonth(a.depr_start)} a ${brMonth(a.depr_end)}) · residual ${brl(a.residual_cents)} · <b>${brl(a.monthly_cents)}/mês</b> · acumulada ${brl(a.accumulated_cents)} · valor contábil <b>${brl(a.book_value_cents)}</b></p>
      ${a.disposed_at ? `<p>${tag('off', `${a.disposal_reason_label} em ${brDate(a.disposed_at)}`)} valor contábil na data ${brl(a.book_value_cents)} · venda ${brl(a.sale_cents)} · ${gain(a.gain_cents)}${a.buyer ? ` · comprador ${esc(a.buyer)}` : ''}${a.disposal_note ? ` · ${esc(a.disposal_note)}` : ''}</p>` : ''}
      ${a.disposed_at ? `<p>📒 Lançamento contábil da baixa: ${a.disposal_entry ? tag(a.disposal_entry.entry_status === 'lancado' ? 'ok' : 'info', `${a.disposal_entry.entry_code} · ${a.disposal_entry.entry_status === 'lancado' ? 'lançado' : 'rascunho'}`) : a.can_post_disposal ? '<button type="button" class="btn small" data-pt="baixa-lanc">📒 Gerar lançamento da baixa</button>' : '<small class="muted">não gerado (precisa de "Patrimônio: gerenciar" e "Contabilidade: lançar")</small>'}</p>` : ''}
      ${a.notes ? `<p class="muted">${esc(a.notes)}</p>` : ''}
      <div class="row wrap" style="gap:6px">
        ${manage() && active ? '<button type="button" class="btn small" data-pt="editar">✏️ Editar</button> <button type="button" class="btn small" data-pt="transferir">🔁 Transferir</button>' : ''}
        ${stBtns}
        ${a.responsible ? `<a class="btn small" href="/api/patrimonio/bens/${a.id}/termo" target="_blank" rel="noopener">📄 Termo de responsabilidade</a>` : ''}
        <a class="btn small" href="/api/patrimonio/bens/${a.id}/etiqueta" target="_blank" rel="noopener">🏷️ Etiqueta</a>
        ${manage() && active ? '<button type="button" class="btn small danger" data-pt="baixa">⬇️ Dar baixa / vender</button>' : ''}
      </div>
      <div id="patAct"></div>
      <h4 class="pane-title">📎 Anexos <small class="muted">(cifrados: foto, nota fiscal, termo assinado…)</small></h4>
      ${files ? `<div class="table-wrap"><table class="table com-table">${files}</table></div>` : '<p class="muted">Nenhum anexo.</p>'}
      ${manage() ? `<form id="patFileF" class="row wrap" style="gap:6px"><select name="kind">${opt(m.file_kinds, 'foto')}</select><input type="file" name="file" accept="application/pdf,image/*" required /><button class="btn small">📎 Anexar</button></form>` : ''}
      <details style="margin-top:8px"><summary><b>📉 Tabela de depreciação mês a mês</b> (${a.schedule.length} mês(es))</summary>
      <div class="table-wrap" style="max-height:320px;overflow:auto"><table class="table com-table"><tr><th>Mês</th><th>Depreciação</th><th>Acumulada</th><th>Valor contábil</th><th>Contabilidade</th></tr>${sch || '<tr><td colspan="5" class="muted">Sem meses a depreciar.</td></tr>'}</table></div></details>
      <h4 class="pane-title">🕘 Histórico</h4>
      <ul style="margin:4px 0 4px 18px">${moves}</ul>`);
    el('patDetail').scrollIntoView({ block: 'nearest' });
  }
  function transferForm() {
    const a = px.cur; const m = px.meta;
    el('patAct').innerHTML = card(`<form id="patTrF" ${grid}><b style="grid-column:1/-1">🔁 Transferir ${esc(a.code)}</b>
      <label>Unidade<select name="unit_id">${optList(m.units, a.unit_id, '— nenhuma —')}</select></label>
      <label>Responsável (usuário)<select name="responsible_user_id">${optList(m.users, a.responsible_user_id, '— nenhum —')}</select></label>
      <label>… ou nome do responsável<input name="responsible_name" value="${esc(a.responsible_user_id ? '' : a.responsible_name || '')}" /></label>
      <label>Localização<input name="location" value="${esc(a.location || '')}" /></label>
      <label>Data<input name="date" type="date" value="${esc(m.today)}" /></label>
      <label style="grid-column:1/-1">Observação<input name="note" /></label>
      <div style="grid-column:1/-1" class="row"><button class="btn primary">Transferir e abrir o termo</button> <button type="button" class="btn" data-pt="cancelar-act">Cancelar</button></div></form>`);
  }
  function disposeForm() {
    const a = px.cur; const m = px.meta;
    el('patAct').innerHTML = card(`<form id="patBxF" ${grid}><b style="grid-column:1/-1">⬇️ Baixa / venda de ${esc(a.code)} <small class="muted">(valor contábil hoje ${brl(a.book_value_cents)}; o cálculo usa a data da baixa)</small></b>
      <label>Motivo*<select name="reason" required>${opt(m.reasons, 'venda')}</select></label>
      <label>Data*<input name="date" type="date" required value="${esc(m.today)}" /></label>
      <label>Valor de venda (R$)<input name="sale_value" inputmode="decimal" placeholder="venda ou sucata vendida" /></label>
      <label>Comprador<input name="buyer" /></label>
      <label style="grid-column:1/-1">Observação <small class="muted">(obrigatória em perda e furto: o que houve, nº do B.O.)</small><textarea name="note" rows="2"></textarea></label>
      <label style="grid-column:1/-1">Comprovante (PDF ou imagem)<input type="file" name="file" accept="application/pdf,image/*" /></label>
      <p class="muted small-note" style="grid-column:1/-1">A baixa é definitiva e não apaga nada: o bem fica com a situação "baixado" ou "vendido", com o ganho/perda de capital (valor de venda − valor contábil) registrado. Depois da baixa, o botão "📒 Gerar lançamento da baixa" cria o rascunho contábil (custo, depreciação acumulada, valor recebido e ganho/perda) para o contador conferir.</p>
      <div style="grid-column:1/-1" class="row"><button class="btn danger">Confirmar baixa</button> <button type="button" class="btn" data-pt="cancelar-act">Cancelar</button></div></form>`);
  }

  async function disposalEntryForm(received = '') {
    const a = px.cur; const m = px.meta;
    let p;
    try { p = await api(`/api/patrimonio/bens/${a.id}/baixa/lancamento`, { method: 'POST', body: { dry: '1', received_account_id: received } }); } catch (err) { return fail(err); }
    const lines = p.lines.map((l) => `<tr><td>${esc(l.account_label || '— conta não definida —')}</td><td>${l.debit_cents ? brl(l.debit_cents) : ''}</td><td>${l.credit_cents ? brl(l.credit_cents) : ''}</td><td><small>${esc(l.memo)}</small></td></tr>`).join('');
    el('patAct').innerHTML = card(`<form id="patBxLF"><b>📒 Lançamento contábil da baixa de ${esc(p.code)}</b> <small class="muted">(${esc(p.reason_label || '')} em ${brDate(p.date)})</small>
      <p class="muted small-note">Custo ${brl(p.cost_cents)} · depreciação acumulada ${brl(p.accumulated_cents)} · valor contábil ${brl(p.book_value_cents)} · recebido ${brl(p.sale_cents)} · ${gain(p.gain_cents)}. As contas vêm da categoria do bem (📉 Depreciação › Categorias) — ${esc(p.p18)}. Vira um <b>rascunho</b> na Contabilidade: uma pessoa confere e lança lá.</p>
      ${p.sale_cents ? `<label>Conta do valor recebido (caixa, banco ou cliente a receber)<select name="received_account_id" data-pt-recv>${optList(m.accounts, received, '— escolha —')}</select></label>` : ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Conta</th><th>Débito</th><th>Crédito</th><th>Histórico</th></tr>${lines}</table></div>
      ${p.existing ? `<p>Já existe: ${tag('info', p.existing.entry_code)}</p>` : ''}
      ${p.pending.length ? `<p><b>Falta para gerar:</b></p><ul style="margin:4px 0 4px 18px">${p.pending.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      <div class="row">${!p.existing && !p.pending.length ? '<button class="btn primary">✅ Criar o rascunho na Contabilidade</button>' : ''} <button type="button" class="btn" data-pt="cancelar-act">Fechar</button></div></form>`);
    const sel = el('patAct').querySelector('[data-pt-recv]');
    if (sel) sel.onchange = () => disposalEntryForm(sel.value);
    return null;
  }

  // ======================================================== DEPRECIAÇÃO e CATEGORIAS
  async function renderDep() {
    const box = el('patDep');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api(`/api/patrimonio/depreciacao?${qs({ period: px.period, entity_id: px.entity })}`); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const m = px.meta;
    const rows = r.rows.map((x) => `<tr><td><b>${esc(x.code)}</b></td><td>${esc(x.description)}</td><td><small>${esc(x.category_name || '—')}</small></td><td><small>${esc(x.entity_name || '—')}</small></td><td>${brl(x.amount_cents)}</td><td>${brl(x.accumulated_cents)}</td><td>${brl(x.book_value_cents)}</td>
      <td>${x.entry_code ? tag(x.entry_status === 'lancado' ? 'ok' : 'info', `${x.entry_code} · ${x.entry_status === 'lancado' ? 'lançado' : 'rascunho'}`) : x.accounts_ok ? tag('warn', 'não gerado') : tag('bad', 'categoria sem contas')}</td></tr>`).join('');
    const cats = m.categories.map((c) => `<tr><td><b>${esc(c.name)}</b>${c.active ? '' : ` ${tag('off', 'inativa')}`}<br><small class="muted">${esc(c.kind_label)}</small></td><td>${c.useful_life_months} meses</td><td>${String(c.residual_pct).replace('.', ',')}%</td>
      <td><small>${esc(c.reference_rate || '—')}</small>${c.reference_rate ? `<br>${tag('warn', m.p18)}` : ''}</td><td><small>${esc(c.expense_account_label || '—')}<br>${esc(c.accum_account_label || '—')}</small>${c.asset_account_id || c.gain_account_id || c.loss_account_id ? `<br><small class="muted">baixa: ${esc(c.asset_account_label || '—')} · ganho ${esc(c.gain_account_label || '—')} · perda ${esc(c.loss_account_label || '—')}</small>` : ''}</td>
      <td>${manage() ? `<button type="button" class="link" data-pt="editar-cat" data-id="${c.id}">editar</button>` : ''}</td></tr>`).join('');
    box.innerHTML = `<p class="muted small-note">Depreciação <b>linear mensal</b>: (custo − residual) ÷ vida útil, do mês de início até o fim da vida útil ou o mês anterior à baixa. A última parcela ajusta os centavos. Os lançamentos vão para a 📒 Contabilidade como <b>rascunho</b>, só quando uma pessoa clica, e uma pessoa os lança lá.</p>
      <div class="row wrap" style="gap:6px;margin:6px 0">
        <label>Mês <input id="patPer" type="month" value="${esc(px.period)}" /></label>
        <select id="patEnt">${optList(m.entities, px.entity, 'Todos os CNPJs')}</select>
        ${m.can_post ? '<button type="button" class="btn primary" data-pt="gerar">⚙️ Gerar lançamentos do mês</button>' : manage() ? '<small class="muted">Para gerar os lançamentos é preciso também "Contabilidade: lançar".</small>' : ''}
        <a class="btn" href="/api/patrimonio/relatorios/depreciacao.csv?${qs({ period: px.period, entity_id: px.entity })}">⬇️ CSV</a>
      </div>
      <div id="patGen"></div>
      <div class="table-wrap"><table class="table com-table"><tr><th>Código</th><th>Bem</th><th>Categoria</th><th>CNPJ</th><th>Depreciação de ${brMonth(r.period_used)}</th><th>Acumulada</th><th>Valor contábil</th><th>Contabilidade</th></tr>
      ${rows || '<tr><td colspan="8" class="muted">Nenhum bem deprecia neste mês.</td></tr>'}
      ${rows ? `<tr><td colspan="4"><b>Total</b></td><td><b>${brl(r.total_cents)}</b></td><td colspan="3">${r.pending ? `${r.pending} bem(ns) sem lançamento` : 'todos com lançamento'}</td></tr>` : ''}</table></div>
      <h4 class="pane-title">🗂️ Categorias <small class="muted">(vida útil e residual padrão; contas da depreciação)</small></h4>
      <p class="muted small-note">As taxas da Receita (IN RFB 1.700/2017, anexo III) aparecem só como <b>referência</b>: ${esc(m.p18)}. Nada é imposto: vida útil e residual podem ser ajustados por categoria e por bem.</p>
      ${manage() ? `<div class="row wrap" style="gap:6px"><button type="button" class="btn small" data-pt="nova-cat">➕ Nova categoria</button> <button type="button" class="btn small" data-pt="sugeridas">✨ Usar categorias sugeridas</button></div>` : ''}
      <div id="patCatForm"></div>
      <div class="table-wrap"><table class="table com-table"><tr><th>Categoria</th><th>Vida útil</th><th>Residual</th><th>Referência</th><th>Contas (despesa / acumulada)</th><th></th></tr>${cats || '<tr><td colspan="6" class="muted">Nenhuma categoria.</td></tr>'}</table></div>`;
    $('#patPer').onchange = () => { px.period = $('#patPer').value; renderDep(); };
    $('#patEnt').onchange = () => { px.entity = $('#patEnt').value; renderDep(); };
  }
  function catForm(c = null) {
    const m = px.meta;
    const accOpts = (cur) => optList(m.accounts, cur, m.accounts.length ? '— sem conta —' : '— cadastre o plano de contas na Contabilidade —');
    el('patCatForm').innerHTML = card(`<form id="patCatF" data-id="${c?.id || ''}" ${grid}><b style="grid-column:1/-1">${c ? `Editar ${esc(c.name)}` : 'Nova categoria'}</b>
      <label>Nome*<input name="name" required value="${esc(c?.name || '')}" /></label>
      <label>Tipo<select name="kind">${opt(m.kinds, c?.kind || 'equipamento')}</select></label>
      <label>Vida útil padrão (meses)*<input name="useful_life_months" type="number" min="1" max="1200" required value="${esc(c?.useful_life_months || '')}" /></label>
      <label>Residual padrão (%)<input name="residual_pct" inputmode="decimal" value="${esc(c ? String(c.residual_pct).replace('.', ',') : '0')}" /></label>
      <label style="grid-column:1/-1">Referência da taxa<input name="reference_rate" value="${esc(c?.reference_rate || '')}" placeholder="opcional — ex.: IN RFB 1.700/2017, anexo III: 10% a.a." /></label>
      <label>Conta de despesa de depreciação<select name="expense_account_id">${accOpts(c?.expense_account_id)}</select></label>
      <label>Conta de depreciação acumulada<select name="accum_account_id">${accOpts(c?.accum_account_id)}</select></label>
      <p class="muted small-note" style="grid-column:1/-1">Contas do <b>lançamento da baixa/venda</b> (vazias por padrão — ${esc(m.p18)}):</p>
      <label>Conta do bem (custo)<select name="asset_account_id">${accOpts(c?.asset_account_id)}</select></label>
      <label>Ganho na baixa/venda<select name="gain_account_id">${accOpts(c?.gain_account_id)}</select></label>
      <label>Perda na baixa/venda<select name="loss_account_id">${accOpts(c?.loss_account_id)}</select></label>
      ${c ? `<label>Ativa<select name="active"><option value="1"${c.active ? ' selected' : ''}>Sim</option><option value="0"${c.active ? '' : ' selected'}>Não</option></select></label>` : ''}
      <div style="grid-column:1/-1" class="row"><button class="btn primary">Salvar</button> <button type="button" class="btn" data-pt="cancelar-cat">Cancelar</button></div></form>`);
  }
  async function generate() {
    const body = { period: px.period, entity_id: px.entity };
    let r;
    try { r = await api('/api/patrimonio/depreciacao/gerar', { method: 'POST', body: { ...body, dry: '1' } }); } catch (err) { return fail(err); }
    const list = r.proposals.map((g) => `<li><b>${esc(g.entity_name)}</b>: ${brl(g.total_cents)} — ${g.assets.length} bem(ns) (${g.assets.map((x) => esc(x.code)).join(', ')})</li>`).join('');
    const pend = r.pending.map((p) => `<li>${esc(p.code)} ${esc(p.description)} — ${esc(p.reason)}</li>`).join('');
    el('patGen').innerHTML = card(`<b>Prévia dos lançamentos de ${brMonth(r.period)}</b>
      ${list ? `<ul style="margin:4px 0 4px 18px">${list}</ul>` : '<p class="muted">Nada novo para lançar.</p>'}
      ${r.already_posted ? `<p class="muted">${r.already_posted} bem(ns) já têm lançamento neste mês (não entram de novo).</p>` : ''}
      ${pend ? `<p><b>Pendentes</b> (não entram):</p><ul style="margin:4px 0 4px 18px">${pend}</ul>` : ''}
      ${list ? '<button type="button" class="btn primary" data-pt="gerar-ok">✅ Criar os rascunhos na Contabilidade</button>' : ''} <button type="button" class="btn" data-pt="gerar-cancelar">Fechar</button>`);
  }

  // ======================================================== MOVIMENTAÇÕES
  async function renderMov() {
    const box = el('patMov');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api(`/api/patrimonio/movimentacoes?${qs(px.movFilter)}`); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const rows = r.list.map((mv) => `<tr><td><small>${brDate(mv.date)}</small></td><td><b>${esc(mv.code)}</b><br><small>${esc(mv.description)}</small></td><td>${esc(mv.kind_label)}</td>
      <td><small>${mv.kind === 'transferencia' || mv.kind === 'cadastro' ? `${esc(mv.from_unit_name || '—')} → ${esc(mv.to_unit_name || '—')}<br>${esc(mv.from_responsible || '—')} → ${esc(mv.to_responsible || '—')}${mv.to_location ? `<br>${esc(mv.from_location || '—')} → ${esc(mv.to_location)}` : ''}` : mv.to_status_label ? `${esc(mv.from_status_label || '—')} → ${esc(mv.to_status_label)}` : ''}</small></td>
      <td><small>${esc(mv.note || '')}</small></td><td><small>${esc(mv.user_name || '')}</small></td>
      <td>${mv.kind === 'transferencia' ? `<a class="btn small" href="/api/patrimonio/bens/${mv.asset_id}/termo?mov=${mv.id}" target="_blank" rel="noopener">📄 Termo</a>` : ''}</td></tr>`).join('');
    box.innerHTML = `<div class="row wrap" style="gap:6px;margin:6px 0">
        <input id="patMovQ" placeholder="Buscar: bem, responsável, observação" value="${esc(px.movFilter.q)}" style="max-width:260px" />
        <select id="patMovK">${opt(px.meta.mov_kinds, px.movFilter.kind, 'Todos os tipos')}</select>
        <a class="btn" href="/api/patrimonio/relatorios/movimentacoes.csv">⬇️ CSV</a>
      </div>
      ${window.avisoTetoHtml?.(r, 'movimentações', 'Aparecem as mais recentes. Para achar as demais, escolha o tipo ou procure pelo bem, responsável ou observação — a procura olha todas.') || ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Data</th><th>Bem</th><th>Tipo</th><th>De → para</th><th>Observação</th><th>Por</th><th></th></tr>${rows || '<tr><td colspan="7" class="muted">Nenhuma movimentação.</td></tr>'}</table></div>`;
    $('#patMovQ').onchange = () => { px.movFilter.q = $('#patMovQ').value; renderMov(); };
    $('#patMovK').onchange = () => { px.movFilter.kind = $('#patMovK').value; renderMov(); };
  }

  // ======================================================== INVENTÁRIO
  async function renderInv() {
    const box = el('patInv');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/patrimonio/inventarios'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const rows = r.list.map((i) => `<tr data-inv="${i.id}" style="cursor:pointer"><td><b>${esc(i.title)}</b></td><td>${esc(i.unit_name)}</td><td><small>${brDate(i.started_at)}</small></td>
      <td>${i.status === 'aberto' ? tag('info', 'aberto') : tag('off', 'encerrado')}</td><td>${i.conferidos}/${i.total} ${i.nao_encontrados ? tag('bad', `${i.nao_encontrados} não encontrado(s)`) : ''}${i.pendentes ? ` <small class="muted">${i.pendentes} pendente(s)</small>` : ''}</td></tr>`).join('');
    box.innerHTML = `<p class="muted small-note">O inventário lista os bens ativos da unidade no momento da abertura. Marque cada um como conferido ou não encontrado (com data). Ao encerrar, o resultado vai para o histórico de cada bem.</p>
      ${manage() ? `<form id="patInvNew" class="row wrap" style="gap:6px;margin:6px 0"><select name="unit_id">${optList(px.meta.units, '', px.meta.restricted ? null : 'Todas as unidades')}</select><input name="title" placeholder="Título (opcional)" style="max-width:240px" /><button class="btn primary">📋 Abrir inventário</button></form>` : ''}
      <div id="patInvDetail"></div>
      ${window.avisoTetoHtml?.(r, 'inventários', 'Aparecem os abertos mais recentemente.') || ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Inventário</th><th>Unidade</th><th>Início</th><th>Situação</th><th>Conferidos</th></tr>${rows || '<tr><td colspan="5" class="muted">Nenhum inventário.</td></tr>'}</table></div>`;
    if (px.inv) showInv(px.inv);
  }
  async function showInv(id) {
    let i;
    try { i = await api(`/api/patrimonio/inventarios/${id}`); } catch (err) { px.inv = null; return fail(err); }
    px.inv = i.id;
    const open = i.status === 'aberto' && manage();
    const rows = i.items.map((x) => `<tr><td><b>${esc(x.code)}</b></td><td>${esc(x.description)}${x.serial_number ? `<br><small class="muted">série ${esc(x.serial_number)}</small>` : ''}</td><td><small>${esc(x.unit_name || '—')}${x.location ? ` · ${esc(x.location)}` : ''}</small></td>
      <td>${tag(INV_KIND[x.result], x.result_label)}${x.checked_at ? `<br><small>${brDate(x.checked_at)}${x.checked_by_name ? ` · ${esc(x.checked_by_name)}` : ''}</small>` : ''}${x.note ? `<br><small class="muted">${esc(x.note)}</small>` : ''}</td>
      <td>${open ? `<button type="button" class="btn small" data-pt="inv-ok" data-asset="${x.asset_id}">✅ Conferido</button> <button type="button" class="btn small" data-pt="inv-nao" data-asset="${x.asset_id}">❌ Não encontrado</button>${x.result !== 'pendente' ? ` <button type="button" class="link" data-pt="inv-pend" data-asset="${x.asset_id}">desfazer</button>` : ''}` : ''}</td></tr>`).join('');
    el('patInvDetail').innerHTML = card(`<div class="row" style="justify-content:space-between"><b>${esc(i.title)}</b> <button type="button" class="link" data-pt="inv-fechar">✕ fechar</button></div>
      <p>${esc(i.unit_name)} · aberto em ${brDate(i.started_at)} por ${esc(i.created_by_name || '—')} · <b>${i.conferidos}</b> conferido(s), <b>${i.nao_encontrados}</b> não encontrado(s), ${i.pendentes} pendente(s)</p>
      <div class="row wrap" style="gap:6px">${open ? '<button type="button" class="btn small" data-pt="inv-encerrar">🔒 Encerrar inventário</button>' : ''}
      <a class="btn small" href="/api/patrimonio/relatorios/inventario.csv?id=${i.id}">⬇️ CSV</a>
      <a class="btn small" href="/api/patrimonio/etiquetas?${qs({ unit_id: i.unit_id || '' })}" target="_blank" rel="noopener">🏷️ Etiquetas</a></div>
      <div class="table-wrap"><table class="table com-table"><tr><th>Código</th><th>Bem</th><th>Unidade / local</th><th>Resultado</th><th></th></tr>${rows}</table></div>`);
    el('patInvDetail').scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== RELATÓRIOS
  function renderRel() {
    const m = px.meta;
    el('patRel').innerHTML = `<p class="muted small-note">Relatórios em CSV (abre no Excel). Valores com vírgula decimal; colunas separadas por ponto e vírgula.</p>
      <div class="row wrap" style="gap:6px;margin:6px 0">
        <label>Mês da depreciação <input id="patRelPer" type="month" value="${esc(px.period)}" /></label>
        <select id="patRelEnt">${optList(m.entities, px.entity, 'Todos os CNPJs')}</select>
      </div>
      <ul style="margin:6px 0 6px 18px;line-height:2">
        <li><a href="/api/patrimonio/relatorios/bens.csv?status=todos" data-rel="bens">⬇️ ${esc(m.reports.bens)}</a></li>
        <li><a href="#" data-rel="depreciacao">⬇️ ${esc(m.reports.depreciacao)}</a></li>
        <li><a href="/api/patrimonio/relatorios/movimentacoes.csv">⬇️ ${esc(m.reports.movimentacoes)}</a></li>
        <li><a href="/api/patrimonio/relatorios/baixas.csv">⬇️ ${esc(m.reports.baixas)}</a></li>
        <li>${esc(m.reports.inventario)}: abra o inventário na aba 📋 Inventário e use "CSV".</li>
      </ul>`;
    const link = () => { const a = el('patRel').querySelector('[data-rel="depreciacao"]'); a.href = `/api/patrimonio/relatorios/depreciacao.csv?${qs({ period: $('#patRelPer').value, entity_id: $('#patRelEnt').value })}`; const b = el('patRel').querySelector('[data-rel="bens"]'); b.href = `/api/patrimonio/relatorios/bens.csv?${qs({ status: 'todos', entity_id: $('#patRelEnt').value })}`; };
    $('#patRelPer').onchange = link; $('#patRelEnt').onchange = link; link();
  }

  // ======================================================== EVENTOS
  $$('#patTabs button').forEach((b) => { b.onclick = () => go(b.dataset.patpane); });
  $('#patDlg').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-pt]');
    if (!b) {
      const row = ev.target.closest('[data-asset]'); if (row && row.tagName === 'TR') { showAsset(row.dataset.asset); return; }
      const inv = ev.target.closest('[data-inv]'); if (inv) showInv(inv.dataset.inv);
      return;
    }
    const a = b.dataset.pt;
    try {
      if (a === 'novo') return assetForm();
      if (a === 'cancelar-form') { el('patForm').innerHTML = ''; return null; }
      if (a === 'fechar') { px.open = null; el('patDetail').innerHTML = ''; return null; }
      if (a === 'editar') return assetForm(px.cur);
      if (a === 'transferir') return transferForm();
      if (a === 'baixa') return disposeForm();
      if (a === 'baixa-lanc') return disposalEntryForm();
      if (a === 'cancelar-act') { el('patAct').innerHTML = ''; return null; }
      if (a === 'situacao') {
        const note = await dsPrompt({ titulo: TITULO_DLG, texto: `Mudar para "${px.meta.status[b.dataset.st]}". Observação (opcional):`, rotulo: 'Observação', obrigatorio: false });
        if (note === null) return null;
        await api(`/api/patrimonio/bens/${px.open}/situacao`, { method: 'POST', body: { status: b.dataset.st, note } });
        toast('Situação alterada'); refreshBadge(); return renderAssets();
      }
      if (a === 'arq-file') {
        if (!await dsSure('Arquivar este anexo? (o arquivo é mantido)')) return null;
        await api(`/api/patrimonio/arquivos/${b.dataset.id}/arquivar`, { method: 'POST', body: {} }); toast('Anexo arquivado'); return showAsset(px.open);
      }
      if (a === 'nova-cat') return catForm();
      if (a === 'editar-cat') return catForm(px.meta.categories.find((c) => c.id === Number(b.dataset.id)));
      if (a === 'cancelar-cat') { el('patCatForm').innerHTML = ''; return null; }
      if (a === 'sugeridas') {
        if (!await dsSure('Criar as categorias sugeridas (móveis, máquinas, informática, telefonia, ferramentas, instalações, edificações e benfeitorias)? As vidas úteis seguem as taxas da Receita apenas como referência: confira com o contador.')) return null;
        const r = await api('/api/patrimonio/categorias/sugeridas', { method: 'POST', body: {} });
        toast(`${r.created} categoria(s) criada(s)`); await loadMeta(); return renderDep();
      }
      if (a === 'gerar') return generate();
      if (a === 'gerar-cancelar') { el('patGen').innerHTML = ''; return null; }
      if (a === 'gerar-ok') {
        if (!await dsSure('Criar os RASCUNHOS de lançamento na Contabilidade? Depois, uma pessoa confere e lança lá.')) return null;
        const r = await api('/api/patrimonio/depreciacao/gerar', { method: 'POST', body: { period: px.period, entity_id: px.entity } });
        toast(`${r.created.length} rascunho(s) criado(s) na Contabilidade`); el('patGen').innerHTML = ''; refreshBadge(); return renderDep();
      }
      if (a === 'inv-fechar') { px.inv = null; el('patInvDetail').innerHTML = ''; return null; }
      if (['inv-ok', 'inv-nao', 'inv-pend'].includes(a)) {
        const result = { 'inv-ok': 'conferido', 'inv-nao': 'nao_encontrado', 'inv-pend': 'pendente' }[a];
        let note = '';
        if (result === 'nao_encontrado') { note = await dsPrompt({ titulo: TITULO_DLG, texto: 'Observação (opcional): onde procurou, quem informou…', rotulo: 'Observação', obrigatorio: false }); if (note === null) return null; }
        await api(`/api/patrimonio/inventarios/${px.inv}/itens/${b.dataset.asset}`, { method: 'POST', body: { result, note } });
        return showInv(px.inv);
      }
      if (a === 'inv-encerrar') {
        if (!await dsSure('Encerrar o inventário? Depois não dá para marcar mais itens.')) return null;
        await api(`/api/patrimonio/inventarios/${px.inv}/encerrar`, { method: 'POST', body: {} }); toast('Inventário encerrado'); refreshBadge(); return renderInv();
      }
    } catch (err) { return fail(err); }
    return null;
  });
  $('#patDlg').addEventListener('submit', async (ev) => {
    const f = ev.target; ev.preventDefault();
    try {
      if (f.id === 'patF') {
        const body = form(f); const id = f.dataset.id;
        if (id) for (const k of ['acquired_at', 'acquisition_value', 'useful_life_months', 'residual_value', 'depr_start']) if (f.elements[k]?.disabled) delete body[k];
        const r = await api(id ? `/api/patrimonio/bens/${id}` : '/api/patrimonio/bens', { method: id ? 'PUT' : 'POST', body });
        toast(id ? 'Bem salvo' : `Bem cadastrado: ${r.code}`); el('patForm').innerHTML = ''; px.open = r.id; refreshBadge(); return renderAssets();
      }
      if (f.id === 'patTrF') {
        const r = await api(`/api/patrimonio/bens/${px.open}/transferir`, { method: 'POST', body: form(f) });
        toast('Transferência registrada');
        if (r.responsible) window.open(`/api/patrimonio/bens/${r.id}/termo?mov=${r.movement_id}`, '_blank', 'noopener');
        return renderAssets();
      }
      if (f.id === 'patBxF') {
        const fd = new FormData(f);
        if (!await dsSure(`Confirmar ${px.meta.reasons[fd.get('reason')]?.toLowerCase()} de ${px.cur.code}? A baixa é definitiva.`)) return null;
        if (!fd.get('file')?.size) fd.delete('file');
        const r = await api(`/api/patrimonio/bens/${px.open}/baixa`, { method: 'POST', body: fd });
        toast(`${r.status_label}: ${r.gain_cents >= 0 ? 'ganho' : 'perda'} de ${brl(Math.abs(r.gain_cents))}`); refreshBadge(); return renderAssets();
      }
      if (f.id === 'patBxLF') {
        if (!await dsSure('Criar o RASCUNHO do lançamento da baixa na Contabilidade? Depois, uma pessoa confere e lança lá.')) return null;
        const r = await api(`/api/patrimonio/bens/${px.open}/baixa/lancamento`, { method: 'POST', body: form(f) });
        toast(`Rascunho ${r.created_entry.code} criado na Contabilidade`); el('patAct').innerHTML = ''; return showAsset(px.open);
      }
      if (f.id === 'patFileF') {
        await api(`/api/patrimonio/bens/${px.open}/arquivos`, { method: 'POST', body: new FormData(f) });
        toast('Anexo guardado (cifrado)'); return showAsset(px.open);
      }
      if (f.id === 'patCatF') {
        const id = f.dataset.id;
        await api(id ? `/api/patrimonio/categorias/${id}` : '/api/patrimonio/categorias', { method: id ? 'PUT' : 'POST', body: form(f) });
        toast('Categoria salva'); await loadMeta(); return renderDep();
      }
      if (f.id === 'patInvNew') {
        const r = await api('/api/patrimonio/inventarios', { method: 'POST', body: form(f) });
        toast('Inventário aberto'); px.inv = r.id; refreshBadge(); return renderInv();
      }
    } catch (err) { return fail(err); }
    return null;
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/patrimonio/resumo');
      $('#btnPat').classList.remove('hidden');
      const n = (s.nao_encontrados || 0) + (s.sem_lancamento_mes_anterior || 0);
      const c = $('#patBadge'); c.textContent = n; c.classList.toggle('hidden', !n);
      c.title = `${s.nao_encontrados || 0} bem(ns) não encontrado(s) em inventário aberto · ${s.sem_lancamento_mes_anterior || 0} bem(ns) sem lançamento de depreciação em ${brMonth(s.mes_anterior)}`;
    } catch { $('#btnPat').classList.add('hidden'); } // sem permissão: esconde o botão
  }
  $('#btnPat').onclick = () => open();
  setTimeout(refreshBadge, 4550); // 211 (P-206c): era 7000 ms — espera só para escalonar as consultas da abertura; encurtada
  setInterval(refreshBadge, 600000);
  window.openPatrimonio = open;
})();
