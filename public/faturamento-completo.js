// Frente 168 — Faturamento completo (paridade LOCAVIA): abas "📥 A faturar", "📝 Rascunhos" e "⚙️ Parâmetros" dentro
// do 🧾 Faturamento, campos extras na nova fatura (tipo de documento, parcelas, dia útil, forma de pagamento, contrato
// master, endereço, fiscal p/ NFS-e) e blocos extras no detalhe (parcelas, abatimentos, formas, fiscal, consolidação).
// Usa os utilitários globais: $, $$, api, esc, dsToast, dsConfirm, dsPrompt, dsEmpty, dsError, dsMoney, dsDate.
(() => {
  const S = { meta: null, origem: 'rac', sel: new Set(), draft: null };
  const API = '/api/faturamento';
  const money = (c) => dsMoney(c);
  const day = (iso) => (iso ? dsDate(iso) : '—');
  const fail = (err) => dsToast(err.message, 'danger');
  const opts = (obj, cur, empty) => (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj || {}).map(([k, v]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const pct = (bp) => (bp == null ? '' : String(bp / 100).replace('.', ','));
  const reais = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  async function meta() { if (!S.meta) S.meta = await api(`${API}/completo/meta`); return S.meta; }

  // ---------- abas ----------
  function mount() {
    const tabs = $('#ftTabs'); const dlg = $('#ftDlg');
    if (!tabs || !dlg || $('#ftAFat')) return;
    tabs.insertAdjacentHTML('beforeend', '<button type="button" class="ds-tab" role="tab" aria-selected="false" data-ftpane="ftAFat">📥 A faturar</button><button type="button" class="ds-tab" role="tab" aria-selected="false" data-ftpane="ftDraft">📝 Rascunhos e medições</button><button type="button" class="ds-tab" role="tab" aria-selected="false" data-ftpane="ftParam">⚙️ Parâmetros</button>');
    dlg.insertAdjacentHTML('beforeend', `
      <div id="ftAFat" class="ft-pane com-pane hidden fc-pane">
        <div class="rep-filters">
          <label>Origem <select id="fcOrigem"><option value="rac">Contratos RAC encerrados</option><option value="multa">Multas a cobrar</option><option value="os">OS liberadas (reembolso)</option><option value="cobranca">Sinistro, franquia, avaria, combustível, diversos</option></select></label>
          <button type="button" class="btn primary fc-emit" id="fcBill">🧾 Faturar selecionados</button>
          <button type="button" class="btn fc-emit" id="fcNewCharge">➕ Cobrança avulsa</button>
          <button type="button" class="btn fc-emit" id="fcPrepOs">🔧 Preparar OS concluída</button>
        </div>
        <div id="fcAFatBox"></div>
        <div class="table-wrap"><table class="ds-table fc-table" id="fcAFatTable"></table></div>
        <p class="muted small-note">O RAC é faturado pelo que falta: locação, prorrogações e cobranças do encerramento, <b>menos</b> o que já foi pago no pedido, o adiantamento/caução já faturado e o que já foi recebido no Financeiro. As cobranças da locação ainda em aberto no Financeiro são substituídas pela fatura (voltam se ela for cancelada): sem cobrança em dobro.</p>
      </div>
      <div id="ftDraft" class="ft-pane com-pane hidden fc-pane">
        <div class="rep-filters">
          <label>Situação <select id="fcDraftSt"><option value="rascunho">Rascunhos</option><option value="emitida">Emitidos</option><option value="cancelada">Fatura cancelada</option><option value="descartada">Descartados</option></select></label>
          <button type="button" class="btn fc-emit" id="fcNewDraft">➕ Rascunho manual</button>
        </div>
        <div class="table-wrap"><table class="ds-table fc-table" id="fcDraftTable"></table></div>
        <div id="fcDraftDetail"></div>
        <h4>Contas a pagar de multas (rascunho)</h4>
        <div class="table-wrap"><table class="ds-table fc-table" id="fcPayTable"></table></div>
        <div id="fcSemConta"></div>
      </div>
      <div id="ftParam" class="ft-pane com-pane hidden fc-pane"></div>`);
    tabs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ftpane]'); if (!b) return;
      if (b.dataset.ftpane === 'ftAFat') loadAFat().catch((err) => dsError($('#fcAFatTable'), err));
      if (b.dataset.ftpane === 'ftDraft') loadDrafts().catch((err) => dsError($('#fcDraftTable'), err));
      if (b.dataset.ftpane === 'ftParam') loadParams().catch((err) => dsError($('#ftParam'), err));
    });
    $('#fcOrigem').onchange = () => { S.origem = $('#fcOrigem').value; S.sel.clear(); loadAFat().catch(fail); };
    $('#fcBill').onclick = () => billForm();
    $('#fcNewCharge').onclick = () => chargeForm();
    $('#fcPrepOs').onclick = () => prepOsList().catch(fail);
    $('#fcDraftSt').onchange = () => loadDrafts().catch(fail);
    $('#fcNewDraft').onclick = () => manualDraftForm();
  }

  // ---------- A faturar ----------
  async function loadAFat() {
    const m = await meta();
    $$('#ftDlg .fc-emit').forEach((b) => b.classList.toggle('hidden', !m.can_emit));
    $('#fcNewCharge').classList.toggle('hidden', !m.can_emit || S.origem !== 'cobranca');
    $('#fcPrepOs').classList.toggle('hidden', !m.can_emit || S.origem !== 'os');
    $('#fcAFatBox').innerHTML = '';
    const r = await api(`${API}/a-faturar?origem=${S.origem}`);
    const t = $('#fcAFatTable');
    window.avisoTeto?.(t, r, 'itens a faturar', S.origem === 'multa' ? 'Aparecem as de vencimento mais próximo. Fature (ou lance no Financeiro) as que aparecem para as seguintes entrarem na lista.' : 'Aparecem os mais recentes. Fature os que aparecem para os demais entrarem na lista.'); // 221 (P-219a)
    if (!r.list.length) { t.innerHTML = ''; return dsEmpty(t, { icone: '✅', titulo: 'Nada a faturar nesta origem' }); }
    const head = { rac: '<th>Pedido</th><th>Contrato</th><th>Cliente</th><th>Placa</th><th>Período</th><th class="ds-num">Abatido</th><th class="ds-num">A faturar</th>',
      multa: '<th>AIT</th><th>Placa</th><th>Cliente</th><th>Infração</th><th class="ds-num">Valor</th><th class="ds-num">Desconto</th><th class="ds-num">Taxa adm.</th><th class="ds-num">A receber</th><th>Venc.</th><th></th>',
      os: '<th>OS</th><th>Placa</th><th>Cliente</th><th>Contrato</th><th class="ds-num">Reembolso + taxa</th>',
      cobranca: '<th>Cobrança</th><th>Cliente</th><th>Placa</th><th>Contrato</th><th class="ds-num">Valor</th><th></th>' }[S.origem];
    const row = (x) => {
      const blk = x.bloqueios?.length ? `<br><small class="error">${esc(x.bloqueios.join(' '))}</small>` : '';
      const av = x.avisos?.length ? `<br><small class="muted">${esc(x.avisos.join(' '))}</small>` : '';
      const ck = `<td><input type="checkbox" data-fc-sel="${x.id}"${x.bloqueios?.length ? ' disabled' : ''}${S.sel.has(x.id) ? ' checked' : ''} aria-label="Selecionar"></td>`;
      if (S.origem === 'rac') return `<tr>${ck}<td>${esc(x.ref)}${blk}${av}</td><td>${esc(x.contrato || '—')}</td><td>${esc(x.cliente || '')}</td><td>${esc(x.placa || '—')}</td><td><small>${day(x.inicio)} → ${day(x.fim)}</small></td><td class="ds-num">${money(x.deducoes_cents)}</td><td class="ds-num"><b>${money(x.total_cents)}</b> <button type="button" class="btn small" data-fc-comp="${x.id}">ver</button></td></tr>`;
      if (S.origem === 'multa') return `<tr>${ck}<td>${esc(x.ref)}${blk}</td><td>${esc(x.placa)}</td><td>${esc(x.cliente || '—')}</td><td>${day(x.data)}</td><td class="ds-num">${money(x.valor_infracao_cents)}</td><td class="ds-num">${money(x.desconto_cents)}</td><td class="ds-num">${money(x.taxa_adm_cents)}</td><td class="ds-num"><b>${money(x.total_cents)}</b></td><td>${day(x.vencimento)}</td><td><button type="button" class="btn small fc-emit" data-fc-fine="${x.id}">💲 Financeiro</button></td></tr>`;
      if (S.origem === 'os') return `<tr>${ck}<td>${esc(x.ref)}${blk}</td><td>${esc(x.placa)}</td><td>${esc(x.cliente || '—')}</td><td>${esc(x.contrato || '—')}</td><td class="ds-num"><b>${money(x.total_cents)}</b></td></tr>`;
      return `<tr>${ck}<td>${esc(x.ref)}${blk}</td><td>${esc(x.cliente)}</td><td>${esc(x.placa || '—')}</td><td>${esc(x.contrato || '—')}</td><td class="ds-num"><b>${money(x.total_cents)}</b></td><td><button type="button" class="btn small fc-emit" data-fc-chcancel="${x.id}">✖</button></td></tr>`;
    };
    t.innerHTML = `<tr><th><input type="checkbox" id="fcSelAll" aria-label="Selecionar todos"></th>${head}</tr>${r.list.map(row).join('')}`;
    t.onchange = (e) => {
      if (e.target.id === 'fcSelAll') { $$('#fcAFatTable [data-fc-sel]:not(:disabled)').forEach((c) => { c.checked = e.target.checked; S.sel[c.checked ? 'add' : 'delete'](Number(c.dataset.fcSel)); }); return; }
      const c = e.target.closest('[data-fc-sel]'); if (c) S.sel[c.checked ? 'add' : 'delete'](Number(c.dataset.fcSel));
    };
    t.onclick = async (e) => {
      const comp = e.target.closest('[data-fc-comp]'); const fine = e.target.closest('[data-fc-fine]'); const cc = e.target.closest('[data-fc-chcancel]');
      try {
        if (comp) showComposition(await api(`${API}/composicao/rac/${comp.dataset.fcComp}`));
        if (fine) fineForm(await api(`${API}/multas/${fine.dataset.fcFine}/faturamento`));
        if (cc) {
          const reason = await dsPrompt({ titulo: 'Cancelar a cobrança avulsa', rotulo: 'Motivo', confirmar: 'Cancelar', perigo: true }); if (!reason) return;
          await api(`${API}/cobrancas-avulsas/${cc.dataset.fcChcancel}/cancelar`, { method: 'POST', body: { reason } }); dsToast('Cobrança cancelada'); loadAFat();
        }
      } catch (err) { fail(err); }
    };
  }
  function showComposition(p) {
    const line = (i) => `<tr><td>${esc(S.meta.categories[i.category] || i.category)}</td><td>${esc(i.description)}</td><td class="ds-num">${i.kind === 'cobranca' ? '' : '− '}${money(i.total_cents)}</td></tr>`;
    $('#fcAFatBox').innerHTML = `<div class="ds-card fin-card fc-card"><h4>Composição — pedido ${esc(p.reservation.code)}</h4>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Categoria</th><th>Descrição</th><th class="ds-num">Valor</th></tr>${p.items.map(line).join('')}
      <tr><td colspan="2"><b>A faturar</b></td><td class="ds-num"><b>${money(p.total_cents)}</b></td></tr></table></div>
      ${p.substitutions.length ? `<p class="muted small-note">Substitui no Financeiro: ${p.substitutions.map((s) => `nº ${s.fin_entry_id} (${money(s.amount_cents)})`).join(', ')}.</p>` : ''}
      ${p.blocking.length ? `<p class="error">${esc(p.blocking.join(' '))}</p>` : ''}${p.warnings.length ? `<p class="muted">${esc(p.warnings.join(' '))}</p>` : ''}</div>`;
  }
  function emissionFields() {
    const m = S.meta;
    return `<label>Data de emissão <input type="date" name="issue_date"></label>
      <label>Vencimento base <input type="date" name="due_date"></label>
      <label>Forma de pagamento <select name="forma_pagamento">${opts(m.methods, '', '— do cliente —')}</select></label>
      <label>Parcelas <input name="parcelas" type="number" min="1" max="60" placeholder="do cliente / 1"></label>
      <label>Intervalo entre parcelas (dias) <input name="intervalo_dias" type="number" min="1" max="365"></label>
      <label>Vencimento no fim de semana/feriado <select name="regra_fim_semana">${opts(m.weekend_rules, '', '— padrão da empresa —')}</select></label>
      <label>Tipo de documento <select name="doc_type">${opts(m.doc_types, '', '— padrão da origem —')}</select></label>
      <label>Tipo de fatura <input name="tipo_fatura" maxlength="60" placeholder="ex.: Locação, Diversos, Multa"></label>
      <label>Nº contrato master <input name="contract_master_number" maxlength="40"></label>
      <label class="ds-full">Observações (impressas) <textarea name="notes" rows="2" maxlength="2000"></textarea></label>`;
  }
  const formBody = (f) => { const fd = new FormData(f); const b = {}; for (const [k, v] of fd.entries()) if (String(v).trim() !== '') b[k] = v; return b; };
  function billForm() {
    if (!S.sel.size) return dsToast('Selecione ao menos um registro', 'warn');
    const box = $('#fcAFatBox');
    box.innerHTML = `<form class="ds-card fin-card fc-card" id="fcBillForm"><h4>Confirmar faturamento (${S.sel.size} selecionado(s))</h4><div class="ds-form">
      ${emissionFields()}
      <label><span><input type="checkbox" name="agrupar"> Agrupar por cliente (uma fatura por cliente)</span></label>
      <label><span><input type="checkbox" name="emitir"> Emitir agora (sem isso, ficam rascunhos para conferir)</span></label></div>
      <p class="muted small-note">Cliente que exige medição fica em rascunho até a medição ser aprovada. Boleto e Pix dependem da integração de pagamento (Asaas); a NFS-e depende do certificado digital e do acesso à prefeitura.</p>
      <div class="ds-form-actions"><button class="btn primary">Confirmar</button> <button type="button" class="btn" id="fcBillCancel">Voltar</button></div></form>`;
    $('#fcBillCancel').onclick = () => { box.innerHTML = ''; };
    $('#fcBillForm').onsubmit = async (e) => {
      e.preventDefault();
      const b = formBody(e.target); b.origem = S.origem; b.ids = [...S.sel]; b.agrupar = !!b.agrupar; b.emitir = !!b.emitir;
      try {
        const r = await dsBusy(e.submitter, api(`${API}/lote`, { method: 'POST', body: b }));
        dsToast(`${r.drafts.length} rascunho(s), ${r.emitted.length} emitida(s)${r.errors.length ? `, ${r.errors.length} com aviso` : ''}`, r.errors.length ? 'warn' : 'ok');
        box.innerHTML = r.errors.length ? `<div class="ds-card fin-card"><h4>Avisos</h4><ul>${r.errors.map((x) => `<li>${esc(x.error)}</li>`).join('')}</ul></div>` : '';
        S.sel.clear(); loadAFat();
      } catch (err) { fail(err); }
    };
  }
  function chargeForm() {
    const box = $('#fcAFatBox');
    box.innerHTML = `<form class="ds-card fin-card fc-card" id="fcChForm"><h4>➕ Cobrança avulsa</h4><div class="ds-form">
      <label>Tipo <select name="kind" required>${opts(S.meta.charge_kinds, 'avaria')}</select></label>
      <label>Quem paga <select name="payer"><option value="cliente">Cliente</option><option value="terceiro">Terceiro</option></select></label>
      <label>CPF/CNPJ <input name="customer_doc" required inputmode="numeric" maxlength="20"></label>
      <label>Nome <input name="customer_name" maxlength="160"></label>
      <label>Valor (R$) <input name="amount" inputmode="decimal" placeholder="franquia: em branco = a do sinistro"></label>
      <label>Nº do sinistro (id) <input name="claim_id" inputmode="numeric" maxlength="10"></label>
      <label>Placa <input name="plate" maxlength="8"></label>
      <label>Nº do contrato <input name="contract_number" maxlength="40"></label>
      <label class="ds-full">Descrição <input name="description" maxlength="300"></label></div>
      <p class="muted small-note">Avaria, combustível e diversos são repasse de custo: levam a taxa administrativa (padrão 20%, decidido pelo dono). Franquia e sinistro seguem o valor do contrato/apólice.</p>
      <div class="ds-form-actions"><button class="btn primary">Salvar</button> <button type="button" class="btn" id="fcChBack">Voltar</button></div></form>`;
    $('#fcChBack').onclick = () => { box.innerHTML = ''; };
    $('#fcChForm').onsubmit = async (e) => { e.preventDefault(); try { await api(`${API}/cobrancas-avulsas`, { method: 'POST', body: formBody(e.target) }); dsToast('Cobrança registrada'); box.innerHTML = ''; loadAFat(); } catch (err) { fail(err); } };
  }
  function fineForm(p) {
    const fb = p.billing || {};
    const box = $('#fcAFatBox');
    box.innerHTML = `<form class="ds-card fin-card fc-card" id="fcFineForm"><h4>💲 Financeiro da multa ${esc(p.fine.ait || `#${p.fine.id}`)} — ${esc(p.fine.plate)}</h4>
      <div class="ds-form">
        <label><span><input type="checkbox" name="paid_by_customer"${fb.paid_by_customer ? ' checked' : ''}> Pagamento realizado pelo cliente</span></label>
        <label>Data do pagamento pelo cliente <input type="date" name="customer_paid_at" value="${esc(fb.customer_paid_at || '')}"></label>
        <label>Valor da infração (R$) <input name="infraction" inputmode="decimal" value="${reais(fb.infraction_cents ?? p.infraction_cents)}"></label>
        <label>% desconto no pagamento ao órgão <input name="payment_discount_percent" inputmode="decimal" value="${pct(fb.payment_discount_bp)}"></label>
        <label>Valor cobrado pelo órgão (R$) <input name="payment_charged" inputmode="decimal" value="${reais(fb.payment_charged_cents)}"></label>
        <label>Vencimento do pagamento <input type="date" name="payment_due" value="${esc(fb.payment_due || p.fine.payment_due || '')}"></label>
        <label>Código de barras <input name="barcode" inputmode="numeric" maxlength="60" value="${esc(fb.barcode || '')}"></label>
        <label><span><input type="checkbox" name="sne_available"${fb.sne_available ? ' checked' : ''}> Boleto disponível no SNE</span></label>
        <label>CNPJ do órgão autuador <input name="organ_doc" inputmode="numeric" maxlength="18" value="${esc(fb.organ_doc || '')}"></label>
        <label>Desconto ao cliente (R$) <input name="receive_discount" inputmode="decimal" value="${reais(fb.receive_discount_cents)}" placeholder="em branco = parâmetro"></label>
        <label>Vencimento do recebimento <input type="date" name="receive_due" value="${esc(fb.receive_due || '')}"></label>
        <label>Modo da taxa administrativa <select name="admin_fee_mode">${opts(S.meta.fee_modes, fb.admin_fee_mode || '', '— do cliente/empresa —')}</select></label>
        <label>Taxa (%) <input name="admin_fee_percent" inputmode="decimal" value="${pct(fb.admin_fee_bp)}"></label>
        <label>Taxa (R$) <input name="admin_fee_value" inputmode="decimal" value="${reais(fb.admin_fee_cents)}"></label>
        <label class="ds-full">Observações <textarea name="notes" rows="2" maxlength="1000">${esc(fb.notes || '')}</textarea></label>
        <div><small class="muted">A receber do cliente</small><br><b>${money(p.total_cents)}</b> <small class="muted">(infração ${money(p.infraction_cents)} − desconto ${money(p.discount_cents)} + taxa ${money(p.admin_fee_cents)})</small></div>
      </div>
      <div class="ds-form-actions"><button class="btn primary">Salvar</button> <button type="button" class="btn" id="fcFinePay">📄 Gerar conta a pagar ao órgão (rascunho)</button> <button type="button" class="btn" id="fcFineBack">Voltar</button></div></form>`;
    $('#fcFineBack').onclick = () => { box.innerHTML = ''; };
    $('#fcFinePay').onclick = async () => { try { await api(`${API}/multas/${p.fine.id}/conta-pagar`, { method: 'POST', body: {} }); dsToast('Conta a pagar em rascunho (confira em Rascunhos)'); } catch (err) { fail(err); } };
    $('#fcFineForm').onsubmit = async (e) => {
      e.preventDefault();
      const b = formBody(e.target); b.paid_by_customer = !!b.paid_by_customer; b.sne_available = !!b.sne_available;
      try { fineForm(await api(`${API}/multas/${p.fine.id}/faturamento`, { method: 'PUT', body: b })); dsToast('Multa atualizada'); loadAFat(); } catch (err) { fail(err); }
    };
  }
  async function prepOsList() {
    const r = await api(`${API}/os-a-preparar`);
    const box = $('#fcAFatBox');
    box.innerHTML = `<div class="ds-card fin-card fc-card"><h4>🔧 OS concluídas para preparar o reembolso</h4>${window.avisoTetoHtml?.(r, 'ordens de serviço', 'Aparecem as concluídas mais recentemente. Prepare as que aparecem para as demais entrarem na lista.') || ''}${r.list.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>OS</th><th>Placa</th><th>Concluída</th><th class="ds-num">Total</th><th>Cliente</th><th></th></tr>
      ${r.list.map((o) => `<tr><td>OS-${String(o.number).padStart(5, '0')}</td><td>${esc(o.plate)}</td><td>${day(o.finished_date)}</td><td class="ds-num">${money(o.total_cents)}</td><td>${esc(o.customer_name || '—')}</td><td><button type="button" class="btn small" data-fc-os="${o.id}">Preparar</button></td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma OS concluída pendente.</p>'}</div>`;
    box.onclick = async (e) => { const b = e.target.closest('[data-fc-os]'); if (b) { box.onclick = null; try { osForm(await api(`${API}/os/${b.dataset.fcOs}/faturamento`)); } catch (err) { fail(err); } } };
  }
  function osForm(s) {
    const box = $('#fcAFatBox'); const b = s.billing || {};
    box.innerHTML = `<form class="ds-card fin-card fc-card" id="fcOsForm"><h4>OS-${String(s.os.number).padStart(5, '0')} — ${esc(s.os.plate)} · ${esc(s.os.status)}</h4><div class="ds-form">
      <label>CPF/CNPJ do cliente <input name="customer_doc" inputmode="numeric" maxlength="20" value="${esc(b.customer_doc || '')}"></label>
      <label>Nome <input name="customer_name" maxlength="160" value="${esc(b.customer_name || '')}"></label>
      <label>Nº do contrato <input name="contract_number" maxlength="40" value="${esc(b.contract_number || '')}"></label>
      <label>Aprovação do cliente <select name="client_approval">${opts(s.client_approvals, b.client_approval || 'em_analise')}</select></label>
      <label>Responsável (cliente) <input name="approval_responsible" maxlength="120" value="${esc(b.approval_responsible || '')}"></label></div>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Reembolsável</th><th>Item</th><th class="ds-num">Total</th><th>Valor do reembolso (R$)</th></tr>
      ${s.items.map((i) => `<tr><td><input type="checkbox" data-it="${i.id}"${i.reimbursable ? ' checked' : ''} aria-label="Reembolsável"></td><td>${esc(i.description)} <small class="muted">${esc(i.kind)}</small></td><td class="ds-num">${money(i.total_cents)}</td><td><input data-itv="${i.id}" inputmode="decimal" value="${reais(i.reimb_cents ?? i.total_cents)}"></td></tr>`).join('')}</table></div>
      <p class="muted small-note">O reembolso leva a taxa administrativa dos repasses (padrão 20%, decidido pelo dono). Cliente com "requer aprovação prévia de OS" só libera com a aprovação registrada.</p>
      <div class="ds-form-actions"><button class="btn primary">Salvar</button> <button type="button" class="btn" id="fcOsRelease"${s.os.status === 'concluida' ? '' : ' disabled'}>✅ Liberar para faturamento</button> <button type="button" class="btn" id="fcOsBack">Voltar</button></div></form>`;
    const save = async () => {
      const body = formBody($('#fcOsForm'));
      body.items = s.items.map((i) => ({ item_id: i.id, reimbursable: $(`[data-it="${i.id}"]`).checked ? 1 : 0, reimb: $(`[data-itv="${i.id}"]`).value }));
      return api(`${API}/os/${s.os.id}/faturamento`, { method: 'PUT', body });
    };
    $('#fcOsBack').onclick = () => { box.innerHTML = ''; };
    $('#fcOsForm').onsubmit = async (e) => { e.preventDefault(); try { osForm(await save()); dsToast('OS atualizada'); } catch (err) { fail(err); } };
    $('#fcOsRelease').onclick = async () => {
      if (!(await dsConfirm({ titulo: 'Liberar para faturamento', texto: 'Os itens reembolsáveis vão para "A faturar".', confirmar: 'Liberar' }))) return;
      try { await save(); await api(`${API}/os/${s.os.id}/liberar`, { method: 'POST', body: {} }); dsToast('OS liberada para faturamento'); box.innerHTML = ''; loadAFat(); } catch (err) { fail(err); }
    };
  }

  // ---------- Rascunhos ----------
  async function loadDrafts() {
    const m = await meta();
    $$('#ftDlg .fc-emit').forEach((b) => b.classList.toggle('hidden', !m.can_emit));
    $('#fcDraftDetail').innerHTML = '';
    const r = await api(`${API}/rascunhos?status=${$('#fcDraftSt').value}`);
    const t = $('#fcDraftTable');
    window.avisoTeto?.(t, r, 'rascunhos', 'Aparecem os mais recentes. Para ver os demais, escolha a situação.'); // 221 (P-219a)
    if (!r.list.length) { t.innerHTML = ''; dsEmpty(t, { icone: '📝', titulo: 'Nenhum rascunho nesta situação' }); } else {
      t.innerHTML = `<tr><th>#</th><th>Origem</th><th>Documento</th><th>Cliente</th><th>Medição</th><th class="ds-num">Total</th><th>Fatura</th></tr>${r.list.map((d) => `<tr data-fc-draft="${d.id}" class="clickable"><td>${d.id}</td><td>${esc(d.origin_label)}</td><td>${esc(d.doc_type_label)}</td><td>${esc(d.customer_name)}</td><td>${d.measurement_number ? `nº ${d.measurement_number} · ${esc(d.measurement_status || '—')}` : d.requires_measurement ? '<span class="ds-badge warn">exigida</span>' : '—'}</td><td class="ds-num">${money(d.total_cents)}</td><td>${d.invoice ? `nº ${d.invoice.number}` : '—'}</td></tr>`).join('')}`;
      t.onclick = async (e) => { const tr = e.target.closest('[data-fc-draft]'); if (tr) { try { draftDetail(await api(`${API}/rascunhos/${tr.dataset.fcDraft}`)); } catch (err) { fail(err); } } };
    }
    const p = await api(`${API}/contas-pagar-multas?status=rascunho`);
    const pt = $('#fcPayTable');
    window.avisoTeto?.(pt, p, 'contas a pagar de multa em rascunho', 'Aparecem as mais recentes. Confirme ou descarte as que aparecem para as demais entrarem na lista.'); // 221 (P-219a)
    pt.innerHTML = p.list.length ? `<tr><th>AIT</th><th>Placa</th><th>Órgão</th><th class="ds-num">Valor</th><th>Venc.</th><th></th></tr>${p.list.map((x) => `<tr><td>${esc(x.ait || '—')}</td><td>${esc(x.plate)}</td><td>${esc(x.organ_name || '—')}${x.organ_doc ? `<br><small>${esc(x.organ_doc)}</small>` : ''}</td><td class="ds-num">${money(x.amount_cents)}</td><td>${day(x.due_date)}</td><td>${m.can_fin ? `<button type="button" class="btn small" data-fc-payok="${x.id}">Confirmar no Financeiro</button>` : ''} ${m.can_emit ? `<button type="button" class="btn small" data-fc-paydel="${x.id}">Descartar</button>` : ''}</td></tr>`).join('')}` : '<tr><td class="muted">Nenhuma conta a pagar de multa em rascunho.</td></tr>';
    pt.onclick = async (e) => {
      const ok = e.target.closest('[data-fc-payok]'); const del = e.target.closest('[data-fc-paydel]');
      try {
        if (ok) { const organ_doc = await dsPrompt({ titulo: 'Confirmar conta a pagar', texto: 'Lança a conta a pagar ao órgão no Financeiro.', rotulo: 'CNPJ do órgão autuador', confirmar: 'Lançar' }); if (!organ_doc) return; await api(`${API}/contas-pagar-multas/${ok.dataset.fcPayok}/confirmar`, { method: 'POST', body: { organ_doc } }); dsToast('Conta a pagar lançada'); loadDrafts(); }
        if (del) { const reason = await dsPrompt({ titulo: 'Descartar', rotulo: 'Motivo', confirmar: 'Descartar', perigo: true }); if (!reason) return; await api(`${API}/contas-pagar-multas/${del.dataset.fcPaydel}/descartar`, { method: 'POST', body: { reason } }); loadDrafts(); }
      } catch (err) { fail(err); }
    };
    await loadSemConta();
  }
  // 214 (P-211a): multas já cobradas do cliente sem a conta a pagar ao órgão — gera o RASCUNHO; a confirmação é no quadro acima
  async function loadSemConta() {
    const box = $('#fcSemConta'); if (!box) return;
    let r; try { r = await api(`${API}/multas-sem-conta-pagar`); } catch { box.innerHTML = ''; return; }
    const faltam = r.list.filter((x) => !x.rascunho_id);
    if (!faltam.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<h4>Multas já cobradas do cliente sem conta a pagar ao órgão (${faltam.length})</h4>${window.avisoTetoHtml?.(r, 'multas', 'Aparecem as de infração mais recente. Gere a conta das que aparecem para as demais entrarem na lista.') || ''}
      <p class="ds-hint">O repasse já foi cobrado do cliente, mas a conta a pagar ao órgão não foi gerada. Clique em <b>Gerar rascunho</b>: a conta aparece no quadro acima, e só entra no Financeiro quando uma pessoa clica em <b>Confirmar no Financeiro</b> e informa o CNPJ do órgão.</p>
      <div class="table-wrap"><table class="ds-table fc-table" id="fcSemContaTable"><tr><th>AIT</th><th>Placa</th><th>Órgão</th><th>Cliente</th><th>Data</th><th class="ds-num">Valor da multa</th><th></th></tr>${faltam.map((x) => `<tr><td>${esc(x.ait || '—')}</td><td>${esc(x.plate)}</td><td>${esc(x.organ || '—')}</td><td>${esc(x.customer_name || '—')}</td><td>${day(x.infraction_date)}</td><td class="ds-num">${money(x.amount_cents)}</td><td>${r.can_draft ? `<button type="button" class="btn small" data-fc-semconta="${x.id}">📄 Gerar rascunho</button>` : '<small class="muted">peça a quem prepara faturas</small>'}</td></tr>`).join('')}</table></div>`;
    $('#fcSemContaTable').onclick = async (e) => {
      const b = e.target.closest('[data-fc-semconta]'); if (!b) return;
      b.disabled = true;
      try { await api(`${API}/multas/${b.dataset.fcSemconta}/conta-pagar`, { method: 'POST', body: {} }); dsToast('Rascunho criado. Confira o valor e clique em "Confirmar no Financeiro" no quadro acima.'); loadDrafts(); } catch (err) { b.disabled = false; fail(err); }
    };
  }
  function draftDetail(d) {
    S.draft = d; const m = S.meta; const open = d.status === 'rascunho' && m.can_emit;
    const items = d.items.filter((i) => i.kind !== 'substitui');
    const subs = d.items.filter((i) => i.kind === 'substitui');
    $('#fcDraftDetail').innerHTML = `<div class="ds-card fin-card fc-card"><h4>Rascunho #${d.id} — ${esc(d.doc_type_label)} · ${esc(d.status_label)}</h4>
      <p><b>${esc(d.customer_name)}</b> · ${esc(d.customer_doc)} · ${esc(d.meio_label)}${d.contract_master_number ? ` · contrato master ${esc(d.contract_master_number)}` : ''}${d.plate ? ` · ${esc(d.plate)}` : ''}</p>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Categoria</th><th>Descrição</th><th class="ds-num">Valor</th><th></th></tr>
      ${items.map((i) => `<tr><td>${esc(i.category_label)}</td><td>${esc(i.description)}${i.reason ? `<br><small class="muted">${esc(i.discount_origin || '')}: ${esc(i.reason)}</small>` : ''}</td><td class="ds-num">${i.kind === 'cobranca' ? '' : '− '}${money(i.total_cents)}</td><td>${open && i.kind === 'desconto' && !['fechamento', 'troca_categoria', 'parametro'].includes(i.discount_origin) ? `<button type="button" class="btn small" data-fc-rmitem="${i.id}">✕</button>` : ''}</td></tr>`).join('')}
      <tr><td colspan="2"><b>Total</b></td><td class="ds-num"><b>${money(d.total_cents)}</b></td><td></td></tr></table></div>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Detalhamento</th><th class="ds-num">Cobrado</th><th class="ds-num">Descontos/abatimentos</th></tr>${d.summary.map((c) => `<tr><td>${esc(c.label)}</td><td class="ds-num">${money(c.charges_cents)}</td><td class="ds-num">${money(c.discounts_cents)}</td></tr>`).join('')}</table></div>
      ${subs.length ? `<p class="muted small-note">${subs.map((s) => esc(s.description)).join('<br>')}</p>` : ''}
      ${d.measurement_number ? `<p>Medição nº <b>${d.measurement_number}</b> — ${esc(d.measurement_status || '')}${d.measurement_reason ? ` (${esc(d.measurement_reason)})` : ''} · <a href="${API}/rascunhos/${d.id}/medicao/imprimir" target="_blank" rel="noopener">🖨️ imprimir</a></p>` : ''}
      ${open ? `<div class="ds-form-actions">
        <button type="button" class="btn primary" data-fc-act="emitir">🧾 Emitir</button>
        <button type="button" class="btn" data-fc-act="desconto">🏷️ Conceder desconto</button>
        <button type="button" class="btn" data-fc-act="medicao">📋 Gerar medição</button>
        ${d.measurement_status === 'gerada' ? '<button type="button" class="btn" data-fc-act="aprovar">✅ Cliente aprovou</button><button type="button" class="btn" data-fc-act="reprovar">❌ Cliente reprovou</button>' : ''}
        <button type="button" class="btn danger" data-fc-act="descartar">Descartar</button></div>` : ''}
      <div id="fcDraftForm"></div></div>`;
    window.fc174Draft?.(d, $('#fcDraftDetail'), draftDetail); // 174: alterar a empresa emissora do rascunho (public/frente174.js)
    $('#fcDraftDetail').onclick = async (e) => {
      const rm = e.target.closest('[data-fc-rmitem]'); const a = e.target.closest('[data-fc-act]')?.dataset.fcAct;
      try {
        if (rm) return draftDetail(await api(`${API}/rascunhos/${d.id}/itens/${rm.dataset.fcRmitem}/remover`, { method: 'POST', body: {} }));
        if (a === 'emitir') {
          if (!(await dsConfirm({ titulo: `Emitir ${d.doc_type_label.toLowerCase()}`, texto: `Total ${money(d.total_cents)}. O número é dado agora, na sequência do CNPJ.`, confirmar: 'Emitir' }))) return;
          const x = await api(`${API}/rascunhos/${d.id}/emitir`, { method: 'POST', body: {} }); dsToast(`${x.doc_type_label} nº ${x.number} emitida`); loadDrafts();
        }
        if (a === 'medicao') draftDetail(await api(`${API}/rascunhos/${d.id}/medicao`, { method: 'POST', body: {} }));
        if (a === 'aprovar') draftDetail(await api(`${API}/rascunhos/${d.id}/medicao/aprovar`, { method: 'POST', body: {} }));
        if (a === 'reprovar') { const reason = await dsPrompt({ titulo: 'Medição reprovada', rotulo: 'Motivo informado pelo cliente', confirmar: 'Registrar' }); if (reason) draftDetail(await api(`${API}/rascunhos/${d.id}/medicao/reprovar`, { method: 'POST', body: { reason } })); }
        if (a === 'descartar') { const reason = await dsPrompt({ titulo: 'Descartar o rascunho', texto: 'As origens voltam para "A faturar".', rotulo: 'Motivo', confirmar: 'Descartar', perigo: true }); if (reason) { await api(`${API}/rascunhos/${d.id}/descartar`, { method: 'POST', body: { reason } }); dsToast('Rascunho descartado'); loadDrafts(); } }
        if (a === 'desconto') discountForm(d);
      } catch (err) { fail(err); }
    };
  }
  function discountForm(d) {
    const cats = Object.fromEntries(S.meta.discount_categories.map((c) => [c, S.meta.categories[c]]));
    const box = $('#fcDraftForm');
    box.innerHTML = `<form id="fcDiscForm" class="ds-form"><label>Categoria <select name="category">${opts(cats, 'locacao')}</select></label>
      <label>Valor (R$) <input name="amount" inputmode="decimal"></label><label>ou percentual (%) <input name="percent" inputmode="decimal"></label>
      <label>Origem do desconto <input name="origin" maxlength="60" placeholder="ex.: comercial, fidelidade"></label>
      <label class="ds-full">Motivo <input name="reason" required maxlength="300"></label>
      <p class="muted small-note ds-full">Até ${pct(S.meta.company.discount_max_bp)}% quem emite concede; acima disso só a alçada superior (administrador) — decidido pelo dono em 21/12/2026.</p>
      <div class="ds-form-actions"><button class="btn primary">Conceder</button></div></form>`;
    $('#fcDiscForm').onsubmit = async (e) => { e.preventDefault(); try { draftDetail(await api(`${API}/rascunhos/${d.id}/desconto`, { method: 'POST', body: formBody(e.target) })); dsToast('Desconto concedido'); } catch (err) { fail(err); } };
  }
  function manualDraftForm() {
    const box = $('#fcDraftDetail');
    box.innerHTML = `<form class="ds-card fin-card fc-card" id="fcManForm"><h4>➕ Rascunho manual</h4><div class="ds-form">
      <label>CPF/CNPJ do cliente <input name="customer_doc" required inputmode="numeric" maxlength="20"></label>
      <label>Nome <input name="customer_name" maxlength="160"></label>
      <label>Categoria <select name="category">${opts(S.meta.categories, 'diversos')}</select></label>
      <label>Descrição <input name="description" required maxlength="300"></label>
      <label>Quantidade <input name="qty" inputmode="decimal" value="1"></label>
      <label>Valor unitário (R$) <input name="unit" required inputmode="decimal"></label>
      <label>Meio <select name="meio"><option value="normal">Normal</option><option value="antecipada">Antecipada (adiantamento/caução)</option><option value="medicao">Por medição</option></select></label>
      ${emissionFields()}</div>
      <div class="ds-form-actions"><button class="btn primary">Criar rascunho</button></div></form>`;
    $('#fcManForm').onsubmit = async (e) => {
      e.preventDefault();
      const b = formBody(e.target);
      b.items = [{ kind: 'cobranca', category: b.category, description: b.description, qty: b.qty, unit: b.unit }];
      for (const k of ['category', 'description', 'qty', 'unit']) delete b[k];
      try { draftDetail(await api(`${API}/rascunhos`, { method: 'POST', body: b })); dsToast('Rascunho criado'); } catch (err) { fail(err); }
    };
  }

  // ---------- Parâmetros ----------
  async function loadParams() {
    S.meta = null; const m = await meta(); const c = m.company; const can = m.can_params;
    const [cl, hol, del] = await Promise.all([api(`${API}/parametros/clientes`), api(`${API}/feriados`), api(`${API}/inadimplentes`)]);
    const dis = can ? '' : ' disabled';
    $('#ftParam').innerHTML = `
      <form class="ds-card fin-card fc-card" id="fcCoForm"><h4>Parâmetros da empresa</h4>
      <p class="muted small-note">Decidido pelo dono em 21/12/2026: taxa administrativa padrão <b>20%</b> (multas, encerramento e repasses de custo), editável aqui e por cliente; desconto acima de <b>10%</b> exige a alçada superior; cliente inadimplente fica bloqueado para nova locação/faturamento antecipado e só o administrador desbloqueia.</p>
      <fieldset class="ds-form"${dis}>
        <label>Vencimento no fim de semana/feriado <select name="default_weekend_rule">${opts(m.weekend_rules, c.default_weekend_rule)}</select></label>
        <label><span><input type="checkbox" name="use_company_holidays"${c.use_company_holidays ? ' checked' : ''}> Considerar os feriados da empresa (Horas úteis)</span></label>
        <label>Multa — modo da taxa adm. <select name="fine_admin_fee_mode">${opts(m.fee_modes, c.fine_admin_fee_mode)}</select></label>
        <label>Multa — taxa (%) <input name="fine_admin_fee_percent" inputmode="decimal" value="${pct(c.fine_admin_fee_bp)}"></label>
        <label>Multa — taxa (R$) <input name="fine_admin_fee_value" inputmode="decimal" value="${reais(c.fine_admin_fee_cents)}"></label>
        <label>Repasses — modo da taxa adm. <select name="pass_admin_fee_mode">${opts(m.fee_modes, c.pass_admin_fee_mode)}</select></label>
        <label>Repasses — taxa (%) <input name="pass_admin_fee_percent" inputmode="decimal" value="${pct(c.pass_admin_fee_bp)}"></label>
        <label>Desconto máximo sem alçada superior (%) <input name="discount_max_percent" inputmode="decimal" value="${pct(c.discount_max_bp)}"></label>
        <label>Dias de atraso para inadimplência <input name="delinquency_days" type="number" min="0" max="365" value="${c.delinquency_days}"></label>
        <label>Multa — desconto ao cliente <select name="fine_receive_discount_mode"><option value="nenhum"${c.fine_receive_discount_mode === 'nenhum' ? ' selected' : ''}>Nenhum</option><option value="percentual"${c.fine_receive_discount_mode === 'percentual' ? ' selected' : ''}>Percentual</option></select></label>
        <label>Multa — desconto ao cliente (%) <input name="fine_receive_discount_percent" inputmode="decimal" value="${pct(c.fine_receive_discount_bp)}"></label>
        <label>Multa — % desconto no pagamento ao órgão <input name="fine_payment_discount_percent" inputmode="decimal" value="${pct(c.fine_payment_discount_bp)}"></label>
        <label><span><input type="checkbox" name="fine_generate_payable"${c.fine_generate_payable ? ' checked' : ''}> Multa: gerar conta a pagar ao órgão (rascunho)</span></label>
        <label>Multa — natureza do gasto <input name="fine_expense_category" maxlength="80" value="${esc(c.fine_expense_category || '')}"></label>
        <label>Multa — natureza da receita <input name="fine_revenue_category" maxlength="80" value="${esc(c.fine_revenue_category || '')}"></label>
        <label>Multa — tipo de documento do pagamento <input name="fine_payable_doc_type" maxlength="80" value="${esc(c.fine_payable_doc_type || '')}"></label>
        <label>Multa — categoria do órgão autuador <input name="fine_organ_category" maxlength="80" value="${esc(c.fine_organ_category || '')}"></label>
        <label>Dias para identificar o condutor <input name="fine_driver_id_days" type="number" min="1" max="90" value="${c.fine_driver_id_days ?? ''}"></label>
        <label>Documento da multa <select name="fine_doc_type">${opts(m.doc_types, c.fine_doc_type)}</select></label>
        <label>OS — natureza da receita <input name="os_revenue_category" maxlength="80" value="${esc(c.os_revenue_category || '')}"></label>
        <label>Documento da OS <select name="os_doc_type">${opts(m.doc_types, c.os_doc_type)}</select></label>
        <label>OS — tipo doc. ordem de compra <input name="os_purchase_doc_type" maxlength="80" value="${esc(c.os_purchase_doc_type || '')}"></label>
        <label>Documento de sinistro/avaria/diversos <select name="charge_doc_type">${opts(m.doc_types, c.charge_doc_type)}</select></label>
      </fieldset>${can ? '<div class="ds-form-actions"><button class="btn primary">Salvar parâmetros</button></div>' : '<p class="muted">Só quem tem "faturamento.parametros" altera.</p>'}</form>
      <div class="ds-card fin-card fc-card"><h4>Feriados do vencimento</h4><p class="muted small-note">Mesmo calendário de Ajustes › Horas úteis (feriados nacionais fixos entram sozinhos).</p>
        <ul>${hol.list.map((h) => `<li>${day(h.date)} — ${esc(h.name)} ${can ? `<button type="button" class="btn small" data-fc-holdel="${h.id}">arquivar</button>` : ''}</li>`).join('') || '<li class="muted">Nenhum feriado local cadastrado.</li>'}</ul>
        ${can ? '<form id="fcHolForm" class="ds-form"><label>Data <input type="date" name="date" required></label><label>Nome <input name="name" required maxlength="120"></label><div class="ds-form-actions"><button class="btn">➕ Adicionar</button></div></form>' : ''}</div>
      <div class="ds-card fin-card fc-card"><h4>Parâmetros por cliente</h4>
        ${window.avisoTetoHtml?.(cl, 'clientes com parâmetro próprio', 'Vêm por ordem de nome.') || ''}
        <div class="ds-table-wrap"><table class="ds-table"><tr><th>Cliente</th><th>Pagamento</th><th>Venc.</th><th>Taxa adm.</th><th>Medição</th><th></th></tr>
        ${cl.list.map((p) => `<tr><td>${esc(p.name || '')}<br><small>${esc(p.doc)}</small></td><td>${esc(m.methods[p.payment_method] || '—')} ${p.installments ? `${p.installments}x/${p.interval_days || '?'}d` : ''}</td><td>${p.due_day ? `dia ${p.due_day}` : p.payment_term_days != null ? `${p.payment_term_days} dias` : '—'}</td><td>${p.admin_fee_mode ? `${esc(m.fee_modes[p.admin_fee_mode])} ${p.admin_fee_mode === 'percentual' ? `${pct(p.admin_fee_bp)}%` : p.admin_fee_mode === 'valor' ? money(p.admin_fee_cents) : ''}` : 'da empresa'}</td><td>${p.generate_measurement ? 'sim' : 'não'}</td><td>${can ? `<button type="button" class="btn small" data-fc-cp="${esc(p.doc)}">editar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhum cliente com parâmetro próprio.</td></tr>'}</table></div>
        ${can ? '<p><button type="button" class="btn" id="fcCpNew">➕ Parâmetros de um cliente</button></p>' : ''}<div id="fcCpBox"></div></div>
      <div class="ds-card fin-card fc-card"><h4>Clientes inadimplentes (bloqueados)</h4>
        ${window.avisoTetoHtml?.(del, 'clientes inadimplentes', 'Aparecem os de atraso mais antigo. A lista completa está no Financeiro (situação Vencidos), que exporta todos.') || ''}
        <div class="ds-table-wrap"><table class="ds-table"><tr><th>Cliente</th><th class="ds-num">Vencido</th><th>Desde</th><th>Situação</th><th></th></tr>
        ${del.list.map((x) => `<tr><td>${esc(x.name || '')}<br><small>${esc(x.doc)}</small></td><td class="ds-num">${money(x.overdue_cents)}</td><td>${day(x.oldest_due)}</td><td>${x.blocked ? '<span class="ds-badge danger">bloqueado</span>' : x.release ? `<span class="ds-badge ok">liberado até ${day(x.release.valid_until)}</span>` : '<span class="ds-badge warn">em tolerância</span>'}</td><td>${m.is_admin ? (x.release ? `<button type="button" class="btn small" data-fc-unrel="${x.release.id}">revogar</button>` : `<button type="button" class="btn small" data-fc-rel="${esc(x.doc)}">desbloquear</button>`) : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum cliente inadimplente.</td></tr>'}</table></div>
        <p class="muted small-note">Bloqueio: nova locação e faturamento antecipado. Cobrar o que o cliente já deve continua possível. Só o administrador desbloqueia, com motivo (fica no registro de auditoria).</p></div>`;
    const co = $('#fcCoForm');
    co.onsubmit = async (e) => {
      e.preventDefault(); const b = formBody(co);
      for (const k of ['use_company_holidays', 'fine_generate_payable']) b[k] = co.querySelector(`[name=${k}]`).checked;
      try { await api(`${API}/parametros/empresa`, { method: 'PUT', body: b }); dsToast('Parâmetros salvos'); loadParams(); } catch (err) { fail(err); }
    };
    const hf = $('#fcHolForm'); if (hf) hf.onsubmit = async (e) => { e.preventDefault(); try { await api(`${API}/feriados`, { method: 'POST', body: formBody(hf) }); loadParams(); } catch (err) { fail(err); } };
    const np = $('#fcCpNew'); if (np) np.onclick = () => customerForm({});
    $('#ftParam').onclick = async (e) => {
      const hd = e.target.closest('[data-fc-holdel]'); const cp = e.target.closest('[data-fc-cp]'); const rel = e.target.closest('[data-fc-rel]'); const un = e.target.closest('[data-fc-unrel]');
      try {
        if (hd) { await api(`${API}/feriados/${hd.dataset.fcHoldel}/arquivar`, { method: 'POST', body: {} }); loadParams(); }
        if (cp) customerForm(await api(`${API}/parametros/clientes/${cp.dataset.fcCp}`));
        if (rel) { const reason = await dsPrompt({ titulo: 'Desbloquear cliente inadimplente', texto: 'Vale por 7 dias. Fica no registro de auditoria.', rotulo: 'Motivo (pelo menos 10 letras)', confirmar: 'Desbloquear' }); if (reason) { await api(`${API}/inadimplencia/desbloquear`, { method: 'POST', body: { doc: rel.dataset.fcRel, reason } }); dsToast('Cliente desbloqueado'); loadParams(); } }
        if (un) { await api(`${API}/inadimplencia/desbloqueios/${un.dataset.fcUnrel}/revogar`, { method: 'POST', body: {} }); loadParams(); }
      } catch (err) { fail(err); }
    };
  }
  function customerForm(p) {
    const m = S.meta; const box = $('#fcCpBox');
    const ck = (k) => (p[k] ? ' checked' : '');
    box.innerHTML = `<form id="fcCpForm" class="ds-form"><label>CPF/CNPJ <input name="doc" required inputmode="numeric" maxlength="20" value="${esc(p.doc || '')}"${p.doc ? ' readonly' : ''}></label>
      <label>Nome <input name="name" maxlength="160" value="${esc(p.name || '')}"></label>
      <label>Tipo de fatura <input name="invoice_type" maxlength="60" value="${esc(p.invoice_type || '')}"></label>
      <label>Tipo fatura diversos <input name="invoice_type_misc" maxlength="60" value="${esc(p.invoice_type_misc || '')}"></label>
      <label>Tipo fatura combustível <input name="invoice_type_fuel" maxlength="60" value="${esc(p.invoice_type_fuel || '')}"></label>
      <label>Tipo fatura multa <input name="invoice_type_fine" maxlength="60" value="${esc(p.invoice_type_fine || '')}"></label>
      <label>Fatura de despesa <select name="expense_invoice_mode"><option value="separada">Separada</option><option value="junto"${p.expense_invoice_mode === 'junto' ? ' selected' : ''}>Junto da locação</option></select></label>
      <label><span><input type="checkbox" name="generate_measurement"${ck('generate_measurement')}> Gerar medição (aprovação antes da fatura)</span></label>
      <label><span><input type="checkbox" name="os_requires_approval"${ck('os_requires_approval')}> Requer aprovação prévia de OS</span></label>
      <label><span><input type="checkbox" name="itemize_additional"${p.itemize_additional === 0 ? '' : ' checked'}> Discriminar serviços adicionais</span></label>
      <label>Modo da taxa adm. <select name="admin_fee_mode">${opts(m.fee_modes, p.admin_fee_mode || '', '— da empresa (20%) —')}</select></label>
      <label>Taxa (%) <input name="admin_fee_percent" inputmode="decimal" value="${pct(p.admin_fee_bp)}"></label>
      <label>Taxa (R$) <input name="admin_fee_value" inputmode="decimal" value="${reais(p.admin_fee_cents)}"></label>
      <label>Desconto no recebimento <select name="receive_discount_mode"><option value="">— da empresa —</option><option value="nenhum"${p.receive_discount_mode === 'nenhum' ? ' selected' : ''}>Nenhum</option><option value="percentual"${p.receive_discount_mode === 'percentual' ? ' selected' : ''}>Percentual</option></select></label>
      <label>Desconto recebimento (%) <input name="receive_discount_percent" inputmode="decimal" value="${pct(p.receive_discount_bp)}"></label>
      <label>Forma de pagamento <select name="payment_method">${opts(m.methods, p.payment_method || '', '—')}</select></label>
      <label>Parcelas <input name="installments" type="number" min="1" max="60" value="${p.installments ?? ''}"></label>
      <label>Intervalo (dias) <input name="interval_days" type="number" min="1" max="365" value="${p.interval_days ?? ''}"></label>
      <label>Dia de vencimento <input name="due_day" type="number" min="1" max="31" value="${p.due_day ?? ''}"></label>
      <label>Prazo de pagamento (dias) <input name="payment_term_days" type="number" min="0" max="365" value="${p.payment_term_days ?? ''}"></label>
      <label>Fim de semana/feriado <select name="weekend_rule">${opts(m.weekend_rules, p.weekend_rule || '', '— da empresa —')}</select></label>
      <label>E-mail de cobrança <input name="billing_email" type="email" maxlength="200" value="${esc(p.billing_email || '')}"></label>
      <label class="ds-full">Observações <textarea name="notes" rows="2" maxlength="1000">${esc(p.notes || '')}</textarea></label>
      <div class="ds-form-actions"><button class="btn primary">Salvar cliente</button></div></form>`;
    $('#fcCpForm').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const b = formBody(f);
      for (const k of ['generate_measurement', 'os_requires_approval', 'itemize_additional']) b[k] = f.querySelector(`[name=${k}]`).checked;
      try { await api(`${API}/parametros/clientes`, { method: 'PUT', body: b }); dsToast('Cliente salvo'); loadParams(); } catch (err) { fail(err); }
    };
  }

  // ---------- nova fatura: campos extras ----------
  window.ftCompletoForm = async (f) => {
    let m; try { m = await meta(); } catch { return; }
    const actions = f.querySelector('.ds-form-actions'); if (!actions || f.querySelector('#fcExtra')) return;
    actions.insertAdjacentHTML('beforebegin', `<details id="fcExtra" class="fc-extra"><summary>Mais opções: tipo de documento, parcelas, vencimento em dia útil, forma de pagamento, contrato master, endereço e dados fiscais</summary><div class="ds-form">
      <label>Tipo de documento <select name="fc_doc_type">${opts(m.doc_types, 'fatura')}</select></label>
      <label>Meio <select name="fc_meio"><option value="normal">Normal</option><option value="antecipada">Antecipada (adiantamento/caução)</option><option value="medicao">Por medição</option></select></label>
      <label>Tipo de fatura <input name="fc_tipo_fatura" maxlength="60"></label>
      <label>Forma de pagamento <select name="fc_forma">${opts(m.methods, '', '— do cliente —')}</select></label>
      <label>Parcelas <input name="fc_parcelas" type="number" min="1" max="60" placeholder="1"></label>
      <label>Intervalo entre parcelas (dias) <input name="fc_intervalo" type="number" min="1" max="365"></label>
      <label>Vencimento no fim de semana/feriado <select name="fc_regra">${opts(m.weekend_rules, '', '— padrão da empresa —')}</select></label>
      <label>Nº contrato master <input name="fc_master" maxlength="40"></label>
      <label>Grupo de contrato <input name="fc_group" maxlength="60"></label>
      <label><span><input type="checkbox" name="fc_rescisao"> Multa rescisória</span></label>
      <label>CEP <input name="fc_cep" inputmode="numeric" maxlength="9"></label><label>Logradouro <input name="fc_logradouro" maxlength="160"></label>
      <label>Número <input name="fc_numero" maxlength="20"></label><label>Complemento <input name="fc_complemento" maxlength="80"></label>
      <label>Bairro <input name="fc_bairro" maxlength="80"></label><label>Cidade <input name="fc_cidade" maxlength="80"></label><label>UF <input name="fc_uf" maxlength="2"></label>
      <label><span><input type="checkbox" name="fc_nfse"> Identificar para NFS-e</span></label>
      <label>Código do serviço (LC 116) <input name="fc_service_code" maxlength="20"></label><label>CNAE <input name="fc_cnae" maxlength="10"></label>
      <label>Alíquota ISS (%) <input name="fc_iss" inputmode="decimal"></label><label><span><input type="checkbox" name="fc_iss_ret"> ISS retido</span></label>
      <p class="muted small-note ds-full">A NFS-e ainda não é emitida pelo sistema (falta o certificado digital e o acesso à prefeitura): os dados fiscais ficam guardados na fatura.</p></div></details>`);
  };
  window.ftCompletoValues = (f) => {
    if (!f.querySelector('#fcExtra')) return {};
    const v = (n) => f.querySelector(`[name=${n}]`)?.value?.trim() || '';
    const c = (n) => !!f.querySelector(`[name=${n}]`)?.checked;
    const out = { doc_type: v('fc_doc_type') || 'fatura', meio: v('fc_meio') || 'normal' };
    if (v('fc_tipo_fatura')) out.tipo_fatura = v('fc_tipo_fatura');
    if (v('fc_forma')) out.forma_pagamento = v('fc_forma');
    if (v('fc_parcelas')) out.parcelas = v('fc_parcelas');
    if (v('fc_intervalo')) out.intervalo_dias = v('fc_intervalo');
    if (v('fc_regra')) out.regra_fim_semana = v('fc_regra');
    if (v('fc_master')) out.contract_master_number = v('fc_master');
    if (v('fc_group')) out.contract_group = v('fc_group');
    if (c('fc_rescisao')) out.rescission_fine = 1;
    const addr = { cep: v('fc_cep'), logradouro: v('fc_logradouro'), numero: v('fc_numero'), complemento: v('fc_complemento'), bairro: v('fc_bairro'), cidade: v('fc_cidade'), uf: v('fc_uf') };
    if (Object.values(addr).some(Boolean)) out.customer_address = addr;
    if (c('fc_nfse') || v('fc_service_code') || v('fc_cnae') || v('fc_iss')) out.fiscal = { identify_nfse: c('fc_nfse'), service_code: v('fc_service_code'), cnae: v('fc_cnae'), iss_rate: v('fc_iss'), iss_withheld: c('fc_iss_ret') };
    return out;
  };

  // ---------- detalhe da fatura: blocos extras ----------
  window.ftCompletoDetail = async (x, root) => {
    let m; try { m = await meta(); } catch { return; }
    const can = m.can_emit && x.status !== 'cancelada';
    const fi = x.fiscal || {};
    root.insertAdjacentHTML('beforeend', `<div class="ds-card fin-card fc-card" id="fcInvExtra"><h4>${esc(x.doc_type_label || 'Fatura')} · ${esc(x.meio_label || '')}${x.consolidated ? ' <span class="ds-badge info">consolidada</span>' : ''}</h4>
      ${x.installments?.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Parcela</th><th>Vencimento</th><th class="ds-num">Valor</th><th>Situação</th><th>Financeiro</th></tr>${x.installments.map((p) => `<tr><td>${p.number}/${x.installments.length}</td><td>${day(p.due_date)}</td><td class="ds-num">${money(p.amount_cents)}</td><td>${esc(p.status)}</td><td>${p.fin_entry_id ? `nº ${p.fin_entry_id}` : '—'}</td></tr>`).join('')}</table></div>` : ''}
      ${x.ext?.deductions?.length ? `<p><b>Abatimentos:</b> ${x.ext.deductions.map((d) => `${esc(d.description)} (${money(d.total_cents)})`).join('; ')}</p>` : ''}
      ${x.substitutions?.length ? `<p class="muted small-note">Cobranças substituídas no Financeiro: ${x.substitutions.map((s) => `nº ${s.fin_entry_id} ${esc(s.description || '')} (${s.restored_at ? 'reaberta' : esc(s.status || '')})`).join('; ')}</p>` : ''}
      ${x.payment_forms?.length ? `<p><b>Formas de pagamento:</b> ${x.payment_forms.map((p) => `${esc(m.methods[p.method] || p.method)} ${money(p.amount_cents)}${p.installments > 1 ? ` em ${p.installments}x` : ''}${p.card_last4 ? ` · final ${esc(p.card_last4)}` : ''}`).join('; ')}</p>` : ''}
      ${x.ext?.contract_master_number ? `<p>Contrato master: <b>${esc(x.ext.contract_master_number)}</b></p>` : ''}
      ${x.draft ? `<p class="muted small-note">Gerada do rascunho #${x.draft.id}${x.draft.measurement_number ? ` · medição nº ${x.draft.measurement_number}` : ''}</p>` : ''}
      <details><summary>Dados fiscais (preparação da NFS-e — ${esc(fi.nfse_status === 'nao_emitida' || !fi.nfse_status ? 'não emitida: falta o certificado digital e o acesso à prefeitura' : fi.nfse_status)})</summary>
        <form id="fcFiscal" class="ds-form"><fieldset class="ds-form"${can ? '' : ' disabled'}>
        <label><span><input type="checkbox" name="identify_nfse"${fi.identify_nfse ? ' checked' : ''}> Identificar NFS-e</span></label>
        <label>Código do serviço <input name="service_code" maxlength="20" value="${esc(fi.service_code || '')}"></label>
        <label>CNAE <input name="cnae" maxlength="10" value="${esc(fi.cnae || '')}"></label>
        <label>Município (IBGE) <input name="city_ibge" maxlength="7" value="${esc(fi.city_ibge || '')}"></label>
        <label>Alíquota ISS (%) <input name="iss_rate" inputmode="decimal" value="${pct(fi.iss_rate_bp)}"></label>
        <label><span><input type="checkbox" name="iss_withheld"${fi.iss_withheld ? ' checked' : ''}> ISS retido</span></label>
        <label>Deduções (R$) <input name="deductions" inputmode="decimal" value="${reais(fi.deductions_cents)}"></label>
        <label>PIS (R$) <input name="pis" inputmode="decimal" value="${reais(fi.pis_cents)}"></label><label>COFINS (R$) <input name="cofins" inputmode="decimal" value="${reais(fi.cofins_cents)}"></label>
        <label>CSLL (R$) <input name="csll" inputmode="decimal" value="${reais(fi.csll_cents)}"></label><label>IRRF (R$) <input name="irrf" inputmode="decimal" value="${reais(fi.irrf_cents)}"></label><label>INSS (R$) <input name="inss" inputmode="decimal" value="${reais(fi.inss_cents)}"></label>
        <label>IM do tomador <input name="taker_im" maxlength="30" value="${esc(fi.taker_im || '')}"></label><label>IE do tomador <input name="taker_ie" maxlength="30" value="${esc(fi.taker_ie || '')}"></label>
        <label class="ds-full">Discriminação do serviço <textarea name="service_description" rows="2" maxlength="1000">${esc(fi.service_description || '')}</textarea></label>
        </fieldset>${can ? '<div class="ds-form-actions"><button class="btn">Salvar dados fiscais</button></div>' : ''}</form></details>
      ${m.can_emit && x.status === 'paga' ? `<p><button type="button" class="btn small" id="fcCons">${x.consolidated ? 'Desconsolidar' : 'Consolidar (recebida)'}</button></p>` : ''}</div>`);
    const ff = $('#fcFiscal');
    if (ff && can) ff.onsubmit = async (e) => {
      e.preventDefault(); const b = formBody(ff); b.identify_nfse = ff.querySelector('[name=identify_nfse]').checked; b.iss_withheld = ff.querySelector('[name=iss_withheld]').checked;
      try { await api(`${API}/faturas/${x.id}/fiscal`, { method: 'PUT', body: b }); dsToast('Dados fiscais salvos'); } catch (err) { fail(err); }
    };
    const cb = $('#fcCons');
    if (cb) cb.onclick = async () => { try { await api(`${API}/faturas/${x.id}/${x.consolidated ? 'desconsolidar' : 'consolidar'}`, { method: 'POST', body: {} }); dsToast(x.consolidated ? 'Desconsolidada' : 'Consolidada'); window.openFaturaDetalhe?.(x.id); } catch (err) { fail(err); } };
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
