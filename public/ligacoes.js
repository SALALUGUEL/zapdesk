// 107 — Ligações entre módulos (rodada 2). Caixas que aparecem dentro de telas de outros módulos:
//  • Licitações › contrato: carros do contrato (alocação, reserva, substituição, histórico) e notas → fatura do Faturamento;
//  • Manutenção › OS: requisição de compra da peça em falta;
//  • Compras › pedido: OS de origem e pneus recebidos → aba 🛞 Pneus;
//  • Frota › desmobilização: conta a receber da venda no Financeiro;
//  • Frota › multa: defesa/recurso montados com o modelo do Jurídico.
// Usa os globais do app.js (api, esc, toast). Tudo é opcional: se a rota falhar (sem permissão), a caixa some.
(() => {
  const A = (p, o) => api(`/api/ligacoes${p}`, o);
  const money = (c) => (c == null ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const dt = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');
  const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const form = (f) => Object.fromEntries(new FormData(f));
  const say = (el, err) => { const m = el.querySelector('[data-lig-msg]'); if (m) m.textContent = err.message || String(err); else toast(err.message || String(err)); };
  const hide = (el) => { if (el) el.innerHTML = ''; };

  // ------------------------------------------------------------------ Licitações › contrato
  async function ligLcCon(c, el) {
    if (!el || !c?.id) return;
    let v, f;
    try { v = await A(`/licitacoes/contratos/${c.id}/veiculos`); } catch { v = null; }
    try { f = await A(`/licitacoes/contratos/${c.id}/faturas`); } catch { f = null; }
    if (!v && !f) return hide(el);
    let pick = [];
    if (v?.can_edit) { try { pick = (await A('/licitacoes/veiculos')).list; } catch { pick = []; } }
    const opts = pick.map((x) => `<option value="${x.id}">${esc(x.plate)} — ${esc([x.brand, x.model, x.year].filter(Boolean).join(' '))}${x.in_contract ? ` (no ${esc(x.in_contract)})` : ''}</option>`).join('');
    const reload = () => ligLcCon(c, el);
    el.innerHTML = `
      ${v ? `<div class="ds-card" style="margin-top:12px"><h4>🚗 Carros do contrato <small class="muted">${v.titular} titular(es) · ${v.reserva} reserva(s)${v.contract.vehicles != null ? ` · previsto ${v.contract.vehicles}` : ''}</small></h4>
        ${v.warnings.map((w) => `<p class="muted">⚠️ ${esc(w)}</p>`).join('')}
        ${v.list.length ? `<table class="table"><tr><th>Placa</th><th>Papel</th><th>Início</th><th>Fim</th><th>Obs.</th><th></th></tr>${v.list.map((a) => `<tr${a.active ? '' : ' class="muted"'}>
          <td>${esc(a.plate)} <small class="muted">${esc([a.brand, a.model].filter(Boolean).join(' '))}</small></td><td>${esc(a.role_label)}</td><td>${dt(a.start_date)}</td>
          <td>${a.active ? 'em uso' : `${dt(a.end_date)} <small>${esc(a.end_reason || '')}</small>`}</td><td>${esc(a.notes || '')}</td>
          <td>${a.active && v.can_edit ? `<button type="button" class="btn small" data-lig-sub="${a.id}">Substituir</button> <button type="button" class="btn small" data-lig-end="${a.id}">Encerrar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum carro ligado a este contrato.</p>'}
        ${v.can_edit ? `<form data-lig-add class="row" style="gap:6px;flex-wrap:wrap"><select name="vehicle_id" required><option value="">Carro…</option>${opts}</select>
          <select name="role"><option value="titular">Titular</option><option value="reserva">Reserva</option></select>
          <input type="date" name="start_date" value="${today()}"><input name="notes" placeholder="Observação"><button class="btn small">Alocar</button></form>
          <div data-lig-act></div>` : ''}
        <p class="muted" data-lig-msg></p></div>` : ''}
      ${f ? `<div class="ds-card" style="margin-top:12px"><h4>🧾 Notas → Faturamento</h4>
        ${f.list.length ? `<table class="table"><tr><th>Competência</th><th>NF</th><th>Valor</th><th>Fatura</th><th></th></tr>${f.list.map((i) => `<tr>
          <td>${esc(i.period)}</td><td>${esc(i.number || '—')}</td><td>${money(i.amount_cents)}</td>
          <td>${i.billing ? `nº ${esc(i.billing.number)} · ${esc(i.billing.status)}` : '—'}${i.warnings.map((w) => `<br><small class="muted">⚠️ ${esc(w)}</small>`).join('')}</td>
          <td>${f.can_bill && (!i.billing || i.billing.status === 'cancelada') ? `<button type="button" class="btn small" data-lig-bill="${i.id}" data-paid="${i.paid_at ? 1 : 0}">Gerar fatura</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma nota lançada neste contrato.</p>'}
        <div data-lig-billform></div><p class="muted" data-lig-msg></p></div>` : ''}`;

    const add = el.querySelector('[data-lig-add]');
    if (add) add.onsubmit = async (ev) => { ev.preventDefault(); try { await A(`/licitacoes/contratos/${c.id}/veiculos`, { method: 'POST', body: form(add) }); toast('Carro alocado'); reload(); } catch (err) { say(add.parentElement, err); } };
    const act = el.querySelector('[data-lig-act]');
    el.querySelectorAll('[data-lig-end]').forEach((b) => { b.onclick = () => {
      act.innerHTML = `<form class="row" style="gap:6px;flex-wrap:wrap"><b>Encerrar alocação:</b><input type="date" name="end_date" value="${today()}"><input name="reason" required placeholder="Motivo (obrigatório)"><button class="btn small">Confirmar</button></form>`;
      const fm = act.querySelector('form'); fm.onsubmit = async (ev) => { ev.preventDefault(); try { await A(`/licitacoes/alocacoes/${b.dataset.ligEnd}/encerrar`, { method: 'POST', body: form(fm) }); toast('Alocação encerrada'); reload(); } catch (err) { say(act.parentElement, err); } };
    }; });
    el.querySelectorAll('[data-lig-sub]').forEach((b) => { b.onclick = () => {
      act.innerHTML = `<form class="row" style="gap:6px;flex-wrap:wrap"><b>Substituir por:</b><select name="vehicle_id" required><option value="">Carro…</option>${opts}</select><input type="date" name="date" value="${today()}"><input name="reason" required placeholder="Motivo (obrigatório)"><button class="btn small">Substituir</button></form>`;
      const fm = act.querySelector('form'); fm.onsubmit = async (ev) => { ev.preventDefault(); try { await A(`/licitacoes/alocacoes/${b.dataset.ligSub}/substituir`, { method: 'POST', body: form(fm) }); toast('Carro substituído'); reload(); } catch (err) { say(act.parentElement, err); } };
    }; });
    el.querySelectorAll('[data-lig-bill]').forEach((b) => { b.onclick = () => {
      const box = el.querySelector('[data-lig-billform]'); const paid = b.dataset.paid === '1';
      const ents = f.entities.map((e) => `<option value="${e.id}"${(f.entity_id ? e.id === f.entity_id : e.is_default) ? ' selected' : ''}>${esc(e.fantasia || e.razao)}</option>`).join('');
      box.innerHTML = `<form class="row" style="gap:6px;flex-wrap:wrap"><b>Gerar fatura:</b>
        ${ents ? `<select name="entity_id">${ents}</select>` : ''}<input name="customer_doc" required placeholder="CNPJ do órgão" value="${esc(f.organ_doc || '')}">
        <label>Emissão <input type="date" name="issue_date" value="${today()}"></label><label>Vencimento <input type="date" name="due_date"></label>
        <label><input type="checkbox" name="create_fin" value="1"${paid ? ' disabled' : ' checked'}> criar a cobrança no Financeiro${paid ? ' (nota já recebida)' : ''}</label>
        <button class="btn small">Gerar</button></form><small class="muted">Vencimento em branco = emissão + prazo de pagamento do contrato.</small>`;
      const fm = box.querySelector('form');
      fm.onsubmit = async (ev) => { ev.preventDefault(); const body = form(fm); body.create_fin = !!body.create_fin; if (!body.due_date) delete body.due_date;
        try { const r = await A(`/licitacoes/notas/${b.dataset.ligBill}/faturar`, { method: 'POST', body }); toast(`Fatura nº ${r.invoice.number} gerada`); reload(); } catch (err) { say(box.parentElement, err); } };
    }; });
  }

  // ------------------------------------------------------------------ Manutenção › OS
  async function ligOsBox(w, el) {
    if (!el || !w?.id) return;
    let r; try { r = await A(`/os/${w.id}/requisicoes`); } catch { return hide(el); }
    const opts = r.items.map((i) => `<option value="${i.id}">${esc(i.code ? `${i.code} — ` : '')}${esc(i.description)}</option>`).join('');
    el.innerHTML = `<div class="ds-card" style="margin-top:12px"><h4>🛒 Requisições de compra desta OS</h4>
      ${r.list.length ? `<table class="table"><tr><th>Nº</th><th>Situação</th><th>Itens</th></tr>${r.list.map((p) => `<tr><td>${esc(p.code || p.id)}</td><td>${esc(p.status_label || p.status)}</td>
        <td>${p.items.map((x) => `${esc(x.description)} (${x.received}/${x.qty})`).join('<br>')}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma requisição aberta por esta OS.</p>'}
      ${r.can_request ? `<form data-lig-req class="row" style="gap:6px;flex-wrap:wrap"><b>Peça em falta:</b>
        ${opts ? `<select name="item_id"><option value="">Item do estoque…</option>${opts}</select> ou` : ''}<input name="description" placeholder="Descrição da peça">
        <input name="qty" type="number" min="0.001" step="any" value="1" style="width:80px"><label>Precisa até <input type="date" name="needed_by"></label>
        <button class="btn small">Abrir requisição</button></form>` : ''}<p class="muted" data-lig-msg></p></div>`;
    const fm = el.querySelector('[data-lig-req]');
    if (fm) fm.onsubmit = async (ev) => { ev.preventDefault(); const b = form(fm);
      const item = b.item_id ? { item_id: Number(b.item_id), qty: b.qty } : { description: b.description, qty: b.qty };
      try { const x = await A(`/os/${w.id}/requisicao`, { method: 'POST', body: { items: [item], needed_by: b.needed_by || undefined } }); toast(`Requisição ${x.purchase.code} aberta`); ligOsBox(w, el); } catch (err) { say(el, err); } };
  }

  // ------------------------------------------------------------------ Compras › pedido
  async function ligCompraBox(p, host) {
    if (!host || !p?.id) return;
    let el = host.querySelector('[data-lig-compra]');
    if (!el) { el = document.createElement('div'); el.dataset.ligCompra = '1'; host.appendChild(el); }
    let r; try { r = await A(`/compras/pedidos/${p.id}`); } catch { return hide(el); }
    if (!r.work_order && !r.tire_lines.length) return hide(el);
    el.innerHTML = `<div class="ds-card" style="margin-top:12px">
      ${r.work_order ? `<p>🔧 Aberta pela <b>${esc(r.work_order.code)}</b> · carro ${esc(r.work_order.plate || '')} <small class="muted">(${esc(r.work_order.status)})</small></p>` : ''}
      ${r.tire_lines.length ? `<h4>🛞 Pneus recebidos → aba Pneus</h4><table class="table"><tr><th>Recebido em</th><th>Item</th><th>Unid.</th><th>Cadastrados</th><th></th></tr>${r.tire_lines.map((l) => `<tr>
        <td>${dt(l.date)}</td><td>${esc(l.item_desc || l.description || '')}</td><td>${l.units}</td><td>${l.tires}</td>
        <td>${r.can_tires && l.left ? `<button type="button" class="btn small" data-lig-tl="${l.id}" data-left="${l.left}">Cadastrar pneus</button>` : ''}</td></tr>`).join('')}</table>
        <div data-lig-tf></div><small class="muted">A saída do estoque acontece quando o pneu é montado num carro (quem monta precisa de "Estoque: movimentar").</small>` : ''}
      <p class="muted" data-lig-msg></p></div>`;
    el.querySelectorAll('[data-lig-tl]').forEach((b) => { b.onclick = () => {
      const box = el.querySelector('[data-lig-tf]'); const n = Number(b.dataset.left);
      box.innerHTML = `<form class="row" style="gap:6px;flex-wrap:wrap"><input name="brand" placeholder="Marca"><input name="size" placeholder="Medida"><input name="dot" placeholder="DOT">
        ${Array.from({ length: n }, (_, k) => `<input name="code" placeholder="Nº de fogo ${k + 1}" style="width:120px">`).join('')}<button class="btn small">Cadastrar</button></form>
        <small class="muted">Deixe em branco os que ainda não quer cadastrar.</small>`;
      const fm = box.querySelector('form');
      fm.onsubmit = async (ev) => { ev.preventDefault(); const fd = new FormData(fm); const common = { brand: fd.get('brand') || undefined, size: fd.get('size') || undefined, dot: fd.get('dot') || undefined };
        const tires = fd.getAll('code').map((c) => String(c).trim()).filter(Boolean).map((code) => ({ code, ...common }));
        try { const x = await A(`/compras/recebimentos/linhas/${b.dataset.ligTl}/pneus`, { method: 'POST', body: { tires } }); toast(`${x.ids.length} pneu(s) cadastrado(s)`); ligCompraBox(p, host); } catch (err) { say(el, err); } };
    }; });
  }

  // ------------------------------------------------------------------ Frota › desmobilização (venda)
  async function ligVendaBox(d, el) {
    if (!el || !d?.id) return;
    let r; try { r = await A(`/desmobilizacao/${d.id}/conta-receber`); } catch { return hide(el); }
    if (!r.fin_entry && !r.can_create) return hide(el);
    const s = r.disposal;
    el.innerHTML = `<div class="ds-card" style="margin-top:12px"><h4>💰 Conta a receber da venda</h4>
      ${r.fin_entry ? `<p>Lançada no Financeiro (#${r.fin_entry.id}) · ${esc(r.fin_entry.status)}${r.fin_entry.amount_cents != null ? ` · ${money(r.fin_entry.amount_cents)} · vence ${dt(r.fin_entry.due_date)}` : ''}</p>` : `
      <form data-lig-venda-f class="row" style="gap:6px;flex-wrap:wrap">
        <label>Confirme o valor (R$) <input name="confirm" required placeholder="${(s.done_cents / 100).toFixed(2).replace('.', ',')}" style="width:110px"></label>
        <label>CPF/CNPJ do comprador <input name="doc" inputmode="numeric" value="${esc(s.buyer_doc || '')}"></label><label>Vencimento <input type="date" name="due_date" value="${esc(s.done_date || today())}"></label>
        <label><input type="checkbox" name="visible" value="1"> visível para quem vê só o próprio Financeiro</label><button class="btn small">Lançar no Financeiro</button></form>
      <small class="muted">Venda de ${money(s.done_cents)} para ${esc(s.buyer_name || '—')}. O lançamento é feito por você; não entra como receita de locação na Rentabilidade.</small>`}
      <p class="muted" data-lig-msg></p></div>`;
    const fm = el.querySelector('[data-lig-venda-f]');
    if (fm) fm.onsubmit = async (ev) => { ev.preventDefault(); const b = form(fm);
      const cents = Math.round(Number(String(b.confirm).replace(/\./g, '').replace(',', '.')) * 100);
      try { await A(`/desmobilizacao/${d.id}/conta-receber`, { method: 'POST', body: { confirm_cents: cents, doc: b.doc, due_date: b.due_date, visible: !!b.visible } }); toast('Conta a receber lançada'); ligVendaBox(d, el); } catch (err) { say(el, err); } };
  }

  // ------------------------------------------------------------------ Frota › multa
  // 218 (P-217c): os quadros deste arquivo usavam a classe "card", que é a caixa da tela de entrada (360 px de largura,
  // faixa vermelha em cima, fundo branco fixo): na ficha da multa sobrava uma barra vermelha solta. Agora é o quadro padrão (.ds-card).
  async function ligMultaBox(x, el) {
    if (!el || !x?.id) return;
    let r; try { r = await A(`/multas/${x.id}/juridico`); } catch { return hide(el); }
    const st = Object.entries(r.stages).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
    el.innerHTML = `<div class="ds-card" style="margin-top:12px"><h4>⚖️ Defesa / recurso (Jurídico)</h4>
      ${r.case ? `<p>Processo ${esc(r.case.code)} — ${esc(r.case.subject || '')} <small class="muted">(${esc(r.case.status)})</small></p>` : ''}
      ${r.docs.length ? `<table class="table"><tr><th>Etapa</th><th>Modelo</th><th>Gerado em</th><th></th></tr>${r.docs.map((g) => `<tr${g.archived_at ? ' class="muted"' : ''}>
        <td>${esc(g.stage_label)}</td><td>${esc(g.template_name || '')}</td><td>${dsDate(g.created_at)} <small>${esc(g.user_name || '')}</small></td>
        <td><a href="/api/juridico/gerados/${g.generated_id}" target="_blank" rel="noopener">abrir</a></td></tr>`).join('')}</table>` : ''}
      ${r.note ? `<p class="muted">${esc(r.note)}</p>` : ''}
      ${r.can_generate && r.templates.length ? `<form data-lig-def class="row" style="gap:6px;flex-wrap:wrap"><select name="stage">${st}</select>
        <select name="template_id" required>${r.templates.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select><button class="btn small">Montar com o modelo</button></form>
        <small class="muted">O texto vem só do modelo cadastrado pela empresa, preenchido com os dados da multa. Nada é enviado ao órgão: revise e protocole você.</small>` : ''}
      <p class="muted" data-lig-msg></p></div>`;
    const fm = el.querySelector('[data-lig-def]');
    if (fm) fm.onsubmit = async (ev) => { ev.preventDefault(); const w = window.open('', '_blank');
      try { const g = await A(`/multas/${x.id}/defesa`, { method: 'POST', body: form(fm) }); toast('Documento montado'); if (w) w.location = `/api/juridico/gerados/${g.generated_id}`; ligMultaBox(x, el); } catch (err) { if (w) w.close(); say(el, err); } };
  }

  Object.assign(window, { ligLcCon, ligOsBox, ligCompraBox, ligVendaBox, ligMultaBox });
})();
