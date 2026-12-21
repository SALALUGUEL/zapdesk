// Frota › ✅ Revisão em lote (frente 173; pendências P-65, P-69 e P-72). docs/FROTA.md › "Revisão em lote".
// Uma fila só: carros com aviso de revisão do custo fixo, documentos de seguro com apólice com prêmio e parcelas do
// prêmio sugeridas. A pessoa marca as linhas, escolhe a apólice quando há mais de uma, confere "o que muda" de cada
// linha no diálogo e confirma. O servidor (POST /api/frota/revisao-lote/aplicar) chama, item por item, as mesmas
// funções dos botões "Já revisei" e "Ligar à apólice" (mesmas permissões e auditoria). Nada é feito sozinho.
// Usa os utilitários globais de app.js ($, $$, api, esc, openFrotaVehicle) e public/ds.js (dsConfirm, dsToast, dsEmpty…).
(() => {
  const st = { data: null, sel: new Set(), kind: '' };
  const BADGE = { custo_fixo: 'warn', documento_apolice: 'info', parcela_apolice: 'brand' };
  const pane = () => $('#frRevLote');

  function count(n) {
    const b = $('#frRevLoteCount'); if (!b) return;
    b.textContent = n ? String(n) : ''; b.classList.toggle('hidden', !n);
  }
  const itemOf = (key) => st.data?.items.find((i) => i.key === key);
  const podeMarcar = (i) => !!st.data?.can[i.kind];
  const policyOf = (i) => {
    const sel = pane()?.querySelector(`[data-rl-pol="${CSS.escape(i.key)}"]`);
    const pid = Number(sel?.value || i.policy_id);
    return i.options.find((o) => o.policy_id === pid) || i.options[0] || null;
  };

  async function load() {
    const el = pane(); if (!el) return;
    dsLoading(el, 5);
    try { st.data = await api('/api/frota/revisao-lote'); } catch (err) { dsError(el, err, load); return; }
    const keys = new Set(st.data.items.map((i) => i.key));
    st.sel = new Set([...st.sel].filter((k) => keys.has(k)));
    count(st.data.items.length);
    render();
  }

  function render() {
    const el = pane(); const d = st.data; if (!el || !d) return;
    const list = d.items.filter((i) => !st.kind || i.kind === st.kind);
    const anyAction = Object.values(d.can).some(Boolean);
    el.innerHTML = `<p class="muted small-note">Uma fila só com os avisos de revisão da frota: <b>custo fixo</b> que ainda pode ter seguro/IPVA dentro (P-65), <b>documentos de seguro</b> que parecem a parte do carro numa apólice com prêmio (P-69) e <b>parcelas do prêmio</b> lançadas no Financeiro com a placa (P-72). Enquanto não forem revisados, esses valores contam duas vezes no custo do carro. O sistema só aponta: marque as linhas, confira o que muda e confirme. Cada item fica registrado na auditoria.</p>
      <div class="rep-filters"><label>Mostrar <select id="rlKind"><option value="">Tudo (${d.items.length})</option>${Object.entries(d.kinds).map(([k, v]) => `<option value="${k}"${st.kind === k ? ' selected' : ''}>${esc(v.label)} (${d.counts[k]})</option>`).join('')}</select></label></div>
      ${d.fin_visible ? '' : '<p class="muted small-note">As parcelas do prêmio só aparecem para quem tem "Financeiro: ver".</p>'}
      <div id="rlList"></div>
      ${anyAction ? '<div id="rlBar" class="rl-bar hidden" role="region" aria-label="Ações em lote"></div>' : '<p class="muted small-note">Você pode ver a fila, mas não tem permissão para revisar (precisa de "Frota: editar"; parcelas também "Financeiro: editar").</p>'}`;
    const box = $('#rlList');
    if (!list.length) {
      dsEmpty(box, d.items.length ? { icone: '🔎', titulo: 'Nada deste tipo', texto: 'Escolha "Tudo" para ver a fila inteira.' } : { icone: '✅', titulo: 'Nada para revisar', texto: 'Nenhum custo fixo, documento de seguro ou parcela do prêmio esperando revisão.' });
    } else {
      const marcaveis = list.filter(podeMarcar);
      box.innerHTML = `<div class="ds-table-wrap"><table class="ds-table fr-mcards rl-table"><thead><tr>
          <th class="rl-pick">${marcaveis.length ? `<label class="rl-hit"><input type="checkbox" data-rl-all ${marcaveis.every((i) => st.sel.has(i.key)) ? 'checked' : ''} aria-label="Marcar todos" /></label>` : ''}</th>
          <th>Carro</th><th>Tipo</th><th>O que é · o que muda se confirmar</th><th>Apólice</th></tr></thead><tbody>${list.map((i) => `
        <tr class="${st.sel.has(i.key) ? 'rl-sel' : ''}">
          <td class="rl-pick" data-l="Marcar">${podeMarcar(i) ? `<label class="rl-hit"><input type="checkbox" data-rl-pick="${esc(i.key)}" ${st.sel.has(i.key) ? 'checked' : ''} aria-label="Marcar ${esc(i.plate || '')} — ${esc(d.kinds[i.kind].label)}" /></label>` : ''}</td>
          <td data-l="Carro">${i.vehicle_id ? `<button type="button" class="link" data-rl-veh="${i.vehicle_id}">${esc(i.plate || '')}</button>` : esc(i.plate || '')}${i.model ? `<br><small class="muted">${esc(i.model)}</small>` : ''}</td>
          <td data-l="Tipo">${dsBadge(d.kinds[i.kind].label, BADGE[i.kind])}<br><small class="muted">${esc(d.kinds[i.kind].pend)}</small></td>
          <td data-l="O que é" class="rl-what"><b>${esc(i.title)}</b><br><small class="rl-change">↳ ${esc(i.change)}</small></td>
          <td data-l="Apólice">${i.options.length > 1 && podeMarcar(i)
            ? `<select data-rl-pol="${esc(i.key)}" aria-label="Apólice para ${esc(i.plate || '')}">${i.options.map((o) => `<option value="${o.policy_id}"${o.policy_id === i.policy_id ? ' selected' : ''}>Nº ${esc(o.policy_number)} — ${esc(o.reason_label || '')}</option>`).join('')}</select>`
            : i.options.length ? `Nº ${esc(i.options[0].policy_number)}<br><small class="muted">${esc(i.options[0].reason_label || '')}</small>` : '—'}</td></tr>`).join('')}</tbody></table></div>`;
    }
    bar();
  }

  function bar() {
    const el = $('#rlBar'); if (!el) return;
    const sel = [...st.sel].map(itemOf).filter(Boolean);
    const rev = sel.filter((i) => i.kind === 'custo_fixo').length;
    const lig = sel.length - rev;
    el.classList.toggle('hidden', !sel.length);
    el.innerHTML = `<span class="rl-bar-n"><b>${sel.length}</b> marcado(s)</span>
      ${rev ? `<button type="button" class="btn primary" data-rl-do="revisar">✅ Já revisei (${rev})</button>` : ''}
      ${lig ? `<button type="button" class="btn primary" data-rl-do="ligar">🔗 Ligar à apólice (${lig})</button>` : ''}
      <button type="button" class="btn" data-rl-clear>Desmarcar</button>`;
  }

  async function aplicar(acao, btn) {
    const kinds = acao === 'revisar' ? ['custo_fixo'] : ['documento_apolice', 'parcela_apolice'];
    const sel = [...st.sel].map(itemOf).filter((i) => i && kinds.includes(i.kind));
    if (!sel.length) return;
    const linhas = sel.map((i) => {
      const p = i.kind === 'custo_fixo' ? null : policyOf(i);
      return { i, p, txt: `${i.plate || ''}: ${i.change}${p ? ` Apólice escolhida: Nº ${p.policy_number}.` : ''}` };
    });
    const ok = await dsConfirm({
      titulo: acao === 'revisar' ? `Já revisei — ${sel.length} carro(s)` : `Ligar à apólice — ${sel.length} item(ns)`,
      texto: 'Confira o que muda em cada linha. Cada item é feito e registrado separadamente; se um falhar, os outros continuam.',
      corpo: `<ul class="rl-resumo">${linhas.map((l) => `<li>${esc(l.txt)}</li>`).join('')}</ul>`,
      confirmar: acao === 'revisar' ? 'Confirmar revisão' : 'Ligar',
    });
    if (!ok) return;
    const items = linhas.map(({ i, p }) => (i.kind === 'custo_fixo' ? { kind: i.kind, id: i.id } : { kind: i.kind, id: i.id, policy_id: p?.policy_id }));
    let r;
    try { r = await dsBusy(btn, api('/api/frota/revisao-lote/aplicar', { method: 'POST', body: { items } })); } catch (err) { dsToast(err.message, 'danger'); return; }
    for (const x of r.results) if (x.ok) st.sel.delete(x.key);
    if (r.failed) {
      const falhas = r.results.filter((x) => !x.ok).map((x) => `${itemOf(x.key)?.plate || x.key}: ${x.error}`);
      dsToast(`${r.ok} feito(s), ${r.failed} com problema — ${falhas.slice(0, 3).join(' · ')}${falhas.length > 3 ? '…' : ''}`, r.ok ? 'warn' : 'danger', { duracao: 12000 });
    } else dsToast(`${r.ok} item(ns) revisado(s) e registrado(s)`);
    load();
  }

  document.addEventListener('change', (e) => {
    const t = e.target; if (!pane()?.contains(t)) return;
    if (t.id === 'rlKind') { st.kind = t.value; return render(); }
    if (t.matches('[data-rl-pick]')) { if (t.checked) st.sel.add(t.dataset.rlPick); else st.sel.delete(t.dataset.rlPick); t.closest('tr')?.classList.toggle('rl-sel', t.checked); return bar(); }
    if (t.matches('[data-rl-all]')) {
      for (const i of st.data.items.filter((x) => (!st.kind || x.kind === st.kind) && podeMarcar(x))) { if (t.checked) st.sel.add(i.key); else st.sel.delete(i.key); }
      return render();
    }
  });
  document.addEventListener('click', (e) => {
    const t = e.target; if (!pane()?.contains(t)) return;
    const v = t.closest('[data-rl-veh]'); if (v) return openFrotaVehicle(Number(v.dataset.rlVeh));
    const a = t.closest('[data-rl-do]'); if (a) return void aplicar(a.dataset.rlDo, a);
    if (t.closest('[data-rl-clear]')) { st.sel.clear(); render(); }
  });
  $('#frotaTabs')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fpane]'); if (b?.dataset.fpane === 'frRevLote') load();
  });
  window.rlRevisaoLote = load;
})();
