// Frente 184 — Vistoria: assinatura do cliente na tela, observações posteriores, laudo em PDF (baixar / WhatsApp) e
// rascunho de cobrança de avaria. Entra na tela da vistoria (app.js chama window.vi184(x, el, done)) e na aba
// Frota › 📋 Checklist (frota-cuidados.js chama window.vi184Checklist(el)). Usa os utilitários globais de app.js
// ($, $$, api, esc, toast, fmtDT2, fmtPhone, openVistoria) e os diálogos de public/ds.js. Documentação: docs/VISTORIA.md
(() => {
  const falhou = (err) => dsToast(String(err?.message || err || 'Erro'), 'danger');
  const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const apos = '<span class="ds-badge warn">após a assinatura</span>';

  // ------------------------------------------------------------------ quadro de assinatura (dedo, caneta ou mouse)
  function quadro(canvas) {
    const ctx = canvas.getContext('2d');
    let tracos = 0; let desenhando = false; let ultimo = null;
    const limpar = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); tracos = 0; canvas.dataset.vazio = '1'; };
    const ponto = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * (canvas.width / r.width), y: (e.clientY - r.top) * (canvas.height / r.height) }; };
    const risco = (a, b) => { ctx.strokeStyle = '#111'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button > 0) return;
      e.preventDefault(); desenhando = true; ultimo = ponto(e);
      try { canvas.setPointerCapture(e.pointerId); } catch { /* navegador antigo */ }
      risco(ultimo, { x: ultimo.x + 0.1, y: ultimo.y + 0.1 }); tracos += 1; delete canvas.dataset.vazio;
    });
    canvas.addEventListener('pointermove', (e) => { if (!desenhando) return; e.preventDefault(); const p = ponto(e); risco(ultimo, p); ultimo = p; tracos += 1; });
    const fim = () => { desenhando = false; ultimo = null; };
    canvas.addEventListener('pointerup', fim); canvas.addEventListener('pointercancel', fim); canvas.addEventListener('pointerleave', fim);
    limpar();
    return { limpar, vazio: () => tracos < 8, png: () => new Promise((r) => canvas.toBlob(r, 'image/png')) };
  }

  // ------------------------------------------------------------------ blocos da tela da vistoria
  function blocoAssinatura(x, ex) {
    if (!ex.assinavel) return '';
    const s = ex.signature;
    let corpo;
    if (s?.status === 'assinada') {
      corpo = `<p class="vi184-decl">“${esc(s.statement || ex.statement)}”</p>
        ${s.has_image ? `<img class="vi184-ass-img" src="/api/frota/vistorias/${x.id}/assinatura.png?t=${s.created_at}" alt="Assinatura de ${esc(s.signer_name || 'cliente')}">` : `<p class="muted">${s.anonymized_at ? 'Imagem da assinatura removida (cliente anonimizado — LGPD).' : 'Imagem da assinatura não disponível.'}</p>`}
        <p><span class="ds-badge ok">Assinada</span> <b>${esc(s.signer_name || 'Cliente')}</b>${s.signer_doc ? ` · documento ${esc(s.signer_doc)}` : ''} · ${fmtDT2(s.created_at)}${s.created_by_name ? ` · registrada por ${esc(s.created_by_name)}` : ''}</p>`;
    } else {
      const recusa = s?.status === 'recusada' ? `<div class="ds-alert warn"><div><strong>Cliente não assinou</strong>${esc(s.refusal_reason || '')}<br><small>${fmtDT2(s.created_at)}${s.created_by_name ? ` · registrado por ${esc(s.created_by_name)}` : ''}</small></div></div>` : '';
      corpo = `${recusa}${ex.pode_assinar ? `
        <form class="vi184-ass" data-vi184-form novalidate>
          <p class="vi184-decl">“${esc(ex.statement)}”</p>
          <div class="vi184-campos">
            <label class="ds-field"><span>Nome de quem assina <span class="ds-req">*</span></span><input name="signer_name" maxlength="160" autocomplete="off" value="${esc(s?.signer_name || x.customer_name || x.use?.customer_name || '')}" /></label>
            <label class="ds-field"><span>CPF / documento (opcional)</span><input name="signer_doc" maxlength="30" inputmode="numeric" autocomplete="off" /></label>
          </div>
          <div class="vi184-quadro"><canvas width="640" height="240" data-vi184-canvas aria-label="Quadro de assinatura: assine com o dedo ou com o mouse"></canvas><span class="vi184-dica" aria-hidden="true">Assine aqui</span></div>
          <p class="vi184-acoes"><button type="button" class="btn" data-vi184="limpar">Limpar</button> <button class="btn primary">✍️ Salvar assinatura</button>${ex.pode_recusar ? ' <button type="button" class="btn ghost" data-vi184="recusa">Cliente não assinou</button>' : ''}</p>
        </form>` : (recusa ? '' : '<p class="muted">Sem assinatura do cliente.</p>')}`;
    }
    return `<div class="ds-section vi184-sec"><h4 class="ds-section-title">✍️ Assinatura do cliente</h4>${corpo}
      ${ex.fechada ? '<p class="muted small-note">Depois da assinatura (ou da recusa) a vistoria não muda. Fotos e observações novas entram marcadas “após a assinatura”.</p>' : ''}</div>`;
  }
  function blocoAdendos(x, ex) {
    if (!ex.adendos.length && !ex.pode_adendo) return '';
    return `<div class="ds-section vi184-sec"><h4 class="ds-section-title">📝 Observações posteriores</h4>
      ${ex.adendos.length ? `<ul class="vi184-lista">${ex.adendos.map((a) => `<li><small class="muted">${fmtDT2(a.created_at)}${a.user_name ? ` · ${esc(a.user_name)}` : ''}</small> ${a.after_signature ? apos : ''}<br>${esc(a.text)}</li>`).join('')}</ul>` : '<p class="muted">Nenhuma.</p>'}
      ${ex.pode_adendo ? '<p class="vi184-acoes"><button type="button" class="btn" data-vi184="adendo">➕ Acrescentar observação</button></p>' : ''}</div>`;
  }
  function blocoPdf(x, ex) {
    const p = ex.pdf;
    const semCanal = !p.whatsapp_da_empresa;
    return `<div class="ds-section vi184-sec"><h4 class="ds-section-title">📄 Laudo da vistoria (PDF)</h4>
      <p class="vi184-acoes"><a class="btn" href="/api/frota/vistorias/${x.id}/laudo.pdf?download=1" download>⬇️ Baixar PDF</a>
        ${p.pode_enviar && !semCanal ? `<button type="button" class="btn primary" data-vi184="pdf-wa">📲 Enviar PDF pelo WhatsApp</button>` : ''}</p>
      <p class="muted small-note">O laudo traz os dados, o checklist, as fotos, a assinatura${x.kind === 'devolucao' ? ' e a comparação com a saída' : ''}.${p.pode_enviar ? (semCanal ? ' O WhatsApp do sistema é da empresa principal: baixe o PDF e envie pelo canal desta empresa.' : (p.conectado ? ' O envio só acontece quando você clica.' : ' O WhatsApp não está conectado agora (Ajustes): dá para baixar o PDF.')) : ''}</p>
      ${p.envios.length ? `<ul class="vi184-lista">${p.envios.map((e) => `<li><small class="muted">${fmtDT2(e.created_at)}${e.user_name ? ` · ${esc(e.user_name)}` : ''}</small> ${e.ok ? '<span class="ds-badge ok">enviado</span>' : '<span class="ds-badge danger">não enviado</span>'} ${esc(fmtTel(e.phone))}${e.ok ? '' : ` — ${esc(e.error || '')}`}</li>`).join('')}</ul>` : ''}</div>`;
  }
  function blocoCobranca(x, ex) {
    const c = ex.cobranca; if (!c) return '';
    const d = c.draft; let corpo;
    const sinistro = window.sinNew ? '<button type="button" class="btn ghost" data-vi184="sinistro">🚨 Abrir sinistro</button>' : '';
    if (!d) {
      if (c.base?.ok) {
        corpo = `<p>${c.base.itens} item(ns) viraram Avaria ou Falta da saída para a devolução.</p>
          ${c.pode_gerar ? '<p class="vi184-acoes"><button type="button" class="btn primary" data-vi184="cob-gerar">💰 Gerar rascunho de cobrança de avaria</button> ' + sinistro + '</p>' : (sinistro ? `<p class="vi184-acoes">${sinistro}</p>` : '')}
          <p class="muted small-note">Só cria um rascunho com uma linha por item e o valor em branco. Nada é cobrado nem enviado ao cliente: quem tem a permissão de emitir faturas informa os valores e confirma.</p>`;
      } else {
        corpo = `<div class="ds-alert${c.base?.caminho === 'fechamento' ? '' : ' muted'}"><div>${esc(c.base?.motivo || 'Sem cobrança de avaria para esta vistoria.')}</div></div>${sinistro && c.base?.itens ? `<p class="vi184-acoes">${sinistro}</p>` : ''}`;
      }
    } else {
      const editar = d.status === 'rascunho' && c.pode_confirmar;
      corpo = `<p><span class="ds-badge ${d.status === 'confirmado' ? 'ok' : d.status === 'rascunho' ? 'warn' : 'muted'}">${esc(d.status === 'rascunho' ? 'Rascunho' : d.status === 'confirmado' ? 'Confirmado' : 'Descartado')}</span> nº ${d.id} · gerado em ${fmtDT2(d.created_at)}${d.created_by_name ? ` por ${esc(d.created_by_name)}` : ''}${d.decided_at ? ` · ${d.status === 'confirmado' ? 'confirmado' : 'decidido'} em ${fmtDT2(d.decided_at)}${d.decided_by_name ? ` por ${esc(d.decided_by_name)}` : ''}` : ''}</p>
        <form data-vi184-cob="${d.id}" novalidate>
          <div class="vi184-linhas">${d.lines.map((l) => `<div class="vi184-linha"><div><b>${esc(l.label)}</b><br><small class="muted">${esc(l.before_label || '—')} → ${esc(l.after_label || '')}${l.note ? ` · ${esc(l.note)}` : ''}</small></div>
            ${editar ? `<label class="ds-field"><span>Valor (R$)</span><input name="v${l.id}" data-linha="${l.id}" inputmode="decimal" placeholder="0 = não cobrar" autocomplete="off" /></label>`
    : `<div class="vi184-valor">${l.amount_cents == null ? '<span class="muted">valor em branco</span>' : (l.amount_cents ? brl(l.amount_cents) : '<span class="muted">não cobrado</span>')}</div>`}</div>`).join('')}</div>
          ${editar ? `<div class="vi184-campos">
            <label class="ds-field"><span>Quem paga <span class="ds-req">*</span></span><input name="customer_name" maxlength="160" value="${esc(d.customer_name || '')}" /></label>
            <label class="ds-field"><span>CPF/CNPJ de quem paga <span class="ds-req">*</span></span><input name="customer_doc" maxlength="20" inputmode="numeric" value="${esc(d.customer_doc || '')}" /></label></div>
            <p class="vi184-acoes"><button class="btn primary">✅ Confirmar cobrança</button> <button type="button" class="btn danger" data-vi184="cob-descartar">Descartar rascunho</button> ${sinistro}</p>
            <p class="muted small-note">Informe o valor de cada item (0 = não cobrar). Ao confirmar, cada item com valor vira uma cobrança avulsa de avaria em Faturamento › A faturar. Nada é faturado nem enviado ao cliente aqui. Confira antes se a avaria já não foi cobrada no encerramento do contrato.</p>`
    : d.status === 'rascunho' ? `<p class="muted small-note">Aguardando quem tem a permissão de emitir faturas informar os valores e confirmar.</p>${c.pode_descartar ? `<p class="vi184-acoes"><button type="button" class="btn danger" data-vi184="cob-descartar">Descartar rascunho</button> ${sinistro}</p>` : ''}`
      : `<p><b>Total: ${brl(d.total_cents)}</b></p><p class="muted small-note">As cobranças estão em Faturamento › A faturar (cobranças avulsas), onde viram fatura por decisão de uma pessoa.</p>${sinistro ? `<p class="vi184-acoes">${sinistro}</p>` : ''}`}
        </form>`;
    }
    return `<div class="ds-section vi184-sec"><h4 class="ds-section-title">💰 Cobrança de avaria</h4>${corpo}</div>`;
  }

  /** Tela da vistoria: app.js chama depois de montar o detalhe. done(nx) redesenha a tela com a vistoria atualizada. */
  window.vi184 = async (x, el, done) => {
    if (!el) return;
    el.innerHTML = '<div class="ds-skeleton" style="height:72px"></div>';
    let ex;
    try { ex = await api(`/api/frota/vistorias/${x.id}/extras`); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const desenhar = (novo) => {
      ex = novo || ex;
      el.innerHTML = blocoAssinatura(x, ex) + blocoAdendos(x, ex) + blocoPdf(x, ex) + blocoCobranca(x, ex);
      const cv = $('[data-vi184-canvas]', el);
      el._quadro = cv ? quadro(cv) : null;
    };
    desenhar();
    const recarregar = async () => { try { done(await api(`/api/frota/vistorias/${x.id}`)); } catch (err) { falhou(err); } };

    el.onclick = async (e) => {
      const b = e.target.closest('[data-vi184]'); if (!b) return;
      const a = b.dataset.vi184;
      try {
        if (a === 'limpar') { el._quadro?.limpar(); return; }
        if (a === 'recusa') {
          const reason = await dsPrompt({ titulo: 'Cliente não assinou', texto: 'Fica registrado na vistoria que o cliente não assinou.', rotulo: 'Motivo', placeholder: 'Ex.: não quis assinar; saiu antes de terminar', confirmar: 'Registrar' });
          if (!reason) return;
          await dsBusy(b, api(`/api/frota/vistorias/${x.id}/assinatura/recusa`, { method: 'POST', body: { reason, signer_name: $('[name=signer_name]', el)?.value || '' } }));
          toast('Registrado: cliente não assinou'); return recarregar();
        }
        if (a === 'adendo') {
          const text = await dsPrompt({ titulo: 'Observação posterior', texto: ex.fechada ? 'A vistoria já tem assinatura: a observação fica marcada “após a assinatura”.' : 'A observação fica registrada com a data e o seu nome.', rotulo: 'Observação', confirmar: 'Registrar' });
          if (!text) return;
          desenhar(await dsBusy(b, api(`/api/frota/vistorias/${x.id}/adendos`, { method: 'POST', body: { text } }))); toast('Observação registrada'); return;
        }
        if (a === 'pdf-wa') {
          let phone = ex.pdf.telefone || '';
          if (!phone) { phone = (await dsPrompt({ titulo: 'Enviar laudo em PDF', rotulo: 'WhatsApp do cliente (com DDD)', tipo: 'tel', placeholder: '65 99999-1234', confirmar: 'Enviar' })) || ''; if (!phone) return; }
          else if (!(await dsConfirm({ titulo: 'Enviar laudo em PDF', texto: `Enviar o laudo desta vistoria em PDF para o WhatsApp ${fmtPhone(phone)}?`, confirmar: 'Enviar' }))) return;
          const r = await dsBusy(b, api(`/api/frota/vistorias/${x.id}/laudo/whatsapp`, { method: 'POST', body: { phone, confirmo: true } }));
          toast(`📲 Laudo enviado para ${r.para || 'o cliente'}`); return recarregar();
        }
        if (a === 'cob-gerar') {
          if (!(await dsConfirm({ titulo: 'Gerar rascunho de cobrança', texto: 'Cria um rascunho com uma linha por item que piorou, com o valor em branco.\nNada é cobrado nem enviado ao cliente: o financeiro informa os valores e confirma.', confirmar: 'Gerar rascunho' }))) return;
          desenhar(await dsBusy(b, api(`/api/frota/vistorias/${x.id}/cobranca`, { method: 'POST' }))); toast('Rascunho de cobrança de avaria gerado'); return;
        }
        if (a === 'cob-descartar') {
          const reason = await dsPrompt({ titulo: 'Descartar rascunho', texto: 'O rascunho deixa de valer (a vistoria pode gerar outro depois).', rotulo: 'Motivo', confirmar: 'Descartar', perigo: true });
          if (!reason) return;
          await dsBusy(b, api(`/api/frota/vistoria-cobrancas/${ex.cobranca.draft.id}/descartar`, { method: 'POST', body: { reason } }));
          desenhar(await api(`/api/frota/vistorias/${x.id}/extras`)); toast('Rascunho descartado'); return;
        }
        if (a === 'sinistro') return window.sinNew?.({ vehicle_id: x.vehicle_id }); // só leva o carro para o formulário; nada é criado sozinho
      } catch (err) { falhou(err); }
    };
    el.onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target; const btn = $('button.primary', f);
      try {
        if (f.matches('[data-vi184-form]')) {
          if (!f.signer_name.value.trim()) { f.signer_name.focus(); return dsToast('Informe o nome de quem está assinando', 'warn'); }
          if (!el._quadro || el._quadro.vazio()) return dsToast('Peça ao cliente para assinar no quadro', 'warn');
          const fd = new FormData();
          fd.append('signer_name', f.signer_name.value); fd.append('signer_doc', f.signer_doc.value);
          fd.append('assinatura', await el._quadro.png(), 'assinatura.png');
          await dsBusy(btn, api(`/api/frota/vistorias/${x.id}/assinatura`, { method: 'POST', body: fd }));
          toast('✍️ Assinatura guardada'); return recarregar();
        }
        if (f.matches('[data-vi184-cob]')) {
          const lines = $$('[data-linha]', f).map((i) => ({ id: Number(i.dataset.linha), amount: i.value.trim() }));
          const vazio = $$('[data-linha]', f).find((i) => !i.value.trim());
          if (vazio) { vazio.focus(); return dsToast('Informe o valor de cada item (0 = não cobrar)', 'warn'); }
          if (!(await dsConfirm({ titulo: 'Confirmar cobrança de avaria', texto: 'Cada item com valor vira uma cobrança avulsa de avaria em Faturamento › A faturar.\nNada é faturado nem enviado ao cliente agora.', confirmar: 'Confirmar' }))) return;
          await dsBusy(btn, api(`/api/frota/vistoria-cobrancas/${f.dataset.vi184Cob}/confirmar`, { method: 'POST', body: { lines, customer_name: f.customer_name.value, customer_doc: f.customer_doc.value } }));
          desenhar(await api(`/api/frota/vistorias/${x.id}/extras`)); toast('Cobrança de avaria confirmada');
        }
      } catch (err) { falhou(err); }
      return undefined;
    };
  };

  /** Frota › 📋 Checklist: texto da assinatura (quem configura o checklist) e rascunhos de cobrança esperando o financeiro. */
  window.vi184Checklist = async (el) => {
    if (!el) return;
    let box = $('[data-vi184-ck]', el);
    if (!box) { box = document.createElement('div'); box.dataset.vi184Ck = '1'; el.appendChild(box); }
    let decl; let cob;
    try { [decl, cob] = await Promise.all([api('/api/frota/vistoria/declaracao'), api('/api/frota/vistoria-cobrancas')]); } catch { return; }
    box.innerHTML = `<h4 class="dash-h">💰 Rascunhos de cobrança de avaria aguardando o financeiro</h4>
      ${window.avisoTetoHtml?.(cob, 'rascunhos de cobrança', 'Aparecem os mais recentes. Confirme ou descarte os que aparecem para os demais entrarem na lista.') || ''}
      ${cob.list.length ? `<ul class="vi184-lista">${cob.list.map((d) => `<li><button type="button" class="link" data-vi184-abrir="${d.inspection_id}">${esc(d.plate || '')} · vistoria nº ${d.inspection_id}</button> — ${esc(d.customer_name || 'cliente não informado')} · ${d.lines.length} item(ns) · <small class="muted">${fmtDT2(d.created_at)}</small></li>`).join('')}</ul>` : '<p class="muted">Nenhum rascunho aguardando.</p>'}
      <h4 class="dash-h">✍️ Texto da assinatura do cliente na vistoria</h4>
      <form data-vi184-decl class="vi184-declform"><label class="ds-field"><span>Frase que o cliente lê antes de assinar</span><textarea name="statement" rows="3" maxlength="600" ${decl.can_edit ? '' : 'disabled'}>${esc(decl.statement)}</textarea></label>
      ${decl.can_edit ? '<p class="vi184-acoes"><button class="btn primary">💾 Salvar texto</button> <button type="button" class="btn" data-vi184-padrao>Voltar ao texto padrão</button></p>' : ''}
      <p class="muted small-note">É um registro de que o cliente acompanhou a vistoria, não um contrato. Vale para as próximas assinaturas; as já feitas guardam o texto da época.</p></form>`;
    box.onclick = (e) => {
      const ab = e.target.closest('[data-vi184-abrir]'); if (ab) return openVistoria(Number(ab.dataset.vi184Abrir));
      if (e.target.closest('[data-vi184-padrao]')) { $('[name=statement]', box).value = decl.default; }
      return undefined;
    };
    box.onsubmit = async (e) => {
      e.preventDefault(); e.stopPropagation();
      const v = $('[name=statement]', box).value.trim();
      try { decl = { ...decl, ...(await api('/api/frota/vistoria/declaracao', { method: 'PUT', body: { statement: v === decl.default ? '' : v } })) }; toast('Texto da assinatura salvo'); } catch (err) { falhou(err); }
    };
  };
})();
