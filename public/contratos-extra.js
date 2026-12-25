// Contratos a vencer, renovação e aditivos (Missão M05); CNPJ emissor do contrato e
// retirada/devolução ligadas à reserva (migração 070: ctxEscolherEmissor, ctxCheckout, ckSaidaBox) e caução da locação (085: caucaoBox).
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
  const fail = (err) => dsToast(err.message, 'danger');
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
    // 191 (P-185e): a tabela desta chamada fica guardada. Se a pessoa trocou de aba/sub-aba (ou abriu "A vencer" de novo)
    // enquanto a lista carregava, esta tabela já saiu da tela: a resposta antiga é descartada em vez de desenhar por cima
    // da tela nova ou de procurar #ctxTable que não existe mais (era o erro de JS ao trocar rápido).
    const tbl = body.querySelector('#ctxTable');
    let pedido = 0;
    body.querySelector('#ctxDias').onchange = (e) => { ctx.dias = Number(e.target.value) || 15; load(); };
    const canRenew = com.perms.has('reservas.criar');
    const load = async () => {
      const meu = ++pedido;
      const velho = () => meu !== pedido || !tbl.isConnected;
      let r;
      try { r = await api(`/api/contracts/vencendo?dias=${ctx.dias}`); } catch (err) { if (!velho()) tbl.innerHTML = `<tr><td class="error">${esc(err.message)}</td></tr>`; return; }
      if (velho()) return;
      tbl.innerHTML = '<tr><th>Contrato</th><th>Cliente</th><th>Veículo</th><th>Fim da locação</th><th>Faltam</th><th>Renovação</th><th></th></tr>'
        + (r.list.map((x) => `<tr data-ctx-row="${x.id}">
          <td><b>${esc(x.number)}</b><br><small class="muted">${esc(x.reservation_code)} · ${esc(x.status === 'aceito' ? 'aceito' : 'assinado')}</small></td>
          <td>${esc(x.customer_name || '')}${x.phone ? `<br><small class="muted">${esc(fmtTel(x.phone))}</small>` : ''}</td>
          <td>${esc(x.vehicle || '—')}${x.category ? `<br><small class="muted">${esc(x.category)}</small>` : ''}</td>
          <td>${fmtDay(x.end_at)}</td>
          <td>${daysTxt(x)}</td>
          <td>${x.renovacao ? `<a href="#" data-ctx-open="${x.renovacao.reservation_id}">${esc(x.renovacao.code)}</a><br><small class="muted">${esc(x.renovacao.status_label || x.renovacao.status)}</small>` : '<span class="muted">não</span>'}</td>
          <td class="nowrap"><button type="button" class="btn small" data-ctx-open="${x.reservation_id}">Abrir</button>
            ${!x.renovacao && canRenew ? `<button type="button" class="btn small primary" data-ctx-renew="${x.id}">🔁 Renovar</button>` : ''}
            <button type="button" class="btn small" data-tk-new data-tk-type="contrato" data-tk-ref="${esc(x.number)}" data-tk-title="Renovação do contrato ${esc(x.number)}: ">📋 Tarefa</button></td>
        </tr>`).join('') || `<tr><td colspan="7" class="muted">Nenhum contrato ativo terminando em até ${ctx.dias} dias.</td></tr>`);
      window.avisoTeto?.(tbl, r, 'contratos', 'Vêm primeiro os que terminam antes (os já vencidos no alto). Para ver menos de cada vez, escolha um prazo menor.'); // 222 (P-221a)
      tbl.onclick = async (e) => {
        const o = e.target.closest('[data-ctx-open]');
        if (o) { e.preventDefault(); openComDetail(Number(o.dataset.ctxOpen)); return; }
        const b = e.target.closest('[data-ctx-renew]');
        if (!b) return;
        const x = r.list.find((y) => y.id === Number(b.dataset.ctxRenew));
        const dur = x.end_at - x.start_at;
        if (!(await dsConfirm({ titulo: 'Contratos', texto: `Preparar a renovação do contrato ${x.number}?\n\nSerá criado um pedido de reserva novo para ${x.customer_name || 'o cliente'}:\nretirada ${fmtDay(x.end_at)} → devolução ${fmtDay(x.end_at + dur)}\n(mesmo veículo, km, proteção e adicionais; preço pela tabela atual).\n\nVocê pode alterar a proposta antes de aprovar.` }))) return;
        b.disabled = true;
        try {
          const novo = await api(`/api/contracts/${x.id}/renovar`, { method: 'POST', body: {} });
          toast(`Pedido de renovação ${novo.code} criado`);
          openComDetail(novo.id);
        } catch (err) {
          b.disabled = false;
          if (err.data?.code === 'RENOVACAO_EXISTE' && err.data?.reservation_id) { if ((await dsConfirm({ titulo: 'Contratos', texto: `${err.message}\n\nAbrir o pedido?` }))) openComDetail(err.data.reservation_id); } else fail(err);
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
        if (Number.isNaN(delta)) return dsToast('Diferença de valor inválida', 'warn');
        if (!(await dsConfirm({ titulo: 'Contratos', texto: `Emitir o aditivo ao contrato ${k.number}?\nO texto fica congelado depois de emitido.` }))) return;
        try {
          const a = await api(`/api/contracts/${k.id}/aditivos`, { method: 'POST', body: { type: f.type.value, effective_date: f.effective_date.value, description: f.description.value, value_delta_cents: delta } });
          toast(`${a.number} emitido`); reload();
        } catch (err) { fail(err); }
      };
    }
    el.querySelectorAll('[data-ad-open]').forEach((b) => b.onclick = () => window.open(`/api/contracts/${k.id}/aditivos/${b.dataset.adOpen}/print`, '_blank', 'noopener'));
    el.querySelectorAll('[data-ad-send]').forEach((b) => b.onclick = async () => {
      if (!(await dsConfirm({ titulo: 'Contratos', texto: 'Enviar o link do aditivo para o cliente pelo WhatsApp? Um link enviado antes deixa de valer.' }))) return;
      try { await api(`/api/contracts/${k.id}/aditivos/${b.dataset.adSend}/send`, { method: 'POST' }); toast('Link do aditivo enviado'); reload(); } catch (err) { fail(err); }
    });
    el.querySelectorAll('[data-ad-link]').forEach((b) => b.onclick = async () => {
      if (!(await dsConfirm({ titulo: 'Contratos', texto: 'Gerar um link de aceite novo? Um link enviado antes deixa de valer.' }))) return;
      try {
        const { url } = await api(`/api/contracts/${k.id}/aditivos/${b.dataset.adLink}/link`, { method: 'POST' });
        try { await navigator.clipboard.writeText(url); toast('Link copiado'); } catch { (await cxPrompt({ titulo: 'Contratos', rotulo: 'Copie o link:', valor: url })); }
        reload();
      } catch (err) { fail(err); }
    });
    el.querySelectorAll('[data-ad-signed]').forEach((inp) => inp.onchange = async () => {
      const file = inp.files[0]; if (!file) return;
      if (!(await dsConfirm({ titulo: 'Contratos', texto: `Registrar "${file.name}" como o aditivo assinado em papel?` }))) { inp.value = ''; return; }
      const fd = new FormData(); fd.append('file', file);
      try { await api(`/api/contracts/${k.id}/aditivos/${inp.dataset.adSigned}/signed`, { method: 'POST', body: fd }); toast('Aditivo assinado registrado'); reload(); }
      catch (err) { fail(err); inp.value = ''; }
    });
    el.querySelectorAll('[data-ad-cancel]').forEach((b) => b.onclick = async () => {
      const reason = (await cxPrompt({ titulo: 'Contratos', rotulo: 'Motivo do cancelamento do aditivo (obrigatório). O registro fica guardado:' })); if (!reason) return;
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
    const pick = await cxEscolher({ titulo: 'Empresa emissora do contrato', texto: 'A numeração do contrato é a mesma para todas as empresas do grupo.', rotulo: 'Qual empresa do grupo (CNPJ) emite este contrato?',
      opcoes: [{ value: '0', label: `${r.ajustes.razao || 'Dados de Ajustes do contrato'}${r.ajustes.cnpj ? ` (CNPJ ${fmtCnpj(r.ajustes.cnpj)})` : ''} — padrão` },
        ...outras.map((e, i) => ({ value: String(i + 1), label: `${e.razao} (CNPJ ${fmtCnpj(e.cnpj)})${e.complete ? '' : ` ⚠️ sem ${e.missing.join(', ')}`}` }))], valor: '0' });
    if (pick === null) return false;
    const i = Number(pick);
    if (!Number.isInteger(i) || i < 0 || i > outras.length) { dsToast('Opção inválida', 'warn'); return false; }
    if (i === 0) return null;
    const e = outras[i - 1];
    if (!e.complete && !(await dsConfirm({ titulo: 'Contratos', texto: `${e.razao} está sem ${e.missing.join(', ')} em Ajustes › Empresas e unidades.\nO contrato vai sair com os dados de Ajustes do contrato. Continuar?` }))) return false;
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
    // caução da locação (085): só leitura aqui; registrar, capturar e liberar ficam no carro (Frota)
    try {
      const c = await api(`/api/frota/caucao/reserva/${d.id}`);
      if (c.list.length) el.insertAdjacentHTML('beforeend', `<div class="small-note">🔒 Caução: ${c.list.map((k) => `${money(k.amount_cents)} · ${esc(k.method_label)} · <b>${esc(k.status_label)}</b>${k.expires_at && k.status === 'autorizada' ? ` (expira ${new Date(k.expires_at * 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' })})` : ''}${k.alerta ? ` <span class="error">⚠️ ${esc(k.alerta)}</span>` : ''}`).join(' | ')}</div>`);
    } catch { /* sem permissão de ver caução */ }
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
          ${r.list.map((c) => `<option value="${c.id}" ${auto.length === 1 && auto[0].id === c.id ? 'selected' : ''}>${c.same_category ? '★ ' : ''}${esc(c.code)} · ${esc(c.customer_name)} · ${brDay(c.start_date)} a ${brDay(c.end_date)}${c.vehicle ? ` · ${esc(c.vehicle)}` : ''}${c.contract ? ` · contrato ${esc(c.contract.number)}` : ' · sem contrato'}</option>`).join('')}
          ${(r.trocas || []).length ? `<optgroup label="Troca de carro ou substituto (pedido que já teve saída)">${r.trocas.map((c) => `<option value="${c.id}">🔁 ${esc(c.code)} · ${esc(c.customer_name)} · ${brDay(c.start_date)} a ${brDay(c.end_date)}${c.na_rua ? ` · ${esc(c.na_rua)} ainda com o cliente` : ''}</option>`).join('')}</optgroup>` : ''}</select></label>
      </div>
      <label data-ck-just class="hidden">Justificativa da saída sem pedido de reserva (obrigatória nesta empresa) <input name="link_justification" minlength="${cfg.min_justificativa}" placeholder="Ex.: contrato em papel do LOCAVIA nº 3100" /></label>
      <p class="muted small-note">★ = mesma categoria do carro. 🔁 = pedido que já teve saída (troca de carro: registre antes a devolução do outro; com o outro carro ainda na rua, este sai como carro reserva / substituto). Escolhendo o pedido, o cliente, a devolução prevista e o nº do contrato são preenchidos, e a reserva e o contrato passam a mostrar a saída, a devolução, o km e as vistorias.${cfg.exige_reserva ? ' Nesta empresa a saída de locação sem pedido precisa de justificativa.' : ''}</p>
      ${isAdmin ? `<label class="small-note"><input type="checkbox" data-ck-cfg ${cfg.exige_reserva ? 'checked' : ''}> Exigir pedido de reserva ou contrato na saída de locação (vale para toda a empresa)</label>` : ''}`;
    const sel = slot.querySelector('[name=reservation_id]');
    const just = slot.querySelector('[data-ck-just]');
    const fill = () => {
      const c = r.list.find((x) => x.id === Number(sel.value)) || (r.trocas || []).find((x) => x.id === Number(sel.value));
      // 192: pedido com um carro ainda na rua só aceita outro carro como "Carro reserva / substituto"
      if (c?.na_rua && form.elements.kind?.value === 'locacao') form.elements.kind.value = 'substituto';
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

  // ------------------------------------------------------------- caução da locação (085, src/frota/caucao.js)
  const CAU_ST = { aguardando: 'st-sched', autorizada: 'st-pause', recebida: 'st-pause', capturada: 'st-done', capturada_parcial: 'st-done', retida: 'st-done', retida_parcial: 'st-done', liberada: 'st-done', devolvida: 'st-done', cancelada: 'st-cancel', expirada: 'st-cancel', falhou: 'st-cancel', preparando: 'st-sched' };
  const brTs = (ts) => (ts ? new Date(ts * 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }) : '—');
  /** Cartão "🔒 Caução" no detalhe do carro: da saída aberta ou da última locação (para decidir na devolução). */
  async function caucaoBox(v, open, slot) {
    if (!slot) return;
    const use = (open && open.kind !== 'reserva' && open.kind !== 'uso_interno') ? open
      : (v.uses || []).filter((u) => u.kind === 'locacao' || u.kind === 'substituto').sort((a, b) => b.id - a.id)[0];
    if (!use) { slot.innerHTML = ''; return; }
    let x;
    try { x = await api(`/api/frota/caucao/saida/${use.id}`); } catch { slot.innerHTML = ''; return; } // sem permissão de ver: não mostra
    const cfg = x.config;
    const fora = !x.carro_devolvido;
    if (!fora && !x.list.length) { slot.innerHTML = ''; return; }
    const reload = async () => caucaoBox(v, open, slot);
    const linha = (d) => {
      const acoes = [];
      if (d.method === 'cartao' && d.link_url && d.status === 'aguardando') acoes.push(`<button type="button" class="link" data-cau-copy="${esc(d.link_url)}">📋 Copiar link para o cliente</button>`);
      if (d.method === 'cartao' && ['aguardando', 'autorizada'].includes(d.status) && cfg.pode_gerar) acoes.push(`<button type="button" class="link" data-cau-upd="${d.id}">🔄 Atualizar</button>`);
      if (cfg.pode_decidir && ['autorizada', 'recebida'].includes(d.status)) acoes.push(`<button type="button" class="btn" data-cau-cap="${d.id}">💳 ${d.method === 'cartao' ? 'Capturar' : 'Reter'} (total ou parte)</button>`);
      if (cfg.pode_decidir && ['aguardando', 'autorizada', 'recebida'].includes(d.status)) acoes.push(`<button type="button" class="btn" data-cau-lib="${d.id}">✅ ${d.method === 'cartao' ? (d.status === 'aguardando' ? 'Cancelar link' : 'Liberar caução') : 'Devolver ao cliente'}</button>`);
      return `<div class="ct-item small-note">
        <b>${money(d.amount_cents)}</b> · ${esc(d.method_label)} <span class="bc-st ${CAU_ST[d.status] || ''}">${esc(d.status_label)}</span>
        ${d.environment === 'sandbox' ? ' <small class="error">SANDBOX (testes)</small>' : ''}
        ${d.expires_at && ['autorizada', 'expirada'].includes(d.status) ? `<br>Expiração prevista: <b>${brTs(d.expires_at)}</b>` : ''}
        ${d.captured_cents != null ? `<br>${d.method === 'cartao' ? 'Capturado' : 'Retido'}: <b>${money(d.captured_cents)}</b>${d.reason_kind_label ? ` · ${esc(d.reason_kind_label)}` : ''}${d.reason ? `: ${esc(d.reason)}` : ''}` : ''}
        ${d.alerta ? `<br><b class="error">⚠️ ${esc(d.alerta)}</b>` : ''}
        ${d.note ? `<br><span class="${/ATENÇÃO|recus/i.test(d.note) ? 'error' : 'muted'}">${esc(d.note)}</span>` : ''}
        ${acoes.length ? `<br>${acoes.join(' ')}` : ''}
        ${d.events?.length ? `<details><summary class="muted">Histórico (${d.events.length})</summary>${d.events.map((e) => `<div>${fmtDay(e.created_at)} — ${esc(e.detail || e.kind)}</div>`).join('')}</details>` : ''}
      </div>`;
    };
    const podeNova = fora && !x.aberta && cfg.pode_gerar;
    slot.innerHTML = `<h4 class="dash-h">🔒 Caução${x.carro_devolvido ? ' (última locação)' : ''}</h4>
      ${x.list.map(linha).join('') || '<p class="muted small-note">Nenhuma caução registrada nesta saída.</p>'}
      ${podeNova ? `<details class="fr-box"><summary>🔒 Registrar caução</summary><form class="rep-filters fr-form" data-cau-new>
        <label>Valor (R$) <input name="valor" inputmode="decimal" value="${(cfg.valor_padrao_cents / 100).toFixed(2).replace('.', ',')}" /></label>
        <label>Forma <select name="forma">
          <option value="cartao" ${cfg.cartao_disponivel ? '' : 'disabled'}>Cartão — pré-autorização (link para o cliente)${cfg.cartao_disponivel ? '' : ' — aguardando a integração de pagamento (chave do Asaas)'}</option>
          <option value="dinheiro" ${cfg.cartao_disponivel ? '' : 'selected'}>Dinheiro (recebido no balcão)</option><option value="pix">Pix (recebido)</option><option value="deposito">Depósito / transferência (recebido)</option></select></label>
        <label>Observação <input name="observacao" placeholder="Opcional (caução manual)" /></label>
        <button class="btn primary">Registrar</button></form>
        <p class="muted small-note">Valor padrão: ${esc(cfg.valor_padrao_origem)}. No cartão, o valor fica só reservado (não é cobrado) por ${cfg.prazo_dias} dia(s) depois de o cliente autorizar; na devolução o financeiro captura (total ou parte, com motivo) ou libera.
        ${cfg.aviso_cartao ? `<br><b>${esc(cfg.aviso_cartao)}</b>` : ''}</p></details>` : ''}
      ${cfg.pode_configurar ? `<details><summary class="muted small-note">Prazo da pré-autorização: ${cfg.prazo_dias} dia(s)</summary><form class="rep-filters" data-cau-cfg>
        <label>Dias (${cfg.prazo.min} a ${cfg.prazo.max_locadora}) <input name="prazo_dias" type="number" min="${cfg.prazo.min}" max="${cfg.prazo.max_locadora}" value="${cfg.prazo_dias}" /></label>
        <button class="btn">Salvar</button> ${cfg.cartao_disponivel ? '<button type="button" class="btn" data-cau-asaas>Gravar este prazo no Asaas</button>' : ''}</form>
        <p class="muted small-note">Padrão do Asaas: 3 dias. Até ${cfg.prazo.max_comum} dias para qualquer conta; até ${cfg.prazo.max_locadora} só com a conta enquadrada como locadora (MCC 7512) — peça ao Asaas.</p></details>` : ''}`;
    const run = async (fn, okMsg) => { try { await fn(); if (okMsg) toast(okMsg); await reload(); } catch (err) { fail(err); await reload(); } };
    slot.querySelector('[data-cau-new]')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = e.target.elements;
      const body = { valor: fd.valor.value };
      if (fd.forma.value === 'cartao') return run(() => api(`/api/frota/caucao/saida/${use.id}/cartao`, { method: 'POST', body }), 'Link de pré-autorização gerado: copie e envie ao cliente');
      return run(() => api(`/api/frota/caucao/saida/${use.id}/manual`, { method: 'POST', body: { ...body, forma: fd.forma.value, observacao: fd.observacao.value } }), 'Caução registrada');
    });
    slot.querySelectorAll('[data-cau-copy]').forEach((b) => b.onclick = async () => {
      try { await navigator.clipboard.writeText(b.dataset.cauCopy); toast('Link copiado: envie ao cliente pelo WhatsApp'); } catch { (await cxPrompt({ titulo: 'Link da caução no cartão', rotulo: 'Copie o link e envie ao cliente:', valor: b.dataset.cauCopy })); }
    });
    slot.querySelectorAll('[data-cau-upd]').forEach((b) => b.onclick = () => run(async () => { const r = await api(`/api/frota/caucao/${b.dataset.cauUpd}/atualizar`, { method: 'POST' }); toast(`Asaas: ${r.consulta.status_asaas || '—'}`); }));
    slot.querySelectorAll('[data-cau-cap]').forEach((b) => b.onclick = async () => {
      const d = x.list.find((y) => y.id === Number(b.dataset.cauCap));
      const valor = (await cxPrompt({ titulo: d.method === 'cartao' ? 'Capturar caução do cartão' : 'Reter caução', texto: `Quanto ${d.method === 'cartao' ? 'capturar' : 'reter'}? (até ${money(d.amount_cents)}; vazio = total)`, rotulo: 'Resposta', valor: '' }));
      if (valor === null) return;
      const tipos = Object.entries(cfg.motivos);
      const pick = await cxEscolher({ titulo: d.method === 'cartao' ? 'Capturar caução do cartão' : 'Reter caução', rotulo: 'Motivo', opcoes: tipos.map(([, l], i) => ({ value: String(i + 1), label: l })), valor: '1' });
      if (pick === null) return;
      const t = tipos[Number(pick) - 1];
      if (!t) { dsToast('Opção inválida', 'warn'); return; }
      const motivo = (await cxPrompt({ titulo: d.method === 'cartao' ? 'Capturar caução do cartão' : 'Reter caução', rotulo: 'Descreva o motivo (ex.: risco na porta, orçamento nº 123):', valor: '' }));
      if (motivo === null) return;
      if (!(await dsConfirm({ titulo: d.method === 'cartao' ? 'Capturar caução do cartão' : 'Reter caução', confirmar: d.method === 'cartao' ? 'Capturar' : 'Reter', texto: `Confirmar ${d.method === 'cartao' ? 'captura no cartão' : 'retenção'} de ${valor ? `R$ ${valor}` : money(d.amount_cents)} (${t[1]})?` }))) return;
      run(() => api(`/api/frota/caucao/${d.id}/capturar`, { method: 'POST', body: { valor, motivo_tipo: t[0], motivo } }), d.method === 'cartao' ? 'Caução capturada' : 'Caução retida'); // 195 (P-192c): "capturada" só no cartão
    });
    slot.querySelectorAll('[data-cau-lib]').forEach((b) => b.onclick = async () => {
      const d = x.list.find((y) => y.id === Number(b.dataset.cauLib)) || {};
      const cartao = d.method === 'cartao';
      const motivo = (await cxPrompt({ titulo: cartao ? (d.status === 'aguardando' ? 'Cancelar link da caução' : 'Liberar caução do cartão') : 'Devolver caução ao cliente', rotulo: cartao ? 'Observação da liberação (opcional):' : 'Observação da devolução (opcional):', valor: 'Devolvido sem pendências' }));
      if (motivo === null) return;
      run(() => api(`/api/frota/caucao/${b.dataset.cauLib}/liberar`, { method: 'POST', body: { motivo } }), cartao ? (d.status === 'aguardando' ? 'Link da caução cancelado' : 'Caução liberada') : 'Caução devolvida ao cliente');
    });
    slot.querySelector('[data-cau-cfg]')?.addEventListener('submit', (e) => { e.preventDefault(); run(() => api('/api/frota/caucao/config', { method: 'PUT', body: { prazo_dias: Number(e.target.elements.prazo_dias.value) } }), 'Prazo salvo'); });
    slot.querySelector('[data-cau-asaas]')?.addEventListener('click', () => run(() => api('/api/frota/caucao/config/aplicar-asaas', { method: 'POST' }), 'Prazo gravado no Asaas'));
  }

  window.caucaoBox = caucaoBox;
  window.ctxRenderVencer = renderVencer;
  // ------------------------------------------------------------- 226: Faturas do contrato
  /** Quadro "Faturas deste contrato" no cartão do contrato (só leitura; precisa de "ver faturas"). box = contêiner; k = contrato. */
  async function renderFaturas226(box, k) {
    if (!box || !k || !com.perms.has('faturamento.ver')) return;
    let r;
    try { r = await api(`/api/locavia-226/contratos/${k.id}/faturas`); } catch (err) { if (box.isConnected) box.innerHTML = `<small class="error">${esc(err.message)}</small>`; return; }
    if (!box.isConnected) return; // o cartão foi redesenhado enquanto a resposta vinha
    const dia = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
    box.innerHTML = `<h4>🧾 Faturas deste contrato</h4>${r.list.length ? `<div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Nº</th><th>Documento</th><th>Emissão</th><th>Vencimento</th><th>Situação</th><th class="ds-num">Total</th></tr></thead><tbody>${r.list.map((i) => `<tr${i.status === 'cancelada' ? ' class="ctx226-cancelada"' : ''}>
        <td>${window.openFaturaDetalhe ? `<button type="button" class="btn small" data-ctx226-fat="${i.id}" title="Abrir a fatura no Faturamento">${esc(String(i.number))}</button>` : esc(String(i.number))}</td>
        <td>${esc(i.doc_label)}${i.meio !== 'normal' ? ` <small class="muted">· ${esc(i.meio_label)}</small>` : ''}</td><td>${dia(i.issue_date)}</td><td>${dia(i.due_date)}</td><td>${esc(i.status_label)}${i.paid_at ? ` <small class="muted">em ${dia(i.paid_at)}</small>` : ''}</td><td class="ds-num">${money(i.total_cents)}</td></tr>`).join('')}</tbody></table></div>
      <small class="muted">Total (sem as canceladas): <b>${money(r.total_cents)}</b> · a receber: <b>${money(r.aberto_cents)}</b></small>` : '<small class="muted">Nenhuma fatura ligada a este contrato.</small>'}`;
    box.querySelectorAll('[data-ctx226-fat]').forEach((b) => { b.onclick = () => window.openFaturaDetalhe(Number(b.dataset.ctx226Fat)).catch(fail); });
  }
  window.ctxFaturas226 = renderFaturas226;
  window.ctxAditivos = renderAditivos;
  window.ctxEscolherEmissor = escolherEmissor;
  window.ctxCheckout = renderCheckout;
  window.ckSaidaBox = saidaBox;
})();
