// Faturamento (Missão M06): faturas numeradas por CNPJ, recibos e notas fiscais registradas.
// Botão "🧾 Faturamento" na barra lateral (só aparece para quem tem faturamento.ver).
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state.
(() => {
  const ft = { meta: null, cur: null, recForm: false };
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmtDoc = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : esc(v || ''); };
  const qtyTxt = (m) => { const n = m / 1000; return Number.isInteger(n) ? String(n) : String(n).replace('.', ','); };
  const fail = (err) => alert(err.message);
  const entName = (e) => `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}`;
  const entOpts = (cur, all) => (all ? `<option value="">${esc(all)}</option>` : '') + ft.meta.entities.map((e) => `<option value="${e.id}"${Number(cur) === e.id ? ' selected' : ''}>${esc(entName(e))}${e.is_default ? ' (padrão)' : ''}</option>`).join('');
  // Unidade (072): restrito às suas unidades escolhe só entre as dele; os demais podem deixar vazio
  // (fatura sem unidade vale pela unidade do carro da placa).
  const unitField = (emptyLabel) => {
    const us = ft.meta.units || [];
    if (!us.length && !ft.meta.restricted) return '';
    return `<label>Unidade <select name="unit_id">${ft.meta.restricted ? '' : `<option value="">${esc(emptyLabel)}</option>`}${us.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>`;
  };
  const methodOpts = (cur) => `<option value="">—</option>${Object.entries(ft.meta.methods).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('')}`;
  const BADGE = {
    emitida: '<span class="badge">a receber</span>', vencida: '<span class="badge" style="background:#c0392b;color:#fff">vencida</span>',
    paga: '<span class="badge ok">paga</span>', cancelada: '<span class="muted">cancelada</span>',
    emitido: '<span class="badge ok">emitido</span>', cancelado: '<span class="muted">cancelado</span>',
    estornado: '<span class="muted">estornado</span>',
  };
  const brDT = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const parseMoney = (v) => { const s = String(v ?? '').replace(/[R$\s]/g, ''); const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(n) ? Math.round(n * 100) : 0; };
  const parseQty = (v) => { const s = String(v ?? '').trim(); if (!s) return 1000; const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : 0; };

  function pane(id) {
    const tab = { ftForm: 'ftList', ftDetail: 'ftList' }[id] || id;
    $$('#ftTabs button').forEach((b) => b.classList.toggle('active', b.dataset.ftpane === tab));
    $$('#ftDlg .ft-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#ftDlg').scrollTop = 0;
  }
  async function loadMeta() {
    ft.meta = await api('/api/faturamento/meta');
    $('#ftEntity').innerHTML = entOpts('', 'Todas');
    $('#ftRecEntity').innerHTML = entOpts('', 'Todas');
    $$('#ftDlg .ft-emit-only').forEach((b) => b.classList.toggle('hidden', !ft.meta.can_emit));
    const rs = $('#ftRecStatus');
    if (rs && !rs.querySelector('option[value="estornado"]')) rs.insertAdjacentHTML('beforeend', '<option value="estornado">Estornados (baixa desfeita)</option>');
    return ft.meta;
  }
  async function open() {
    try { await loadMeta(); } catch (err) { return alert(err.message); }
    if (!$('#ftDlg').open) $('#ftDlg').showModal();
    pane('ftList'); load();
  }

  // ---------- faturas ----------
  async function cards() {
    const s = await api('/api/faturamento/resumo');
    const c = (n, label, status, alert) => `<button type="button" class="pt-card ${alert && n ? 'pt-card-late' : ''}" data-ft-status="${status}"><b>${n}</b><span>${label}</span></button>`;
    $('#ftCards').innerHTML = c(s.a_receber, `📬 A receber · ${brl(s.a_receber_cents)}`, 'emitida')
      + c(s.vencidas, `⏰ Vencidas · ${brl(s.vencidas_cents)}`, 'vencida', true)
      + c(s.emitido_mes, `🧾 Emitidas no mês · ${brl(s.emitido_mes_cents)}`, '')
      + `<div class="pt-card" style="cursor:default"><b>${brl(s.recebido_mes_cents)}</b><span>💵 Recebido no mês</span></div>`
      + (s.por_empresa.length > 1 ? `<div class="pt-card" style="cursor:default;min-width:260px"><span>Por CNPJ (a receber · vencidas)</span>${s.por_empresa.map((e) => `<small>${esc(e.fantasia || e.razao)}: ${brl(e.a_receber_cents)} · ${e.vencidas}</small>`).join('')}</div>` : '');
    $('#ftLateCount').textContent = s.vencidas; $('#ftLateCount').classList.toggle('hidden', !s.vencidas);
    return s;
  }
  async function load() {
    const q = new URLSearchParams({ entity_id: $('#ftEntity').value, status: $('#ftStatus').value, q: $('#ftSearch').value, from: $('#ftFrom').value, to: $('#ftTo').value });
    try {
      const [{ list }] = await Promise.all([api(`/api/faturamento/faturas?${q}`), cards()]);
      $('#ftTable').innerHTML = '<tr><th>Nº</th><th>Empresa</th><th>Cliente</th><th>Emissão</th><th>Vencimento</th><th>Total</th><th>Saldo</th><th>Situação</th></tr>'
        + (list.map((x) => `<tr class="clickable${x.status === 'cancelada' ? ' inactive' : ''}" data-ft="${x.id}"><td><b>${x.number}</b></td><td>${esc(x.entity_fantasia || x.entity_razao)}</td>
          <td>${esc(x.customer_name)}<br><small class="muted">${fmtDoc(x.customer_doc)}${x.plate ? ` · ${esc(x.plate)}` : ''}</small></td><td>${brDate(x.issue_date)}</td><td>${brDate(x.due_date)}</td>
          <td>${brl(x.total_cents)}</td><td>${x.status === 'emitida' ? brl(x.balance_cents) : '—'}</td><td>${BADGE[x.overdue ? 'vencida' : x.status]}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nenhuma fatura encontrada.</td></tr>');
    } catch (err) { $('#ftTable').innerHTML = `<tr><td class="error">${esc(err.message)}</td></tr>`; }
  }

  function itemRow(it = {}) {
    return `<tr class="ft-item"><td><input name="it_desc" maxlength="300" value="${esc(it.description || '')}" placeholder="ex.: Diária do veículo" style="width:100%"></td>
      <td><input name="it_qty" inputmode="decimal" value="${esc(it.qty ?? '1')}" style="width:70px"></td>
      <td><input name="it_unit" inputmode="decimal" value="${esc(it.unit ?? '')}" placeholder="0,00" style="width:100px"></td>
      <td class="ft-it-total">—</td><td><button type="button" class="btn small" data-ft-del title="Remover item">✕</button></td></tr>`;
  }
  function recalc() {
    let sub = 0;
    $$('#ftForm .ft-item').forEach((tr) => {
      const q = parseQty(tr.querySelector('[name=it_qty]').value), u = parseMoney(tr.querySelector('[name=it_unit]').value);
      const t = Math.round((q * u) / 1000); sub += t;
      tr.querySelector('.ft-it-total').textContent = brl(t);
    });
    const disc = parseMoney($('#ftForm [name=discount]').value);
    $('#ftSub').textContent = brl(sub);
    $('#ftTotal').textContent = brl(Math.max(0, sub - disc));
  }
  function renderForm() {
    ft.cur = null;
    const f = $('#ftForm');
    const def = ft.meta.entities.find((e) => e.is_default) || ft.meta.entities[0];
    f.innerHTML = `<h4>➕ Nova fatura</h4>
      ${ft.meta.entities.length ? '' : '<p class="error">Cadastre a empresa do grupo (CNPJ) em Ajustes › 🏢 Empresas e unidades antes de faturar.</p>'}
      <div class="lc-grid">
        <label class="lc-wide">CNPJ emissor <select name="entity_id">${entOpts(def?.id)}</select></label>
        <label>CPF/CNPJ do cliente <input name="customer_doc" required inputmode="numeric" maxlength="20" placeholder="só números"></label>
        <label>Nome do cliente <input name="customer_name" maxlength="160" required></label>
        <label>E-mail <input name="customer_email" type="email" maxlength="200"></label>
        <label>Telefone <input name="customer_phone" maxlength="40"></label>
        <label>Emissão <input name="issue_date" type="date" value="${ft.meta.today}"></label>
        <label>Vencimento <input name="due_date" type="date" required value="${ft.meta.today}"></label>
        <label>Competência <input name="competence" type="month"></label>
        <label>Placa <input name="plate" maxlength="8" placeholder="ABC1D23"></label>
        ${unitField('— a do carro da placa —')}
        <label>Nº do contrato <input name="contract_number" maxlength="40" placeholder="opcional, ex.: 3218/1"></label>
      </div>
      <h4>Itens</h4>
      <div class="table-wrap"><table class="table com-table" id="ftItems"><tr><th>Descrição</th><th>Qtd.</th><th>Valor unit. (R$)</th><th>Total</th><th></th></tr>${itemRow()}</table></div>
      <p><button type="button" class="btn small" id="ftAddItem">➕ Adicionar item</button></p>
      <div class="lc-grid">
        <label>Desconto (R$) <input name="discount" inputmode="decimal" placeholder="0,00"></label>
        <label class="lc-wide hidden" id="ftBenefBox">🎟️ Benefício aprovado do cliente (Marketing) <select name="beneficio"><option value="">— não lançar —</option></select>
          <small class="muted">Cupom ou indicação já aprovados pelas alçadas. O desconto entra na fatura e na cobrança, até o valor aprovado; cada benefício só vale em uma fatura (cancelando a fatura, ele volta a ficar disponível).</small></label>
        <div><small class="muted">Subtotal</small><br><b id="ftSub">R$ 0,00</b></div>
        <div><small class="muted">Total da fatura</small><br><b id="ftTotal" style="font-size:20px">R$ 0,00</b></div>
        <label class="lc-wide">Observações (saem na fatura impressa) <textarea name="notes" rows="2" maxlength="2000"></textarea></label>
        <label class="lc-wide">Observações internas (nunca saem na fatura nem vão para o cliente) <textarea name="internal_notes" rows="2" maxlength="2000"></textarea></label>
        <label class="lc-wide"><span><input type="checkbox" name="create_fin" checked> Criar a cobrança no Financeiro (aparece na Minha conta do cliente no site)</span></label>
        <label class="lc-wide">Ou faturar uma cobrança que já está no Financeiro (nº do lançamento, ex.: a do fechamento da locação) <input name="fin_entry_id" inputmode="numeric" maxlength="12" placeholder="em branco = não"></label>
      </div>
      <p class="muted small-note">Os totais são conferidos e calculados pelo servidor. O número da fatura é dado na emissão, na sequência do CNPJ escolhido, e não pode ser alterado.</p>
      <div class="pt-new-actions"><button class="btn primary" id="ftEmit">🧾 Emitir fatura</button> <button type="button" class="btn" id="ftFormBack">Voltar</button></div>`;
    pane('ftForm');
    f.oninput = recalc;
    $('#ftAddItem').onclick = () => { $('#ftItems').insertAdjacentHTML('beforeend', itemRow()); recalc(); };
    $('#ftItems').onclick = (e) => { const b = e.target.closest('[data-ft-del]'); if (!b) return; if ($$('#ftForm .ft-item').length > 1) b.closest('tr').remove(); recalc(); };
    $('#ftFormBack').onclick = () => { pane('ftList'); load(); };
    f.querySelector('[name=customer_doc]').addEventListener('change', async (e) => {
      try {
        const r = await api(`/api/faturamento/busca?doc=${encodeURIComponent(e.target.value)}`);
        if (!r.doc) return toast('CPF/CNPJ inválido');
        if (r.found) {
          const set = (n, v) => { const el = f.querySelector(`[name=${n}]`); if (v && !el.value) el.value = v; };
          set('customer_name', r.name); set('customer_email', r.email); set('customer_phone', r.phone);
          toast(`Cliente encontrado: ${r.name}`);
        }
      } catch (err) { fail(err); }
      // 109: benefícios aprovados (cupom/indicação) do cliente deste CPF/CNPJ
      const box = $('#ftBenefBox'); const sel = box?.querySelector('select');
      if (!sel) return;
      sel.innerHTML = '<option value="">— não lançar —</option>'; box.classList.add('hidden');
      try {
        const b = await api(`/api/marketing/beneficios/disponiveis?doc=${encodeURIComponent(e.target.value)}`);
        const list = b.list || [];
        if (!list.length) return;
        sel.insertAdjacentHTML('beforeend', list.map((x) => `<option value="${esc(x.ref)}"${x.disponivel ? '' : ' disabled'}>${esc(x.label)}${x.disponivel ? '' : ` — ${esc(x.motivo || 'indisponível')}`}</option>`).join(''));
        box.classList.remove('hidden');
      } catch { /* sem acesso ao Marketing: o campo fica escondido */ }
    });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      const items = $$('#ftForm .ft-item').map((tr) => ({ description: tr.querySelector('[name=it_desc]').value, qty: tr.querySelector('[name=it_qty]').value, unit: tr.querySelector('[name=it_unit]').value }))
        .filter((it) => it.description.trim() || it.unit.trim());
      const body = {};
      for (const k of ['entity_id', 'customer_doc', 'customer_name', 'customer_email', 'customer_phone', 'issue_date', 'due_date', 'competence', 'plate', 'contract_number', 'discount', 'notes', 'internal_notes']) body[k] = fd.get(k);
      if (fd.get('unit_id')) body.unit_id = fd.get('unit_id');
      if (fd.get('beneficio')) body.beneficio = fd.get('beneficio'); // 109
      body.create_fin = fd.get('create_fin') === 'on';
      if (String(fd.get('fin_entry_id') || '').trim()) body.fin_entry_id = String(fd.get('fin_entry_id')).trim(); // 120: usa a cobrança existente (não cria outra)
      body.items = items;
      const btn = $('#ftEmit'); btn.disabled = true;
      try {
        const inv = await api('/api/faturamento/faturas', { method: 'POST', body });
        toast(`Fatura nº ${inv.number} emitida`); refreshBadge(); renderDetail(inv);
      } catch (err) { fail(err); } finally { btn.disabled = false; }
    };
  }

  async function openDetail(id) { renderDetail(await api(`/api/faturamento/faturas/${id}`)); }
  function renderDetail(x) {
    ft.cur = x;
    const can = ft.meta.can_emit;
    const st = x.overdue ? 'vencida' : x.status;
    const open = x.status !== 'cancelada';
    $('#ftDetail').innerHTML = `
      <p><button type="button" class="btn small" id="ftBack">← Faturas</button></p>
      <h4>Fatura nº ${x.number} ${BADGE[st]}</h4>
      ${x.intact ? '' : '<p class="error">ATENÇÃO: o documento congelado não confere com o código de verificação.</p>'}
      <div class="lc-grid">
        <div><small class="muted">Empresa emissora</small><br><b>${esc(x.entity_razao)}</b><br>${fmtDoc(x.entity_cnpj)}</div>
        <div><small class="muted">Cliente</small><br><b>${esc(x.customer_name)}</b><br>${fmtDoc(x.customer_doc)}</div>
        <div><small class="muted">Emissão · vencimento</small><br>${brDate(x.issue_date)} · <b>${brDate(x.due_date)}</b></div>
        <div><small class="muted">Total · recebido · saldo</small><br><b>${brl(x.total_cents)}</b> · ${brl(x.received_cents)} · ${brl(x.balance_cents)}</div>
        ${x.contract_number ? `<div><small class="muted">Contrato</small><br>${esc(x.contract_number)}</div>` : ''}
        ${x.plate ? `<div><small class="muted">Placa</small><br>${esc(x.plate)}</div>` : ''}
        ${x.unit_name ? `<div><small class="muted">Unidade</small><br>📍 ${esc(x.unit_name)}</div>` : ''}
        ${x.competence ? `<div><small class="muted">Competência</small><br>${esc(x.competence.split('-').reverse().join('/'))}</div>` : ''}
        <div><small class="muted">Cobrança no Financeiro</small><br>${x.fin_entry ? `nº ${x.fin_entry.id} · ${esc(x.fin_entry.status)}` : '—'}</div>
        ${x.origin?.kind === 'contrato_publico' ? `<div><small class="muted">Origem</small><br>🏛️ ${esc(x.origin.organ)}${x.origin.contract_number ? ` · contrato ${esc(x.origin.contract_number)}` : ''}<br><small class="muted">nota da competência ${esc(x.origin.period.split('-').reverse().join('/'))}${x.origin.number ? ` · NF ${esc(x.origin.number)}` : ''}</small></div>` : ''}
        ${x.status === 'paga' ? `<div><small class="muted">Paga em</small><br>${brDate(x.paid_at)}${x.paid_method ? ` · ${esc(ft.meta.methods[x.paid_method] || x.paid_method)}` : ''}</div>` : ''}
        ${x.status === 'cancelada' ? `<div class="lc-wide"><small class="muted">Cancelada</small><br>${esc(x.cancel_reason || '')}</div>` : ''}
        ${x.notes ? `<div class="lc-wide"><small class="muted">Observações (impressas)</small><br>${esc(x.notes)}</div>` : ''}
        ${x.internal_notes ? `<div class="lc-wide"><small class="muted">Observações internas</small><br>${esc(x.internal_notes)}</div>` : ''}
      </div>
      <div class="table-wrap"><table class="table com-table"><tr><th>#</th><th>Descrição</th><th>Qtd.</th><th>Unit.</th><th>Total</th></tr>
        ${x.items.map((it) => `<tr><td>${it.position}</td><td>${esc(it.description)}</td><td>${qtyTxt(it.qty_milli)}</td><td>${brl(it.unit_cents)}</td><td>${brl(it.total_cents)}</td></tr>`).join('')}
        <tr><td colspan="4" style="text-align:right">Subtotal${x.discount_cents ? ` − desconto ${brl(x.discount_cents)}` : ''}</td><td><b>${brl(x.total_cents)}</b></td></tr></table></div>
      <div class="pt-new-actions">
        <a class="btn" style="text-decoration:none" href="/api/faturamento/faturas/${x.id}/imprimir" target="_blank" rel="noopener" id="ftPrint">🖨️ Imprimir / PDF</a>
        ${can && x.status === 'emitida' ? '<button type="button" class="btn primary" id="ftPayBtn">✅ Dar baixa (paga)</button>' : ''}
        ${can && open && x.balance_cents > 0 ? '<button type="button" class="btn" id="ftRecBtn">🧾 Recibo parcial</button>' : ''}
        ${can && open ? '<button type="button" class="btn" id="ftNfBtn">📄 Registrar nota fiscal</button>' : ''}
        ${can && x.status === 'emitida' ? '<button type="button" class="btn danger" id="ftCancelBtn">✖ Cancelar fatura</button>' : ''}
        ${can && x.status === 'paga' ? '<button type="button" class="btn danger" id="ftRevBtn">↩️ Estornar baixa</button>' : ''}
        ${can && open ? '<button type="button" class="btn" id="ftWaBtn">📲 Enviar por WhatsApp</button> <button type="button" class="btn" id="ftMailBtn">📧 Enviar por e-mail</button>' : ''}
      </div>
      <div id="ftCobranca"></div>
      <form id="ftRevForm" class="pt-new hidden"><h4>↩️ Estornar a baixa (desfazer "paga")</h4>
        <p class="muted small-note">Nada é apagado: o recibo da baixa fica <b>estornado</b> (o número continua dele e não é reaproveitado), a fatura volta a <b>a receber</b> e a cobrança do Financeiro volta a ficar em aberto. Se a baixa entrou numa conta do Caixa, o Caixa recebe a movimentação de estorno (precisa também da permissão do financeiro). Lançamento contábil já feito deve ser estornado na Contabilidade.</p>
        <div class="lc-grid">
        <label class="lc-wide">Motivo do estorno <input name="reason" maxlength="500" required minlength="5" placeholder="ex.: cheque devolvido, baixa lançada na fatura errada"></label>
        ${x.receipts.filter((r) => r.status === 'emitido').length > 1 ? '<label class="lc-wide"><span><input type="checkbox" name="todos_recibos"> Estornar também os recibos parciais desta fatura</span></label>' : ''}</div>
        <div class="pt-new-actions"><button class="btn danger">Confirmar estorno</button></div></form>
      <form id="ftSendForm" class="pt-new hidden"><h4 id="ftSendTitle"></h4>
        <p class="muted small-note" id="ftSendNote"></p>
        <div class="lc-grid"><label class="lc-wide"><span id="ftSendLabel"></span> <input name="to" maxlength="200"></label></div>
        <div class="pt-new-actions"><button class="btn primary">Enviar agora</button></div></form>
      <form id="ftPayForm" class="pt-new hidden"><h4>Dar baixa</h4><div class="lc-grid">
        <label>Data do pagamento <input type="date" name="paid_at" value="${ft.meta.today}"></label>
        <label>Forma <select name="method">${methodOpts('')}</select></label>
        <label class="lc-wide"><span><input type="checkbox" name="receipt" checked> Emitir recibo do saldo (${brl(x.balance_cents)})</span></label></div>
        <div class="pt-new-actions"><button class="btn primary">Confirmar baixa</button></div></form>
      <form id="ftPartForm" class="pt-new hidden"><h4>Recibo parcial</h4><div class="lc-grid">
        <label>Valor recebido (R$) <input name="amount" inputmode="decimal" required placeholder="até ${brl(x.balance_cents)}"></label>
        <label>Data <input type="date" name="paid_at" value="${ft.meta.today}"></label>
        <label>Forma <select name="method">${methodOpts('')}</select></label>
        <label class="lc-wide">Referente a <input name="description" maxlength="300" placeholder="pagamento parcial da Fatura nº ${x.number}"></label></div>
        <div class="pt-new-actions"><button class="btn primary">Emitir recibo</button></div></form>
      <form id="ftNfForm" class="pt-new hidden"><h4>Registrar nota fiscal já emitida</h4>
        <p class="muted small-note">A emissão eletrônica de NFS-e ainda não está disponível no sistema (depende do certificado digital e da prefeitura). Registre aqui a nota emitida no portal da prefeitura.</p>
        <div class="lc-grid">
        <label>Número <input name="number" maxlength="30" required></label>
        <label>Série <input name="serie" maxlength="10"></label>
        <label>Data de emissão <input type="date" name="issued_at" required value="${ft.meta.today}"></label>
        <label>Código de verificação / chave <input name="verification_code" maxlength="120"></label>
        <label>Valor (R$) <input name="amount" inputmode="decimal" placeholder="${brl(x.total_cents)}"></label>
        <label>Arquivo (PDF ou XML, até 5 MB) <input type="file" name="file" accept=".pdf,.xml,application/pdf,text/xml,application/xml"></label></div>
        <div class="pt-new-actions"><button class="btn primary">Registrar nota</button></div></form>
      <h4>Recibos</h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Nº</th><th>Data</th><th>Valor</th><th>Situação</th><th></th></tr>
        ${x.receipts.map((r) => `<tr class="${r.status !== 'emitido' ? 'inactive' : ''}"><td>${r.number}</td><td>${brDate(r.paid_at)}</td><td>${brl(r.amount_cents)}</td><td>${BADGE[r.status] || esc(r.status)}${r.status !== 'emitido' && r.cancel_reason ? `<br><small class="muted">${esc(r.cancel_reason)}</small>` : ''}</td>
          <td><a class="btn small" href="/api/faturamento/recibos/${r.id}/imprimir" target="_blank" rel="noopener">🖨️</a>${can && r.status === 'emitido' ? ` <button type="button" class="btn small" data-ft-rcancel="${r.id}">Cancelar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum recibo.</td></tr>'}</table></div>
      <h4>Notas fiscais registradas</h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Número/série</th><th>Emissão</th><th>Código</th><th>Valor</th><th></th></tr>
        ${x.nfs.map((n) => `<tr class="${n.voided_at ? 'inactive' : ''}"><td>${esc(n.number)}${n.serie ? ` / ${esc(n.serie)}` : ''}${n.voided_at ? ` <small class="muted">anulado: ${esc(n.void_reason || '')}</small>` : ''}</td><td>${brDate(n.issued_at)}</td><td>${esc(n.verification_code || '—')}</td><td>${brl(n.amount_cents)}</td>
          <td>${n.has_file ? `<a class="btn small" href="/api/faturamento/notas/${n.id}/arquivo" target="_blank" rel="noopener">⬇️ ${esc(n.mime === 'application/xml' ? 'XML' : 'PDF')}</a>` : ''}${can && !n.voided_at ? ` <button type="button" class="btn small" data-ft-nfvoid="${n.id}">Anular registro</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhuma nota registrada.</td></tr>'}</table></div>
      <h4>Histórico</h4>
      <div class="table-wrap"><table class="table com-table"><tr><th>Quando</th><th>O quê</th><th>Quem</th></tr>
        ${(x.history || []).map((h) => `<tr class="${h.ok ? '' : 'inactive'}"><td><small>${brDT(h.at)}</small></td><td>${esc(h.text || '')}</td><td>${esc(h.user_name || '—')}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Sem registros.</td></tr>'}</table></div>
      ${can && (x.links || []).some((l) => !l.revoked_at && l.expires_at * 1000 > Date.now()) ? `<p class="muted small-note">Há ${(x.links || []).filter((l) => !l.revoked_at && l.expires_at * 1000 > Date.now()).length} link(s) da fatura válido(s) enviado(s) ao cliente. <button type="button" class="btn small" id="ftRevokeLinks">Revogar links</button></p>` : ''}`;
    pane('ftDetail');
    const toggle = (id) => ['#ftPayForm', '#ftPartForm', '#ftNfForm', '#ftRevForm', '#ftSendForm'].forEach((s) => $(s).classList.toggle('hidden', s !== id || !$(s).classList.contains('hidden')));
    $('#ftRevBtn')?.addEventListener('click', () => toggle('#ftRevForm'));
    const sendForm = (channel) => {
      const f = $('#ftSendForm');
      f.dataset.channel = channel;
      const wa = channel === 'whatsapp';
      $('#ftSendTitle').textContent = wa ? '📲 Enviar a fatura por WhatsApp' : '📧 Enviar a fatura por e-mail';
      $('#ftSendLabel').textContent = wa ? 'WhatsApp do cliente (com DDD)' : 'E-mail do cliente';
      f.to.value = (wa ? x.customer_phone : x.customer_email) || '';
      f.to.type = wa ? 'tel' : 'email';
      const off = wa ? !ft.meta.whatsapp_ok : !ft.meta.email_ok;
      $('#ftSendNote').innerHTML = `Vai uma mensagem com o número, o valor, o vencimento e um <b>link da fatura</b> (a mesma página para imprimir), válido por ${ft.meta.link_days || 90} dias. Se houver cobrança Pix/boleto em aberto (💳 abaixo), ela aparece na página do link.${off ? ` <b class="error">${wa ? 'O WhatsApp do sistema não está conectado agora: o envio vai ser recusado.' : 'O e-mail de saída não está configurado (Ajustes › Portal do site): o envio vai ser recusado.'}</b>` : ''}`;
      toggle('#ftSendForm');
    };
    $('#ftWaBtn')?.addEventListener('click', () => sendForm('whatsapp'));
    $('#ftMailBtn')?.addEventListener('click', () => sendForm('email'));
    $('#ftSendForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target; const btn = f.querySelector('button'); btn.disabled = true;
      try {
        const r = await api(`/api/faturamento/faturas/${x.id}/enviar`, { method: 'POST', body: { channel: f.dataset.channel, to: f.to.value } });
        toast(`Fatura enviada por ${r.channel === 'email' ? 'e-mail' : 'WhatsApp'} para ${r.to}`); renderDetail(r.invoice);
      } catch (err) { fail(err); openDetail(x.id).catch(() => {}); } finally { btn.disabled = false; }
    };
    $('#ftRevokeLinks')?.addEventListener('click', async () => {
      if (!confirm('Revogar os links desta fatura já enviados? Quem tiver o link não consegue mais abrir.')) return;
      try { const r = await api(`/api/faturamento/faturas/${x.id}/links/revogar`, { method: 'POST', body: {} }); toast(`${r.revoked} link(s) revogado(s)`); renderDetail(r.invoice); } catch (err) { fail(err); }
    });
    $('#ftRevForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (!confirm(`Estornar a baixa da fatura nº ${x.number}? A fatura volta a ficar a receber.`)) return;
      try {
        const r = await api(`/api/faturamento/faturas/${x.id}/estornar-baixa`, { method: 'POST', body: { reason: fd.get('reason'), todos_recibos: fd.get('todos_recibos') === 'on' } });
        toast(`Baixa estornada${r.receipts_reversed.length ? ` · recibo(s) nº ${r.receipts_reversed.join(', ')} estornado(s)` : ''}${r.caixa_reversals.length ? ' · estorno lançado no Caixa' : ''}`);
        if (r.contabil_pendente?.length) alert(`Atenção: a baixa já estava na Contabilidade (${r.contabil_pendente.map((c) => `${c.code}: ${c.action}`).join('; ')}).`);
        refreshBadge(); renderDetail(r);
      } catch (err) { fail(err); }
    };
    loadCobranca(x); // 077: cobrança Pix/boleto/link pelo gateway
    $('#ftBack').onclick = () => { pane('ftList'); load(); };
    $('#ftPayBtn')?.addEventListener('click', () => toggle('#ftPayForm'));
    $('#ftRecBtn')?.addEventListener('click', () => toggle('#ftPartForm'));
    $('#ftNfBtn')?.addEventListener('click', () => toggle('#ftNfForm'));
    $('#ftCancelBtn')?.addEventListener('click', async () => {
      const reason = prompt(`Motivo do cancelamento da fatura nº ${x.number} (o número não é reaproveitado):`);
      if (!reason) return;
      try { renderDetail(await api(`/api/faturamento/faturas/${x.id}/cancelar`, { method: 'POST', body: { reason } })); toast('Fatura cancelada'); refreshBadge(); } catch (err) { fail(err); }
    });
    $('#ftPayForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api(`/api/faturamento/faturas/${x.id}/pagar`, { method: 'POST', body: { paid_at: fd.get('paid_at'), method: fd.get('method'), receipt: fd.get('receipt') === 'on' } });
        toast(r.receipt_id ? 'Baixa feita e recibo emitido' : 'Baixa feita'); refreshBadge(); renderDetail(r);
      } catch (err) { fail(err); }
    };
    $('#ftPartForm').onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`/api/faturamento/faturas/${x.id}/recibos`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('Recibo emitido'); openDetail(x.id); } catch (err) { fail(err); }
    };
    $('#ftNfForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (!fd.get('file')?.size) fd.delete('file');
      try { renderDetail(await api(`/api/faturamento/faturas/${x.id}/notas`, { method: 'POST', body: fd })); toast('Nota fiscal registrada'); } catch (err) { fail(err); }
    };
    $('#ftDetail').onclick = async (e) => {
      const rc = e.target.closest('[data-ft-rcancel]');
      const nv = e.target.closest('[data-ft-nfvoid]');
      if (!rc && !nv) return;
      const reason = prompt(rc ? 'Motivo do cancelamento do recibo (o número não é reaproveitado):' : 'Motivo para anular este registro de nota (a nota em si se cancela na prefeitura):');
      if (!reason) return;
      try {
        if (rc) { await api(`/api/faturamento/recibos/${rc.dataset.ftRcancel}/cancelar`, { method: 'POST', body: { reason } }); toast('Recibo cancelado'); openDetail(x.id); } else { renderDetail(await api(`/api/faturamento/notas/${nv.dataset.ftNfvoid}/anular`, { method: 'POST', body: { reason } })); toast('Registro anulado'); }
      } catch (err) { fail(err); }
    };
  }

  // ---------- cobrança pelo gateway (077: Asaas; src/pagamentos) ----------
  // Gerar/atualizar/cancelar: só quem emite faturas. A baixa chega sozinha pelo webhook do gateway.
  async function loadCobranca(x) {
    const box = $('#ftCobranca');
    if (!box) return;
    let r;
    try { r = await api(`/api/pagamentos/faturas/${x.id}/cobrancas`); } catch (err) { box.innerHTML = `<p class="muted small-note">Cobrança: ${esc(err.message)}</p>`; return; }
    if (ft.cur?.id !== x.id) return;
    const g = r.gateway;
    const aberta = r.list.find((c) => c.status === 'pendente');
    const podeGerar = r.can_emit && x.status === 'emitida' && x.balance_cents > 0 && !aberta;
    const linha = (c) => `<tr class="${['cancelada', 'falhou'].includes(c.status) ? 'inactive' : ''}"><td><small>${brDT(c.created_at)}</small></td><td>${esc(c.kind_label)}${c.environment === 'sandbox' ? ' <small class="error">(sandbox)</small>' : ''}</td><td>${brl(c.amount_cents)}<br><small class="muted">venc. ${brDate(c.due_date)}</small></td>
      <td>${esc(c.status_label)}${c.note ? `<br><small class="muted">${esc(c.note)}</small>` : ''}${c.cancel_reason ? `<br><small class="muted">${esc(c.cancel_reason)}</small>` : ''}</td>
      <td>${c.status === 'pendente' ? `${c.link_url ? `<a class="btn small" href="${esc(c.link_url)}" target="_blank" rel="noopener noreferrer">Abrir</a> ` : ''}${c.pix_payload ? `<button type="button" class="btn small" data-pg-copy="${c.id}">Copiar Pix</button> ` : ''}${r.can_emit ? `<button type="button" class="btn small" data-pg-upd="${c.id}">↻ Atualizar</button> <button type="button" class="btn small danger" data-pg-cancel="${c.id}">Cancelar</button>` : ''}` : ''}</td></tr>`;
    box.innerHTML = `<h4>💳 Cobrança pelo gateway (${esc(g.label)})</h4>
      ${g.aviso ? `<p class="${g.situacao === 'bloqueada' ? 'error' : 'muted'} small-note">${esc(g.aviso)}</p>` : ''}
      ${podeGerar && g.pronto ? `<p class="row wrap" style="gap:6px">Gerar cobrança de <b>${brl(x.balance_cents)}</b>: ${Object.entries(g.tipos).map(([k, v]) => `<button type="button" class="btn small" data-pg-gerar="${k}" title="${esc(v)}">${k === 'pix' ? 'Pix' : k === 'boleto' ? 'Boleto' : 'Link (Pix, boleto ou cartão)'}</button>`).join(' ')}</p>
        <p class="muted small-note">O cliente vê o Pix/boleto no link da fatura e na Minha conta do site. Quando ele pagar, a baixa e o recibo são feitos sozinhos.</p>` : ''}
      ${aberta?.boleto_line ? `<p><small class="muted">Linha digitável:</small> <code>${esc(aberta.boleto_line)}</code></p>` : ''}
      ${r.list.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Gerada</th><th>Tipo</th><th>Valor</th><th>Situação</th><th></th></tr>${r.list.map(linha).join('')}</table></div>` : ''}`;
    box.onclick = async (e) => {
      const gerar = e.target.closest('[data-pg-gerar]');
      const upd = e.target.closest('[data-pg-upd]');
      const canc = e.target.closest('[data-pg-cancel]');
      const cp = e.target.closest('[data-pg-copy]');
      try {
        if (cp) { const c = r.list.find((y) => String(y.id) === cp.dataset.pgCopy); await navigator.clipboard.writeText(c.pix_payload); toast('Código Pix copiado'); return; }
        if (gerar) {
          if (!confirm(`Gerar cobrança (${g.tipos[gerar.dataset.pgGerar]}) de ${brl(x.balance_cents)} no ${g.label}${g.ambiente === 'sandbox' ? ' — AMBIENTE DE TESTES' : ''}?`)) return;
          gerar.disabled = true;
          await api(`/api/pagamentos/faturas/${x.id}/cobrancas`, { method: 'POST', body: { tipo: gerar.dataset.pgGerar } });
          toast('Cobrança gerada'); return loadCobranca(x);
        }
        if (upd) {
          const u = await api(`/api/pagamentos/cobrancas/${upd.dataset.pgUpd}/atualizar`, { method: 'POST', body: {} });
          toast(u.consulta?.resultado === 'baixa_registrada' ? 'Pagamento encontrado: baixa feita' : `Situação no gateway: ${u.consulta?.situacao || '—'}`);
          return u.consulta?.resultado === 'baixa_registrada' ? openDetail(x.id) : loadCobranca(x);
        }
        if (canc) {
          const motivo = prompt('Motivo do cancelamento da cobrança (a fatura continua a receber):');
          if (!motivo) return;
          await api(`/api/pagamentos/cobrancas/${canc.dataset.pgCancel}/cancelar`, { method: 'POST', body: { motivo } });
          toast('Cobrança cancelada'); return loadCobranca(x);
        }
      } catch (err) { fail(err); loadCobranca(x); }
    };
  }

  // ---------- recibos ----------
  async function loadReceipts() {
    const q = new URLSearchParams({ entity_id: $('#ftRecEntity').value, status: $('#ftRecStatus').value, q: $('#ftRecSearch').value });
    try {
      const { list } = await api(`/api/faturamento/recibos?${q}`);
      $('#ftRecTable').innerHTML = '<tr><th>Nº</th><th>Empresa</th><th>Pagador</th><th>Referente a</th><th>Data</th><th>Valor</th><th>Situação</th><th></th></tr>'
        + (list.map((r) => `<tr class="${r.status === 'cancelado' ? 'inactive' : ''}"><td><b>${r.number}</b></td><td>${esc(r.entity_fantasia || r.entity_razao)}</td><td>${esc(r.payer_name)}${r.payer_doc ? `<br><small class="muted">${fmtDoc(r.payer_doc)}</small>` : ''}</td>
          <td>${esc(r.description)}${r.invoice_number ? `<br><small class="muted">Fatura nº ${r.invoice_number}</small>` : ''}</td><td>${brDate(r.paid_at)}</td><td>${brl(r.amount_cents)}</td><td>${BADGE[r.status]}</td>
          <td><a class="btn small" href="/api/faturamento/recibos/${r.id}/imprimir" target="_blank" rel="noopener">🖨️</a>${ft.meta.can_emit && r.status === 'emitido' ? ` <button type="button" class="btn small" data-ft-rc="${r.id}">Cancelar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nenhum recibo encontrado.</td></tr>');
    } catch (err) { $('#ftRecTable').innerHTML = `<tr><td class="error">${esc(err.message)}</td></tr>`; }
  }
  function renderRecForm() {
    const f = $('#ftRecForm');
    const def = ft.meta.entities.find((e) => e.is_default) || ft.meta.entities[0];
    f.innerHTML = `<h4>➕ Recibo avulso (sem fatura)</h4><div class="lc-grid">
      <label class="lc-wide">CNPJ emissor <select name="entity_id">${entOpts(def?.id)}</select></label>
      <label>Recebemos de <input name="payer_name" maxlength="160" required></label>
      <label>CPF/CNPJ do pagador <input name="payer_doc" maxlength="20" inputmode="numeric"></label>
      <label>Valor (R$) <input name="amount" inputmode="decimal" required></label>
      <label>Data <input type="date" name="paid_at" value="${ft.meta.today}"></label>
      <label>Forma <select name="method">${methodOpts('')}</select></label>
      ${unitField('— sem unidade —')}
      <label class="lc-wide">Referente a <input name="description" maxlength="300" required placeholder="ex.: caução, franquia de avaria, diária avulsa"></label></div>
      <div class="pt-new-actions"><button class="btn primary">🧾 Emitir recibo</button> <button type="button" class="btn" id="ftRecCancel">Fechar</button></div>`;
    f.classList.remove('hidden');
    $('#ftRecCancel').onclick = () => f.classList.add('hidden');
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/faturamento/recibos', { method: 'POST', body: Object.fromEntries(new FormData(f)) });
        toast(`Recibo nº ${r.number} emitido`); f.classList.add('hidden'); loadReceipts();
        window.open(`/api/faturamento/recibos/${r.id}/imprimir`, '_blank', 'noopener');
      } catch (err) { fail(err); }
    };
  }

  // ---------- numeração ----------
  async function loadNumbering() {
    const root = $('#ftNum');
    try {
      const n = await api('/api/faturamento/numeracao');
      root.innerHTML = `<p class="muted small-note">Cada CNPJ tem a sua sequência de faturas e a sua sequência de recibos. Para continuar a numeração do sistema antigo (LOCAVIA), o administrador informa o próximo número de cada CNPJ. Não é possível voltar para um número já usado; fatura e recibo cancelados continuam com o seu número.</p>
        <div class="table-wrap"><table class="table com-table"><tr><th>Empresa (CNPJ)</th><th>Última fatura</th><th>Próxima fatura</th><th>Último recibo</th><th>Próximo recibo</th>${n.can_edit ? '<th></th>' : ''}</tr>
        ${n.list.map((e) => `<tr class="${e.active ? '' : 'inactive'}" data-ft-num="${e.entity_id}"><td><b>${esc(e.fantasia || e.razao)}</b><br><small class="muted">${fmtDoc(e.cnpj)}</small></td>
          <td>${e.last_invoice ?? '—'}</td><td>${n.can_edit ? `<input name="next_invoice" type="number" min="1" value="${e.next_invoice}" style="width:110px">` : e.next_invoice}</td>
          <td>${e.last_receipt ?? '—'}</td><td>${n.can_edit ? `<input name="next_receipt" type="number" min="1" value="${e.next_receipt}" style="width:110px">` : e.next_receipt}</td>
          ${n.can_edit ? '<td><button type="button" class="btn small primary" data-ft-numsave>💾 Salvar</button></td>' : ''}</tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma empresa do grupo cadastrada.</td></tr>'}
        </table></div>${n.can_edit ? '' : '<p class="muted">Só o administrador altera a numeração.</p>'}`;
      root.onclick = async (e) => {
        const b = e.target.closest('[data-ft-numsave]'); if (!b) return;
        const tr = b.closest('tr'); const id = tr.dataset.ftNum;
        const cur = n.list.find((x) => String(x.entity_id) === id);
        const body = {};
        const ni = tr.querySelector('[name=next_invoice]').value, nr = tr.querySelector('[name=next_receipt]').value;
        if (Number(ni) !== cur.next_invoice) body.next_invoice = ni;
        if (Number(nr) !== cur.next_receipt) body.next_receipt = nr;
        if (!Object.keys(body).length) return toast('Nada mudou');
        if (!confirm(`Confirmar a nova numeração de ${cur.fantasia || cur.razao}?${body.next_invoice ? `\nPróxima fatura: ${body.next_invoice}` : ''}${body.next_receipt ? `\nPróximo recibo: ${body.next_receipt}` : ''}`)) return;
        try { await api(`/api/faturamento/numeracao/${id}`, { method: 'PUT', body }); toast('Numeração salva'); loadNumbering(); } catch (err) { fail(err); }
      };
    } catch (err) { root.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
  }

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/faturamento/resumo');
      $('#btnFat').classList.remove('hidden');
      $('#fatBadge').textContent = s.vencidas; $('#fatBadge').classList.toggle('hidden', !s.vencidas);
    } catch { $('#btnFat').classList.add('hidden'); } // sem permissão: esconde o botão
  }

  $('#btnFat').onclick = () => open();
  $('#ftTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ftpane]'); if (!b) return;
    pane(b.dataset.ftpane);
    if (b.dataset.ftpane === 'ftList') load();
    if (b.dataset.ftpane === 'ftRec') loadReceipts();
    if (b.dataset.ftpane === 'ftNum') loadNumbering();
  });
  $('#ftNew').onclick = () => renderForm();
  $('#ftRecNew').onclick = () => renderRecForm();
  $('#ftTable').onclick = (e) => { const tr = e.target.closest('[data-ft]'); if (tr) openDetail(tr.dataset.ft).catch(fail); };
  $('#ftCards').onclick = (e) => { const b = e.target.closest('[data-ft-status]'); if (!b) return; $('#ftStatus').value = b.dataset.ftStatus; load(); };
  $('#ftRecTable').onclick = async (e) => {
    const b = e.target.closest('[data-ft-rc]'); if (!b) return;
    const reason = prompt('Motivo do cancelamento do recibo (o número não é reaproveitado):'); if (!reason) return;
    try { await api(`/api/faturamento/recibos/${b.dataset.ftRc}/cancelar`, { method: 'POST', body: { reason } }); toast('Recibo cancelado'); loadReceipts(); } catch (err) { fail(err); }
  };
  let tmr;
  ['#ftEntity', '#ftStatus', '#ftFrom', '#ftTo'].forEach((id) => { $(id).onchange = load; });
  $('#ftSearch').oninput = () => { clearTimeout(tmr); tmr = setTimeout(load, 300); };
  ['#ftRecEntity', '#ftRecStatus'].forEach((id) => { $(id).onchange = loadReceipts; });
  $('#ftRecSearch').oninput = () => { clearTimeout(tmr); tmr = setTimeout(loadReceipts, 300); };
  setTimeout(refreshBadge, 4000);
  setInterval(refreshBadge, 600000);
  window.openFaturamento = open;
})();
