// Contratos a vencer, renovação e aditivos (Missão M05); CNPJ emissor do contrato e
// retirada/devolução ligadas à reserva (migração 070: ctxEscolherEmissor, ctxCheckout, ckSaidaBox).
// - Comercial › Contratos › "⏰ A vencer": contratos ativos terminando, com o botão "Renovar"
//   (cria um pedido de reserva novo, que passa pela aprovação normal).
// - No cartão "📄 Contrato" do pedido: seção "Aditivos" (documento próprio que altera o contrato
//   vigente; não confundir com renovação).
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, money, fmtDT2, com, openComDetail, CT_ST.
(() => {
  const AD_ST = { emitido: 'st-sched', aceito: 'st-done', assinado: 'st-done', cancelado: 'st-cancel' };
  const AD_TYPES_FALLBACK = { troca_veiculo: 'Troca de veículo', inclusao_condutor: 'Inclusão de condutor', exclusao_condutor: 'Exclusão de condutor', alteracao_valor: 'Alteração de valor', alteracao_prazo: 'Alteração de prazo', outro: 'Outro assunto' };
  let adTypes = null;
  const ctx = { dias: 15 };
  const fail = (err) => alert(err.message);
  const todayIso = () => new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10); // Cuiabá
  const parseMoney = (v) => {
    const s = String(v ?? '').replace(/[R$\s]/g, '');
    if (!s) return null;
    const neg = s.startsWith('-');
    const n = Number(s.replace(/^[-+]/, '').includes(',') ? s.replace(/^[-+]/, '').replace(/\./g, '').replace(',', '.') : s.replace(/^[-+]/, ''));
    return Number.isFinite(n) ? Math.round(n * 100) * (neg ? -1 : 1) : NaN;
  };
  const fmtDay = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const daysTxt = (x) => (x.vencido ? `<span class="error">venceu há ${Math.abs(Math.floor((x.end_at - Date.now() / 1000) / 86400))} dia(s)</span>` : x.days_left <= 1 ? '<b class="error">hoje/amanhã</b>' : `${x.days_left} dia(s)`);

  // ------------------------------------------------------------- A vencer
  async function renderVencer(body) {
    body.innerHTML = `<div class="rep-filters">
        <label>Terminando em <select id="ctxDias">${[7, 15, 30, 60].map((n) => `<option value="${n}"${n === ctx.dias ? ' selected' : ''}>até ${n} dias</option>`).join('')}</select></label>
      </div>
      <p class="muted small-note">Contratos <b>aceitos ou assinados</b> (o último de cada série) cuja locação termina no período escolhido, e os que já terminaram há até 30 dias sem renovação.
        <b>Renovar</b> cria um pedido de reserva novo, copiado do anterior (mesmo cliente, modelo, km, proteção e adicionais), começando no fim do período atual e com a mesma duração.
        O preço é recalculado pela tabela e o pedido passa pela aprovação normal. Ao emitir o contrato desse pedido, ele sai com o mesmo número-base e o próximo sufixo (ex.: 3218/1 → 3218/2).
        Renovação <b>não</b> é aditivo.</p>
      <div class="table-wrap"><table class="table com-table" id="ctxTable"><tr><td class="muted">Carregando…</td></tr></table></div>`;
    $('#ctxDias').onchange = (e) => { ctx.dias = Number(e.target.value) || 15; load(); };
    const canRenew = com.perms.has('reservas.criar');
    const load = async () => {
      let r;
      try { r = await api(`/api/contracts/vencendo?dias=${ctx.dias}`); } catch (err) { $('#ctxTable').innerHTML = `<tr><td class="error">${esc(err.message)}</td></tr>`; return; }
      $('#ctxTable').innerHTML = '<tr><th>Contrato</th><th>Cliente</th><th>Veículo</th><th>Fim da locação</th><th>Faltam</th><th>Renovação</th><th></th></tr>'
        + (r.list.map((x) => `<tr data-ctx-row="${x.id}">
          <td><b>${esc(x.number)}</b><br><small class="muted">${esc(x.reservation_code)} · ${esc(x.status === 'aceito' ? 'aceito' : 'assinado')}</small></td>
          <td>${esc(x.customer_name || '')}${x.phone ? `<br><small class="muted">${esc(x.phone)}</small>` : ''}</td>
          <td>${esc(x.vehicle || '—')}${x.category ? `<br><small class="muted">${esc(x.category)}</small>` : ''}</td>
          <td>${fmtDay(x.end_at)}</td>
          <td>${daysTxt(x)}</td>
          <td>${x.renovacao ? `<a href="#" data-ctx-open="${x.renovacao.reservation_id}">${esc(x.renovacao.code)}</a><br><small class="muted">${esc(x.renovacao.status_label || x.renovacao.status)}</small>` : '<span class="muted">não</span>'}</td>
          <td class="nowrap"><button type="button" class="btn small" data-ctx-open="${x.reservation_id}">Abrir</button>
            ${!x.renovacao && canRenew ? `<button type="button" class="btn small primary" data-ctx-renew="${x.id}">🔁 Renovar</button>` : ''}
            <button type="button" class="btn small" data-tk-new data-tk-type="contrato" data-tk-ref="${esc(x.number)}" data-tk-title="Renovação do contrato ${esc(x.number)}: ">📋 Tarefa</button></td>
        </tr>`).join('') || `<tr><td colspan="7" class="muted">Nenhum contrato ativo terminando em até ${ctx.dias} dias.</td></tr>`);
      $('#ctxTable').onclick = async (e) => {
        const o = e.target.closest('[data-ctx-open]');
        if (o) { e.preventDefault(); openComDetail(Number(o.dataset.ctxOpen)); return; }
        const b = e.target.closest('[data-ctx-renew]');
        if (!b) return;
        const x = r.list.find((y) => y.id === Number(b.dataset.ctxRenew));
        const dur = x.end_at - x.start_at;
        if (!confirm(`Preparar a renovação do contrato ${x.number}?\n\nSerá criado um pedido de reserva novo para ${x.customer_name || 'o cliente'}:\nretirada ${fmtDay(x.end_at)} → devolução ${fmtDay(x.end_at + dur)}\n(mesmo veículo, km, proteção e adicionais; preço pela tabela atual).\n\nVocê pode alterar a proposta antes de aprovar.`)) return;
        b.disabled = true;
        try {
          const novo = await api(`/api/contracts/${x.id}/renovar`, { method: 'POST', body: {} });
          toast(`Pedido de renovação ${novo.code} criado`);
          openComDetail(novo.id);
        } catch (err) {
          b.disabled = false;
          if (err.data?.code === 'RENOVACAO_EXISTE' && err.data?.reservation_id) { if (confirm(`${err.message}\n\nAbrir o pedido?`)) openComDetail(err.data.reservation_id); } else fail(err);
        }
      };
    };
    load();
  }

  // ------------------------------------------------------------- Aditivos
  async function types() {
    if (adTypes) return adTypes;
    try { adTypes = (await api('/api/contracts/aditivos/meta')).types; } catch { adTypes = AD_TYPES_FALLBACK; }
    return adTypes;
  }
  /** Monta a seção "Aditivos" dentro do cartão do contrato. el = contêiner; k = contrato; d = pedido. */
  async function renderAditivos(el, k, d) {
    if (!el || !k) return;
    const can = com.perms.has('contratos.emitir');
    const vigente = ['aceito', 'assinado'].includes(k.status);
    let list;
    try { list = (await api(`/api/contracts/${k.id}/aditivos`)).list; } catch (err) { el.innerHTML = `<small class="error">${esc(err.message)}</small>`; return; }
    if (!list.length && !(vigente && can)) { el.innerHTML = ''; return; }
    const T = await types();
    el.innerHTML = `<div class="ctx-adit"><b>📎 Aditivos</b> <small class="muted">(alteram este contrato; renovação é outro contrato)</small>
      ${list.map((a) => `<div class="ct-item${a.status === 'cancelado' ? ' ct-old' : ''}">
        <div><b>${esc(a.number)}</b> <span class="bc-st ${AD_ST[a.status] || ''}">${esc(a.status_label)}</span> <small class="muted">${esc(a.type_label)} · vale a partir de ${esc(String(a.effective_date).split('-').reverse().join('/'))}${a.value_delta_cents != null ? ` · ${a.value_delta_cents >= 0 ? '+' : '−'}${money(Math.abs(a.value_delta_cents))}` : ''} · ${fmtDT2(a.created_at)}</small></div>
        ${a.status === 'aceito' ? `<small>Aceito em ${fmtDT2(a.accepted_at)} · ${esc(a.accepted_doc || '')}</small>` : ''}
        ${a.status === 'cancelado' ? `<small class="muted">Motivo: ${esc(a.cancel_reason || '')}</small>` : ''}
        ${a.intact === false ? '<small class="error">ATENÇÃO: o texto não confere com o código de verificação.</small>' : ''}
        <div class="com-dec">
          <button type="button" class="btn small" data-ad-open="${a.id}">👁️ Ver / imprimir</button>
          ${can && a.status === 'emitido' && k.status !== 'cancelado' ? `${d?.chat_id ? `<button type="button" class="btn small primary" data-ad-send="${a.id}">📲 Enviar para aceite</button>` : ''}
            <button type="button" class="btn small" data-ad-link="${a.id}">🔗 Copiar link de aceite</button>
            <label class="btn small">✍️ Assinado em papel<input type="file" accept="image/*,application/pdf" data-ad-signed="${a.id}" hidden></label>` : ''}
          ${can && a.status !== 'cancelado' ? `<button type="button" class="btn small danger" data-ad-cancel="${a.id}">Cancelar</button>` : ''}
        </div>
        ${a.link_active ? `<small class="muted">🔗 Link de aceite ativo até ${fmtDT2(a.link_expires_at)}</small>` : ''}
      </div>`).join('')}
      ${vigente && can ? `<div class="com-dec"><button type="button" class="btn small" data-ad-new>➕ Aditivo</button></div>
      <form class="ctx-ad-form hidden com-col" data-ad-form>
        <label class="bc-field">Tipo <select name="type">${Object.entries(T).map(([key, v]) => `<option value="${esc(key)}">${esc(v)}</option>`).join('')}</select></label>
        <label class="bc-field">Vale a partir de <input type="date" name="effective_date" value="${todayIso()}" required></label>
        <label class="bc-field">Texto do aditivo (o que muda no contrato) <textarea name="description" rows="5" required minlength="10" placeholder="Ex.: Fica substituído o veículo Fiat Mobi pelo veículo Renault Kwid, placa ABC1D23, a partir desta data, mantidas as demais condições."></textarea></label>
        <label class="bc-field">Diferença de valor (R$, opcional; negativo para redução) <input name="value_delta" inputmode="decimal" placeholder="ex.: 150,00 ou -80,00"></label>
        <p class="muted small-note">O texto fica congelado depois de emitido (com código SHA-256). Para corrigir, cancele com o motivo e emita outro: o número não é reaproveitado.</p>
        <div class="bc-actions"><button class="btn primary">📎 Emitir aditivo</button> <button type="button" class="btn" data-ad-close>Fechar</button></div>
      </form>` : ''}
    </div>`;
    const reload = () => renderAditivos(el, k, d);
    const form = el.querySelector('[data-ad-form]');
    el.querySelector('[data-ad-new]')?.addEventListener('click', () => form.classList.toggle('hidden'));
    el.querySelector('[data-ad-close]')?.addEventListener('click', () => form.classList.add('hidden'));
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target.elements;
        const delta = parseMoney(f.value_delta.value);
        if (Number.isNaN(delta)) return alert('Diferença de valor inválida');
        if (!confirm(`Emitir o aditivo ao contrato ${k.number}?\nO texto fica congelado depois de emitido.`)) return;
        try {
          const a = await api(`/api/contracts/${k.id}/aditivos`, { method: 'POST', body: { type: f.type.value, effective_date: f.effective_date.value, description: f.description.value, value_delta_cents: delta } });
          toast(`${a.number} emitido`); reload();
        } catch (err) { fail(err); }
      };
    }
    el.querySelectorAll('[data-ad-open]').forEach((b) => b.onclick = () => window.open(`/api/contracts/${k.id}/aditivos/${b.dataset.adOpen}/print`, '_blank', 'noopener'));
    el.querySelectorAll('[data-ad-send]').forEach((b) => b.onclick = async () => {
      if (!confirm('Enviar o link do aditivo para o cliente pelo WhatsApp? Um link enviado antes deixa de valer.')) return;
      try { await api(`/api/contracts/${k.id}/aditivos/${b.dataset.adSend}/send`, { method: 'POST' }); toast('Link do aditivo enviado'); reload(); } catch (err) { fail(err); }
    });
    el.querySelectorAll('[data-ad-link]').forEach((b) => b.onclick = async () => {
      if (!confirm('Gerar um link de aceite novo? Um link enviado antes deixa de valer.')) return;
      try {
        const { url } = await api(`/api/contracts/${k.id}/aditivos/${b.dataset.adLink}/link`, { method: 'POST' });
        try { await navigator.clipboard.writeText(url); toast('Link copiado'); } catch { prompt('Copie o link:', url); }
        reload();
      } catch (err) { fail(err); }
    });
    el.querySelectorAll('[data-ad-signed]').forEach((inp) => inp.onchange = async () => {
      const file = inp.files[0]; if (!file) return;
      if (!confirm(`Registrar "${file.name}" como o aditivo assinado em papel?`)) { inp.value = ''; return; }
      const fd = new FormData(); fd.append('file', file);
      try { await api(`/api/contracts/${k.id}/aditivos/${inp.dataset.adSigned}/signed`, { method: 'POST', body: fd }); toast('Aditivo assinado registrado'); reload(); }
      catch (err) { fail(err); inp.value = ''; }
    });
    el.querySelectorAll('[data-ad-cancel]').forEach((b) => b.onclick = async () => {
      const reason = prompt('Motivo do cancelamento do aditivo (obrigatório). O registro fica guardado:'); if (!reason) return;
      try { await api(`/api/contracts/${k.id}/aditivos/${b.dataset.adCancel}/cancel`, { method: 'POST', body: { reason } }); toast('Aditivo cancelado'); reload(); } catch (err) { fail(err); }
    });
  }

  // ------------------------------------------------------------- CNPJ emissor (Multiempresa)
  const fmtCnpj = (c) => String(c || '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  /** Pergunta qual empresa do grupo emite o contrato. null = padrão (Ajustes do contrato, como sempre); false = desistiu. */
  async function escolherEmissor() {
    let r;
    try { r = await api('/api/contracts/emissores'); } catch (err) { fail(err); return false; }
    const outras = r.list.filter((e) => !e.same_as_ajustes);
    if (!outras.length) return null; // só existe a empresa de Ajustes do contrato: nada a escolher
    const pick = prompt(`Qual empresa do grupo (CNPJ) emite este contrato?\n\n0 — ${r.ajustes.razao || 'Dados de Ajustes do contrato'}${r.ajustes.cnpj ? ` (CNPJ ${fmtCnpj(r.ajustes.cnpj)})` : ''} — padrão\n`
      + `${outras.map((e, i) => `${i + 1} — ${e.razao} (CNPJ ${fmtCnpj(e.cnpj)})${e.complete ? '' : ` ⚠️ sem ${e.missing.join(', ')}`}`).join('\n')}\n\nA numeração do contrato é a mesma para todas. Digite o número da opção:`, '0');
    if (pick === null) return false;
    const i = Number(pick);
    if (!Number.isInteger(i) || i < 0 || i > outras.length) { alert('Opção inválida'); return false; }
    if (i === 0) return null;
    const e = outras[i - 1];
    if (!e.complete && !confirm(`${e.razao} está sem ${e.missing.join(', ')} em Ajustes › Empresas e unidades.\nO contrato vai sair com os dados de Ajustes do contrato. Continuar?`)) return false;
    return e.id;
  }

  // ------------------------------------------------------------- retirada e devolução ligadas à reserva
  const brDay = (s) => (s ? s.split('-').reverse().join('/') : '—');
  const km = (n) => (n == null ? '—' : `${Number(n).toLocaleString('pt-BR')} km`);
  const SIT = { aguardando: 'st-sched', em_andamento: 'st-pause', concluida: 'st-done' };
  /** Cartão "🔑 Retirada e devolução" no detalhe do pedido de reserva. */
  async function renderCheckout(box, d) {
    let el = box.querySelector('[data-ck-resv]');
    if (!el) { el = document.createElement('div'); el.dataset.ckResv = '1'; el.className = 'ct-item'; box.appendChild(el); }
    let x;
    try { x = await api(`/api/frota/checkout/reserva/${d.id}`); } catch { el.remove(); return; }
    el.innerHTML = `<div><b>🔑 Retirada e devolução</b> <span class="bc-st ${SIT[x.situacao] || ''}">${esc(x.situacao_label)}</span></div>
      ${x.uses.map((u) => `<div class="small-note">
        <b>${esc(u.plate)}</b> ${esc([u.brand, u.model].filter(Boolean).join(' '))} · ${esc(u.kind_label)} · saída ${brDay(u.start_date)}
        → ${u.returned_at ? `devolvido ${brDay(u.returned_at)}` : `<span class="muted">devolução prevista ${brDay(u.end_date)}</span>`}
        · ${km(u.km_out)}${u.km_in != null ? ` → ${km(u.km_in)}` : ''}${u.km_rodados != null ? ` (<b>${km(u.km_rodados)}</b> rodados)` : ''}
        ${u.inspections.length ? `<br>📸 ${u.inspections.map((i) => `${esc(i.kind_label)}: ${km(i.km)}${i.fuel_label ? ` · ${esc(i.fuel_label)}` : ''} · ${i.photos} foto(s)`).join(' | ')}` : '<br><small class="muted">Sem vistoria registrada.</small>'}
      </div>`).join('') || '<p class="muted small-note">Ainda não saiu carro para este pedido. Na Frota, abra o carro › 🔑 Registrar saída e escolha este pedido.</p>'}`;
  }

  /** Campo "Pedido de reserva / contrato" no formulário de saída da Frota. */
  async function saidaBox(v, form) {
    const slot = form?.querySelector('[data-fr-ck]'); if (!slot) return;
    let r;
    try { r = await api(`/api/frota/checkout/candidatos?vehicle_id=${v.id}`); } catch (err) { slot.innerHTML = `<p class="muted small-note">${esc(err.message)}</p>`; return; }
    const cfg = r.config;
    const today = todayIso();
    const auto = r.list.filter((c) => c.same_category && c.start_date === today);
    const isAdmin = state.me?.role === 'admin';
    slot.innerHTML = `<div class="rep-filters">
        <label>Pedido de reserva / contrato${cfg.exige_reserva ? ' *' : ''} <select name="reservation_id"><option value="">— sem pedido de reserva —</option>
          ${r.list.map((c) => `<option value="${c.id}" ${auto.length === 1 && auto[0].id === c.id ? 'selected' : ''}>${c.same_category ? '★ ' : ''}${esc(c.code)} · ${esc(c.customer_name)} · ${brDay(c.start_date)} a ${brDay(c.end_date)}${c.vehicle ? ` · ${esc(c.vehicle)}` : ''}${c.contract ? ` · contrato ${esc(c.contract.number)}` : ' · sem contrato'}</option>`).join('')}</select></label>
      </div>
      <label data-ck-just class="hidden">Justificativa da saída sem pedido de reserva (obrigatória nesta empresa) <input name="link_justification" minlength="${cfg.min_justificativa}" placeholder="Ex.: contrato em papel do LOCAVIA nº 3100" /></label>
      <p class="muted small-note">★ = mesma categoria do carro. Escolhendo o pedido, o cliente, a devolução prevista e o nº do contrato são preenchidos, e a reserva e o contrato passam a mostrar a saída, a devolução, o km e as vistorias.${cfg.exige_reserva ? ' Nesta empresa a saída de locação sem pedido precisa de justificativa.' : ''}</p>
      ${isAdmin ? `<label class="small-note"><input type="checkbox" data-ck-cfg ${cfg.exige_reserva ? 'checked' : ''}> Exigir pedido de reserva ou contrato na saída de locação (vale para toda a empresa)</label>` : ''}`;
    const sel = slot.querySelector('[name=reservation_id]');
    const just = slot.querySelector('[data-ck-just]');
    const fill = () => {
      const c = r.list.find((x) => x.id === Number(sel.value));
      just.classList.toggle('hidden', !(cfg.exige_reserva && !c && form.elements.kind?.value === 'locacao'));
      if (!c) return;
      const set = (name, val) => { if (form.elements[name] && val) form.elements[name].value = val; };
      set('customer_name', c.customer_name); set('doc', c.doc); set('phone', c.phone); set('end_date', c.end_date); set('contract_ref', c.contract?.number || c.code);
    };
    sel.onchange = fill;
    form.elements.kind?.addEventListener('change', fill);
    fill();
    slot.querySelector('[data-ck-cfg]')?.addEventListener('change', async (e) => {
      try { const n = await api('/api/frota/checkout/config', { method: 'PUT', body: { exige_reserva: e.target.checked } }); cfg.exige_reserva = n.exige_reserva; toast(n.exige_reserva ? 'Saída de locação passa a exigir pedido (ou justificativa)' : 'Pedido na saída deixou de ser obrigatório'); fill(); }
      catch (err) { e.target.checked = !e.target.checked; fail(err); }
    });
  }

  window.ctxRenderVencer = renderVencer;
  window.ctxAditivos = renderAditivos;
  window.ctxEscolherEmissor = escolherEmissor;
  window.ctxCheckout = renderCheckout;
  window.ckSaidaBox = saidaBox;
})();
