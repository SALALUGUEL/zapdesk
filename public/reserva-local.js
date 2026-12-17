// Local de entrega/retirada do pedido de reserva (Missão 074, migração 074 em src/lion/reservations.js).
// Cartão "📍 Local de entrega e retirada" no detalhe do pedido (🦁 Comercial › Pedidos):
//  - modo de retirada (na loja/unidade ou entrega no endereço) e de devolução (na loja/unidade ou retirada
//    no endereço), unidade (cadastradas em 🏢 Empresas), endereço, ponto de referência, link do mapa,
//    horário combinado e a taxa de entrega INFORMADA (nada é calculado nem somado ao total);
//  - fica fora da proposta travada: salvar não muda versão, hash nem aprovação; vai para o histórico;
//  - mostra as entregas/retiradas da logística ligadas ao pedido.
// Usa os utilitários globais de app.js: $, api, esc, toast.
(() => {
  const opts = (list, cur) => list.map((u) => `<option value="${u.id}"${String(u.id) === String(cur ?? '') ? ' selected' : ''}>${esc(u.name)}${u.cidade ? ` (${esc(u.cidade)})` : ''}</option>`).join('');
  const brl = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));
  const KIND = { entrega: '📦 Entrega', retirada: '↩️ Retirada' };
  const ST = { agendada: 'Agendada', em_rota: 'Em rota', concluida: 'Concluída', cancelada: 'Cancelada' };
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');

  function legView(l) {
    if (!l.mode) return '<span class="muted">não informado</span>';
    return `${esc(l.mode_label)}${l.unit_name ? ` · unidade <b>${esc(l.unit_name)}</b>` : ''}${l.time ? ` · às <b>${esc(l.time)}</b>` : ''}`
      + `${l.mode === 'endereco' && l.address ? `<br>📍 ${esc(l.address)}` : ''}${l.mode === 'endereco' && l.reference ? ` <small class="muted">(ref.: ${esc(l.reference)})</small>` : ''}`
      + `${l.mode === 'endereco' && l.map_url ? ` · <a href="${esc(l.map_url)}" target="_blank" rel="noopener noreferrer">ver no mapa</a>` : ''}`;
  }

  function legForm(p, l, modes, units) {
    return `<fieldset class="rl-leg" data-leg="${p}"><legend>${p === 'pickup' ? 'Retirada do carro' : 'Devolução do carro'}</legend>
      <div class="rep-filters">
        <label>Como <select name="${p}_mode" data-rl-mode><option value="">— não informado —</option>${Object.entries(modes).map(([k, v]) => `<option value="${k}"${l.mode === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <label>Unidade <select name="${p}_unit_id"><option value="">—</option>${opts(units, l.unit_id)}</select></label>
        <label>Horário combinado <input type="time" name="${p}_time" value="${esc(l.time || '')}" /></label>
      </div>
      <div class="rep-filters" data-rl-addr>
        <label style="flex:2">Endereço <input name="${p}_address" maxlength="300" value="${esc(l.address || '')}" placeholder="Rua, número, bairro, cidade" /></label>
        <label>Ponto de referência <input name="${p}_reference" maxlength="200" value="${esc(l.reference || '')}" /></label>
        <label>Link do mapa <input name="${p}_map_url" maxlength="500" value="${esc(l.map_url || '')}" placeholder="https://maps.google.com/…" /></label>
      </div></fieldset>`;
  }

  window.resvLocalBox = (d, reload) => {
    const box = $('#cdLocal');
    if (!box || !d.local) return;
    const L = d.local;
    const units = d.local_units || [];
    const tasks = (d.logistica || []).map((t) => `<li>${KIND[t.kind] || esc(t.kind)} · ${brDate(t.date)}${t.time ? ` ${esc(t.time)}` : ''} · ${esc(ST[t.status] || t.status)}${t.plate ? ` · ${esc(t.plate)}` : ''}${t.driver_name ? ` · ${esc(t.driver_name)}` : ''}</li>`).join('');
    box.innerHTML = `<b>📍 Local de entrega e retirada</b> <span class="muted small-note">(fora da proposta: não muda a versão nem a aprovação)</span>
      <p style="margin:4px 0"><b>Retirada:</b> ${legView(L.pickup)}<br><b>Devolução:</b> ${legView(L.return)}${L.delivery_fee_label ? `<br><b>Taxa de entrega informada:</b> ${esc(L.delivery_fee_label)} <small class="muted">(não entra no total)</small>` : ''}${L.notes ? `<br><small>${esc(L.notes)}</small>` : ''}</p>
      ${tasks ? `<p class="small-note" style="margin:4px 0"><b>🚚 Logística ligada ao pedido</b></p><ul class="com-hist">${tasks}</ul>` : ''}
      ${d.local_editable ? `<details class="fr-box"><summary>✏️ ${L.filled ? 'Alterar' : 'Informar'} local de entrega/retirada</summary>
        <form id="rlForm" class="pt-new fr-form">
          ${legForm('pickup', L.pickup, d.local_modes.pickup, units)}
          ${legForm('return', L.return, d.local_modes.return, units)}
          <div class="rep-filters">
            <label>Taxa de entrega informada (R$) <input name="delivery_fee" inputmode="decimal" value="${brl(L.delivery_fee_cents)}" placeholder="0,00" /></label>
            <label style="flex:2">Observação do local <input name="local_notes" maxlength="500" value="${esc(L.notes || '')}" /></label>
          </div>
          ${units.length ? '' : '<p class="muted small-note">Nenhuma unidade cadastrada (🏢 Empresas › Unidades).</p>'}
          <p class="muted small-note">A taxa é só o valor combinado com o cliente: não é calculada nem somada à proposta. A logística sugere a entrega/retirada com estes dados (Frota › Entregas e retiradas); "na loja/unidade" não gera sugestão.</p>
          <p><button class="btn primary small">Salvar local</button> <span class="muted" data-rl-msg></span></p>
        </form></details>` : ''}`;
    const f = $('#rlForm');
    if (!f) return;
    const sync = () => f.querySelectorAll('[data-leg]').forEach((fs) => fs.querySelector('[data-rl-addr]').classList.toggle('hidden', fs.querySelector('[data-rl-mode]').value !== 'endereco'));
    f.querySelectorAll('[data-rl-mode]').forEach((s) => s.addEventListener('change', sync)); sync();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(f));
      // "na loja" ou não informado: o endereço deixa de valer
      for (const p of ['pickup', 'return']) if (body[`${p}_mode`] !== 'endereco') for (const k of ['address', 'reference', 'map_url']) body[`${p}_${k}`] = '';
      try { await api(`/api/lion/reservations/${d.id}/local`, { method: 'PUT', body }); toast('Local salvo'); reload?.(); }
      catch (err) { $('[data-rl-msg]', f).textContent = err.message; }
    });
  };
})();
