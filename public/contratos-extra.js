// Contratos a vencer, renovação e aditivos (Missão M05).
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

  window.ctxRenderVencer = renderVencer;
  window.ctxAditivos = renderAditivos;
})();
