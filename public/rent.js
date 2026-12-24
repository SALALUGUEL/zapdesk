// SAL RENT (migração 086, src/rent/): 🦁 Comercial › 🗓️ Locações e o cartão "🗓️ Locação" no detalhe do pedido.
//  - 🗺️ Disponibilidade: mapa categoria × dia (frota, bloqueados, reservados, em análise, espera, livres) e alerta de overbooking;
//  - 🧾 Fechamento: fila "A fechar" (carro devolvido, sem fechamento), conferência e fechamentos feitos;
//  - ⏩ Prorrogações: pedidos aguardando decisão (quem aprova reservas decide);
//  - ⏳ Lista de espera, ⛔ Bloqueios, ⚙️ Regras de devolução e 👥 Quem pode (administrador).
//  - 102: 🔁 Trocas de categoria (upgrade/downgrade, decisão humana), 🔧 Opções (desligadas por padrão),
//    mapa pela Frota com filtro de unidade (se ligado) e unidade do pedido no cartão "🗓️ Locação".
// Nada é cobrado nem enviado ao cliente: o fechamento lança uma conta a receber EM ABERTO no Financeiro.
// Usa os utilitários globais de app.js: $, api, esc, toast, money, fmtDT2, com, openComDetail.
(() => {
  const st = { sub: 'mapa', meta: null, from: null, days: 14, unit: '' };
  const fail = (err) => dsToast(err.message, 'danger');
  const toLocal = (ts) => (ts ? new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 16) : ''); // Cuiabá
  const todayIso = () => new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);
  const brDay = (iso) => String(iso || '').split('-').reverse().join('/');
  // 200 (P-199c): data e hora que a pessoa digita vão no formato brasileiro (dd/mm/aaaa hh:mm); o servidor recebe AAAA-MM-DDTHH:MM.
  /** "25/12/2026 13:00" (ou só a data; aceita também o formato antigo AAAA-MM-DD HH:MM) → "2026-12-25T13:00"; texto que não é data → null. */
  const lerDataHora = (txt) => {
    const t = String(txt || '').trim(); const p2 = (n) => String(n).padStart(2, '0');
    let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[\s,]+(?:às\s+)?(\d{1,2})[:h](\d{2}))?$/i);
    if (m) return `${m[3]}-${p2(m[2])}-${p2(m[1])}T${p2(m[4] ?? 0)}:${m[5] ?? '00'}`;
    m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[\sT]+(\d{1,2}):(\d{2}))?$/);
    return m ? `${m[1]}-${m[2]}-${m[3]}T${p2(m[4] ?? 0)}:${m[5] ?? '00'}` : null;
  };
  window.rentLerDataHora = lerDataHora; // para o teste da tela
  // 200 (P-195c): o histórico do pedido mostrava o código interno destes registros ("troca_categoria_pedida"…)
  if (typeof ACTION_LABEL === 'object') Object.assign(ACTION_LABEL, {
    prorrogacao_pedida: '⏩ Pediu prorrogação', prorrogacao_aprovada: '⏩ Prorrogação aprovada', prorrogacao_rejeitada: '⏩ Prorrogação rejeitada', prorrogacao_cancelada: '⏩ Prorrogação cancelada',
    troca_categoria_pedida: '🔁 Pediu troca de categoria', troca_categoria_aprovada: '🔁 Troca de categoria aprovada', troca_categoria_rejeitada: '🔁 Troca de categoria rejeitada', troca_categoria_cancelada: '🔁 Troca de categoria cancelada',
    locacao_fechada: '🧾 Locação fechada', locacao_fechamento_cancelado: '🧾 Fechamento da locação cancelado', unidade_informada: '🏢 Unidade do pedido', importado_migracao: '📥 Importado na migração',
    aprovado_ciente_aviso: '✅ Aprovou (ciente do aviso)', pagamento_desconhecido: '⚠️ Pagamento não identificado',
  });
  const reais = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));
  const parseMoney = (v) => {
    const s = String(v ?? '').replace(/[R$\s]/g, '');
    if (!s) return null;
    const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
  };
  const catOpts = (cur) => (st.meta?.categories || []).map((c) => `<option value="${c.id}"${String(c.id) === String(cur ?? '') ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  const SUBS = [['mapa', '🗺️ Disponibilidade'], ['fechar', '🧾 Fechamento'], ['prorr', '⏩ Prorrogações'], ['trocas', '🔁 Trocas'], ['espera', '⏳ Lista de espera'], ['bloq', '⛔ Bloqueios'], ['regras', '⚙️ Regras'], ['opcoes', '🔧 Opções'], ['quem', '👥 Quem pode'], ['mapa174', '🗂️ Mapa de reservas'], ['kanban174', '📋 Kanban de reservas'], ['lista174', '📄 Lista e exportação']]; // 174: public/frente174.js

  async function meta() { if (!st.meta) st.meta = await api('/api/rent/meta'); return st.meta; }

  async function open() {
    const pane = $('#comRent'); if (!pane) return;
    try { await meta(); } catch (err) { pane.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    const admin = state.me?.role === 'admin';
    pane.innerHTML = `<nav class="tabs" id="rentTabs">${SUBS.filter(([k]) => k !== 'quem' || admin).map(([k, v]) => `<button type="button" data-rsub="${k}" class="${st.sub === k ? 'active' : ''}">${v}</button>`).join('')}</nav><div id="rentBody"></div>`;
    $('#rentTabs').onclick = (e) => { const b = e.target.closest('[data-rsub]'); if (!b) return; st.sub = b.dataset.rsub; open(); };
    const body = $('#rentBody');
    ({ mapa: renderMapa, fechar: renderFechar, prorr: renderProrr, trocas: renderTrocas, espera: renderEspera, bloq: renderBloq, regras: renderRegras, opcoes: renderOpcoes, quem: renderQuem, mapa174: (x) => window.r174?.mapa(x), kanban174: (x) => window.r174?.kanban(x), lista174: (x) => window.r174?.lista(x) }[st.sub] || renderMapa)(body);
  }

  // ------------------------------------------------------------------ mapa
  async function renderMapa(body) {
    st.from = st.from || todayIso();
    body.innerHTML = `<div class="rep-filters"><label>A partir de <input type="date" id="rmFrom" value="${st.from}"></label>
      <label>Dias <select id="rmDays">${[7, 14, 30, 60].map((n) => `<option${n === st.days ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      ${st.meta?.options?.rent_capacidade_frota?.on ? `<label>Unidade <select id="rmUnit"><option value="">Todas</option>${(st.meta.units || []).map((u) => `<option value="${u.id}"${String(u.id) === st.unit ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>` : ''}</div>
      <div id="rmOut"><p class="muted">Carregando…</p></div>`;
    $('#rmFrom').onchange = (e) => { st.from = e.target.value; renderMapa(body); };
    $('#rmDays').onchange = (e) => { st.days = Number(e.target.value); renderMapa(body); };
    if ($('#rmUnit')) $('#rmUnit').onchange = (e) => { st.unit = e.target.value; renderMapa(body); };
    let m;
    // 191 (P-185e): a área desta chamada fica guardada; se a pessoa trocou de sub-aba enquanto carregava, a resposta é descartada
    const out = body.querySelector('#rmOut');
    try { m = await api(`/api/rent/disponibilidade?from=${st.from}&days=${st.days}${st.unit && st.meta?.options?.rent_capacidade_frota?.on ? `&unit_id=${st.unit}` : ''}`); } catch (err) { if (out.isConnected) out.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    if (!out.isConnected) return;
    const cell = (c) => {
      const cls = c.free < 0 ? 'error' : c.free === 0 ? 'muted' : '';
      const tip = `Frota ${c.capacity} · bloqueados ${c.blocked} · reservados ${c.reserved} · em análise ${c.pending} · lista de espera ${c.waiting}`;
      return `<td title="${esc(tip)}" class="nowrap"><b class="${cls}">${c.free}</b>${c.pending ? ` <small class="muted">+${c.pending}?</small>` : ''}${c.waiting ? ` <small>⏳${c.waiting}</small>` : ''}${c.blocked ? ' <small>⛔</small>' : ''}</td>`;
    };
    out.innerHTML = `${m.alerts.length ? `<div class="small-note error"><b>⚠️ Overbooking</b> (mais reservas aprovadas do que carros livres):<ul>${m.alerts.slice(0, 30).map((a) => `<li>${esc(a.category)} em ${brDay(a.date)}: faltam ${a.over_by} carro(s) — ${esc(a.reservations.join(', '))}</li>`).join('')}</ul></div>` : ''}
      <p class="muted small-note">Número = carros livres no dia. <b>+N?</b> = pedidos em análise (ainda não ocupam), ⏳ = lista de espera, ⛔ = há bloqueio. ${esc(m.note)}</p>
      ${m.capacity_source === 'frota' && (m.unmatched || []).length ? `<p class="small-note">⚠️ Carros da Frota sem categoria reconhecida (acerte a categoria do carro ou os apelidos na Precificação): ${esc(m.unmatched.map((v) => `${v.plate}${v.category ? ` (${v.category})` : ''}`).join(', '))}</p>` : ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Categoria</th><th>Frota</th>${m.capacity_source === 'frota' ? '<th title="Unidades da Tabela de preços (usadas na aprovação)">Tabela</th>' : ''}${m.dates.map((d) => `<th class="nowrap">${brDay(d).slice(0, 5)}</th>`).join('')}</tr>
      ${m.rows.map((r) => `<tr><td>${esc(r.category)}</td><td>${r.capacity}${r.in_maintenance ? ` <small class="muted" title="em manutenção">🔧${r.in_maintenance}</small>` : ''}</td>${m.capacity_source === 'frota' ? `<td class="muted">${r.capacity_table}</td>` : ''}${r.cells.map(cell).join('')}</tr>`).join('') || '<tr><td class="muted">Nenhuma categoria ativa.</td></tr>'}</table></div>`;
  }

  // ------------------------------------------------------------------ fechamento
  async function renderFechar(body) {
    body.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/rent/fechamentos'); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body.innerHTML = `<p class="muted small-note">Pedidos com o carro já devolvido na Frota e sem fechamento. A conferência soma atraso (com a tolerância das Regras), km excedente, combustível e avarias da vistoria;
      o que não tem valor cadastrado fica "a informar". Confirmar lança <b>uma conta a receber em aberto</b> no Financeiro (nada é cobrado nem enviado ao cliente).</p>
      <h4>A fechar</h4>${window.avisoTetoHtml?.({ ...r.a_fechar_teto, list: r.a_fechar }, 'locações a fechar', 'Aparecem as de devolução prevista mais antiga. Feche as que aparecem para as seguintes entrarem na lista.') || ''}<div class="table-wrap"><table class="table com-table"><tr><th>Pedido</th><th>Cliente</th><th>Devolução prevista</th><th>Devolvido</th><th>Placa</th><th></th></tr>
      ${r.a_fechar.map((x) => `<tr><td><a href="#" data-ro="${x.id}">${esc(x.code)}</a></td><td>${esc(x.customer_name)}</td><td>${fmtDT2(x.end_at)}</td><td>${brDay(x.returned_day)}</td><td>${esc(x.plate || '')}</td>
        <td><button type="button" class="btn small primary" data-rf="${x.id}">🧾 Conferir e fechar</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nada a fechar.</td></tr>'}</table></div>
      <div id="rfForm"></div>
      <h4>Fechamentos</h4>${window.avisoTetoHtml?.(r, 'fechamentos', 'Aparecem os fechados mais recentemente. Os anteriores estão na ficha de cada pedido (cartão Locação).') || ''}<div class="table-wrap"><table class="table com-table"><tr><th>Pedido</th><th>Cliente</th><th>Diárias</th><th>Cobranças</th><th>Créditos</th><th>Financeiro</th><th>Fechado</th><th></th></tr>
      ${r.list.map((c) => `<tr class="${c.status === 'cancelado' ? 'inactive' : ''}"><td><a href="#" data-ro="${c.reservation_id}">${esc(c.reservation_code)}</a></td><td>${esc(c.customer_name)}</td><td>${c.days_charged}/${c.days_contracted}</td>
        <td>${money(c.charges_cents)}</td><td>${money(c.credits_cents)}</td><td>${c.fin_entry_id ? esc(c.fin_status || '') : '—'}</td><td>${fmtDT2(c.closed_at)}<br><small class="muted">${esc(c.closed_by_name || '')}${c.status === 'cancelado' ? ' · CANCELADO' : ''}</small></td>
        <td>${c.status === 'fechado' && st.meta.perms.fechar ? `${window.lv187FormaPagamento ? `<button type="button" class="btn small" data-rp="${c.id}" title="Registrar como o cliente pagou (ou vai pagar) este fechamento. Só registro: não cobra nem dá baixa.">💳 Forma de pagamento</button> ` : ''}<button type="button" class="btn small danger" data-rc="${c.id}">Cancelar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nenhum fechamento.</td></tr>'}</table></div>
      <div id="rpForm"></div>`;
    // 191 (P-187b): forma de pagamento do encerramento na própria tela de fechamento — mesmo formulário e mesma rota de Cadastros LOCAVIA › Contratos e encerramento
    const formaPg = (id) => window.lv187FormaPagamento?.(id, $('#rpForm'), () => { const b = $('#rpForm'); if (b) b.innerHTML = '<p class="small-note">✅ Forma de pagamento registrada.</p>'; });
    body.onclick = async (e) => {
      const o = e.target.closest('[data-ro]'); if (o) { e.preventDefault(); comPane('comDetail'); openComDetail(Number(o.dataset.ro)); return; }
      const f = e.target.closest('[data-rf]'); if (f) { closingForm($('#rfForm'), Number(f.dataset.rf), (c) => renderFechar(body).then(() => { if (c?.id && c.net_cents > 0 && st.meta.perms.fechar) formaPg(c.id); })); $('#rfForm').scrollIntoView({ behavior: 'smooth' }); return; }
      const rp = e.target.closest('[data-rp]'); if (rp) { formaPg(Number(rp.dataset.rp)); return; }
      const c = e.target.closest('[data-rc]');
      if (c) {
        const reason = (await cxPrompt({ titulo: 'Locações', rotulo: 'Motivo do cancelamento do fechamento (a conta a receber em aberto também é cancelada):' })); if (!reason) return;
        try { await api(`/api/rent/fechamentos/${c.dataset.rc}/cancelar`, { method: 'POST', body: { reason } }); toast('Fechamento cancelado'); renderFechar(body); } catch (err) { fail(err); }
      }
    };
  }

  /** Formulário de conferência/fechamento de um pedido. */
  async function closingForm(el, rid, done) {
    await meta();
    const input = { returned_at: null, lavagem: '', amounts: {}, extras: [] };
    const draw = async () => {
      let p;
      try { p = await api(`/api/rent/reservas/${rid}/fechamento/simular`, { method: 'POST', body: input }); } catch (err) {
        // 192: a conta não abriu (ex.: carro devolvido no mesmo dia da retirada — "A devolução precisa ser depois da
        // retirada"). Antes a tela parava aqui, sem campo nenhum; agora a pessoa informa a devolução real e recalcula.
        el.innerHTML = `<div class="com-card"><p class="error">${esc(err.message)}</p>
          <div class="rep-filters"><label>Devolução real (data e hora) <input type="datetime-local" data-rf-ret value="${esc(input.returned_at || '')}"></label>
          <button type="button" class="btn small" data-rf-recalc>🔄 Recalcular</button></div>
          <p class="muted small-note">Informe a data e a hora em que o carro voltou e clique em Recalcular.</p></div>`;
        el.querySelector('[data-rf-recalc]').onclick = () => { input.returned_at = el.querySelector('[data-rf-ret]').value || null; draw(); };
        return;
      }
      if (p.existing) { el.innerHTML = `<p class="small-note">✅ Locação já fechada em ${fmtDT2(p.existing.closed_at)} (${money(p.existing.net_cents)}).</p>`; return; }
      input.returned_at = input.returned_at || toLocal(p.returned_at);
      el.innerHTML = `<div class="com-card"><b>🧾 Fechamento — ${esc(p.reservation.code)}</b> <small class="muted">${esc(p.reservation.customer_name)} · ${esc(p.reservation.category || '')}</small>
        ${p.blocking.map((x) => `<p class="error small-note">⛔ ${esc(x)}</p>`).join('')}${p.warnings.map((x) => `<p class="small-note">⚠️ ${esc(x)}</p>`).join('')}
        <div class="rep-filters">
          <label>Devolução real <input type="datetime-local" data-rf-ret value="${esc(input.returned_at)}"></label>
          <label>Lavagem <select data-rf-lav><option value="">não cobrar</option><option value="simples"${input.lavagem === 'simples' ? ' selected' : ''}>simples</option><option value="especial"${input.lavagem === 'especial' ? ' selected' : ''}>especial / higienização</option></select></label>
          <button type="button" class="btn small" data-rf-recalc>🔄 Recalcular</button>
        </div>
        <p class="small-note">Retirada ${fmtDT2(p.reservation.start_at)} → prevista ${fmtDT2(p.reservation.end_at)} · <b>${p.days_charged}</b> diária(s) cobradas de ${p.days_contracted} contratadas
          · km: ${p.km.driven ?? '—'} rodados${p.km.franchise != null ? `, franquia ${p.km.franchise}` : ' (livre)'}${p.fuel.missing_eighths ? ` · faltou ${p.fuel.missing_eighths}/8 de tanque` : ''}</p>
        <div class="table-wrap"><table class="table com-table"><tr><th>Item</th><th>Qtd.</th><th>Sugerido</th><th>Valor (R$)</th></tr>
        ${p.lines.map((l) => `<tr><td>${l.kind === 'credito' ? '(−) ' : ''}${esc(l.label)}${l.note ? `<br><small class="muted">${esc(l.note)}</small>` : ''}</td><td>${l.qty ?? ''}</td>
          <td>${l.suggested_cents == null ? '<span class="error">a informar</span>' : money(l.suggested_cents)}</td>
          <td><input data-rf-amt="${esc(l.key)}" inputmode="decimal" size="9" value="${reais(l.amount_cents)}" placeholder="0,00"></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nada a cobrar além do contratado.</td></tr>'}</table></div>
        <div class="rep-filters"><label>Item avulso <input data-rf-xl placeholder="ex.: pedágio, chave extra"></label><label>R$ <input data-rf-xv inputmode="decimal" size="8"></label>
          <label><select data-rf-xk><option value="cobranca">cobrança</option><option value="credito">crédito</option></select></label><button type="button" class="btn small" data-rf-xadd>➕</button></div>
        <p><b>Cobranças:</b> ${money(p.charges_cents)} · <b>Créditos:</b> ${money(p.credits_cents)} · <b>A lançar:</b> ${money(Math.max(0, p.net_cents))}${p.net_cents < 0 ? ` <span class="error">(crédito de ${money(-p.net_cents)} ao cliente: acerte pelo Financeiro)</span>` : ''}<br>
          <small class="muted">Contratado ${money(p.contracted_cents)}${p.extensions_cents ? ` (inclui prorrogações ${money(p.extensions_cents)})` : ''} · pago online ${money(p.paid_cents)} · saldo informativo ${money(p.balance_cents)}</small></p>
        ${p.missing.length ? `<p class="error small-note">Falta informar: ${esc(p.missing.join('; '))}</p>` : ''}
        ${st.meta.perms.fechar ? `<div class="rep-filters"><label>Vencimento <input type="date" data-rf-due value="${todayIso()}"></label>
          <label style="flex:1">Justificativa ${p.changed.length ? '<b class="error">(obrigatória: valores sugeridos alterados)</b>' : '(se mudar valores)'} <input data-rf-just style="width:100%"></label></div>
          <div class="bc-actions"><button type="button" class="btn primary" data-rf-ok${p.blocking.length ? ' disabled' : ''}>✅ Confirmar fechamento</button></div>` : '<p class="muted small-note">Só quem tem a permissão "Locações: fechar" confirma.</p>'}
      </div>`;
      // 192: só vira "valor informado pela pessoa" o que DIFERE do sugerido. Antes, todo campo preenchido era guardado
      // como alteração; ao mudar outra linha, a taxa administrativa (calculada sobre as cobranças) ficava presa no valor
      // antigo e o sistema ainda pedia justificativa por uma mudança que ninguém fez.
      const sugerido = Object.fromEntries(p.lines.map((l) => [l.key, l.suggested_cents]));
      const readAmounts = () => {
        for (const inp of el.querySelectorAll('[data-rf-amt]')) {
          const v = parseMoney(inp.value);
          if (Number.isNaN(v)) throw new Error(`Valor inválido em: ${inp.closest('tr').cells[0].textContent.slice(0, 60)}`);
          if (inp.value.trim() !== '' && v !== sugerido[inp.dataset.rfAmt]) input.amounts[inp.dataset.rfAmt] = v; else delete input.amounts[inp.dataset.rfAmt];
        }
        input.returned_at = el.querySelector('[data-rf-ret]').value;
        input.lavagem = el.querySelector('[data-rf-lav]').value;
      };
      el.querySelector('[data-rf-recalc]').onclick = () => { try { readAmounts(); draw(); } catch (err) { fail(err); } };
      el.querySelector('[data-rf-xadd]').onclick = () => {
        const label = el.querySelector('[data-rf-xl]').value.trim(); const v = parseMoney(el.querySelector('[data-rf-xv]').value);
        if (!label || v == null || Number.isNaN(v)) return dsToast('Informe a descrição e o valor do item avulso', 'warn');
        try { readAmounts(); } catch (err) { return fail(err); }
        input.extras.push({ label, amount_cents: v, kind: el.querySelector('[data-rf-xk]').value }); draw();
      };
      el.querySelector('[data-rf-ok]')?.addEventListener('click', async () => {
        try { readAmounts(); } catch (err) { return fail(err); }
        if (!(await dsConfirm({ titulo: 'Locações', texto: 'Confirmar o fechamento? As linhas ficam congeladas e a cobrança entra EM ABERTO no Financeiro (nada é enviado ao cliente).' }))) return;
        try {
          const fechado = await api(`/api/rent/reservas/${rid}/fechamento`, { method: 'POST', body: { ...input, justification: el.querySelector('[data-rf-just]').value, due_date: el.querySelector('[data-rf-due]').value } });
          toast('Locação fechada'); el.innerHTML = ''; done?.(fechado);
        } catch (err) { fail(err); }
      });
    };
    draw();
  }

  // ------------------------------------------------------------------ prorrogações
  async function decideExt(e, done) {
    const m = await meta();
    const dec = await cxEscolher({ titulo: 'Prorrogação', texto: `Pedido ${e.reservation_code || ''}: devolução ${fmtDT2(e.old_end_at)} → ${fmtDT2(e.new_end_at)} (+${e.new_days - e.old_days} diária(s), ${money(e.amount_cents)}).`, rotulo: 'Decisão', opcoes: [{ value: '1', label: 'Aprovar' }, { value: '2', label: 'Rejeitar' }], confirmar: 'Continuar' });
    if (dec !== '1' && dec !== '2') return;
    const justification = (await cxPrompt({ titulo: dec === '1' ? 'Aprovar prorrogação' : 'Rejeitar prorrogação', rotulo: 'Justificativa da decisão', obrigatorio: true, dica: 'Obrigatória. Fica registrada com o seu nome.' })); if (!justification) return; // 195 (P-192d): vazio avisa e o diálogo fica aberto
    const body = { decision: dec === '1' ? 'aprovar' : 'rejeitar', justification };
    if (dec === '1') {
      if (m.perms.contratos && e.contract_id) body.issue_amendment = (await dsConfirm({ titulo: 'Locações', texto: 'Emitir também o ADITIVO DE PRAZO do contrato (texto congelado, para aceite do cliente)?' }));
      if (m.perms.financeiro && e.amount_cents > 0) body.generate_charge = (await dsConfirm({ titulo: 'Locações', texto: `Lançar a cobrança de ${money(e.amount_cents)} EM ABERTO no Financeiro?` }));
    }
    try { await api(`/api/rent/prorrogacoes/${e.id}/decidir`, { method: 'POST', body }); toast('Decisão registrada'); done(); }
    catch (err) {
      if (err.data?.code !== 'SEM_DISPONIBILIDADE') return fail(err);
      if (!(await dsConfirm({ titulo: 'Locações', texto: `${err.message}\n\nAprovar com OVERBOOKING consciente?` }))) return;
      const r = (await cxPrompt({ titulo: 'Aprovar com overbooking', rotulo: 'Como a vaga será resolvida?', obrigatorio: true, min: 10, dica: 'Obrigatório, com pelo menos 10 letras.' })); if (!r) return;
      try { await api(`/api/rent/prorrogacoes/${e.id}/decidir`, { method: 'POST', body: { ...body, overbooking: true, overbooking_reason: r } }); toast('Prorrogação aprovada com overbooking'); done(); } catch (e2) { fail(e2); }
    }
  }
  async function renderProrr(body) {
    let r;
    try { r = await api('/api/rent/prorrogacoes?status=pendente'); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body.innerHTML = `<p class="muted small-note">Pedidos de prorrogação feitos no cartão "🗓️ Locação" do pedido. O valor dos dias a mais usa os preços congelados da proposta aprovada. Aprovar muda a devolução prevista do pedido e da saída do carro.</p>
      ${window.avisoTetoHtml?.(r, 'prorrogações aguardando decisão', 'Aparecem as pedidas mais recentemente. Decida as que aparecem para as demais entrarem na lista.') || ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Pedido</th><th>Cliente</th><th>Devolução</th><th>Valor</th><th>Pedido por</th><th></th></tr>
      ${r.list.map((e) => `<tr><td><a href="#" data-ro="${e.reservation_id}">${esc(e.reservation_code)}</a></td><td>${esc(e.customer_name)}</td><td>${fmtDT2(e.old_end_at)} → <b>${fmtDT2(e.new_end_at)}</b><br><small class="muted">${e.old_days} → ${e.new_days} diárias</small></td>
        <td>${money(e.amount_cents)}</td><td>${esc(e.requested_by_name || '')}${e.reason ? `<br><small class="muted">${esc(e.reason)}</small>` : ''}</td>
        <td>${st.meta.perms.aprovar ? `<button type="button" class="btn small primary" data-rd="${e.id}">Decidir</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma prorrogação aguardando decisão.</td></tr>'}</table></div>`;
    body.onclick = (ev) => {
      const o = ev.target.closest('[data-ro]'); if (o) { ev.preventDefault(); comPane('comDetail'); openComDetail(Number(o.dataset.ro)); return; }
      const d = ev.target.closest('[data-rd]'); if (d) decideExt(r.list.find((x) => x.id === Number(d.dataset.rd)), () => renderProrr(body));
    };
  }

  // ------------------------------------------------------------------ trocas de categoria (102)
  async function decideTroca(c, done) {
    const m = await meta();
    const abs = Math.abs(c.diff_cents);
    const what = c.kind === 'upgrade' ? `acréscimo de ${money(abs)}` : c.kind === 'downgrade' ? `redução de ${money(abs)}` : 'sem diferença de valor';
    const dec = await cxEscolher({ titulo: 'Troca de categoria', texto: `Pedido ${c.reservation_code || ''}: ${c.from_category} → ${c.to_category} a partir de ${fmtDT2(c.effective_at)}.\nCalculado pelos preços congelados: ${what} (${c.remaining_days} de ${c.total_days} diárias).`, rotulo: 'Decisão', opcoes: [{ value: '1', label: 'Aprovar' }, { value: '2', label: 'Rejeitar' }], confirmar: 'Continuar' });
    if (dec !== '1' && dec !== '2') return;
    const justification = (await cxPrompt({ titulo: dec === '1' ? 'Aprovar troca de veículo' : 'Rejeitar troca de veículo', rotulo: 'Justificativa da decisão', obrigatorio: true, dica: 'Obrigatória. Se mudar o valor, explique. Fica registrada com o seu nome.' })); if (!justification) return; // 195 (P-192d)
    const body = { decision: dec === '1' ? 'aprovar' : 'rejeitar', justification };
    if (dec === '1') {
      if (abs > 0) {
        const v = (await cxPrompt({ titulo: 'Locações', texto: `Valor decidido em R$ (${c.kind === 'upgrade' ? 'a cobrar; 0 = cortesia' : 'crédito ao cliente; 0 = não devolve'}):`, rotulo: 'Resposta', valor: reais(abs) }));
        if (v === null) return;
        const cents = parseMoney(v); if (cents == null || Number.isNaN(cents)) return dsToast('Valor inválido', 'warn');
        body.amount_cents = cents;
      }
      if (m.perms.contratos && c.contract_id) body.issue_amendment = (await dsConfirm({ titulo: 'Locações', texto: 'Emitir também o ADITIVO de troca de veículo (texto congelado, para aceite do cliente)?' }));
      if (m.perms.financeiro && c.kind === 'upgrade' && (body.amount_cents ?? abs) > 0) body.generate_charge = (await dsConfirm({ titulo: 'Locações', texto: `Lançar a cobrança de ${money(body.amount_cents ?? abs)} EM ABERTO no Financeiro?` }));
    }
    try { const out = await api(`/api/rent/trocas/${c.id}/decidir`, { method: 'POST', body }); toast('Decisão registrada'); if (out.car_out) dsToast('O carro está com o cliente: registre a troca do carro na Frota (devolução e nova saída).', 'warn'); done(); }
    catch (err) {
      if (err.data?.code !== 'SEM_DISPONIBILIDADE') return fail(err);
      if (!(await dsConfirm({ titulo: 'Locações', texto: `${err.message}\n\nAprovar com OVERBOOKING consciente?` }))) return;
      const r = (await cxPrompt({ titulo: 'Aprovar com overbooking', rotulo: 'Como a vaga será resolvida?', obrigatorio: true, min: 10, dica: 'Obrigatório, com pelo menos 10 letras.' })); if (!r) return;
      try { await api(`/api/rent/trocas/${c.id}/decidir`, { method: 'POST', body: { ...body, overbooking: true, overbooking_reason: r } }); toast('Troca aprovada com overbooking'); done(); } catch (e2) { fail(e2); }
    }
  }
  async function renderTrocas(body) {
    let r;
    try { r = await api('/api/rent/trocas?status=pendente'); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body.innerHTML = `<p class="muted small-note">Trocas de categoria pedidas no cartão "🗓️ Locação" do pedido. A diferença usa os preços congelados da proposta e os da Tabela para o veículo novo, proporcional às diárias que faltam. Quem aprova reservas decide o valor (0 = cortesia); nada é cobrado nem devolvido sozinho.</p>
      ${window.avisoTetoHtml?.(r, 'trocas aguardando decisão', 'Aparecem as pedidas mais recentemente. Decida as que aparecem para as demais entrarem na lista.') || ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Pedido</th><th>Cliente</th><th>Troca</th><th>Diferença</th><th>Pedido por</th><th></th></tr>
      ${r.list.map((c) => `<tr><td><a href="#" data-ro="${c.reservation_id}">${esc(c.reservation_code)}</a></td><td>${esc(c.customer_name)}</td><td>${esc(c.from_category)} → <b>${esc(c.to_category)}</b><br><small class="muted">a partir de ${fmtDT2(c.effective_at)} · ${c.remaining_days}/${c.total_days} diárias</small></td>
        <td>${esc(c.kind_label)}<br>${money(Math.abs(c.diff_cents))}</td><td>${esc(c.requested_by_name || '')}${c.reason ? `<br><small class="muted">${esc(c.reason)}</small>` : ''}</td>
        <td>${st.meta.perms.aprovar ? `<button type="button" class="btn small primary" data-rt="${c.id}">Decidir</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma troca aguardando decisão.</td></tr>'}</table></div>`;
    body.onclick = (ev) => {
      const o = ev.target.closest('[data-ro]'); if (o) { ev.preventDefault(); comPane('comDetail'); openComDetail(Number(o.dataset.ro)); return; }
      const d = ev.target.closest('[data-rt]'); if (d) decideTroca(r.list.find((x) => x.id === Number(d.dataset.rt)), () => renderTrocas(body));
    };
  }

  // ------------------------------------------------------------------ opções (102)
  async function renderOpcoes(body) {
    let o;
    try { o = await api('/api/rent/opcoes'); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    const perms = new Set(com.perms || []);
    body.innerHTML = `<p class="muted small-note">Opções da empresa. <b>Todas vêm desligadas</b>: desligadas, nada muda. Ligar é decisão do dono. Toda mudança fica na auditoria. O que cada opção faz: <button type="button" class="link" data-mn-ir="comercial/loc-opcoes">abrir o capítulo Locações › Opções no Manual</button>.</p>
      <div class="table-wrap"><table class="table com-table"><tr><th>Opção</th><th>Situação</th><th></th></tr>
      ${Object.entries(o).map(([k, x]) => `<tr><td>${esc(x.label)}</td><td>${x.on ? '<b>Ligada</b>' : 'Desligada'}</td>
        <td>${perms.has(x.perm) || state.me?.role === 'admin' ? `<button type="button" class="btn small${x.on ? ' danger' : ' primary'}" data-ro-k="${k}" data-ro-v="${x.on ? '0' : '1'}">${x.on ? 'Desligar' : 'Ligar'}</button>` : '<small class="muted">sem permissão</small>'}</td></tr>`).join('')}</table></div>`;
    body.onclick = async (e) => {
      const b = e.target.closest('[data-ro-k]'); if (!b) return;
      const ligar = b.dataset.roV === '1';
      if (!(await dsConfirm({ titulo: 'Locações', texto: `${ligar ? 'LIGAR' : 'Desligar'} a opção?\n\n${o[b.dataset.roK].label}` }))) return;
      try { await api(`/api/rent/opcoes/${b.dataset.roK}`, { method: 'PUT', body: { on: ligar } }); st.meta = null; await meta(); toast('Opção salva'); renderOpcoes(body); } catch (err) { fail(err); }
    };
  }

  // ------------------------------------------------------------------ lista de espera
  async function renderEspera(body) {
    let r;
    try { r = await api('/api/rent/espera'); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body.innerHTML = `${st.meta.perms.criar ? `<form class="rep-filters" id="rwForm"><label>Categoria <select name="category_id" required>${catOpts()}</select></label>
        <label>Retirada <input type="datetime-local" name="start_at" required></label><label>Devolução <input type="datetime-local" name="end_at" required></label>
        <label>Cliente <input name="customer_name" required></label><label>WhatsApp <input name="customer_phone"></label><label>CPF/CNPJ <input name="customer_doc"></label>
        <label>Obs. <input name="notes"></label><button class="btn primary">➕ Incluir na espera</button></form>` : ''}
      <p class="muted small-note">Ninguém é avisado sozinho: quando aparecer <b>✅ vaga</b>, avise o cliente e marque "Avisado"; "Converter" cria um pedido de reserva que passa pela aprovação normal.</p>
      ${window.avisoTetoHtml?.(r, 'pessoas na lista de espera', 'Aparecem as de retirada mais próxima. Encerre (Desistiu ou Converter) as que já passaram para as seguintes aparecerem.') || ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Cliente</th><th>Categoria</th><th>Período</th><th>Situação</th><th></th></tr>
      ${r.list.map((w) => `<tr><td>${esc(w.customer_name)}${w.customer_phone ? `<br><small class="muted">${esc(fmtTel(w.customer_phone))}</small>` : ''}</td><td>${esc(w.category_name || '')}</td>
        <td>${fmtDT2(w.start_at)} → ${fmtDT2(w.end_at)}${w.past ? ' <small class="error">(passou)</small>' : ''}</td>
        <td>${esc(w.status_label)} ${w.has_room ? '<b>✅ vaga</b>' : '<span class="muted">sem vaga</span>'}${w.notes ? `<br><small class="muted">${esc(w.notes)}</small>` : ''}</td>
        <td class="nowrap">${st.meta.perms.criar ? `<button type="button" class="btn small" data-rw="avisado" data-id="${w.id}">Avisado</button> <button type="button" class="btn small" data-rw="desistiu" data-id="${w.id}">Desistiu</button>
          <button type="button" class="btn small primary" data-rwc="${w.id}" data-cat="${w.category_id}">Converter</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Lista de espera vazia.</td></tr>'}</table></div>`;
    const form = $('#rwForm');
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      const b = Object.fromEntries(new FormData(form).entries());
      try { await api('/api/rent/espera', { method: 'POST', body: b }); toast('Incluído na lista de espera'); renderEspera(body); } catch (err) { fail(err); }
    };
    body.onclick = async (e) => {
      const s = e.target.closest('[data-rw]');
      if (s) { const notes = (await cxPrompt({ titulo: 'Locações', rotulo: 'Observação (opcional):' })) ?? null; try { await api(`/api/rent/espera/${s.dataset.id}/situacao`, { method: 'POST', body: { status: s.dataset.rw, notes } }); renderEspera(body); } catch (err) { fail(err); } return; }
      const c = e.target.closest('[data-rwc]'); if (!c) return;
      const models = (com.cat?.models || []).filter((m) => m.active && String(m.category_id) === c.dataset.cat);
      if (!models.length) return dsToast('Nenhum veículo ativo desta categoria na Tabela de preços.', 'warn');
      const i = Number(await cxEscolher({ titulo: 'Converter em pedido', rotulo: 'Veículo do pedido', opcoes: models.map((m, k) => ({ value: String(k + 1), label: `${m.brand} ${m.model}${m.year ? ` ${m.year}` : ''}` })), valor: '1' }));
      const m = models[i - 1]; if (!m) return;
      const km = (await cxPrompt({ titulo: 'Locações', rotulo: 'Pacote de km (1, 100, 300, 1000 ou livre):', valor: '300' })); if (!km) return;
      try { const out = await api(`/api/rent/espera/${c.dataset.rwc}/converter`, { method: 'POST', body: { model_id: m.id, km_package: km } }); toast(`Pedido ${out.reservation.code} criado`); comPane('comDetail'); openComDetail(out.reservation.id); } catch (err) { fail(err); }
    };
  }

  // ------------------------------------------------------------------ bloqueios
  async function renderBloq(body) {
    let r;
    try { r = await api('/api/rent/bloqueios'); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    const can = st.meta.perms.gerenciar;
    body.innerHTML = `${can ? `<form class="rep-filters" id="rbForm"><label>Categoria <select name="category_id" required>${catOpts()}</select></label>
        <label>Início <input type="datetime-local" name="start_at" required></label><label>Fim <input type="datetime-local" name="end_at" required></label>
        <label>Carros <input type="number" name="qty" min="1" value="1" style="width:5em"></label><label style="flex:1">Motivo <input name="reason" required minlength="5" placeholder="ex.: revisão programada, evento, carro separado para licitação"></label>
        <button class="btn primary">⛔ Bloquear</button></form>` : '<p class="muted small-note">Só quem tem a permissão "Locações: bloquear" cria ou remove bloqueios.</p>'}
      <p class="muted small-note">O bloqueio tira vagas da categoria no período: a aprovação de pedidos e o Lion passam a considerar menos carros. Reservas já aprovadas não são canceladas; se faltar carro, o mapa mostra overbooking.</p>
      ${window.avisoTetoHtml?.(r, 'bloqueios ativos', 'Aparecem os de início mais próximo.') || ''}
      <div class="table-wrap"><table class="table com-table"><tr><th>Categoria</th><th>Período</th><th>Carros</th><th>Motivo</th><th>Por</th><th></th></tr>
      ${r.list.map((b) => `<tr><td>${esc(b.category_name || '')}</td><td>${fmtDT2(b.start_at)} → ${fmtDT2(b.end_at)}</td><td>${b.qty}</td><td>${esc(b.reason)}</td><td>${esc(b.created_by_name || '')}</td>
        <td>${can ? `<button type="button" class="btn small danger" data-rbx="${b.id}">Remover</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhum bloqueio ativo.</td></tr>'}</table></div>`;
    const form = $('#rbForm');
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const out = await api('/api/rent/bloqueios', { method: 'POST', body: Object.fromEntries(new FormData(form).entries()) });
        if (out.overbooking) dsToast('Atenção: com este bloqueio, há mais reservas aprovadas do que carros livres no período (overbooking). Veja o mapa de disponibilidade.', 'warn');
        toast('Bloqueio criado'); renderBloq(body);
      } catch (err) { fail(err); }
    };
    body.onclick = async (e) => {
      const x = e.target.closest('[data-rbx]'); if (!x) return;
      const reason = (await cxPrompt({ titulo: 'Locações', rotulo: 'Motivo da remoção do bloqueio:' })); if (!reason) return;
      try { await api(`/api/rent/bloqueios/${x.dataset.rbx}/remover`, { method: 'POST', body: { reason } }); toast('Bloqueio removido'); renderBloq(body); } catch (err) { fail(err); }
    };
  }

  // ------------------------------------------------------------------ regras
  async function renderRegras(body) {
    let r;
    try { r = await api('/api/rent/regras'); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    const can = st.meta.perms.regras;
    const row = (id, name, x = {}) => `<tr data-rr="${id}"><td>${esc(name)}</td>
      ${['fuel_eighth_cents', 'wash_cents', 'wash_special_cents'].map((k) => `<td><input data-k="${k}" inputmode="decimal" size="8" value="${reais(x[k])}"${can ? '' : ' disabled'} placeholder="${id ? 'padrão' : '—'}"></td>`).join('')}
      <td><input data-k="late_tolerance_min" type="number" min="0" max="1440" style="width:6em" value="${x.late_tolerance_min ?? ''}"${can ? '' : ' disabled'} placeholder="${id ? 'padrão' : '0'}"></td>
      <td>${can ? '<button type="button" class="btn small" data-rrs>Salvar</button>' : ''}</td></tr>`;
    body.innerHTML = `<p class="muted small-note">Valores usados na conferência do fechamento. Nada é inventado: sem valor cadastrado, a linha fica "a informar" e a pessoa digita.
      A linha da categoria vale sobre a padrão; em branco, usa a padrão. Editar: quem edita a Tabela de preços.</p>
      <div class="table-wrap"><table class="table com-table"><tr><th></th><th>Combustível por 1/8 (R$)</th><th>Lavagem (R$)</th><th>Lavagem especial (R$)</th><th>Tolerância de atraso (min)</th><th></th></tr>
      ${row(0, 'Padrão da empresa', r.default)}${r.categories.map((c) => row(c.id, c.name, c.rule || {})).join('')}</table></div>`;
    body.onclick = async (e) => {
      const b = e.target.closest('[data-rrs]'); if (!b) return;
      const tr = b.closest('tr'); const out = {};
      for (const inp of tr.querySelectorAll('[data-k]')) {
        if (inp.dataset.k === 'late_tolerance_min') { out.late_tolerance_min = inp.value === '' ? null : Number(inp.value); continue; }
        const v = parseMoney(inp.value); if (Number.isNaN(v)) return dsToast('Valor inválido', 'warn');
        out[inp.dataset.k] = v;
      }
      try { await api(`/api/rent/regras/${tr.dataset.rr}`, { method: 'PUT', body: out }); toast('Regras salvas'); } catch (err) { fail(err); }
    };
  }

  // ------------------------------------------------------------------ quem pode (administrador)
  async function renderQuem(body) {
    let users;
    try { users = await api('/api/users'); } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    const P = [['locacoes.gerenciar', 'Bloqueia vagas'], ['locacoes.fechar', 'Fecha locações']];
    const has = (u, p) => JSON.parse(u.permissions || '[]').includes(p);
    body.innerHTML = `<p class="muted small-note">Permissões só de pessoas (o Lion nunca recebe). Prorrogação: pede quem cria pedidos; decide quem aprova reservas.</p>
      <div class="table-wrap"><table class="table com-table"><tr><th>Pessoa</th>${P.map(([, l]) => `<th>${l}</th>`).join('')}</tr>
      ${users.filter((u) => u.active).map((u) => `<tr><td>${esc(u.name)}</td>${P.map(([p]) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${has(u, p) ? 'on' : ''}" data-rq="${p}" data-id="${u.id}">${has(u, p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}</tr>`).join('')}</table></div>`;
    body.onclick = async (e) => {
      const b = e.target.closest('[data-rq]'); if (!b) return;
      const u = users.find((x) => x.id === Number(b.dataset.id)); const cur = JSON.parse(u.permissions || '[]'); const p = b.dataset.rq;
      const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p];
      try { await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } }); renderQuem(body); } catch (err) { fail(err); }
    };
  }

  // ------------------------------------------------------------------ cartão no detalhe do pedido
  window.rentResvBox = async (d, reload) => {
    if (!['aprovada', 'aguardando_pagamento', 'confirmada'].includes(d.status)) return;
    let m; try { m = await meta(); } catch { return; }
    const anchor = $('#cdLocal') || $('#cdContract'); if (!anchor) return;
    let box = $('#cdRent');
    if (!box) { box = document.createElement('div'); box.id = 'cdRent'; box.className = 'com-card'; anchor.insertAdjacentElement('afterend', box); }
    let ext = []; let pv = null;
    try { ext = (await api(`/api/rent/reservas/${d.id}/prorrogacoes`)).list; } catch { /* segue */ }
    try { pv = await api(`/api/rent/reservas/${d.id}/fechamento/simular`, { method: 'POST', body: {} }); } catch { /* segue */ }
    let trocas = []; let un = null;
    try { trocas = (await api(`/api/rent/reservas/${d.id}/trocas`)).list; } catch { /* segue */ }
    try { un = await api(`/api/rent/reservas/${d.id}/unidade`); } catch { /* segue */ }
    const closed = pv?.existing;
    box.innerHTML = `<b>🗓️ Locação</b> <small class="muted">devolução prevista ${fmtDT2(d.end_at)}</small>
      ${ext.length ? `<ul class="com-hist">${ext.map((e) => `<li>⏩ ${fmtDT2(e.old_end_at)} → <b>${fmtDT2(e.new_end_at)}</b> · ${money(e.amount_cents)} · ${esc(e.status_label)}${e.overbooking ? ' · <span class="error">overbooking</span>' : ''}${e.decision_note ? ` <small class="muted">“${esc(e.decision_note)}”</small>` : ''}
        ${e.status === 'pendente' && m.perms.aprovar ? ` <button type="button" class="btn small primary" data-rx-dec="${e.id}">Decidir</button>` : ''}</li>`).join('')}</ul>` : ''}
      ${trocas.length ? `<ul class="com-hist">${trocas.map((c) => `<li>🔁 ${esc(c.from_category)} → <b>${esc(c.to_category)}</b> · ${esc(c.kind_label)} ${money(c.status === 'aprovada' ? c.agreed_cents : Math.abs(c.diff_cents))} · ${esc(c.status_label)}${c.overbooking ? ' · <span class="error">overbooking</span>' : ''}${c.decision_note ? ` <small class="muted">“${esc(c.decision_note)}”</small>` : ''}
        ${c.status === 'pendente' && m.perms.aprovar ? ` <button type="button" class="btn small primary" data-rx-tdec="${c.id}">Decidir</button>` : ''}</li>`).join('')}</ul>` : ''}
      ${un ? `<p class="small-note">🏢 Unidade: <b>${esc(un.unit_name || 'não informada')}</b>${un.from_pickup ? ' <small class="muted">(a de retirada)</small>' : ''}${m.perms.criar && !closed ? ' <button type="button" class="btn small" data-rx-unit>Alterar</button>' : ''}</p>` : ''}
      ${closed ? `<p class="small-note">✅ Locação fechada em ${fmtDT2(closed.closed_at)} · ${money(closed.net_cents)}${m.perms.fechar && window.lv187FormaPagamento ? ' <button type="button" class="btn small" data-rx-fp>💳 Forma de pagamento</button>' : ''}</p>` : ''}
      <div class="com-dec">${!closed && m.perms.criar ? '<button type="button" class="btn small" data-rx-ext>⏩ Prorrogar</button> <button type="button" class="btn small" data-rx-troca>🔁 Trocar categoria</button>' : ''}
        ${!closed && pv && !pv.blocking.length && pv.uses.length ? '<button type="button" class="btn small primary" data-rx-close>🧾 Conferir e fechar</button>' : ''}</div>
      <div data-rx-form></div>`;
    box.querySelector('[data-rx-close]')?.addEventListener('click', () => closingForm(box.querySelector('[data-rx-form]'), d.id, reload));
    // 191 (P-187b): forma de pagamento do encerramento (só registro) também no cartão do pedido já fechado
    box.querySelector('[data-rx-fp]')?.addEventListener('click', () => window.lv187FormaPagamento(closed.id, box.querySelector('[data-rx-form]'), () => { box.querySelector('[data-rx-form]').innerHTML = '<p class="small-note">✅ Forma de pagamento registrada.</p>'; }));
    box.querySelectorAll('[data-rx-dec]').forEach((b) => b.onclick = () => decideExt({ ...ext.find((x) => x.id === Number(b.dataset.rxDec)), reservation_code: d.code }, reload));
    box.querySelectorAll('[data-rx-tdec]').forEach((b) => b.onclick = () => decideTroca({ ...trocas.find((x) => x.id === Number(b.dataset.rxTdec)), reservation_code: d.code }, reload));
    box.querySelector('[data-rx-unit]')?.addEventListener('click', async () => {
      const us = m.units || [];
      if (!us.length) return dsToast('Nenhuma unidade cadastrada (Empresas › Unidades).', 'warn');
      const pick = await cxEscolher({ titulo: 'Unidade do pedido', texto: 'Vale também para o contrato ativo.', rotulo: 'Unidade', opcoes: [{ value: '0', label: 'Sem unidade (vale a de retirada)' }, ...us.map((u, i) => ({ value: String(i + 1), label: u.name }))], valor: '1' });
      if (pick === null) return;
      const i = Number(pick); if (!Number.isInteger(i) || i < 0 || i > us.length) return dsToast('Opção inválida', 'warn');
      try { await api(`/api/rent/reservas/${d.id}/unidade`, { method: 'PUT', body: { unit_id: i ? us[i - 1].id : null } }); toast('Unidade salva'); reload?.(); } catch (err) { fail(err); }
    });
    box.querySelector('[data-rx-troca]')?.addEventListener('click', async () => {
      const models = (com.cat?.models || []).filter((x) => x.active && x.category_id !== d.category_id);
      if (!models.length) return dsToast('Nenhum veículo ativo de outra categoria na Tabela de preços.', 'warn');
      const catOf = (id) => (com.cat?.categories || []).find((c) => c.id === id)?.name || '';
      const i = Number(await cxEscolher({ titulo: 'Trocar de categoria', rotulo: 'Trocar para qual veículo (outra categoria)?', opcoes: models.map((x, k) => ({ value: String(k + 1), label: `${catOf(x.category_id)}: ${x.brand} ${x.model}${x.year ? ` ${x.year}` : ''}` })), valor: '1' }));
      const to = models[i - 1]; if (!to) return;
      // 201 (P-200e): campo de data e hora nativo (seletor no celular); o leitor abaixo continua aceitando o que vier digitado
      const when = (await cxPrompt({ titulo: 'Trocar de categoria', texto: 'A partir de quando? Em branco = agora (ou a retirada, se o carro ainda não saiu).', rotulo: 'Data e hora da troca', dica: 'dd/mm/aaaa hh:mm, horário de Cuiabá', tipo: 'datahora', valor: '' }));
      if (when === null) return;
      const effective_at = when.trim() ? lerDataHora(when) : undefined;
      if (effective_at === null) return dsToast('Data não reconhecida. Informe como 27/12/2026 13:00.', 'warn');
      try {
        const sim = await api(`/api/rent/reservas/${d.id}/trocas/simular`, { method: 'POST', body: { model_id: to.id, effective_at } });
        const vaga = sim.availability.ok ? 'há carro livre da categoria nova' : `SEM carro livre da categoria nova (${sim.availability.occupied} reservado(s), ${sim.availability.blocked} bloqueado(s) de ${sim.availability.capacity})`;
        if (!(await dsConfirm({ titulo: 'Locações', texto: `${sim.from.category} → ${sim.to.category} (${sim.to.model}) a partir de ${fmtDT2(sim.effective_at)}.\n${sim.kind_label}: ${money(Math.abs(sim.diff_cents))} (${sim.remaining_days} de ${sim.total_days} diárias; preços congelados da proposta × Tabela do veículo novo).\nDisponibilidade: ${vaga}.\n\nPedir a troca? Quem aprova reservas decide.` }))) return;
        const reason = (await cxPrompt({ titulo: 'Locações', rotulo: 'Motivo / observação (opcional):' })) || '';
        await api(`/api/rent/reservas/${d.id}/trocas`, { method: 'POST', body: { model_id: to.id, effective_at, reason } });
        toast('Troca de categoria pedida'); reload?.();
      } catch (err) { fail(err); }
    });
    box.querySelector('[data-rx-ext]')?.addEventListener('click', async () => {
      const v = (await cxPrompt({ titulo: 'Prorrogar a locação', rotulo: 'Nova data e hora de devolução', dica: 'dd/mm/aaaa hh:mm, horário de Cuiabá', tipo: 'datahora', valor: toLocal(d.end_at + 86400) })); // 201 (P-200e)
      if (!v) return;
      const new_end_at = lerDataHora(v);
      if (!new_end_at) return dsToast('Data não reconhecida. Informe como 30/12/2026 13:00.', 'warn');
      try {
        const sim = await api(`/api/rent/reservas/${d.id}/prorrogacoes/simular`, { method: 'POST', body: { new_end_at } });
        const vaga = sim.availability.ok ? 'há carro livre no período a mais' : `SEM carro livre no período a mais (${sim.availability.occupied} reservado(s), ${sim.availability.blocked} bloqueado(s) de ${sim.availability.capacity})`;
        if (!(await dsConfirm({ titulo: 'Locações', texto: `Prorrogar de ${sim.old_days} para ${sim.new_days} diárias.\nValor dos dias a mais (preço congelado da proposta): ${money(sim.amount_cents)}\nDisponibilidade: ${vaga}.\n\nPedir a prorrogação? Quem aprova reservas decide.` }))) return;
        const reason = (await cxPrompt({ titulo: 'Locações', rotulo: 'Motivo / observação (opcional):' })) || '';
        await api(`/api/rent/reservas/${d.id}/prorrogacoes`, { method: 'POST', body: { new_end_at, reason } });
        toast('Prorrogação pedida'); reload?.();
      } catch (err) { fail(err); }
    });
  };

  // aba do Comercial
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#comTabs [data-cpane="comRent"]'); if (b) open();
  });
})();
