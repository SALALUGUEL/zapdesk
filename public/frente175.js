// Frente 175 — telas das lacunas P-174a e P-174d.
// • Detalhe do pedido de reserva (🦁 Comercial): cartão "📎 Anexos, PDF e e-mail" — anexos cifrados (anexar, ver,
//   retirar), 🖨️ PDF da reserva com a marca SAL e ✉️ envio por e-mail ao cliente (só pela pessoa, clicando; nunca
//   automático nem pelo Lion). API /api/reservas-175 (src/reservas-175.js).
// • 🧾 Faturamento › detalhe da fatura: cartão "🚚 Contrato master" quando a fatura veio de um master — mostra se é a
//   fatura vigente do ciclo ou se foi substituída (e por qual), os contratinhos e as medições
//   (GET /api/fleet-master/fatura-faturamento/:id/vinculo, src/fleet-master/substituicao-175.js).
// Usa os utilitários globais de app.js e ds.js ($, api, esc, money, dsToast, dsConfirm, dsPrompt, dsBusy, dsBadge).
(() => {
  const E = (s) => esc(s ?? '');
  const fail = (err) => dsToast(err.message || String(err), 'danger');
  const brDT = (ts) => { if (!ts) return '—'; const s = new Date((ts - 4 * 3600) * 1000).toISOString(); return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`; };
  const brDay = (iso) => String(iso || '').slice(0, 10).split('-').reverse().join('/');
  if (typeof ACTION_LABEL === 'object') Object.assign(ACTION_LABEL, { anexo_incluido: '📎 Anexo incluído', anexo_retirado: '📎 Anexo retirado', anexo_apagado: '🗑️ Arquivo do anexo apagado', email_enviado: '✉️ Reserva enviada por e-mail' });

  /** Diálogo com formulário no padrão .ds-dlg (o mesmo das telas da 174). aoSalvar(FormData, form) → false mantém aberto. */
  function dialogo({ titulo, corpo, salvar = 'Salvar', aoSalvar }) {
    const d = document.createElement('dialog');
    d.className = 'dlg ds-dlg';
    d.innerHTML = `<form novalidate><header class="dlg-head"><strong style="flex:1">${titulo}</strong><button type="button" class="icon" data-x aria-label="Fechar">✕</button></header>
      <div class="ds-dlg-body">${corpo}<div class="error" data-err role="alert"></div></div>
      <footer class="ds-dlg-foot"><button type="button" class="btn" data-x>Fechar</button><button class="btn primary">${E(salvar)}</button></footer></form>`;
    document.body.appendChild(d);
    const fim = () => { d.close(); d.remove(); };
    d.querySelectorAll('[data-x]').forEach((b) => { b.onclick = fim; });
    d.addEventListener('cancel', (e) => { e.preventDefault(); fim(); });
    const f = d.querySelector('form');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { const ok = await dsBusy(f.querySelector('footer .btn.primary'), aoSalvar(new FormData(f), f)); if (ok !== false) fim(); } catch (err) { f.querySelector('[data-err]').textContent = err.message; }
    });
    d.showModal();
    return { d, f, fim };
  }

  // =================================================================== RESERVA: anexos, PDF e e-mail
  window.resvDocs175 = async (d, reload) => {
    const ref = $('#cdVeic174') || $('#cdLocal');
    if (!ref || $('#cdDocs175')) return;
    ref.insertAdjacentHTML('afterend', '<div class="com-card" id="cdDocs175"><b>📎 Anexos, PDF e e-mail</b> <span class="muted">carregando…</span></div>');
    const box = $('#cdDocs175');
    let r;
    try { r = await api(`/api/reservas-175/reservas/${d.id}/documentos`); } catch { box.remove(); return; }
    const ativos = r.anexos.filter((a) => a.status === 'ativo');
    const pdf = `/api/reservas-175/reservas/${d.id}/pdf`;
    box.innerHTML = `<b>📎 Anexos, PDF e e-mail</b>
      <div class="ds-toolbar"><a class="btn small" href="${pdf}" target="_blank" rel="noopener">🖨️ Imprimir PDF</a><a class="btn small" href="${pdf}?baixar=1">⬇️ Baixar PDF</a>
        ${r.pode.enviar ? `<button type="button" class="btn small" data-d175="email"${r.email_configurado ? '' : ' disabled title="E-mail do sistema não configurado"'}>✉️ Enviar ao cliente</button>` : ''}
        ${r.pode.anexar ? '<button type="button" class="btn small" data-d175="anexar">📎 Anexar</button>' : ''}</div>
      ${r.pode.enviar && !r.email_configurado ? '<p class="muted small-note">✉️ O e-mail do sistema não está configurado (Ajustes › Portal do site › E-mail): o envio ao cliente fica indisponível até configurar.</p>' : ''}
      <ul class="com-hist">${r.anexos.map((a) => `<li class="${a.status === 'retirado' ? 'inactive' : ''}"><b>${E(a.type_label)}</b>${a.original_name ? ` · ${E(a.original_name)}` : ''} <small class="muted">${brDT(a.created_at)} · ${E(a.uploader_name || '')}</small>
        ${a.has_file ? ` <a class="btn small" href="/api/reservas-175/anexos/${a.id}/arquivo" target="_blank" rel="noopener">👁️ Ver</a>` : ' <small class="muted">arquivo apagado</small>'}
        ${a.status === 'ativo' && r.pode.anexar ? ` <button type="button" class="btn small danger" data-ret175="${a.id}">Retirar</button>` : ''}${a.status === 'retirado' ? ` <small class="muted">retirado: ${E(a.remove_reason || '')}</small>` : ''}
        ${a.has_file && r.pode.apagar && a.status === 'retirado' ? ` <button type="button" class="btn small danger" data-del175="${a.id}">Apagar arquivo</button>` : ''}</li>`).join('') || '<li class="muted">Nenhum anexo.</li>'}</ul>
      ${r.emails.length ? `<details><summary>E-mails enviados (${r.emails.length})</summary><ul class="com-hist">${r.emails.map((e) => `<li><small class="muted">${brDT(e.created_at)} · ${E(e.user_name || '')}</small> → ${E(e.to_email)} ${e.ok ? dsBadge('enviado', 'ok') : `${dsBadge('falhou', 'danger')} <small>${E(e.error || '')}</small>`}<br><small class="muted">${e.arquivos.map(E).join(', ')}</small></li>`).join('')}</ul></details>` : ''}`;
    box.onclick = async (e) => {
      const a = e.target.closest('[data-d175]')?.dataset.d175;
      const ret = e.target.closest('[data-ret175]')?.dataset.ret175;
      const del = e.target.closest('[data-del175]')?.dataset.del175;
      try {
        if (ret || del) {
          const motivo = await dsPrompt({ titulo: del ? 'Apagar o arquivo do anexo' : 'Retirar o anexo', texto: del ? 'O arquivo é apagado de vez; o registro fica.' : 'O registro e o arquivo continuam guardados; só sai da lista.', rotulo: 'Motivo', confirmar: del ? 'Apagar' : 'Retirar', perigo: true, min: 3 });
          if (!motivo) return;
          await api(`/api/reservas-175/anexos/${ret || del}/retirar`, { method: 'POST', body: { motivo, ...(del ? { apagar_arquivo: true } : {}) } });
          dsToast(del ? 'Arquivo apagado' : 'Anexo retirado'); reload();
        }
        if (a === 'anexar') {
          dialogo({ titulo: `📎 Anexar à reserva ${E(d.code)}`, salvar: 'Anexar', corpo: `<div class="ds-form">
            <label class="ds-field"><span>Tipo <span class="ds-req">*</span></span><select name="type">${Object.entries(r.tipos).map(([k, v]) => `<option value="${k}">${E(v)}</option>`).join('')}</select></label>
            <label class="ds-field ds-full"><span>Arquivo (foto ou PDF, até 15 MB) <span class="ds-req">*</span></span><input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf" required>
              <span class="ds-hint">Guardado cifrado, como os documentos do cliente. Cada visualização fica registrada.</span></label></div>`,
            aoSalvar: async (fd) => {
              if (!fd.get('file')?.size) throw new Error('Escolha o arquivo');
              await api(`/api/reservas-175/reservas/${d.id}/anexos`, { method: 'POST', body: fd });
              dsToast('Anexo guardado'); reload();
            } });
        }
        if (a === 'email') {
          dialogo({ titulo: `✉️ Enviar a reserva ${E(d.code)} ao cliente`, salvar: 'Enviar e-mail', corpo: `<div class="ds-form">
            <label class="ds-field ds-full"><span>E-mail do cliente <span class="ds-req">*</span></span><input type="email" name="to" value="${E(r.customer_email || '')}" required autocomplete="off"></label>
            <label class="ds-field ds-full"><span>Mensagem (opcional)</span><textarea name="mensagem" rows="2" maxlength="1000" placeholder="Segue em anexo o PDF da sua reserva."></textarea></label>
            ${ativos.length ? `<fieldset class="ds-field ds-full"><legend>Anexos da reserva que vão junto (até 4)</legend>${ativos.map((x) => `<label class="f175-check"><input type="checkbox" name="anexo" value="${x.id}"> ${E(x.type_label)}${x.original_name ? ` · ${E(x.original_name)}` : ''}</label>`).join('')}</fieldset>` : ''}
            <p class="ds-hint ds-full">Vai o PDF da reserva (com a marca SAL) e os anexos marcados. O envio fica no histórico do pedido com o seu nome.</p></div>`,
            aoSalvar: async (fd) => {
              const to = String(fd.get('to') || '').trim();
              if (!to) throw new Error('Informe o e-mail do cliente');
              const ids = fd.getAll('anexo').map(Number);
              if (ids.length > 4) throw new Error('Escolha no máximo 4 anexos');
              if (!(await dsConfirm({ titulo: 'Enviar ao cliente?', texto: `O e-mail com a reserva ${d.code} vai para ${to}.`, confirmar: 'Enviar' }))) return false;
              const out = await api(`/api/reservas-175/reservas/${d.id}/email`, { method: 'POST', body: { to, mensagem: fd.get('mensagem') || '', anexo_ids: ids } });
              dsToast(`Reserva enviada para ${out.to}`); reload();
            } });
        }
      } catch (err) { fail(err); }
    };
  };

  // =================================================================== FATURAMENTO: fatura do contrato master
  window.ft175Detail = async (x, root) => {
    if (!root || !x?.id) return;
    let v;
    try { v = await api(`/api/fleet-master/fatura-faturamento/${x.id}/vinculo`); } catch { return; }
    if (!v?.vinculada) return;
    const subst = v.faturas.filter((f) => f.status === 'substituida');
    root.insertAdjacentHTML('beforeend', `<div class="ds-card fin-card" id="f175Master"><h4>🚚 Contrato master nº ${E(v.master.number)}</h4>
      <p>${[v.master.description, v.master.customer_name].filter((t, i, a) => t && a.indexOf(t) === i).map(E).join(' · ')} · rascunho nº ${E(v.billing.number)}</p>
      <p>${v.vigente ? `${dsBadge('fatura vigente do ciclo', 'ok')}` : `${dsBadge('substituída', 'warn')} A fatura vigente deste ciclo é a nº <b>${E(v.vigente_number)}</b> <button type="button" class="link" data-f175-ir="${v.vigente_invoice_id}">ver</button>`}</p>
      ${subst.length ? `<p class="small-note"><b>Substituições:</b><br>${subst.map((f) => `nº ${E(f.number)} → nº ${E(f.replaced_by_number ?? '')} <small class="muted">${brDT(f.superseded_at)}</small> <button type="button" class="link" data-f175-ir="${f.invoice_id}">ver</button>`).join('<br>')}</p>` : ''}
      ${v.contracts.length ? `<p class="small-note"><b>Contratinhos:</b> ${v.contracts.map((c) => `${E(c.seq)} · ${E(c.plate)} (${money(c.cents)})`).join('; ')}</p>` : ''}
      ${v.measurements.length ? `<p class="small-note"><b>Medições:</b> ${v.measurements.map((m) => `nº ${E(m.number)} (${E(m.status)}, ${brDay(m.period_from)} a ${brDay(m.period_to)})`).join('; ')}</p>` : ''}
      <p class="muted small-note">Substituir a fatura aqui no Faturamento passa o vínculo para a nova: o ciclo, os contratinhos e a medição continuam os mesmos.</p></div>`);
    root.querySelector('#f175Master').onclick = (e) => { const b = e.target.closest('[data-f175-ir]'); if (b) window.openFaturaDetalhe?.(Number(b.dataset.f175Ir)); };
  };
})();
