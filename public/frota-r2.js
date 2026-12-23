// Frota › frente 141 (SAL FLEET r2): foto própria do carro, 🗓️ Calendário de disponibilidade futura (por carro, por
// categoria e, no celular, por dia), exportação da lista em CSV, ficha do veículo para imprimir e ações em lote na
// lista (unidade/situação de vários carros, com permissão frota.lote, confirmação, motivo e auditoria por carro).
// Usa os utilitários globais de app.js ($, $$, api, esc, fr, frD, frKm, money, openFrotaVehicle, loadFrotaList,
// frPane, printHtml) e o padrão visual (public/ds.js, public/ds-chart.js dsCsv). Estilos: public/css/frota-r2.css.
// API: src/frota/ficha-lote.js e src/frota/calendario.js. Documentação: docs/FROTA.md › "Foto, calendário, exportação e ações em lote (141)".
(() => {
  const r2 = { list: [], sel: new Set() };
  const MAX_FOTO = 5 * 1024 * 1024;
  const FOTO_TIPOS = ['image/jpeg', 'image/png', 'image/webp'];
  const LOTE_STATUS = ['disponivel', 'manutencao', 'inativo'];
  const fotoUrl = (v) => `/api/frota/veiculos/${v.id}/foto?v=${v.photo_at}`;
  const carNome = (v) => [v.brand, v.model, v.version].filter(Boolean).join(' ');
  const empresa = () => { if (fr.meta?.company_name) return fr.meta.company_name; const s = document.querySelector('select[aria-label="Empresa ativa"]'); return s?.selectedOptions?.[0]?.textContent?.replace(/\s*\(.*\)$/, '').trim() || 'Empresa atual'; };
  const agora = () => dsDateTime(Date.now());
  const fotoOk = (file) => {
    if (!file) return 'Escolha a foto';
    if (!FOTO_TIPOS.includes(file.type)) return 'Envie uma foto JPG, PNG ou WEBP';
    if (file.size > MAX_FOTO) return 'A foto passa de 5 MB: reduza o tamanho e envie de novo';
    return '';
  };
  async function enviarFoto(id, file) {
    const fd = new FormData(); fd.append('file', file, file.name || 'foto.jpg');
    return api(`/api/frota/veiculos/${id}/foto`, { method: 'POST', body: fd });
  }

  // ===================================================================== lista: CSV e seleção para o lote
  function filtrosAtuais() {
    const st = $('#frStatus');
    return { q: $('#frSearch')?.value.trim() || '', status: st?.value ? st.selectedOptions[0].textContent.trim() : 'Todas', alerta: !!$('#frAlert')?.checked };
  }
  function exportarCsv() {
    if (typeof dsCsv !== 'function') return dsToast('Exportação indisponível nesta página. Recarregue e tente de novo.', 'warn');
    const f = filtrosAtuais();
    const linhas = r2.list.map((v) => [
      v.plate, v.brand || '', v.model || '', v.version || '', v.year ?? '', v.color || '', v.category || '', v.unit_name || v.unit || '', v.status_label,
      v.with?.customer_name || '', v.with?.start_date ? frD(v.with.start_date) : '', v.with?.end_date ? frD(v.with.end_date) : '',
      v.km ?? '', v.next_revision?.km ?? '', v.next_revision?.date ? frD(v.next_revision.date) : '',
      v.ipva_due ? frD(v.ipva_due) : '', v.licensing_due ? frD(v.licensing_due) : '', v.insurance_due ? frD(v.insurance_due) : '',
      (v.alerts || []).filter((a) => a.level !== 'info').map((a) => a.text).join(' | '),
    ]);
    dsCsv(`frota_veiculos_${new Date().toISOString().slice(0, 10)}`, {
      cabecalho: { titulo: 'Veículos da frota', empresa: empresa(), unidade: fr.meta?.restricted ? 'Só as suas unidades' : 'Todas', geradoEm: agora(),
        criterios: [['Busca', f.q || '—'], ['Situação', f.status], ['Só com pendência', f.alerta ? 'Sim' : 'Não'], ['Veículos', String(r2.list.length)]] },
      colunas: ['Placa', 'Marca', 'Modelo', 'Versão', 'Ano', 'Cor', 'Categoria', 'Unidade', 'Situação', 'Com quem', 'Saída', 'Devolução prevista', 'Km', 'Próxima revisão (km)', 'Próxima revisão (data)', 'IPVA', 'Licenciamento', 'Seguro', 'Pendências'],
      linhas,
    });
    dsToast(`${r2.list.length} veículo(s) exportado(s)`);
  }

  function garanteFerramentas() {
    const bar = $('#frList .rep-filters'); if (!bar || $('#r2Csv')) return;
    bar.insertAdjacentHTML('beforeend', '<button type="button" class="btn" id="r2Csv" title="Baixar a lista com os filtros atuais (CSV para Excel)">⬇️ Exportar CSV</button>');
    $('#r2Csv').onclick = exportarCsv;
    $('#frList').insertAdjacentHTML('beforeend', '<div id="r2Bulk" class="r2-bulk hidden" role="region" aria-label="Ações em lote"></div>');
  }

  window.frListAfter = (list) => {
    r2.list = list || [];
    garanteFerramentas();
    const ids = new Set(r2.list.map((v) => v.id));
    for (const id of [...r2.sel]) if (!ids.has(id)) r2.sel.delete(id);
    if (!fr.meta?.can_lote || !r2.list.length) { r2.sel.clear(); return barra(); }
    const tb = $('#frTable');
    const head = $('thead tr', tb);
    if (head && !$('[data-r2-all]', head)) head.insertAdjacentHTML('afterbegin', '<th class="r2-pick"><input type="checkbox" data-r2-all aria-label="Marcar todos os veículos da lista" /></th>');
    $$('tbody tr.fr-row', tb).forEach((tr) => {
      if ($('[data-r2-pick]', tr)) return;
      const id = Number(tr.dataset.id);
      tr.insertAdjacentHTML('afterbegin', `<td class="r2-pick" data-l="Selecionar"><label class="r2-pick-hit"><input type="checkbox" data-r2-pick="${id}" ${r2.sel.has(id) ? 'checked' : ''} aria-label="Marcar ${esc(tr.querySelector('.fr-plate')?.textContent || 'veículo')}" /></label></td>`);
      // marcar não abre a ficha (o clique na linha abre)
      tr.firstElementChild.addEventListener('click', (e) => e.stopPropagation());
      tr.firstElementChild.addEventListener('keydown', (e) => e.stopPropagation());
    });
    barra();
  };

  function barra() {
    const el = $('#r2Bulk'); if (!el) return;
    $$('#frTable tbody tr.fr-row').forEach((tr) => tr.classList.toggle('r2-sel', r2.sel.has(Number(tr.dataset.id))));
    const all = $('#frTable [data-r2-all]');
    if (all) { all.checked = r2.sel.size > 0 && r2.sel.size === r2.list.length; all.indeterminate = r2.sel.size > 0 && r2.sel.size < r2.list.length; }
    if (!r2.sel.size || !fr.meta?.can_lote) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    const m = fr.meta;
    const units = m.units || [];
    el.classList.remove('hidden');
    el.innerHTML = `<strong class="r2-bulk-n">${r2.sel.size} carro(s) marcado(s)</strong>
      <label class="ds-filter">Nova unidade <select data-r2-unit><option value="__manter__">Manter</option>${m.restricted ? '' : '<option value="">Sem unidade</option>'}${units.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>
      <label class="ds-filter">Nova situação <select data-r2-status><option value="__manter__">Manter</option>${LOTE_STATUS.map((s) => `<option value="${s}">${esc(m.status[s])}</option>`).join('')}</select></label>
      <button type="button" class="btn primary" data-r2-apply>Aplicar…</button>
      <button type="button" class="btn" data-r2-clear>Desmarcar</button>`;
  }

  async function aplicarLote() {
    const el = $('#r2Bulk'); const m = fr.meta;
    const unit = $('[data-r2-unit]', el).value; const status = $('[data-r2-status]', el).value;
    if (unit === '__manter__' && status === '__manter__') return dsToast('Escolha a nova unidade ou a nova situação', 'warn');
    const carros = r2.list.filter((v) => r2.sel.has(v.id));
    const muda = [unit !== '__manter__' ? `unidade → ${unit === '' ? 'sem unidade' : (m.units || []).find((u) => String(u.id) === unit)?.name || unit}` : null, status !== '__manter__' ? `situação → ${m.status[status]}` : null].filter(Boolean).join(' e ');
    const placas = carros.slice(0, 12).map((v) => v.plate).join(', ') + (carros.length > 12 ? ` e mais ${carros.length - 12}` : '');
    if (!await dsConfirm({ titulo: `Mudar ${carros.length} carro(s)`, texto: `${muda}: ${placas}. Carros com saída em aberto, vendidos, sinistrados ou inativos ficam de fora da mudança de situação.`, confirmar: 'Continuar' })) return;
    const reason = await dsPrompt({ titulo: 'Motivo da mudança', texto: 'Fica registrado na auditoria de cada carro.', rotulo: 'Motivo', min: 5 });
    if (!reason) return;
    try {
      const body = { ids: carros.map((v) => v.id), reason };
      if (unit !== '__manter__') body.unit_id = unit;
      if (status !== '__manter__') body.status = status;
      const out = await api('/api/frota/veiculos-lote', { method: 'POST', body });
      dsToast(`${out.alterados.length} carro(s) alterado(s)${out.ignorados.length ? ` · ${out.ignorados.length} ficaram como estavam` : ''}`, out.ignorados.length ? 'warn' : 'ok');
      if (out.ignorados.length) await dsConfirm({ titulo: 'Ficaram como estavam', texto: out.ignorados.map((x) => `${x.plate}: ${x.motivo}`).join(' · '), confirmar: 'Entendi' });
      r2.sel.clear();
      loadFrotaList();
      window.refreshFrotaBadge?.();
    } catch (err) { dsToast(err.message, 'danger'); }
  }

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches?.('#frTable [data-r2-pick]')) { const id = Number(t.dataset.r2Pick); if (t.checked) r2.sel.add(id); else r2.sel.delete(id); return barra(); }
    if (t.matches?.('#frTable [data-r2-all]')) { r2.sel = t.checked ? new Set(r2.list.map((v) => v.id)) : new Set(); $$('#frTable [data-r2-pick]').forEach((c) => { c.checked = t.checked; }); return barra(); }
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('#r2Bulk [data-r2-apply]')) return void aplicarLote();
    if (e.target.closest('#r2Bulk [data-r2-clear]')) { r2.sel.clear(); $$('#frTable [data-r2-pick]').forEach((c) => { c.checked = false; }); barra(); }
  });

  // ===================================================================== ficha: foto própria e impressão
  window.frFichaAfter = (v, root) => {
    if (!root) return;
    const box = $('[data-fr-photo]', root);
    if (v.photo_at && box) {
      box.innerHTML = `<img src="${fotoUrl(v)}" alt="Foto do veículo ${esc(v.plate)}" loading="lazy" />`;
      box.title = 'Foto do cadastro do carro';
    }
    const acts = $('.fr-actions', root); if (!acts || $('[data-r2-print]', acts)) return;
    acts.insertAdjacentHTML('beforeend', ` <button type="button" class="btn" data-r2-print>🖨️ Imprimir ficha</button>${fr.meta?.can_edit ? ` <button type="button" class="btn" data-r2-foto>📷 ${v.photo_at ? 'Trocar foto' : 'Foto do carro'}</button>${v.photo_at ? ' <button type="button" class="btn" data-r2-foto-del>Remover foto</button>' : ''}<input type="file" accept="image/jpeg,image/png,image/webp" data-r2-foto-file hidden />` : ''}`);
  };
  async function recarregaFicha() { try { fr.cur = await api(`/api/frota/veiculos/${fr.cur.id}`); window.renderFrotaVehicle ? renderFrotaVehicle() : openFrotaVehicle(fr.cur.id); } catch (err) { dsToast(err.message, 'danger'); } }
  document.addEventListener('click', async (e) => {
    const t = e.target;
    if (!t.closest('#frDetail')) return;
    if (t.closest('[data-r2-print]')) return void imprimirFicha(fr.cur);
    if (t.closest('[data-r2-foto]')) return void $('#frDetail [data-r2-foto-file]')?.click();
    if (t.closest('[data-r2-foto-del]')) {
      if (!await dsConfirm({ titulo: 'Remover a foto do carro', texto: `A ficha de ${fr.cur.plate} volta a usar a foto da última vistoria.`, confirmar: 'Remover', perigo: true })) return;
      try { await api(`/api/frota/veiculos/${fr.cur.id}/foto`, { method: 'DELETE' }); dsToast('Foto removida'); recarregaFicha(); } catch (err) { dsToast(err.message, 'danger'); }
    }
  });
  document.addEventListener('change', async (e) => {
    const inp = e.target.closest?.('#frDetail [data-r2-foto-file]'); if (!inp) return;
    const file = inp.files[0]; const erro = fotoOk(file); if (erro) { inp.value = ''; return dsToast(erro, 'warn'); }
    try { await enviarFoto(fr.cur.id, file); dsToast('Foto do carro salva'); recarregaFicha(); } catch (err) { dsToast(err.message, 'danger'); }
  });

  // formulário de cadastro/edição: campo da foto (enviada depois de salvar os dados)
  window.frFormAfter = (v, form) => {
    if (!form || $('[data-r2-form-foto]', form)) return;
    const notes = $('textarea[name=notes]', form)?.closest('label');
    const html = `<div class="ds-section r2-form-foto" data-r2-form-foto><h4 class="dash-h">📷 Foto do carro</h4>
      <div class="r2-foto-row">${v?.photo_at ? `<img src="${fotoUrl(v)}" alt="Foto atual de ${esc(v.plate)}" class="r2-foto-mini" />` : '<span class="r2-foto-mini r2-foto-vazia" aria-hidden="true">🚗</span>'}
      <label class="ds-field">${v?.photo_at ? 'Trocar a foto' : 'Escolher foto'} <input type="file" name="r2_photo" accept="image/jpeg,image/png,image/webp" /><span class="ds-hint">JPG, PNG ou WEBP até 5 MB. Sem foto própria, a ficha mostra a da última vistoria.</span></label></div></div>`;
    if (notes) notes.insertAdjacentHTML('beforebegin', html); else form.insertAdjacentHTML('beforeend', html);
    $('[name=r2_photo]', form).addEventListener('change', (e) => { const erro = e.target.files[0] ? fotoOk(e.target.files[0]) : ''; if (erro) { e.target.value = ''; dsToast(erro, 'warn'); } });
  };
  window.frFotoAposSalvar = async (form, cur) => {
    const file = $('[name=r2_photo]', form)?.files?.[0];
    if (!file || !cur?.id) return cur;
    try { await enviarFoto(cur.id, file); return await api(`/api/frota/veiculos/${cur.id}`); } catch (err) { dsToast(`Dados salvos, mas a foto não: ${err.message}`, 'warn'); return cur; }
  };

  function imprimirFicha(v) {
    if (!v) return;
    const abs = (u) => new URL(u, location.href).href;
    const linha = (l, x) => `<tr><th>${esc(l)}</th><td>${x ?? '—'}</td></tr>`;
    const open = (v.uses || []).find((u) => !u.returned_at);
    const pend = (v.alerts || []).filter((a) => a.level !== 'info');
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ficha ${esc(v.plate)}</title><style>
      body{font:11.5px/1.4 Arial,sans-serif;color:#000;margin:14px} h1{font-size:18px;margin:0} h2{font-size:13px;margin:14px 0 4px;border-bottom:1px solid #999;padding-bottom:2px}
      .top{display:flex;gap:14px;align-items:flex-start} .top img{width:190px;height:130px;object-fit:cover;border:1px solid #999;border-radius:4px} .placa{font-size:22px;font-weight:bold;letter-spacing:2px;border:2px solid #000;padding:2px 8px;display:inline-block;margin:4px 0}
      table{border-collapse:collapse;width:100%} th,td{border:1px solid #bbb;padding:3px 5px;text-align:left;vertical-align:top} th{background:#f1f1f1;width:32%} .lst th{width:auto}
      .grid{display:grid;grid-template-columns:1fr 1fr;gap:10px} small{color:#444} .rod{margin-top:16px;color:#444;font-size:10px}
      @page{size:A4 portrait;margin:10mm}</style></head><body>
      <div class="top">${v.photo_at ? `<img src="${abs(fotoUrl(v))}" alt="">` : ''}<div><small>${esc(empresa())} · Ficha do veículo</small><h1>${esc(carNome(v) || 'Veículo')} ${v.year ? esc(v.year) : ''}</h1>
        <div class="placa">${esc(v.plate)}</div><div>Situação: <b>${esc(v.status_label)}</b>${v.unit_name ? ` · Unidade: <b>${esc(v.unit_name)}</b>` : ''}${v.category ? ` · Categoria: ${esc(v.category)}` : ''}</div>
        ${open ? `<div>${open.kind === 'reserva' ? 'Reservado para' : 'Está com'} <b>${esc(open.customer_name || '—')}</b> desde ${frD(open.start_date)}${open.end_date ? `, devolução prevista ${frD(open.end_date)}` : ''}</div>` : '<div>Na locadora</div>'}</div></div>
      <div class="grid"><div><h2>Identificação</h2><table>${linha('Marca / modelo', esc(carNome(v)))}${linha('Ano', esc(v.year ?? '—'))}${linha('Cor', esc(v.color || '—'))}${linha('Renavam', esc(v.renavam || '—'))}${linha('Chassi', esc(v.chassis || '—'))}${v.unit ? linha('Filial (planilha)', esc(v.unit)) : ''}</table></div>
        <div><h2>Km, revisão e vencimentos</h2><table>${linha('Km atual', frKm(v.km))}${linha('Última revisão', [v.last_rev_date ? frD(v.last_rev_date) : '', v.last_rev_km != null ? frKm(v.last_rev_km) : ''].filter(Boolean).join(' · ') || '—')}
          ${linha('Próxima revisão', v.next_revision ? [v.next_revision.km != null ? frKm(v.next_revision.km) : '', v.next_revision.date ? frD(v.next_revision.date) : ''].filter(Boolean).join(' ou ') : '—')}${linha('IPVA', frD(v.ipva_due))}${linha('Licenciamento', frD(v.licensing_due))}${linha('Seguro', frD(v.insurance_due))}${linha('Gasto com manutenção', money(v.cost_total_cents))}</table></div></div>
      <h2>Pendências</h2>${pend.length ? `<ul>${pend.map((a) => `<li>${esc(a.text)}</li>`).join('')}</ul>` : '<p>Sem pendências.</p>'}
      <h2>Últimas manutenções</h2>${(v.services || []).length ? `<table class="lst"><tr><th>Data</th><th>Tipo</th><th>Km</th><th>O que / onde</th><th>Valor</th><th>Situação</th></tr>${v.services.slice(0, 12).map((s) => `<tr><td>${frD(s.date)}</td><td>${esc(s.kind_label)}</td><td>${frKm(s.km)}</td><td>${esc(s.description || '')}${s.supplier_name ? ` <small>${esc(s.supplier_name)}</small>` : ''}</td><td>${money(s.cost_cents)}</td><td>${esc(s.status_label)}</td></tr>`).join('')}</table>` : '<p>Nenhuma manutenção lançada.</p>'}
      <h2>Últimos usos</h2>${(v.uses || []).length ? `<table class="lst"><tr><th>Tipo</th><th>Quem</th><th>Saída</th><th>Devolução</th><th>Km</th></tr>${v.uses.slice(0, 12).map((u) => `<tr><td>${esc(u.kind_label)}</td><td>${esc(u.customer_name || '—')}${u.contract_ref ? ` <small>${esc(u.contract_ref)}</small>` : ''}</td><td>${frD(u.start_date)}</td><td>${u.returned_at ? frD(u.returned_at) : `prevista ${frD(u.end_date)}`}</td><td>${frKm(u.km_out)}${u.km_in != null ? ` → ${frKm(u.km_in)}` : ''}</td></tr>`).join('')}</table>` : '<p>Sem registros.</p>'}
      ${(v.fines || []).length ? `<h2>Multas</h2><table class="lst"><tr><th>Data</th><th>Descrição</th><th>Valor</th></tr>${v.fines.slice(0, 12).map((x) => `<tr><td>${frD(x.infraction_date)}</td><td>${esc(x.description || x.ait || '')}</td><td>${money(x.amount_cents)}</td></tr>`).join('')}</table>` : ''}
      ${v.notes ? `<h2>Observações</h2><p style="white-space:pre-wrap">${esc(v.notes)}</p>` : ''}
      <p class="rod">Impresso em ${esc(agora())} · Dados do cadastro da frota no momento da impressão.</p></body></html>`;
    printHtml(html); // app.js (sem document.write: CSP rígida da 144)
  }
  window.frImprimirFicha = imprimirFicha;
})();

// ===================================================================== aba 🗓️ Calendário (disponibilidade futura)
(() => {
  const c = { data: null, mode: null, from: '', days: 14, unit: '', cat: '', q: '', dia: '', catDia: '' };
  const celular = () => matchMedia('(max-width: 720px)').matches;
  const DOW = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const dow = (iso) => DOW[new Date(`${iso}T12:00:00Z`).getUTCDay()];
  const br = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brCurto = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
  const ESTADO = { livre: 'Livre', uso: 'Em uso', reserva: 'Reservado', manutencao: 'Manutenção' };
  const cls = { uso: 'r2-ev-uso', reserva: 'r2-ev-reserva', manutencao: 'r2-ev-manut', parado: 'r2-ev-parado' };

  function ensurePane() {
    if ($('#frCal')) return;
    const after = $('#frotaTabs [data-fpane="frDisp"]') || $('#frotaTabs [data-fpane="frList"]'); if (!after) return;
    after.insertAdjacentHTML('afterend', '<button data-fpane="frCal">🗓️ Calendário</button>');
    ($('#frDisp') || $('#frList')).insertAdjacentHTML('afterend', '<div id="frCal" class="fr-pane com-pane hidden"></div>');
  }
  ensurePane();

  async function load() {
    const el = $('#frCal'); if (!el) return;
    if (!c.mode) c.mode = celular() ? 'dia' : 'carro';
    if (!el.innerHTML) el.innerHTML = '<div class="ds-skeleton" style="height:220px"></div>';
    const qs = new URLSearchParams({ days: c.days, ...(c.from ? { from: c.from } : {}), ...(c.unit ? { unit_id: c.unit } : {}), ...(c.cat ? { category: c.cat } : {}), ...(c.q ? { q: c.q } : {}) });
    const digitando = document.activeElement?.matches?.('#frCal [data-cal="q"]');
    try {
      c.data = await api(`/api/frota/calendario?${qs}`); c.from = c.data.from;
      if (!c.data.dates.includes(c.dia)) c.dia = c.data.dates.includes(c.data.today) ? c.data.today : c.data.dates[0];
      render();
      if (digitando) { const q = $('#frCal [data-cal="q"]'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
    }
    catch (err) { dsError(el, err, load); }
  }

  const ehOs = (e) => !!(e?.detail?.work_order_id && e.detail.os_status === 'aprovada'); // 148: OS aprovada, ainda não iniciada
  const movivel = (e) => !!(e.movable && e.kind === 'manutencao' && ((c.data?.can_move && e.detail?.service_id) || (c.data?.can_os_move && ehOs(e)))); // 146: manutenção agendada; 148: OS aprovada
  const podeMover = () => !!(c.data?.can_move || c.data?.can_os_move);
  const busy = (v, d) => v.events.filter((e) => e.start <= d && e.end >= d);
  const estadoDia = (v, d) => { const k = new Set(busy(v, d).map((e) => e.kind)); return k.has('manutencao') || k.has('parado') ? 'manutencao' : k.has('uso') ? 'uso' : k.has('reserva') ? 'reserva' : 'livre'; };

  function render() {
    const el = $('#frCal'); const x = c.data;
    const opt = (list, cur, all) => `<option value="">${all}</option>${list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('')}`;
    const modeBtn = (m, l) => `<button type="button" class="ds-tab ${c.mode === m ? 'active' : ''}" data-cal-mode="${m}" role="tab" aria-selected="${c.mode === m}">${l}</button>`;
    el.innerHTML = `
      <div class="ds-page-head"><div><h3 class="ds-h2">🗓️ Disponibilidade futura</h3><p class="muted fr-sub">${br(x.from)} a ${br(x.last)} · ${x.vehicles.length} carro(s)${c.unit ? ` · ${esc(x.units.find((u) => String(u.id) === String(c.unit))?.name || '')}` : ''}${c.cat ? ` · ${esc(c.cat)}` : ''}</p></div></div>
      <div class="ds-toolbar r2-cal-tools">
        <label class="ds-filter">Início <input type="date" data-cal="from" value="${esc(x.from)}" /></label>
        <label class="ds-filter">Período <select data-cal="days">${[7, 14, 30, 60].map((n) => `<option value="${n}" ${Number(c.days) === n ? 'selected' : ''}>${n} dias</option>`).join('')}</select></label>
        ${x.units.length ? `<label class="ds-filter">Unidade <select data-cal="unit">${opt(x.units.map((u) => [u.id, u.name]), c.unit, fr.meta?.restricted ? 'Minhas unidades' : 'Todas')}</select></label>` : ''}
        ${x.category_options.length ? `<label class="ds-filter">Categoria <select data-cal="cat">${opt(x.category_options.map((k) => [k, k]), c.cat, 'Todas')}</select></label>` : ''}
        <label class="ds-filter">Placa ou modelo <input type="search" data-cal="q" value="${esc(c.q)}" placeholder="Procurar" /></label>
        <span class="r2-cal-nav"><button type="button" class="btn" data-cal-shift="-1" aria-label="Período anterior">◀</button><button type="button" class="btn" data-cal-today>Hoje</button><button type="button" class="btn" data-cal-shift="1" aria-label="Próximo período">▶</button></span>
      </div>
      <nav class="ds-tabs r2-cal-modes" role="tablist" aria-label="Como ver">${modeBtn('carro', '🚗 Por carro')}${modeBtn('categoria', '🏷️ Por categoria')}${modeBtn('dia', '📋 Por dia')}</nav>
      ${x.shortages.length ? `<div class="ds-error r2-cal-falta" role="alert">⚠️ Falta carro: ${x.shortages.slice(0, 6).map((s) => `${esc(s.category)} em ${brCurto(s.date)} (${s.falta})`).join(' · ')}${x.shortages.length > 6 ? ` e mais ${x.shortages.length - 6}` : ''}</div>` : ''}
      <div data-cal-body></div>
      <p class="fr-legend r2-legend"><span><i class="fr-dot r2-ev-uso"></i>Locação / uso</span><span><i class="fr-dot r2-ev-reserva"></i>Reserva de carro</span><span><i class="fr-dot r2-ev-manut"></i>Manutenção${podeMover() ? ' (⠿ = arraste para remarcar)' : ''}</span><span><i class="fr-dot r2-ev-parado"></i>Parado agora</span><span><i class="fr-dot r2-ev-conf"></i>Conflito no dia</span></p>
      <p class="muted small-note">${esc(x.note)}</p>`;
    const body = $('[data-cal-body]', el);
    if (!x.vehicles.length) return dsEmpty(body, { icone: '🗓️', titulo: 'Nenhum carro com esse filtro', texto: 'Mude a unidade, a categoria ou a busca.' });
    if (c.mode === 'categoria') return porCategoria(body);
    if (c.mode === 'dia') return porDia(body);
    return porCarro(body);
  }

  function porCarro(body) {
    const x = c.data; const n = x.dates.length;
    const cols = `var(--r2-label) repeat(${n}, minmax(var(--r2-day), 1fr))`;
    const head = `<div class="r2-g-row r2-g-head" style="grid-template-columns:${cols}"><div class="r2-g-label">Carro</div>${x.dates.map((d, i) => `<button type="button" class="r2-g-day ${d === x.today ? 'r2-today' : ''} ${['sáb', 'dom'].includes(dow(d)) ? 'r2-we' : ''}" style="grid-column:${i + 2}" data-cal-dia="${d}" title="Ver ${br(d)} por dia"><small>${dow(d)}</small><b>${d.slice(8, 10)}</b></button>`).join('')}</div>`;
    const rows = x.vehicles.map((v) => {
      // faixas: barras que se sobrepõem vão para outra linha
      const lanes = [];
      const evs = v.events.map((e, idx) => ({ ...e, idx })).map((e) => { let l = lanes.findIndex((end) => end < e.start); if (l < 0) { l = lanes.length; lanes.push(e.end); } else lanes[l] = e.end; return { ...e, lane: l }; });
      const L = Math.max(1, lanes.length);
      const conf = new Set(v.conflicts);
      return `<div class="r2-g-row" style="grid-template-columns:${cols};grid-template-rows:repeat(${L}, var(--r2-lane))">
        <button type="button" class="r2-g-label" style="grid-row:1 / span ${L}" data-cal-veh="${v.id}" title="Abrir a ficha"><b class="fr-plate">${esc(v.plate)}</b><small class="muted">${esc(v.car || '')}${v.unit_name ? ` · ${esc(v.unit_name)}` : ''}</small></button>
        ${x.dates.map((d, i) => `<div class="r2-g-cell ${d === x.today ? 'r2-today' : ''} ${['sáb', 'dom'].includes(dow(d)) ? 'r2-we' : ''} ${conf.has(d) ? 'r2-conf' : ''}" style="grid-column:${i + 2};grid-row:1 / span ${L}" data-cal-cell="${v.id}|${d}" ${conf.has(d) ? `title="Conflito em ${br(d)}"` : ''}></div>`).join('')}
        ${evs.map((e) => { const a = x.dates.indexOf(e.start) + 2; const b = x.dates.indexOf(e.end) + 3; const mov = movivel(e);
          return `<button type="button" class="r2-ev ${cls[e.kind]} ${e.late ? 'r2-late' : ''} ${e.starts_before ? 'r2-cut-l' : ''} ${e.ends_after || e.open_end ? 'r2-cut-r' : ''} ${mov ? 'r3-movel' : ''}" style="grid-column:${a} / ${b};grid-row:${e.lane + 1}" data-cal-ev="${v.id}|${e.idx}" ${mov ? `draggable="true" data-cal-mov="${v.id}|${e.idx}" aria-describedby="r3CalAjuda"` : ''} title="${esc(e.label)} · ${br(e.start)}${e.end !== e.start ? ` a ${br(e.end)}` : ''}${mov ? ' · arraste para remarcar' : ''}">${mov ? '<span class="r3-alca" aria-hidden="true">⠿</span>' : ''}${esc(e.label)}${e.late ? ' ⏰' : ''}</button>`; }).join('')}
      </div>`;
    }).join('');
    body.innerHTML = `${podeMover() ? '<p id="r3CalAjuda" class="muted small-note r3-ajuda">↔️ Manutenção agendada ou OS aprovada ainda não iniciada (com ⠿): arraste para outro dia do mesmo carro para remarcar, ou clique nela e use “Remarcar…”. Locações e reservas com cliente só abrem a ficha.</p>' : ''}<div class="r2-gantt-wrap" tabindex="0" aria-label="Calendário por carro (role para os lados)"><div class="r2-gantt" style="--r2-n:${n}">${head}${rows}</div></div>`;
  }

  function porCategoria(body) {
    const x = c.data;
    body.innerHTML = `<div class="ds-table-wrap"><table class="ds-table r2-cat"><thead><tr><th>Categoria</th>${x.dates.map((d) => `<th class="ds-num ${d === x.today ? 'r2-today' : ''}"><small>${dow(d)}</small><br>${brCurto(d)}</th>`).join('')}</tr></thead><tbody>
      ${x.categories.map((g) => `<tr><th scope="row"><b>${esc(g.name)}</b><br><small class="muted">${g.vehicles.length} carro(s)${g.table_category ? ` · tabela: ${esc(g.table_category.name)}` : ''}</small></th>
        ${g.cells.map((cell) => { const st = cell.livre < 0 ? 'danger' : cell.livre === 0 ? 'warn' : 'ok'; const tip = `Total ${cell.total} · em uso ${cell.uso} · reservados ${cell.reserva} · manutenção ${cell.manutencao}${g.table_category ? ` · pedidos ${cell.pedidos} · bloqueados ${cell.bloqueados}` : ''} · livres ${cell.livre}`;
          return `<td class="ds-num"><button type="button" class="r2-cat-cell r2-${st}" data-cal-cat="${esc(g.name)}" data-cal-catdia="${cell.date}" title="${esc(tip)}" aria-label="${esc(`${g.name} em ${br(cell.date)}: ${tip}`)}"><b>${cell.livre}</b><small>livre${Math.abs(cell.livre) === 1 ? '' : 's'}</small></button></td>`; }).join('')}</tr>`).join('')}
      </tbody></table></div>
      <p class="muted small-note">Número = carros livres no dia (frota da categoria menos em uso, reservados, em manutenção${x.rent_linked ? ', pedidos de reserva ainda sem carro e bloqueios' : ''}). Clique num dia para ver os carros.${x.rent_linked ? '' : ' Para contar os pedidos do Comercial, a categoria do carro precisa ser igual ao código, ao nome ou a um apelido da categoria na Precificação.'}</p>`;
  }

  function porDia(body) {
    const x = c.data; const d = c.dia;
    const i = x.dates.indexOf(d);
    const lista = x.vehicles.filter((v) => !c.catDia || (String(v.category || '').trim() || 'Sem categoria') === c.catDia);
    const grupos = { livre: [], uso: [], reserva: [], manutencao: [] };
    for (const v of lista) grupos[estadoDia(v, d)].push(v);
    const g = c.catDia ? x.categories.find((k) => k.name === c.catDia) : null;
    const cell = g?.cells.find((k) => k.date === d);
    body.innerHTML = `<div class="r2-dia-nav"><button type="button" class="btn" data-cal-dshift="-1" ${i <= 0 ? 'disabled' : ''} aria-label="Dia anterior">◀</button>
        <select data-cal="dia" aria-label="Dia">${x.dates.map((k) => `<option value="${k}" ${k === d ? 'selected' : ''}>${dow(k)} ${br(k)}${k === x.today ? ' (hoje)' : ''}</option>`).join('')}</select>
        <button type="button" class="btn" data-cal-dshift="1" ${i >= x.dates.length - 1 ? 'disabled' : ''} aria-label="Próximo dia">▶</button></div>
      ${c.catDia ? `<p class="r2-dia-cat"><span class="ds-badge info">${esc(c.catDia)}</span> <button type="button" class="link" data-cal-catclear>ver todas as categorias</button></p>` : ''}
      ${cell && (cell.pedidos || cell.bloqueados) ? `<p class="small-note">📌 ${cell.pedidos} pedido(s) de reserva ainda sem carro${cell.pedidos_lista ? `: ${cell.pedidos_lista.map((p) => `${esc(p.code)} (${esc(p.customer_name || '')})`).join(', ')}` : ''}${cell.bloqueados ? ` · ${cell.bloqueados} vaga(s) bloqueada(s)` : ''}</p>` : ''}
      ${agendadasDoDia(lista, d)}
      <div class="ds-kpis r2-dia-kpis">${Object.entries(ESTADO).map(([k, l]) => `<div class="ds-kpi"><span class="ds-kpi-label">${l}</span><strong class="ds-kpi-value ds-num">${grupos[k].length}</strong></div>`).join('')}</div>
      ${Object.entries(ESTADO).map(([k, l]) => grupos[k].length ? `<section class="ds-section"><h4 class="ds-section-title">${l}</h4><div class="r2-dia-list">${grupos[k].map((v) => { const ev = busy(v, d)[0];
        return `<button type="button" class="r2-dia-car r2-st-${k}" data-cal-veh="${v.id}"><span class="r2-dia-top"><b class="fr-plate">${esc(v.plate)}</b>${v.conflicts.includes(d) ? ' <span class="ds-badge danger">conflito</span>' : ''}${ev?.late ? ' <span class="ds-badge danger">atrasado</span>' : ''}</span><span>${esc(v.car || '—')}</span><small class="muted">${v.unit_name ? `📍 ${esc(v.unit_name)}` : ''}${ev ? ` · ${esc(ev.label)}${ev.end && ev.end !== d ? ` · até ${brCurto(ev.end)}` : ''}` : ''}</small></button>`; }).join('')}</div></section>` : '').join('')}`;
  }

  // 146: no "Por dia" (celular), as manutenções agendadas do dia com o botão "Remarcar…" (alternativa a arrastar)
  function agendadasDoDia(lista, d) {
    if (!podeMover()) return '';
    const itens = lista.flatMap((v) => v.events.map((e, idx) => ({ v, e, idx })).filter(({ e }) => movivel(e) && e.start <= d && e.end >= d));
    if (!itens.length) return '';
    return `<section class="ds-section r3-agendadas"><h4 class="ds-section-title">🔧 Manutenções agendadas e OS aprovadas neste dia</h4><ul class="r3-ag-list">${itens.map(({ v, e, idx }) => `<li><span><b class="fr-plate">${esc(v.plate)}</b> ${esc(e.label)}${e.detail.description ? ` <small class="muted">— ${esc(e.detail.description)}</small>` : ''}</span><button type="button" class="btn small" data-cal-remarcar="${v.id}|${idx}">📅 Remarcar…</button></li>`).join('')}</ul></section>`;
  }

  async function detalheEvento(vid, idx) {
    const v = c.data.vehicles.find((y) => y.id === vid); const e = v?.events[idx]; if (!e) return;
    const d = e.detail || {};
    const partes = [e.label, `${br(e.start)}${e.end !== e.start ? ` a ${br(e.end)}` : ''}${e.starts_before ? ' (começou antes)' : ''}${e.ends_after ? ' (continua depois)' : ''}`,
      e.kind === 'uso' && e.late ? 'Devolução atrasada: o carro ainda não voltou.' : '', e.open_end ? 'Sem devolução prevista.' : '', d.contract_ref ? `Contrato ${d.contract_ref}` : '', d.description || '', d.supplier_name && !d.work_order_id ? d.supplier_name : '',
      ehOs(e) ? `Entrada prevista na oficina: ${br(d.planned_date)}${e.late ? ' (já passou: a OS ainda não foi iniciada)' : ''}` : '',
      ehOs(e) ? (d.expected_return ? `Previsão de término: ${br(d.expected_return)}` : 'Sem previsão de término.') : d.work_order_id ? (d.expected_return ? `Previsão de término: ${br(d.expected_return)}${e.late ? ' (vencida: o carro ainda está na oficina)' : ''}` : 'Sem previsão de término: ocupa o carro até hoje.') : ''].filter(Boolean);
    const titulo = `${v.plate} · ${c.data.kinds[e.kind] || e.kind}`;
    const opcoes = [];
    if (movivel(e)) opcoes.push({ valor: 'remarcar', rotulo: '📅 Remarcar…', dica: ehOs(e) ? `Entrada prevista para ${br(d.date)}` : `Agendada para ${br(d.date)}` });
    if (d.work_order_id && c.data.can_os_edit) opcoes.push({ valor: 'previsao', rotulo: '⏱️ Alterar previsão de término…', dica: d.expected_return ? `Atual: ${br(d.expected_return)}` : 'Hoje está sem previsão' });
    if (!opcoes.length) { if (await dsConfirm({ titulo, texto: partes.join(' · '), confirmar: 'Abrir ficha do carro' })) openFrotaVehicle(vid); return; }
    opcoes.push({ valor: 'ficha', rotulo: '🚗 Abrir ficha do carro' });
    const op = await dsEscolher({ titulo, texto: partes.join('\n'), opcoes, valor: opcoes[0].valor, confirmar: 'Continuar' });
    if (op === 'ficha') openFrotaVehicle(vid);
    else if (op === 'remarcar') remarcarPorData(v, e);
    else if (op === 'previsao') alterarPrevisao(v, e);
  }

  async function remarcarPorData(v, e) {
    const para = await dsPrompt({ titulo: `${ehOs(e) ? `Remarcar ${e.detail.code}` : 'Remarcar manutenção'} · ${v.plate}`, texto: `${e.label}\n${ehOs(e) ? 'Entrada prevista para' : 'Agendada para'} ${br(e.detail.date)}.${ehOs(e) && e.detail.expected_return ? '\nA previsão de término anda junto (mesma duração).' : ''}`, rotulo: ehOs(e) ? 'Nova data de entrada na oficina' : 'Nova data', tipo: 'date', valor: e.detail.date < c.data.today ? c.data.today : e.detail.date, confirmar: 'Continuar' });
    if (para) remarcar(v, e, para);
  }

  /** Remarca no servidor: confirmação de/para, conflito conferido lá (com conflito, pergunta de novo e manda forcar). */
  async function remarcar(v, e, para) {
    const de = e.detail.date;
    if (!para || para === de) return;
    if (para < c.data.today) return dsToast('A nova data não pode ser no passado', 'warn');
    const os = ehOs(e); // 148: OS aprovada usa a rota da Manutenção (permissão manutencao.editar)
    const oque = os ? `${e.detail.code} do ${v.plate}` : `Manutenção do ${v.plate}`;
    if (!await dsConfirm({ titulo: `${os ? `Remarcar ${e.detail.code}` : 'Remarcar manutenção'} · ${v.plate}`, texto: `${e.label}\nDe: ${dow(de)} ${br(de)}\nPara: ${dow(para)} ${br(para)}`, confirmar: 'Remarcar' })) return;
    const url = os ? `/api/manutencao/os/${e.detail.work_order_id}/remarcar` : `/api/frota/servicos/${e.detail.service_id}/remarcar`;
    try {
      await api(url, { method: 'PUT', body: { date: para, from: de } });
      dsToast(`${oque} remarcada para ${br(para)}`);
    } catch (err) {
      if (err.data?.code !== 'CONFLITO') { dsToast(err.message, 'danger'); return void load(); }
      if (!await dsConfirm({ titulo: 'Conflito no novo dia', texto: `${err.message}\n\nRemarcar mesmo assim? Fica registrado na auditoria.`, confirmar: 'Remarcar mesmo assim', perigo: true })) return;
      try { await api(url, { method: 'PUT', body: { date: para, from: de, forcar: true } }); dsToast(`${oque} remarcada para ${br(para)} (com conflito)`, 'warn'); } catch (err2) { dsToast(err2.message, 'danger'); }
    }
    load();
  }

  async function alterarPrevisao(v, e) {
    const d = e.detail;
    const nova = await dsPrompt({ titulo: `Previsão de término · ${d.code || 'OS'} · ${v.plate}`, texto: 'Até quando o carro fica na oficina. Deixe em branco para “sem previsão”.', rotulo: 'Previsão de término', tipo: 'date', valor: d.expected_return || '', obrigatorio: false, confirmar: 'Salvar' });
    if (nova == null || nova === (d.expected_return || '')) return;
    try { await api(`/api/manutencao/os/${d.work_order_id}`, { method: 'PUT', body: { expected_return: nova }, versao: false }); dsToast(nova ? `Previsão de término: ${br(nova)}` : 'OS sem previsão de término'); load(); } catch (err) { dsToast(err.message, 'danger'); }
  }

  // 146: arrastar a manutenção agendada para outro dia do MESMO carro (a célula sob o ponteiro dá o dia)
  const celulaSob = (ev) => document.elementsFromPoint(ev.clientX, ev.clientY).find((el) => el.matches?.('#frCal [data-cal-cell]'));
  const limpaAlvo = () => $$('#frCal .r3-drop').forEach((el) => el.classList.remove('r3-drop', 'r3-drop-x'));
  document.addEventListener('dragstart', (ev) => {
    const b = ev.target.closest?.('#frCal [data-cal-mov]'); if (!b) return;
    const [vid, idx] = b.dataset.calMov.split('|').map(Number);
    c.drag = { vid, idx };
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', b.dataset.calMov);
    b.classList.add('r3-arrastando');
  });
  document.addEventListener('dragover', (ev) => {
    if (!c.drag || !ev.target.closest?.('#frCal')) return;
    const cell = celulaSob(ev); limpaAlvo();
    if (!cell) return;
    const [vid, d] = cell.dataset.calCell.split('|');
    const ok = Number(vid) === c.drag.vid && d >= c.data.today;
    cell.classList.add('r3-drop'); if (!ok) cell.classList.add('r3-drop-x');
    if (ok) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; }
  });
  document.addEventListener('drop', (ev) => {
    if (!c.drag || !ev.target.closest?.('#frCal')) return;
    ev.preventDefault();
    const cell = celulaSob(ev); const drag = c.drag; c.drag = null; limpaAlvo();
    if (!cell) return;
    const [vid, d] = cell.dataset.calCell.split('|');
    if (Number(vid) !== drag.vid) return dsToast('Solte no mesmo carro: a manutenção só muda de dia', 'warn');
    const v = c.data.vehicles.find((y) => y.id === drag.vid); const e = v?.events[drag.idx];
    if (e && movivel(e)) remarcar(v, e, d);
  });
  document.addEventListener('dragend', (ev) => { if (!ev.target.closest?.('#frCal')) return; c.drag = null; limpaAlvo(); $$('#frCal .r3-arrastando').forEach((el) => el.classList.remove('r3-arrastando')); });

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('#frotaTabs [data-fpane="frCal"]')) return void load();
    if (!t.closest('#frCal')) return;
    const m = t.closest('[data-cal-mode]'); if (m) { c.mode = m.dataset.calMode; if (c.mode !== 'dia') c.catDia = ''; return render(); }
    const sh = t.closest('[data-cal-shift]'); if (sh) { const d = new Date(`${c.data.from}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + Number(sh.dataset.calShift) * Number(c.days)); c.from = d.toISOString().slice(0, 10); return void load(); }
    if (t.closest('[data-cal-today]')) { c.from = ''; return void load(); }
    const ds = t.closest('[data-cal-dshift]'); if (ds) { const i = c.data.dates.indexOf(c.dia) + Number(ds.dataset.calDshift); if (c.data.dates[i]) { c.dia = c.data.dates[i]; render(); } return; }
    const dd = t.closest('[data-cal-dia]'); if (dd) { c.dia = dd.dataset.calDia; c.mode = 'dia'; return render(); }
    const cc = t.closest('[data-cal-cat]'); if (cc) { c.catDia = cc.dataset.calCat; c.dia = cc.dataset.calCatdia; c.mode = 'dia'; return render(); }
    if (t.closest('[data-cal-catclear]')) { c.catDia = ''; return render(); }
    const rm = t.closest('[data-cal-remarcar]'); if (rm) { const [vid, idx] = rm.dataset.calRemarcar.split('|').map(Number); const v = c.data.vehicles.find((y) => y.id === vid); return void (v && remarcarPorData(v, v.events[idx])); }
    const ev = t.closest('[data-cal-ev]'); if (ev) { const [vid, idx] = ev.dataset.calEv.split('|').map(Number); return void detalheEvento(vid, idx); }
    const vh = t.closest('[data-cal-veh]'); if (vh) openFrotaVehicle(Number(vh.dataset.calVeh));
  });
  let tq;
  document.addEventListener('change', (e) => {
    const f = e.target.closest?.('#frCal [data-cal]'); if (!f) return;
    const k = f.dataset.cal;
    if (k === 'dia') { c.dia = f.value; return render(); }
    if (k === 'q') return;
    c[k] = f.value;
    load();
  });
  document.addEventListener('input', (e) => {
    const f = e.target.closest?.('#frCal [data-cal="q"]'); if (!f) return;
    clearTimeout(tq); tq = setTimeout(() => { c.q = f.value.trim(); load(); }, 350);
  });
  window.frCalLoad = load;
})();
