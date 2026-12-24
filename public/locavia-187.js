// Frente 187: abas novas dentro de 🗂️ Cadastros LOCAVIA (public/locavia-186.js), sobre /api/locavia-187.
// 📎 Multa: anexos e cartas · 🧾 Taxas e equipamentos · 📦 Requisições · 🔧 Ordens de serviço ·
// 📄 Contratos e encerramento · 💲 Tarifas de balcão · 📊 Clientes e medições · 🤝 Vendedores.
// Quem não tem a permissão de uma aba vê "Sem acesso" com o nome da permissão que falta.
// Usa api/esc/state de app.js e o padrão visual de public/ds.js. Documentação: docs/LOCAVIA-187.md
(() => {
  if (!window.lv186) return;
  const API = '/api/locavia-187';
  const S = { meta: null };
  const e = (v) => esc(v ?? '');
  const err = (x) => dsToast(x.message || String(x), 'danger');
  const can = (p) => !!S.meta?.can?.[p];
  const d8 = (iso) => (iso ? dsDate(iso) : '—');
  const dia = (ts) => (ts ? new Date(ts * 1000).toLocaleDateString('pt-BR') : '—');
  const opts = (map, cur = '', vazio = '— escolha —') => `${vazio === null ? '' : `<option value="">${vazio}</option>`}${Object.entries(map || {}).map(([k, v]) => `<option value="${e(k)}"${String(cur) === String(k) ? ' selected' : ''}>${e(v)}</option>`).join('')}`;
  const rowOpts = (rows, cur = '', vazio = '— escolha —', nome = (r) => r.name) => `<option value="">${vazio}</option>${(rows || []).filter((r) => r.active !== 0 || String(r.id) === String(cur)).map((r) => `<option value="${r.id}"${String(cur) === String(r.id) ? ' selected' : ''}>${e(nome(r))}</option>`).join('')}`;
  const table = (head, rows, vazio = 'Nada por aqui.') => `<div class="ds-table-wrap"><table class="ds-table p170-table"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.join('') : `<tr><td colspan="${head.length}" class="ds-muted">${vazio}</td></tr>`}</tbody></table></div>`;
  const campo = (rot, ctl, o = {}) => dsFormCampo(e(rot), ctl, o);
  const inp = (name, o = {}) => `<input name="${name}"${o.type ? ` type="${o.type}"` : ''}${o.mode ? ` inputmode="${o.mode}"` : ''}${o.ph ? ` placeholder="${e(o.ph)}"` : ''}${o.req ? ' required' : ''} value="${e(o.v)}">`;
  const read = (form) => { const out = {}; for (const el of form.querySelectorAll('[name]')) out[el.name] = el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.value; return out; };
  const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();
  const sem = (el, texto) => dsEmpty(el, { icone: '🔒', titulo: 'Sem acesso', texto: `${texto} Peça ao administrador se precisar desta função.` });
  const money = (c) => dsMoney(c || 0);
  const sec = (t, d) => dsFormSecao(t, d);
  const meta = async () => (S.meta = await api(`${API}/meta`));
  const marcados = (el, attr) => [...el.querySelectorAll(`[${attr}]:checked`)].map((c) => Number(c.getAttribute(attr)));
  const T = {}; // abas: chave → [rótulo, função]
  const reabrir = (k) => window.lv186.go(k);

  // ------------------------------------------------------------------ 📎 multa: anexos (1) e cartas (12)
  T.m187 = ['📎 Multa: anexos e cartas', async (el, q = {}) => {
    await meta();
    if (!can('frota.ver')) return sem(el, 'Esta aba precisa de "Ver a frota".');
    const lista = await api(`/api/frota/multas?${qs({ q: q.q })}`);
    const multas = (lista.list || lista.fines || lista || []).slice(0, 200);
    el.innerHTML = `${sec('Documentos da multa', 'Guarde na própria multa o auto de infração, a notificação, o boleto e o comprovante. Escolha a multa e clique em "Anexos".')}
      <form class="ds-toolbar" id="lv187MF"><label>Placa, AIT ou cliente <input name="q" value="${e(q.q)}"></label><button class="btn">Procurar</button></form>
      ${table(['Placa', 'AIT', 'Órgão', 'Data', 'Cliente', ''], multas.map((m) => `<tr><td>${e(m.plate)}</td><td>${e(m.ait || '—')}</td><td>${e(m.organ || '—')}</td><td>${d8(m.infraction_date)}</td><td>${e(m.customer_name || '—')}</td>
        <td><button type="button" class="btn small ghost" data-anx="${m.id}">Anexos</button> <button type="button" class="btn small ghost" data-carta="${m.id}">Carta</button></td></tr>`), 'Nenhuma multa. Cadastre em Frota › Multas.')}
      <div id="lv187MX"></div><div id="lv187MC"></div>`;
    el.querySelector('#lv187MF').onsubmit = (ev) => { ev.preventDefault(); T.m187[1](el, read(ev.target)).catch(err); };
    const anexos = async (id) => {
      const x = await api(`${API}/multas/${id}/anexos`); const box = el.querySelector('#lv187MX');
      box.innerHTML = `${sec(`Anexos da multa ${e(x.plate)}${x.ait ? ` · AIT ${e(x.ait)}` : ''}`, 'PDF ou imagem (JPG, PNG, WEBP), até 10 MB. O arquivo fica guardado cifrado.')}
        ${table(['Tipo', 'Arquivo', 'Enviado por', 'Quando', ''], x.files.map((f) => `<tr><td>${e(f.doc_kind_label)}</td><td>${e(f.name)}</td><td>${e(f.user_name || '—')}</td><td>${dia(f.at)}</td>
          <td><a class="btn small ghost" href="${API}/multas/${id}/anexos/${f.id}?view=1" target="_blank" rel="noopener">Abrir</a> <a class="btn small ghost" href="${API}/multas/${id}/anexos/${f.id}" download>Baixar</a>${x.can_edit ? ` <button type="button" class="btn small ghost" data-rm="${f.id}">Retirar</button>` : ''}</td></tr>`), 'Nenhum documento anexado a esta multa.')}
        ${x.can_edit ? `<form class="ds-form" id="lv187MA">${campo('Tipo do documento', `<select name="doc_kind" required>${opts(x.kinds)}</select>`, { obrigatorio: true })}${campo('Arquivo', '<input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" required>', { obrigatorio: true })}
          <div class="ds-form-actions"><button class="btn primary">Anexar</button></div></form>` : '<p class="ds-hint">Você pode ver e baixar. Para anexar é preciso "Editar a frota".</p>'}`;
      const f = box.querySelector('#lv187MA');
      if (f) f.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(); fd.append('doc_kind', f.doc_kind.value); fd.append('file', f.file.files[0]);
        try { await api(`${API}/multas/${id}/anexos`, { method: 'POST', body: fd }); dsToast('Documento anexado'); anexos(id); } catch (z) { err(z); }
      };
      box.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = async () => {
        const reason = await dsPrompt({ titulo: 'Retirar o anexo', rotulo: 'Motivo', texto: 'O anexo sai da lista, mas o registro fica guardado.' });
        if (!reason) return;
        try { await api(`${API}/multas/${id}/anexos/${b.dataset.rm}/retirar`, { method: 'POST', body: { reason } }); dsToast('Anexo retirado'); anexos(id); } catch (z) { err(z); }
      }));
      box.scrollIntoView({ block: 'nearest' });
    };
    el.querySelectorAll('[data-anx]').forEach((b) => (b.onclick = () => anexos(b.dataset.anx).catch(err)));
    if (T.m187.cartas) await T.m187.cartas(el, multas);
    else el.querySelectorAll('[data-carta]').forEach((b) => b.remove());
  }];

  // ------------------------------------------------------------------ 🧾 taxas (2), equipamentos do modelo (8), implemento (14)
  T.t187 = ['🧾 Taxas e equipamentos', async (el) => {
    await meta();
    if (!can('frota.ver')) return sem(el, 'Esta aba precisa de "Ver a frota".');
    const [taxas, carros] = await Promise.all([api('/api/frota/taxas'), api('/api/locavia-186/frota/carros')]);
    const porTaxa = new Map();
    for (const v of taxas.list || []) { const t = porTaxa.get(v.tax_id) || { id: v.tax_id, plate: v.plate, year: v.exercise_year, tipos: [], total: 0 }; t.tipos.push(v.type_name); if (v.status !== 'cancelado') t.total += v.amount_cents; porTaxa.set(v.tax_id, t); }
    const edita = can('frota.editar');
    el.innerHTML = `${sec('Replicar taxa do veículo', 'Copia o IPVA, o licenciamento ou outra taxa para outro ano ou para outras placas. A cópia nasce pendente: nenhuma conta a pagar é criada.')}
      ${table(['Placa', 'Exercício', 'Taxas', 'Total', ''], [...porTaxa.values()].map((t) => `<tr><td>${e(t.plate)}</td><td>${t.year}</td><td>${e([...new Set(t.tipos)].join(', '))}</td><td>${money(t.total)}</td><td>${edita ? `<button type="button" class="btn small" data-rep="${t.id}" data-ano="${t.year}" data-placa="${e(t.plate)}">Replicar</button>` : ''}</td></tr>`), 'Nenhuma taxa lançada. Lance em Frota › Taxas.')}
      <div id="lv187TX"></div><div id="lv187EQ"></div><div id="lv187IM"></div>`;
    el.querySelectorAll('[data-rep]').forEach((b) => (b.onclick = () => {
      const box = el.querySelector('#lv187TX');
      box.innerHTML = `<form class="ds-form" id="lv187TR">${sec(`Replicar a taxa de ${e(b.dataset.placa)} (${b.dataset.ano})`, 'Os vencimentos andam junto com o ano. Confira os valores depois, em Frota › Taxas.')}
        ${campo('Exercício de destino', inp('exercise_year', { mode: 'numeric', v: Number(b.dataset.ano) + 1, req: true }), { obrigatorio: true })}
        ${campo('Placas de destino', `<select name="vehicle_ids" multiple size="6">${carros.map((v) => `<option value="${v.id}">${e(v.plate)} — ${e([v.brand, v.model].filter(Boolean).join(' '))}</option>`).join('')}</select>`, { cheio: true, dica: 'Deixe sem marcar para copiar para o mesmo carro. No computador, segure Ctrl para marcar várias.' })}
        <div class="ds-form-actions"><button class="btn primary">Replicar</button></div></form>`;
      const f = box.querySelector('#lv187TR');
      f.onsubmit = async (ev) => {
        ev.preventDefault();
        try {
          const r = await api(`${API}/taxas/${b.dataset.rep}/replicar`, { method: 'POST', body: { exercise_year: f.exercise_year.value, vehicle_ids: [...f.vehicle_ids.selectedOptions].map((o) => o.value) } });
          dsToast(`Taxa replicada para ${r.created.map((c) => c.plate).join(', ')}`); reabrir('t187');
        } catch (z) { err(z); }
      };
      box.scrollIntoView({ block: 'nearest' });
    }));
    if (T.t187.extra) await T.t187.extra(el);
  }];

  // ------------------------------------------------------------------ 📦 requisições: PDF (3) + mapa (9), lote (10), orçamento (11), portal (16)
  T.c187 = ['📦 Requisições', async (el) => {
    await meta();
    if (!can('compras.solicitar') && !can('compras.gerenciar') && !can('compras.aprovar')) return sem(el, 'Esta aba precisa de uma permissão de Compras (abrir requisições, cotar ou aprovar).');
    const lista = await api('/api/compras/pedidos?status=');
    const reqs = (lista.list || lista.purchases || lista || []).slice(0, 300);
    el.innerHTML = `${sec('Imprimir a requisição de compra', 'Sai em PDF em qualquer situação — inclusive antes de virar pedido, para assinatura do solicitante e de quem aprova. O botão ✉️ envia o PDF ao fornecedor.')}
      ${table(['Nº', 'Descrição', 'Situação', 'Fornecedor', 'Total', ''], reqs.map((p) => `<tr><td>${e(p.po_code || p.code)}</td><td>${e(p.title)}</td><td>${e(p.status_label)}</td><td>${e(p.supplier_name || '—')}</td><td>${money(p.total_cents)}</td>
        <td><a class="btn small ghost" href="${API}/requisicoes/${p.id}.pdf" download>⬇️ PDF</a> <button type="button" class="btn small ghost" data-email203="requisicao:${p.id}">✉️ Enviar por e-mail</button></td></tr>`), 'Nenhuma requisição. Abra em Compras › Nova requisição.')}
      <div id="lv187CL"></div><div id="lv187CM"></div><div id="lv187CO"></div><div id="lv187CP"></div>`;
    if (T.c187.extra) await T.c187.extra(el, reqs);
  }];

  /**
   * Formulário "forma de pagamento do encerramento" (6), desenhado em `box`. É o MESMO da aba 📄 Contratos e
   * encerramento; a frente 191 (P-187b) também o abre na tela de fechamento da locação (public/rent.js), pela mesma
   * rota. Só registro: não cobra nem dá baixa. `done` roda depois de salvar.
   */
  async function formaPagamento(closingId, box, done) {
    if (!box) return;
    try {
      const x = await api(`${API}/fechamentos/${closingId}/pagamento`);
      const linha = (p = {}) => `<div class="lv187-linha"><select name="method" aria-label="Forma de pagamento">${opts(x.methods, p.method)}</select><input name="amount" inputmode="decimal" placeholder="Valor (R$)" aria-label="Valor" value="${p.amount_cents ? (p.amount_cents / 100).toFixed(2).replace('.', ',') : ''}"><input name="note" placeholder="Observação (ex.: 2x no cartão)" aria-label="Observação" value="${e(p.note)}"></div>`;
      if (!x.can_edit) {
        box.innerHTML = `<div class="lv187-fp">${sec(`Encerramento da reserva ${e(x.reservation_code)} — a receber ${money(Math.max(x.net_cents, 0))}`, 'Forma de pagamento informada (só registro).')}<p>${x.payments.length ? x.payments.map((p) => `${e(p.method_label)} ${money(p.amount_cents)}${p.note ? ` (${e(p.note)})` : ''}`).join(' + ') : 'Não informada.'}</p><p class="ds-hint">${x.status === 'fechado' ? 'Para registrar é preciso a permissão de fechar locações.' : 'Fechamento cancelado: não há o que registrar.'}</p></div>`;
        return;
      }
      box.innerHTML = `<form class="ds-form lv187-fp" id="lv187KPF">${sec(`Encerramento da reserva ${e(x.reservation_code)} — a receber ${money(Math.max(x.net_cents, 0))}`, 'Uma linha por forma de pagamento. A soma não pode passar do valor a receber. Deixe tudo vazio para limpar. É só registro: a cobrança e a baixa continuam no Financeiro.')}
        <div class="ds-full" id="lv187KPL">${(x.payments.length ? x.payments : [{}]).map(linha).join('')}</div>
        <div class="ds-form-actions"><button type="button" class="btn ghost" data-mais>+ Outra forma</button><button class="btn primary">Salvar</button></div></form>`;
      const f = box.querySelector('#lv187KPF');
      f.querySelector('[data-mais]').onclick = () => f.querySelector('#lv187KPL').insertAdjacentHTML('beforeend', linha());
      f.onsubmit = async (ev) => {
        ev.preventDefault();
        const payments = [...f.querySelectorAll('.lv187-linha')].map((l) => ({ method: l.querySelector('[name=method]').value, amount: l.querySelector('[name=amount]').value, note: l.querySelector('[name=note]').value })).filter((p) => p.method || p.amount);
        try { await api(`${API}/fechamentos/${x.closing_id}/pagamento`, { method: 'PUT', body: { payments } }); dsToast('Forma de pagamento registrada'); done?.(); } catch (z) { err(z); }
      };
      box.scrollIntoView({ block: 'nearest' });
    } catch (z) { err(z); }
  }
  window.lv187FormaPagamento = formaPagamento; // 191: usado em Locações › Fechamento (public/rent.js)

  // ------------------------------------------------------------------ 📄 contratos: observação (5) e forma de pagamento no encerramento (6)
  T.k187 = ['📄 Contratos e encerramento', async (el) => {
    await meta();
    if (!can('contratos.ver') && !can('reservas.ver')) return sem(el, 'Esta aba precisa de "Ver contratos" ou "Ver pedidos de reserva".');
    const rFech = can('reservas.ver') ? await api(`${API}/fechamentos?com_total=1`) : { list: [] }; const fech = rFech.list; // 222 (P-221a)
    el.innerHTML = `${can('contratos.ver') ? `${sec('Observação no contrato', 'Anotação com autor e data num contrato já emitido. Não muda o texto, as cláusulas nem os valores do contrato.')}
      <form class="ds-toolbar" id="lv187KF"><label>Número do contrato <input name="ref" required placeholder="ex.: SAL-2027-00012"></label><button class="btn">Abrir</button></form><div id="lv187KX"></div>` : ''}
      ${can('reservas.ver') ? `${sec('Forma de pagamento do encerramento', 'Registre como o cliente pagou (ou vai pagar) o fechamento da locação. É só registro: a cobrança e a baixa continuam no Financeiro.')}
      ${window.avisoTetoHtml?.(rFech, 'fechamentos', 'Aparecem os fechados mais recentemente. Os demais estão em Locações › Fechamento.') || ''}
      ${table(['Reserva', 'Cliente', 'Fechada em', 'A receber', 'Forma informada', ''], fech.map((c) => `<tr><td>${e(c.reservation_code)}</td><td>${e(c.customer_name)}</td><td>${dia(c.closed_at)}</td><td>${money(Math.max(c.net_cents, 0))}</td><td>${c.status !== 'fechado' ? dsBadge('Fechamento cancelado', 'muted') : e(c.payments || 'não informada')}</td>
        <td>${c.status === 'fechado' && can('locacoes.fechar') ? `<button type="button" class="btn small" data-fp="${c.id}">Informar</button>` : ''}</td></tr>`), 'Nenhuma locação fechada ainda. O fechamento é feito em Locações › Fechamento.')}<div id="lv187KP"></div>` : ''}`;
    const kf = el.querySelector('#lv187KF');
    const abrir = async (ref) => {
      const x = await api(`${API}/contratos/${encodeURIComponent(ref)}/observacoes`); const box = el.querySelector('#lv187KX');
      box.innerHTML = `<p>Contrato <b>${e(x.number)}</b> · ${e(x.customer_name || '')} · situação: ${e(x.status)}</p>
        ${table(['Quando', 'Quem', 'Observação', ''], x.notes.map((n) => `<tr><td>${dia(n.created_at)}</td><td>${e(n.author || '—')}</td><td>${n.removed_at ? `<s>${e(n.body || '(texto apagado)')}</s><br><span class="ds-hint">Retirada por ${e(n.removed_by_name || '—')}: ${e(n.remove_reason || '')}</span>` : e(n.body || '(texto apagado — LGPD)')}</td>
          <td>${x.can_edit && !n.removed_at ? `<button type="button" class="btn small ghost" data-nr="${n.id}">Retirar</button>` : ''}</td></tr>`), 'Nenhuma observação neste contrato.')}
        ${x.can_edit ? `<form class="ds-form" id="lv187KN">${campo('Nova observação', '<textarea name="body" rows="3" required maxlength="2000"></textarea>', { cheio: true, obrigatorio: true, dica: 'Fica com o seu nome e a data. Não aparece no texto do contrato.' })}<div class="ds-form-actions"><button class="btn primary">Registrar observação</button></div></form>` : '<p class="ds-hint">Para anotar é preciso "Emitir, enviar e cancelar contratos".</p>'}`;
      const nf = box.querySelector('#lv187KN');
      if (nf) nf.onsubmit = async (ev) => { ev.preventDefault(); try { await api(`${API}/contratos/${x.contract_id}/observacoes`, { method: 'POST', body: read(nf) }); dsToast('Observação registrada'); abrir(x.contract_id); } catch (z) { err(z); } };
      box.querySelectorAll('[data-nr]').forEach((b) => (b.onclick = async () => {
        const reason = await dsPrompt({ titulo: 'Retirar a observação', rotulo: 'Motivo', texto: 'A observação fica riscada, com o seu nome e o motivo.' });
        if (!reason) return;
        try { await api(`${API}/contratos/${x.contract_id}/observacoes/${b.dataset.nr}/retirar`, { method: 'POST', body: { reason } }); dsToast('Observação retirada'); abrir(x.contract_id); } catch (z) { err(z); }
      }));
    };
    if (kf) kf.onsubmit = (ev) => { ev.preventDefault(); abrir(kf.ref.value.trim()).catch((z) => { el.querySelector('#lv187KX').innerHTML = ''; err(z); }); };
    el.querySelectorAll('[data-fp]').forEach((b) => (b.onclick = () => formaPagamento(b.dataset.fp, el.querySelector('#lv187KP'), () => reabrir('k187'))));
  }];

  // ------------------------------------------------------------------ 🤝 vendedores (4)
  T.v187 = ['🤝 Vendedores', async (el, aberto) => {
    await meta();
    if (!can('crm.ver')) return sem(el, 'Esta aba precisa de "Ver clientes, funil e lembretes (CRM)".');
    const r = await api(`${API}/vendedores?${qs({ user_id: aberto })}`);
    el.innerHTML = `${sec('Vendedores: canal de venda e carteira', 'Cada vendedor com o canal em que atua, os clientes da carteira, os contratos desses clientes e os seminovos que vendeu. Os canais são cadastrados na aba Tabelas.')}
      ${table(['Vendedor', 'Canal de venda', 'Clientes', 'Contratos', 'Valor dos contratos', 'Seminovos vendidos', 'Valor dos seminovos', ''], r.list.map((v) => `<tr><td>${e(v.name)}${v.active ? '' : ' (inativo)'}</td><td>${e(v.channel_name || '—')}</td><td>${v.clientes}</td><td>${v.contratos}</td><td>${money(v.contratos_cents)}</td><td>${v.seminovos ?? '—'}</td><td>${v.seminovos == null ? '—' : money(v.seminovos_cents)}</td>
        <td>${r.can_edit ? `<button type="button" class="btn small" data-canal="${v.id}">Canal</button> ` : ''}${r.sees_fleet ? `<button type="button" class="btn small ghost" data-semi="${v.id}">Seminovos</button>` : ''}</td></tr>`), 'Nenhum vendedor.')}
      ${r.sees_fleet ? '' : '<p class="ds-hint">Os seminovos só aparecem para quem tem "Ver a frota".</p>'}
      ${r.detail ? `${sec(`Seminovos vendidos por ${e(r.detail.name)}`)}${table(['Venda', 'Data', 'Placas', 'Situação', 'Mídia', 'Valor'], r.detail.sales.map((s) => `<tr><td>${e(s.number_label)}</td><td>${d8(s.sale_date)}</td><td>${e(s.plates || '—')}</td><td>${e(s.status)}</td><td>${e(s.media_type || '—')}</td><td>${money(s.total_cents)}</td></tr>`), 'Nenhuma venda de seminovo registrada para este vendedor (Frota › Venda de veículos).')}` : ''}`;
    el.querySelectorAll('[data-semi]').forEach((b) => (b.onclick = () => T.v187[1](el, b.dataset.semi).catch(err)));
    el.querySelectorAll('[data-canal]').forEach((b) => (b.onclick = async () => {
      const ativos = r.channels.filter((c) => c.active);
      if (!ativos.length) return dsToast('Cadastre primeiro os canais de venda na aba Tabelas.', 'warn');
      const v = r.list.find((x) => String(x.id) === b.dataset.canal);
      const escolha = await dsEscolher({ titulo: `Canal de venda de ${v.name}`, opcoes: [{ valor: '', rotulo: 'Sem canal' }, ...ativos.map((c) => ({ valor: String(c.id), rotulo: c.name }))], valor: String(v.channel_id || '') });
      if (escolha == null) return;
      try { await api(`${API}/vendedores/${v.id}`, { method: 'PUT', body: { channel_id: escolha || null } }); dsToast('Canal de venda salvo'); T.v187[1](el, aberto); } catch (z) { err(z); }
    }));
  }];

  // ------------------------------------------------------------------ opções da empresa (14, 11)
  // 220 (P-218b): o texto da opção vai num bloco só. Solto dentro do aviso (uma linha flexível), cada pedaço virava uma
  // coluna: no celular o nome, a situação e a explicação ficavam espremidos lado a lado.
  const opcao = (o, key) => { const x = o.options[key]; return `<div class="ds-alert ${x.on ? 'ok' : 'warn'}"><div><b>${e(x.label)}:</b> ${x.on ? 'ligado' : 'desligado'}. <span class="ds-hint">${e(x.hint)}</span></div> ${o.can_change ? `<button type="button" class="btn small" data-opcao="${key}" data-on="${x.on ? 0 : 1}">${x.on ? 'Desligar' : 'Ligar'}</button>` : '<span class="ds-hint">Só o administrador muda.</span>'}</div>`; };
  const ligarOpcoes = (el, aba) => el.querySelectorAll('[data-opcao]').forEach((b) => (b.onclick = async () => {
    const ok = await dsConfirm({ titulo: b.dataset.on === '1' ? 'Ligar esta opção?' : 'Desligar esta opção?', texto: 'Vale para toda a empresa a partir de agora.' });
    if (!ok) return;
    try { await api(`${API}/opcoes/${b.dataset.opcao}`, { method: 'PUT', body: { on: b.dataset.on === '1' } }); dsToast('Opção salva'); reabrir(aba); } catch (z) { err(z); }
  }));

  // ------------------------------------------------------------------ equipamentos do modelo (8) e implemento automático (14), na aba de taxas
  T.t187.extra = async (el) => {
    const [modelos, impl, o] = await Promise.all([api(`${API}/modelos`), api(`${API}/implementos`), api(`${API}/opcoes`)]);
    const eq = el.querySelector('#lv187EQ');
    eq.innerHTML = `${sec('Equipamentos e acessórios do modelo', 'O que vem de série e os acessórios de cada modelo, com o material do estoque que repõe cada um. Clique em "Abrir" para ver também os carros do modelo.')}
      ${table(['Modelo', 'Ano', 'Equipamentos', 'Carros na frota', ''], modelos.map((m) => `<tr><td>${e(`${m.brand} ${m.model}${m.version ? ` ${m.version}` : ''}`)}${m.active ? '' : ' (inativo)'}</td><td>${e(m.year || '—')}</td><td>${m.equipment}</td><td>${m.vehicles}</td><td><button type="button" class="btn small ghost" data-mod="${m.id}">Abrir</button></td></tr>`), 'Nenhum modelo. Cadastre em Comercial › Tabela de preços.')}<div id="lv187EX"></div>`;
    const abrir = async (id) => {
      const x = await api(`${API}/modelos/${id}/equipamentos`); const box = eq.querySelector('#lv187EX');
      box.innerHTML = `${sec(`${e(x.model.brand)} ${e(x.model.model)} — equipamentos`)}
        ${table(['Tipo', 'Equipamento', 'Qtde', 'Material do estoque', 'Saldo', 'Observação', ''], x.items.map((i) => `<tr${i.active ? '' : ' class="ds-muted"'}><td>${e(i.kind_label)}</td><td>${e(i.name)}${i.active ? '' : ' (desativado)'}</td><td>${i.qty}</td><td>${e(i.stock_label || '—')}</td><td>${i.stock_balance == null ? '—' : `${String(i.stock_balance).replace('.', ',')} ${e(i.stock_unit || '')}`}</td><td>${e(i.notes || '')}</td>
          <td>${x.can_edit ? `<button type="button" class="btn small ghost" data-eqa="${i.id}" data-on="${i.active ? 0 : 1}">${i.active ? 'Desativar' : 'Reativar'}</button>` : ''}</td></tr>`), 'Nenhum equipamento cadastrado para este modelo.')}
        ${x.can_edit ? `<form class="ds-form" id="lv187EF">${campo('Tipo', `<select name="kind">${opts(x.kinds, 'serie', null)}</select>`)}${campo('Equipamento ou acessório', inp('name', { req: true, ph: 'ex.: Triângulo, estepe, cadeirinha' }), { obrigatorio: true })}${campo('Quantidade', inp('qty', { mode: 'numeric', v: 1 }))}
          ${campo('Material do estoque', `<select name="stock_item_id">${rowOpts(x.stock_items, '', 'Sem ligação com o estoque', (s) => `${s.code} — ${s.description}`)}</select>`, { dica: x.stock_items.length ? 'O item do estoque usado para repor.' : can('estoque.ver') ? 'Ainda não há itens cadastrados no estoque.' : 'A lista aparece para quem tem "Ver o estoque".' })}
          ${campo('Observação', inp('notes'), { cheio: true })}<div class="ds-form-actions"><button class="btn primary">Incluir</button></div></form>` : ''}
        ${sec(`Carros deste modelo (${x.vehicles.length})`)}${table(['Placa', 'Ano', 'Cor', 'Situação', 'Km'], x.vehicles.map((v) => `<tr><td>${e(v.plate)}</td><td>${e(v.year || '—')}</td><td>${e(v.color || '—')}</td><td>${e(v.status_label || v.status)}</td><td>${dsNum(v.km)}</td></tr>`), 'Nenhum carro deste modelo na frota.')}`;
      const f = box.querySelector('#lv187EF');
      if (f) f.onsubmit = async (ev) => { ev.preventDefault(); try { await api(`${API}/modelos/${id}/equipamentos`, { method: 'POST', body: read(f) }); dsToast('Equipamento incluído'); abrir(id); } catch (z) { err(z); } };
      box.querySelectorAll('[data-eqa]').forEach((b) => (b.onclick = async () => { try { await api(`${API}/modelos/${id}/equipamentos/${b.dataset.eqa}`, { method: 'PUT', body: { active: b.dataset.on === '1' } }); abrir(id); } catch (z) { err(z); } }));
      box.scrollIntoView({ block: 'nearest' });
    };
    eq.querySelectorAll('[data-mod]').forEach((b) => (b.onclick = () => abrir(b.dataset.mod).catch(err)));
    const im = el.querySelector('#lv187IM');
    im.innerHTML = `${sec('Implemento junto com o trator', 'Carreta, reboque e outros implementos engatados acompanham a situação do veículo trator.')}${opcao(o, 'lv187_implemento_auto')}
      ${table(['Trator', 'Situação', 'Implemento', 'Situação', 'Engatado em'], impl.coupled.map((c) => `<tr><td>${e(c.tractor_plate)}</td><td>${e(c.tractor_status_label || c.tractor_status)}</td><td>${e(c.implement_plate)}</td><td>${e(c.implement_status_label || c.implement_status)}${c.implement_status !== c.tractor_status ? ` ${dsBadge('diferente', 'warn')}` : ''}</td><td>${d8(c.coupled_date)}</td></tr>`), 'Nenhum implemento engatado. O engate é feito em Frota › veículo › Implementos.')}
      ${impl.moves.length ? `${sec('Últimas movimentações automáticas')}${table(['Quando', 'Trator', 'Implemento', 'De', 'Para'], impl.moves.map((m) => `<tr><td>${dia(m.at)}</td><td>${e(m.tractor_plate)}</td><td>${e(m.implement_plate)}</td><td>${e(m.status_before_label || m.status_before)}</td><td>${e(m.status_after_label || m.status_after)}</td></tr>`))}` : ''}`;
    ligarOpcoes(im, 't187');
  };

  // ------------------------------------------------------------------ 🔧 ordens de serviço: reabrir / desfazer cancelamento (7) e etapas do orçamento (11)
  T.o187 = ['🔧 Ordens de serviço', async (el, q = {}) => {
    await meta();
    if (!can('manutencao.ver')) return sem(el, 'Esta aba precisa de "Ver as ordens de serviço de manutenção".');
    const [enc, rEt, o] = await Promise.all([api(`${API}/os/encerradas?${qs(q)}`), api(`${API}/os/etapas?com_total=1`), api(`${API}/opcoes`)]); const etapas = rEt.list; // 222 (P-221a)
    el.innerHTML = `${sec('Etapas do orçamento (atendimento ao fornecedor)', 'Registre quando o orçamento foi pedido à oficina e quando chegou. Com a opção ligada, o botão "Gerar compra" da OS só funciona depois das duas etapas.')}${opcao(o, 'lv187_os_orcamento_etapas')}
      ${window.avisoTetoHtml?.(rEt, 'ordens de serviço em andamento', 'Aparecem as de número mais alto.') || ''}
      ${table(['OS', 'Placa', 'Serviço', 'Oficina', 'Situação', 'Solicitado', 'Recebido', ''], etapas.map((w) => `<tr><td>${e(w.code)}</td><td>${e(w.plate)}</td><td>${e(w.problem)}</td><td>${e(w.supplier_name || '—')}</td><td>${e(w.status_label)}</td><td>${w.requested_on ? d8(w.requested_on) : dsBadge('falta', 'warn')}</td><td>${w.received_on ? `${d8(w.received_on)}${w.received_cents != null ? ` · ${money(w.received_cents)}` : ''}` : dsBadge('falta', 'warn')}</td>
        <td>${can('manutencao.editar') ? `<button type="button" class="btn small" data-et="${w.id}">Etapas</button>` : ''}</td></tr>`), 'Nenhuma OS em andamento.')}<div id="lv187OE"></div>
      ${sec('Reabrir OS concluída e desfazer cancelamento', 'Precisa de "Aprovar orçamentos de manutenção" e de um motivo. OS com conta a pagar já paga não reabre; com conta em aberto, o Financeiro cancela a conta antes.')}
      <form class="ds-toolbar" id="lv187OF"><label>Placa, nº ou serviço <input name="q" value="${e(q.q)}"></label><button class="btn">Procurar</button></form>
      ${window.avisoTetoHtml?.(enc, 'ordens de serviço', 'Aparecem as de movimento mais recente. Para achar as demais, procure pela placa, pelo número ou pelo serviço — a procura olha todas.') || ''}
      ${table(['OS', 'Placa', 'Serviço', 'Situação', 'Concluída em', 'Custo final', ''], enc.list.map((w) => `<tr><td>${e(w.code)}</td><td>${e(w.plate)}</td><td>${e(w.problem)}</td><td>${e(w.status_label)}${w.cancel_reason ? `<br><span class="ds-hint">${e(w.cancel_reason)}</span>` : ''}</td><td>${d8(w.finished_date)}</td><td>${w.final_cost_cents == null ? '—' : money(w.final_cost_cents)}</td>
        <td>${!enc.can_reopen ? '' : w.block ? `<span class="ds-hint">Não reabre: ${e(w.block)}</span>` : w.status === 'concluida' ? `<button type="button" class="btn small" data-reab="${w.id}" data-cod="${e(w.code)}">Reabrir</button>` : `<button type="button" class="btn small" data-desf="${w.id}" data-cod="${e(w.code)}">Desfazer cancelamento</button>`}</td></tr>`), 'Nenhuma OS concluída ou cancelada.')}
      ${enc.history.length ? `${sec('Histórico de reaberturas')}${window.avisoTetoHtml?.({ ...(enc.history_corte || {}), list: enc.history }, 'reaberturas', 'Aparecem as mais recentes.') || ''}${table(['Quando', 'OS', 'Placa', 'O que foi feito', 'Motivo', 'Quem'], enc.history.map((h) => `<tr><td>${dia(h.at)}</td><td>${e(h.code)}</td><td>${e(h.plate)}</td><td>${h.action === 'reabrir' ? 'Reaberta' : 'Cancelamento desfeito'}</td><td>${e(h.reason)}</td><td>${e(h.user_name || '—')}</td></tr>`))}` : ''}`;
    ligarOpcoes(el, 'o187');
    el.querySelector('#lv187OF').onsubmit = (ev) => { ev.preventDefault(); T.o187[1](el, read(ev.target)).catch(err); };
    const acao = (attr, rota, titulo, texto, feito) => el.querySelectorAll(`[${attr}]`).forEach((b) => (b.onclick = async () => {
      const reason = await dsPrompt({ titulo: `${titulo} ${b.dataset.cod}`, texto, rotulo: 'Motivo', min: 5 });
      if (!reason) return;
      try { await api(`${API}/os/${b.getAttribute(attr)}/${rota}`, { method: 'POST', body: { reason } }); dsToast(feito); reabrir('o187'); } catch (z) { err(z); }
    }));
    acao('data-reab', 'reabrir', 'Reabrir a', 'A OS volta para "Em execução", o carro volta para a oficina e o custo da conclusão anterior sai do histórico do carro. Nenhuma conta é criada.', 'OS reaberta');
    acao('data-desf', 'desfazer-cancelamento', 'Desfazer o cancelamento da', 'A OS volta para "Aprovada" (ou "Aberta", se o orçamento precisa de nova aprovação). A entrada na oficina é registrada de novo.', 'Cancelamento desfeito');
    el.querySelectorAll('[data-et]').forEach((b) => (b.onclick = async () => {
      try {
        const x = await api(`${API}/os/${b.dataset.et}/etapas`); const box = el.querySelector('#lv187OE');
        box.innerHTML = `<form class="ds-form" id="lv187OEF">${sec(`Etapas do orçamento da ${e(x.code)} · ${e(x.plate)}`, x.supplier_name ? `Oficina: ${e(x.supplier_name)}` : '')}
          ${campo('Orçamento solicitado em', inp('requested_on', { type: 'date', v: x.requested_on }), { dica: x.requested_by_name ? `Registrado por ${e(x.requested_by_name)}` : '' })}${campo('Como foi solicitado', inp('requested_note', { v: x.requested_note, ph: 'ex.: por WhatsApp, com fotos' }))}
          ${campo('Orçamento recebido em', inp('received_on', { type: 'date', v: x.received_on }), { dica: x.received_by_name ? `Registrado por ${e(x.received_by_name)}` : '' })}${campo('Valor do orçamento (R$)', inp('received_value', { mode: 'decimal', v: x.received_cents == null ? '' : (x.received_cents / 100).toFixed(2).replace('.', ',') }))}
          ${campo('Observação do recebimento', inp('received_note', { v: x.received_note }), { cheio: true })}<div class="ds-form-actions"><button class="btn primary">Salvar etapas</button></div></form>`;
        const f = box.querySelector('#lv187OEF');
        f.onsubmit = async (ev) => { ev.preventDefault(); try { await api(`${API}/os/${x.work_order_id}/etapas`, { method: 'PUT', body: read(f) }); dsToast('Etapas salvas'); reabrir('o187'); } catch (z) { err(z); } };
        box.scrollIntoView({ block: 'nearest' });
      } catch (z) { err(z); }
    }));
  }];

  // ------------------------------------------------------------------ mapa de cotação (9) e várias ordens de compra (10), na aba de requisições
  T.c187.extra = async (el) => {
    const compra = can('compras.gerenciar'); const ve = compra || can('compras.aprovar');
    const cm = el.querySelector('#lv187CM'); const cl = el.querySelector('#lv187CL');
    if (!ve) { cm.innerHTML = `${sec('Mapa de cotação')}<p class="ds-hint">🔒 Sem acesso: o mapa de cotação aparece para quem cota ou aprova compras.</p>`; }
    else {
      const [mapas, imp] = await Promise.all([api(`${API}/mapas`), compra ? api(`${API}/mapas/requisicoes`) : []]);
      cm.innerHTML = `${sec('Mapa de cotação (várias requisições)', 'Junte os itens de várias requisições abertas, lance o preço de cada fornecedor e compare. "Aplicar" leva as cotações para cada requisição; escolher a cotação, aprovar e emitir o pedido continuam sendo feitos por pessoas, em Compras.')}
        ${window.avisoTetoHtml?.(mapas, 'mapas de cotação', 'Os abertos vêm primeiro.') || ''}${table(['Mapa', 'Nome', 'Situação', 'Requisições', 'Itens', 'Fornecedores', 'Responsável', ''], mapas.list.map((m) => `<tr><td>${e(m.code)}</td><td>${e(m.title)}</td><td>${e(m.status_label)}</td><td>${m.requisitions}</td><td>${m.items}</td><td>${m.suppliers}</td><td>${e(m.responsible_name || '—')}</td><td><button type="button" class="btn small" data-mapa="${m.id}">Abrir</button></td></tr>`), 'Nenhum mapa de cotação ainda.')}
        ${compra ? `<form class="ds-form" id="lv187CMN">${campo('Nome do mapa', inp('title', { req: true, ph: 'ex.: Reposição de dezembro' }), { obrigatorio: true })}
          ${campo('Requisições abertas para importar', `<select name="purchase_ids" multiple size="5" required>${imp.map((p) => `<option value="${p.id}">${e(p.code)} — ${e(p.title)} (${money(p.total_cents)})</option>`).join('')}</select>`, { cheio: true, obrigatorio: true, dica: imp.length ? 'No computador, segure Ctrl para marcar várias.' : 'Não há requisição aberta (em cotação) para importar.' })}
          <div class="ds-form-actions"><button class="btn primary">Criar mapa</button></div></form>` : ''}<div id="lv187CMX"></div>`;
      const nf = cm.querySelector('#lv187CMN');
      const abrir = async (id) => {
        const m = await api(`${API}/mapas/${id}`); const box = cm.querySelector('#lv187CMX');
        // 192: a linha do mapa na lista de cima acompanha o que mudou aqui (antes ficava "Aberto" e "0 fornecedores" até reabrir a aba)
        const linha = cm.querySelector(`[data-mapa="${m.id}"]`)?.closest('tr');
        if (linha) { linha.cells[2].textContent = m.status_label; if (Array.isArray(m.items)) linha.cells[4].textContent = m.items.length; if (Array.isArray(m.suppliers)) linha.cells[5].textContent = m.suppliers.length; }
        const forn = m.can_edit ? await api('/api/locavia-186/pessoas?kind=fornecedores').catch(() => ({ list: [] })) : { list: [] };
        box.innerHTML = `${sec(`${e(m.code)} — ${e(m.title)} (${e(m.status_label)})`, m.status === 'cancelado' ? `Motivo: ${e(m.cancel_reason)}` : 'O menor preço de cada item aparece destacado.')}
          <form id="lv187CMP">${table(['Requisição', 'Item', 'Qtde', ...m.suppliers.map((s) => `${e(s.supplier_name)}${m.can_edit ? ` <button type="button" class="btn small ghost" data-rmf="${s.id}" aria-label="Retirar ${e(s.supplier_name)}">✕</button>` : ''}`), ''],
            [...m.items.map((i) => `<tr${i.line_removed ? ' class="ds-muted"' : ''}><td>${e(i.requisition)}</td><td>${e(i.description)}${i.line_removed ? ' (retirado da requisição)' : ''}</td><td>${String(i.qty).replace('.', ',')} ${e(i.unit)}</td>
              ${m.suppliers.map((s) => `<td>${m.can_edit ? `<input data-preco="${s.id}:${i.id}" inputmode="decimal" size="7" aria-label="Preço de ${e(s.supplier_name)} para ${e(i.description)}" value="${i.prices[s.id] == null ? '' : (i.prices[s.id] / 100).toFixed(2).replace('.', ',')}">` : (i.prices[s.id] == null ? '—' : money(i.prices[s.id]))}${i.best_supplier_rows.includes(s.id) ? ` ${dsBadge('menor', 'ok')}` : ''}</td>`).join('')}
              <td>${m.can_edit ? `<button type="button" class="btn small ghost" data-rmi="${i.id}">Retirar</button>` : ''}</td></tr>`),
            `<tr><td colspan="3"><b>Total</b>${m.best_total_cents == null ? '' : ` · pegando o menor de cada item: <b>${money(m.best_total_cents)}</b>`}</td>${m.suppliers.map((s) => `<td><b>${money(s.total_cents)}</b>${s.complete ? '' : '<br><span class="ds-hint">incompleto</span>'}</td>`).join('')}<td></td></tr>`])}
          ${m.can_edit ? `<div class="ds-toolbar"><button class="btn primary"${m.suppliers.length ? '' : ' disabled'}>Salvar preços</button>
            <label>Incluir fornecedor <select name="supplier_id">${rowOpts(forn.list.slice(0, 500), '', 'do cadastro…')}</select></label><label>ou nome <input name="supplier_name" placeholder="fornecedor sem cadastro"></label><button type="button" class="btn" data-addf>Incluir</button>
            <a class="btn ghost" href="${API}/mapas/${m.id}/mapa.csv" download>⬇️ CSV (Excel)</a><button type="button" class="btn" data-aplicar>Aplicar nas requisições</button><button type="button" class="btn ghost" data-cancelar>Cancelar mapa</button></div>`
    : `<div class="ds-toolbar"><a class="btn ghost" href="${API}/mapas/${m.id}/mapa.csv" download>⬇️ CSV (Excel)</a></div>`}</form>
          ${m.result ? `<div class="ds-alert ok">Cotações criadas: ${m.result.applied.map((a) => `${e(a.requisition)} / ${e(a.supplier)}`).join('; ') || 'nenhuma'}.${m.result.skipped.length ? ` Ficaram de fora: ${m.result.skipped.map((a) => `${e(a.requisition)}${a.supplier ? ` / ${e(a.supplier)}` : ''} (${e(a.reason)})`).join('; ')}.` : ''} Agora escolha a cotação de cada requisição em Compras.</div>` : ''}`;
        const f = box.querySelector('#lv187CMP');
        const salvar = async () => {
          const por = {};
          f.querySelectorAll('[data-preco]').forEach((i) => { const [s, it] = i.dataset.preco.split(':'); (por[s] ||= {})[it] = i.value.trim(); });
          for (const [s, prices] of Object.entries(por)) await api(`${API}/mapas/${m.id}/fornecedores/${s}/precos`, { method: 'PUT', body: { prices } });
        };
        f.onsubmit = async (ev) => { ev.preventDefault(); try { await salvar(); dsToast('Preços salvos'); abrir(m.id); } catch (z) { err(z); } };
        const post = (rota, body, msg) => api(`${API}/mapas/${m.id}/${rota}`, { method: 'POST', body }).then(() => { dsToast(msg); return abrir(m.id); }).catch(err);
        const addf = box.querySelector('[data-addf]');
        if (addf) addf.onclick = () => post('fornecedores', { supplier_id: f.supplier_id.value || null, supplier_name: f.supplier_name.value }, 'Fornecedor incluído');
        box.querySelectorAll('[data-rmf]').forEach((b) => (b.onclick = () => post(`fornecedores/${b.dataset.rmf}/retirar`, {}, 'Fornecedor retirado do mapa')));
        box.querySelectorAll('[data-rmi]').forEach((b) => (b.onclick = () => post(`itens/${b.dataset.rmi}/retirar`, {}, 'Item retirado do mapa')));
        const ap = box.querySelector('[data-aplicar]');
        if (ap) ap.onclick = async () => {
          if (!await dsConfirm({ titulo: 'Aplicar o mapa nas requisições?', texto: 'Cada fornecedor com preço em todos os itens de uma requisição vira uma cotação dessa requisição. Nada é escolhido, aprovado nem comprado aqui. Depois de aplicado, o mapa não muda mais.' })) return;
          try { await salvar(); await api(`${API}/mapas/${m.id}/aplicar`, { method: 'POST' }); dsToast('Cotações criadas nas requisições'); abrir(m.id); } catch (z) { err(z); }
        };
        const cc = box.querySelector('[data-cancelar]');
        if (cc) cc.onclick = async () => { const reason = await dsPrompt({ titulo: 'Cancelar o mapa de cotação', rotulo: 'Motivo' }); if (reason) post('cancelar', { reason }, 'Mapa cancelado'); };
        box.scrollIntoView({ block: 'nearest' });
      };
      if (nf) nf.onsubmit = async (ev) => { ev.preventDefault(); try { const m = await api(`${API}/mapas`, { method: 'POST', body: { title: nf.title.value, purchase_ids: [...nf.purchase_ids.selectedOptions].map((o) => o.value) } }); dsToast(`Mapa ${m.code} criado`); await T.c187.extra(el); el.querySelector(`[data-mapa="${m.id}"]`)?.click(); } catch (z) { err(z); } };
      cm.querySelectorAll('[data-mapa]').forEach((b) => (b.onclick = () => abrir(b.dataset.mapa).catch(err)));
    }
    if (!compra) cl.innerHTML = '';
    else {
      const ocs = await api(`${API}/ordens-compra`);
      cl.innerHTML = `${sec('Ordens de compra: pagamentos de várias de uma vez', 'Marque as ordens e gere os pagamentos (ou estorne). Os pagamentos nascem em RASCUNHO: só entram no Financeiro quando uma pessoa aprovar os rascunhos (Patrimônio da frota › Rascunhos financeiros).')}
        ${table(['', 'Ordem', 'Descrição', 'Fornecedor', 'Situação', 'Total', 'Pagamentos'], ocs.map((p) => `<tr><td><input type="checkbox" data-oc="${p.id}" aria-label="Selecionar ${e(p.code)}"></td><td>${e(p.code)}</td><td>${e(p.title)}</td><td>${e(p.supplier_name || '—')}</td><td>${e(p.status_label)}</td><td>${money(p.total_cents)}</td><td>${p.payments === 'nenhum' ? dsBadge('não gerados', 'muted') : dsBadge(p.payments, p.payments === 'em rascunho' ? 'warn' : 'ok')}</td></tr>`), 'Nenhuma ordem de compra emitida.')}
        <div class="ds-toolbar"><button type="button" class="btn primary" data-lote="gerar">Gerar pagamentos das marcadas (rascunho)</button><button type="button" class="btn" data-lote="estornar">Estornar as marcadas</button></div><div id="lv187CLR"></div>`;
      cl.querySelectorAll('[data-lote]').forEach((b) => (b.onclick = async () => {
        const sel = marcados(cl, 'data-oc'); if (!sel.length) return dsToast('Marque ao menos uma ordem de compra.', 'warn');
        const gerar = b.dataset.lote === 'gerar';
        const reason = gerar ? '' : await dsPrompt({ titulo: `Estornar os pagamentos de ${sel.length} ordem(ns)`, rotulo: 'Motivo do estorno', texto: 'Os rascunhos de pagamento são descartados. Pagamento já lançado no Financeiro precisa ser cancelado lá.' });
        if (!gerar && !reason) return;
        if (gerar && !await dsConfirm({ titulo: `Gerar os pagamentos de ${sel.length} ordem(ns)?`, texto: 'Cada pagamento nasce em rascunho, pelas formas de pagamento da ordem. Nada é lançado no Financeiro sem a aprovação de uma pessoa.' })) return;
        try {
          const r = await api(`${API}/ordens-compra/lote`, { method: 'POST', body: { ids: sel, action: b.dataset.lote, reason } });
          await T.c187.extra(el);
          el.querySelector('#lv187CLR').innerHTML = `<div class="ds-alert ${r.failed.length ? 'warn' : 'ok'}" role="status">${r.done.length} ordem(ns) ${gerar ? 'com pagamentos gerados em rascunho' : 'estornada(s)'}${r.done.length ? `: ${r.done.map((d) => e(d.code)).join(', ')}` : ''}.${r.failed.length ? `<br>Não foi possível em ${r.failed.length}: ${r.failed.map((d) => `<b>${e(d.code)}</b> — ${e(d.error)}`).join('; ')}` : ''}<br>${e(r.note)}</div>`;
        } catch (z) { err(z); }
      }));
    }
    if (T.c187.portal) await T.c187.portal(el);
  };

  // ------------------------------------------------------------------ cartas e e-mails de multa (12), na aba da multa
  T.m187.cartas = async (el) => {
    const box = el.querySelector('#lv187MC');
    const m = await api(`${API}/multas-modelos`);
    const todos = [...m.list.filter((t) => t.active), ...m.defaults];
    const form = (t = {}) => `<form class="ds-form" id="lv187MT" data-id="${t.id && !t.standard ? t.id : ''}">
        ${campo('Tipo', `<select name="kind">${opts(m.kinds, t.kind || 'carta', null)}</select>`, { obrigatorio: true })}
        ${campo('Nome do modelo', inp('name', { v: t.standard ? '' : t.name, req: true, ph: 'ex.: Comunicação de multa ao cliente' }), { obrigatorio: true })}
        ${campo('Assunto / título', inp('subject', { v: t.subject }), { cheio: true })}
        ${campo('Texto', `<textarea name="body" rows="10" required>${e(t.body)}</textarea>`, { cheio: true, obrigatorio: true, dica: `Campos que o sistema preenche: ${Object.entries(m.fields).map(([k, v]) => `{{${k}}} = ${v}`).join(' · ')}` })}
        ${t.id && !t.standard ? campo('Situação', `<select name="active"><option value="1"${t.active ? ' selected' : ''}>Ativo</option><option value="0"${t.active ? '' : ' selected'}>Desativado</option></select>`) : ''}
        <div class="ds-form-actions"><button type="button" class="btn ghost" data-fechar>Fechar</button><button class="btn primary">${t.id && !t.standard ? 'Salvar modelo' : 'Criar modelo'}</button></div></form>`;
    const desenhar = () => {
      box.innerHTML = `${sec('Modelos de carta e de e-mail de multa', 'Escreva o texto da sua empresa com os campos entre chaves. Para usar, clique em "Carta" na multa. O sistema gera a carta em PDF ou o texto pronto; para mandar daqui, use "Enviar por e-mail" (a carta vai em PDF anexo).')}
        ${table(['Modelo', 'Tipo', 'Situação', ''], [...m.list, ...m.defaults].map((t) => `<tr><td>${e(t.name)}${t.standard ? ` ${dsBadge('modelo de partida', 'muted')}` : ''}</td><td>${e(t.kind_label)}</td><td>${t.active ? 'Ativo' : 'Desativado'}</td>
          <td>${m.can_edit ? `<button type="button" class="btn small ghost" data-tpl="${t.id}">${t.standard ? 'Usar como base' : 'Editar'}</button>` : ''}</td></tr>`))}
        ${m.can_edit ? '<div class="ds-toolbar"><button type="button" class="btn" data-tpl="">+ Novo modelo</button></div>' : '<p class="ds-hint">🔒 Sem acesso para alterar modelos: precisa de "Editar a frota".</p>'}<div id="lv187MTF"></div>`;
      box.querySelectorAll('[data-tpl]').forEach((b) => (b.onclick = () => {
        const t = [...m.list, ...m.defaults].find((x) => String(x.id) === b.dataset.tpl) || {};
        const alvo = box.querySelector('#lv187MTF'); alvo.innerHTML = form(t);
        const f = alvo.querySelector('form');
        f.querySelector('[data-fechar]').onclick = () => (alvo.innerHTML = '');
        f.onsubmit = async (ev) => { ev.preventDefault(); try { const id = f.dataset.id; await api(`${API}/multas-modelos${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: read(f) }); dsToast('Modelo salvo'); reabrir('m187'); } catch (z) { err(z); } };
        alvo.scrollIntoView({ block: 'nearest' });
      }));
    };
    desenhar();
    el.querySelectorAll('[data-carta]').forEach((b) => (b.onclick = async () => {
      if (!todos.length) return dsToast('Não há modelo ativo. Crie um modelo abaixo.', 'warn');
      const alvo = el.querySelector('#lv187MX');
      alvo.innerHTML = `${sec('Gerar carta ou e-mail desta multa')}<div class="ds-toolbar"><label>Modelo <select id="lv187MTS">${todos.map((t) => `<option value="${t.id}">${e(t.name)} (${e(t.kind_label)})</option>`).join('')}</select></label><button type="button" class="btn primary" id="lv187MTG">Gerar texto</button><a class="btn" id="lv187MTP" download>⬇️ Carta em PDF</a><button type="button" class="btn" id="lv187MTE" data-email203="multa:${b.dataset.carta}" data-email203-modelo="#lv187MTS">✉️ Enviar por e-mail</button></div><div id="lv187MTO"></div>`;
      const sel = alvo.querySelector('#lv187MTS'); const pdf = alvo.querySelector('#lv187MTP');
      const link = () => (pdf.href = `${API}/multas/${b.dataset.carta}/carta/${sel.value}/carta.pdf`);
      sel.onchange = link; link();
      alvo.querySelector('#lv187MTG').onclick = async () => {
        try {
          const r = await api(`${API}/multas/${b.dataset.carta}/carta/${sel.value}`);
          alvo.querySelector('#lv187MTO').innerHTML = `${r.missing.length ? `<div class="ds-alert warn">Sem dado na multa para: ${r.missing.map(e).join(', ')} (saiu um traço no lugar).</div>` : ''}
            <label>Assunto <input readonly value="${e(r.subject)}"></label><label>Texto <textarea readonly rows="12" id="lv187MTT">${e(r.body)}</textarea></label>
            <div class="ds-toolbar"><button type="button" class="btn" id="lv187MTC">Copiar texto</button><span class="ds-hint">${e(r.note)}</span></div>`;
          alvo.querySelector('#lv187MTC').onclick = async () => { try { await navigator.clipboard.writeText(`${r.subject}\n\n${r.body}`); dsToast('Texto copiado'); } catch { alvo.querySelector('#lv187MTT').select(); dsToast('Selecione e copie o texto (Ctrl+C).', 'warn'); } };
        } catch (z) { err(z); }
      };
      alvo.scrollIntoView({ block: 'nearest' });
    }));
  };

  // ------------------------------------------------------------------ 📊 relatórios: comparativo por cliente e medições (13)
  T.r187 = ['📊 Comparativo e medições', async (el) => {
    const m = await meta();
    if (!can('faturamento.ver')) return sem(el, 'Estes relatórios precisam de "Ver o faturamento".');
    const hoje = m.today; const ini = (d) => `${d.slice(0, 7)}-01`;
    const mesAnt = (() => { const d = new Date(`${ini(hoje)}T12:00:00`); d.setDate(0); return d.toISOString().slice(0, 10); })();
    el.innerHTML = `${sec('Comparativo de faturamento por cliente', 'Faturas emitidas (não canceladas) em dois períodos, lado a lado, por cliente.')}
      <form class="ds-form" id="lv187RC">${campo('Período 1: de', inp('from', { type: 'date', v: ini(mesAnt), req: true }), { obrigatorio: true })}${campo('até', inp('to', { type: 'date', v: mesAnt, req: true }), { obrigatorio: true })}
        ${campo('Período 2: de', inp('from2', { type: 'date', v: ini(hoje), req: true }), { obrigatorio: true })}${campo('até', inp('to2', { type: 'date', v: hoje, req: true }), { obrigatorio: true })}
        ${campo('CPF/CNPJ (opcional)', inp('doc', { mode: 'numeric' }))}
        <div class="ds-form-actions"><button class="btn primary">Comparar</button></div></form><div id="lv187RCO"></div>
      ${sec('Relatório de medições', 'Medições (demonstrativos para o cliente aprovar) geradas no Faturamento, com a situação e a fatura.')}
      <form class="ds-form" id="lv187RM">${campo('De', inp('from', { type: 'date', v: ini(mesAnt), req: true }), { obrigatorio: true })}${campo('Até', inp('to', { type: 'date', v: hoje, req: true }), { obrigatorio: true })}
        ${campo('Situação', `<select name="status">${opts(m.measurement_status, '', 'Todas')}</select>`)}${campo('CPF/CNPJ (opcional)', inp('doc', { mode: 'numeric' }))}
        <div class="ds-form-actions"><button class="btn primary">Listar medições</button></div></form><div id="lv187RMO"></div>`;
    const baixar = (rota, f) => `<div class="ds-toolbar"><a class="btn ghost" href="${API}/relatorios/${rota}/arquivo?${qs({ ...f, format: 'csv' })}" download>⬇️ CSV (Excel)</a><a class="btn ghost" href="${API}/relatorios/${rota}/arquivo?${qs({ ...f, format: 'pdf' })}" download>⬇️ PDF</a></div>`;
    const fc = el.querySelector('#lv187RC');
    fc.onsubmit = async (ev) => {
      ev.preventDefault(); const f = read(fc);
      try {
        const r = await api(`${API}/relatorios/comparativo-clientes?${qs(f)}`);
        const pct = (x) => (x.diff_pct == null ? '—' : `${x.diff_pct > 0 ? '+' : ''}${String(x.diff_pct).replace('.', ',')}%`);
        el.querySelector('#lv187RCO').innerHTML = `${table(['Cliente', 'CPF/CNPJ', 'Faturas (1)', 'Total (1)', 'Faturas (2)', 'Total (2)', 'Diferença', 'Variação'],
          [...r.rows.map((x) => `<tr><td>${e(x.name)}</td><td>${e(x.doc)}</td><td>${x.n1}</td><td>${money(x.total1_cents)}</td><td>${x.n2}</td><td>${money(x.total2_cents)}</td><td>${x.diff_cents < 0 ? '−' : ''}${money(Math.abs(x.diff_cents))}</td><td>${pct(x)}</td></tr>`),
            ...(r.rows.length ? [`<tr><td colspan="2"><b>Total</b></td><td><b>${r.totals.n1}</b></td><td><b>${money(r.totals.total1_cents)}</b></td><td><b>${r.totals.n2}</b></td><td><b>${money(r.totals.total2_cents)}</b></td><td><b>${r.totals.diff_cents < 0 ? '−' : ''}${money(Math.abs(r.totals.diff_cents))}</b></td><td></td></tr>`] : [])], 'Nenhuma fatura emitida nos dois períodos.')}
          <p class="ds-hint">${e(r.note)}</p>${r.rows.length ? baixar('comparativo-clientes', f) : ''}`;
      } catch (z) { err(z); }
    };
    const fm = el.querySelector('#lv187RM');
    fm.onsubmit = async (ev) => {
      ev.preventDefault(); const f = read(fm);
      try {
        const r = await api(`${API}/relatorios/medicoes?${qs(f)}`);
        el.querySelector('#lv187RMO').innerHTML = `<p class="ds-hint">${Object.entries(r.totals).filter(([, v]) => v.n).map(([k, v]) => `${e(r.statuses[k])}: ${v.n} (${money(v.total_cents)})`).join(' · ') || ''}</p>
          ${window.avisoTetoHtml?.({ ...r, list: r.rows }, 'medições', 'Aparecem as de número mais alto; os totais acima somam só as que aparecem. Para ver as demais, diminua o período ou escolha a situação ou o cliente. O arquivo leva todas.') || ''}
          ${table(['Medição', 'Data', 'Situação', 'Cliente', 'Placa', 'Contrato', 'Valor', 'Fatura'], r.rows.map((x) => `<tr><td>${x.number}</td><td>${d8(x.date)}</td><td>${dsBadge(x.status_label, x.status === 'aprovada' ? 'ok' : x.status === 'reprovada' ? 'danger' : x.status === 'gerada' ? 'warn' : 'muted')}${x.reason ? `<br><span class="ds-hint">${e(x.reason)}</span>` : ''}</td><td>${e(x.customer_name)}</td><td>${e(x.plate || '—')}</td><td>${e(x.contract_number || '—')}</td><td>${money(x.total_cents)}</td><td>${x.invoice_number ? `nº ${x.invoice_number}` : '—'}</td></tr>`), 'Nenhuma medição no período.')}
          ${r.rows.length ? baixar('medicoes', f) : ''}`;
      } catch (z) { err(z); }
    };
  }];

  // ------------------------------------------------------------------ 💲 tarifas de balcão nomeadas (15)
  T.p187 = ['💲 Tarifas de balcão', async (el, aberta = null) => {
    await meta();
    if (!can('precos.gerenciar')) return sem(el, 'O cadastro de tarifas precisa de "Gerenciar preços". Para usar uma tarifa, escolha-a no campo "Tarifa" da cotação.');
    const d = await api(`${API}/tarifas`);
    const form = (t = {}) => `<form class="ds-form" id="lv187PF" data-id="${t.id || ''}">
      ${campo('Nome da tarifa', inp('name', { v: t.name, req: true, ph: 'ex.: Balcão, Corporativa, Site' }), { obrigatorio: true })}
      ${campo('Canal de venda', `<select name="channel_id">${rowOpts(d.channels, t.channel_id || '', 'Todos os canais')}</select>`, { dica: 'Só os vendedores deste canal escolhem a tarifa. Cadastre canais na aba Tabelas e o canal de cada vendedor na aba Vendedores.' })}
      ${campo('Quilometragem', `<select name="km_livre"><option value="0">Pelo pacote de km escolhido na cotação</option><option value="1"${t.km_livre ? ' selected' : ''}>Km livre incluído na diária</option></select>`)}
      ${campo('Vale de', inp('valid_from', { type: 'date', v: t.valid_from }))}${campo('Vale até', inp('valid_to', { type: 'date', v: t.valid_to }))}
      ${campo('Situação', `<select name="active"><option value="1">Ativa</option><option value="0"${t.id && !t.active ? ' selected' : ''}>Inativa</option></select>`)}
      ${campo('Observação', inp('notes', { v: t.notes }), { cheio: true })}
      <div class="ds-form-actions"><button class="btn primary">${t.id ? 'Salvar tarifa' : 'Criar tarifa'}</button></div></form>`;
    el.innerHTML = `${sec('Tarifas de balcão', d.note)}
      ${table(['Tarifa', 'Canal', 'Km', 'Vigência', 'Situação', 'Preços', ''], d.list.map((t) => `<tr><td>${e(t.name)}</td><td>${e(t.channel_name)}</td><td>${t.km_livre ? 'Livre incluído' : 'Pelo pacote'}</td><td>${t.valid_from || t.valid_to ? `${d8(t.valid_from) || '…'} a ${d8(t.valid_to) || '…'}` : 'Sem prazo'}</td><td>${t.active ? dsBadge('Ativa', 'ok') : dsBadge('Inativa', 'muted')}</td><td>${t.prices}</td><td><button type="button" class="btn small" data-tar="${t.id}">Abrir</button></td></tr>`), 'Nenhuma tarifa nomeada. Enquanto não houver, vale a tabela de preços da Precificação.')}
      ${sec('Nova tarifa')}${form()}<div id="lv187PX"></div>`;
    const salvar = (f) => async (ev) => {
      ev.preventDefault();
      try { const id = f.dataset.id; const t = await api(`${API}/tarifas${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: read(f) }); dsToast('Tarifa salva'); T.p187[1](el, t.id); } catch (z) { err(z); }
    };
    const nf = el.querySelector('#lv187PF'); nf.onsubmit = salvar(nf);
    const abrir = async (id) => {
      const t = await api(`${API}/tarifas/${id}`); const box = el.querySelector('#lv187PX');
      const linha = (c, m) => `<tr${(m || c).active ? '' : ' class="ds-muted"'}><td>${m ? `&nbsp;&nbsp;↳ ${e(m.name)}` : `<b>${e(c.name)}</b> (categoria toda)`}</td><td>${(m || c).standard_cents ? money((m || c).standard_cents) : '—'}</td>
        <td><input data-preco="${c.id}:${m ? m.id : 0}" inputmode="decimal" size="8" aria-label="Diária de ${e((m || c).name)} na tarifa" value="${(m || c).daily_cents == null ? '' : ((m || c).daily_cents / 100).toFixed(2).replace('.', ',')}" placeholder="${m ? 'a da categoria' : 'tabela padrão'}"></td></tr>`;
      box.innerHTML = `${sec(`Tarifa ${e(t.name)}`, 'Diária desta tarifa por categoria ou por modelo. Vazio no modelo = vale o preço da categoria nesta tarifa; vazio na categoria = vale a tabela padrão.')}
        ${form(t).replace('id="lv187PF"', 'id="lv187PE"')}
        <form id="lv187PP">${table(['Categoria / modelo', 'Diária padrão', 'Diária nesta tarifa'], t.categories.flatMap((c) => [linha(c), ...c.models.map((m) => linha(c, m))]), 'Cadastre categorias e modelos na Precificação.')}
        <div class="ds-toolbar"><button class="btn primary">Salvar preços da tarifa</button></div></form>`;
      const ef = box.querySelector('#lv187PE'); ef.onsubmit = salvar(ef);
      const pf = box.querySelector('#lv187PP');
      const antes = new Map([...pf.querySelectorAll('[data-preco]')].map((i) => [i.dataset.preco, i.value.trim()]));
      pf.onsubmit = async (ev) => {
        ev.preventDefault();
        const prices = [...pf.querySelectorAll('[data-preco]')].filter((i) => i.value.trim() !== antes.get(i.dataset.preco)).map((i) => { const [c, m] = i.dataset.preco.split(':'); return { category_id: Number(c), model_id: Number(m), daily: i.value.trim() }; });
        if (!prices.length) return dsToast('Nenhum preço foi alterado.', 'warn');
        try { await api(`${API}/tarifas/${t.id}/precos`, { method: 'PUT', body: { prices } }); dsToast('Preços da tarifa salvos'); T.p187[1](el, t.id); } catch (z) { err(z); }
      };
      box.scrollIntoView({ block: 'nearest' });
    };
    el.querySelectorAll('[data-tar]').forEach((b) => (b.onclick = () => abrir(b.dataset.tar).catch(err)));
    if (aberta) await abrir(aberta);
  }];
  // campo "Tarifa" da cotação (Comercial): só aparece para quem tem alguma tarifa disponível no seu canal
  const tarifasDaCotacao = async () => {
    const box = document.getElementById('cqTarifaBox'); const sel = document.getElementById('cqTarifa');
    if (!box || !sel || !state.me) return;
    try {
      const list = await api(`${API}/tarifas/disponiveis`); const cur = sel.value;
      sel.innerHTML = `<option value="">Tabela padrão</option>${list.map((t) => `<option value="${t.id}">${e(t.name)}${t.km_livre ? ' (km livre incluído)' : ''}</option>`).join('')}`;
      if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
      box.classList.toggle('hidden', !list.length);
    } catch { box.classList.add('hidden'); }
  };
  setTimeout(tarifasDaCotacao, 8600);
  let tarifasEm = 0;
  document.addEventListener('focusin', (ev) => { if (ev.target.closest?.('#comQuote') && Date.now() - tarifasEm > 60000) { tarifasEm = Date.now(); tarifasDaCotacao(); } });

  // ------------------------------------------------------------------ solicitações lançadas pelo fornecedor no portal (16)
  T.c187.portal = async (el, status = 'pendente') => {
    const box = el.querySelector('#lv187CO');
    if (!can('compras.gerenciar') && !can('compras.aprovar')) { box.innerHTML = `${sec('Solicitações dos fornecedores (portal)')}<p class="ds-hint">🔒 Sem acesso: aparece para quem cota ou aprova compras.</p>`; return; }
    const [d, cm] = await Promise.all([api(`${API}/fornecedor-solicitacoes?${qs({ status })}`), api('/api/compras/meta').catch(() => ({}))]);
    const un = cm.units_company || [];
    box.innerHTML = `${sec(`Solicitações dos fornecedores (portal)${d.pending ? ` — ${d.pending} aguardando decisão` : ''}`, 'O fornecedor lança no portal dele o que propõe fornecer. Aqui uma pessoa de Compras aceita (vira uma requisição aberta, em cotação) ou recusa com motivo. Nada vira pedido de compra sozinho.')}
      <div class="ds-toolbar"><label>Situação <select id="lv187COS">${opts(d.statuses, d.status, null)}</select></label></div>
      ${window.avisoTetoHtml?.(d, 'solicitações de fornecedores', 'Aparecem as mais recentes. Decida as que aparecem, ou escolha a situação, para as demais entrarem na lista.') || ''}${table(['Nº', 'Fornecedor', 'Proposta', 'Itens', 'Total informado', 'Situação', ''], d.list.map((r) => `<tr><td>${e(r.code)}</td><td>${e(r.supplier_name)}</td><td>${e(r.title)}${r.notes ? `<br><span class="ds-hint">${e(r.notes)}</span>` : ''}</td>
        <td>${r.items.map((i) => `${String(i.qty).replace('.', ',')} ${e(i.unit)} · ${e(i.description)}${i.unit_cents == null ? '' : ` (${money(i.unit_cents)})`}`).join('<br>')}</td><td>${money(r.total_cents)}</td>
        <td>${e(r.status_label)}${r.purchase_code ? `<br><span class="ds-hint">${e(r.purchase_code)}</span>` : ''}${r.decision_reason ? `<br><span class="ds-hint">${e(r.decision_reason)}</span>` : ''}</td>
        <td>${r.status === 'pendente' && d.can_decide ? `<button type="button" class="btn small" data-aceitar="${r.id}">Aceitar</button> <button type="button" class="btn small ghost" data-recusar="${r.id}">Recusar</button>` : ''}</td></tr>`), 'Nenhuma solicitação nesta situação.')}
      ${d.can_decide ? '' : '<p class="ds-hint">🔒 Sem acesso para decidir: precisa de "Cotar e emitir pedidos de compra".</p>'}`;
    box.querySelector('#lv187COS').onchange = (ev) => T.c187.portal(el, ev.target.value).catch(err);
    box.querySelectorAll('[data-aceitar]').forEach((b) => (b.onclick = async () => {
      let unit_id = '';
      if (un.length) {
        unit_id = await dsEscolher({ titulo: 'Aceitar: em qual unidade abrir a requisição?', texto: 'A requisição nasce aberta (em cotação). O preço informado pelo fornecedor entra só como estimativa.', opcoes: [...(cm.restricted ? [] : [{ valor: '0', rotulo: 'Sem unidade' }]), ...un.map((u) => ({ valor: String(u.id), rotulo: u.name }))] });
        if (unit_id == null) return; if (unit_id === '0') unit_id = '';
      } else if (!await dsConfirm({ titulo: 'Aceitar a solicitação?', texto: 'Vira uma requisição de compra aberta (em cotação). O preço informado pelo fornecedor entra só como estimativa.' })) return;
      try { const r = await api(`${API}/fornecedor-solicitacoes/${b.dataset.aceitar}/aceitar`, { method: 'POST', body: { unit_id } }); dsToast(`Requisição ${r.purchase.code} aberta (em cotação)`); reabrir('c187'); } catch (z) { err(z); }
    }));
    box.querySelectorAll('[data-recusar]').forEach((b) => (b.onclick = async () => {
      const reason = await dsPrompt({ titulo: 'Recusar a solicitação do fornecedor', rotulo: 'Motivo (o fornecedor vai ver)' });
      if (!reason) return;
      try { await api(`${API}/fornecedor-solicitacoes/${b.dataset.recusar}/recusar`, { method: 'POST', body: { reason } }); dsToast('Solicitação recusada'); T.c187.portal(el, status); } catch (z) { err(z); }
    }));
  };

  window.lv187 = { T, API, S, e, err, can, d8, dia, opts, rowOpts, table, campo, inp, read, qs, sem, money, sec, meta, marcados, reabrir };
  const registrar = () => { for (const [k, [rot, fn]] of Object.entries(T)) window.lv186.addTab(k, rot, (el) => fn(el)); };
  // as partes seguintes (locavia-187 blocos B–D, no mesmo arquivo) acrescentam abas em T antes do registro
  setTimeout(registrar, 0);
  // o botão do módulo aparece para quem tem qualquer permissão destas abas
  let visivel = false;
  window.lv187Visivel = () => visivel;
  setTimeout(async () => {
    try { if (!state.me) return; const m = await meta(); visivel = Object.values(m.can).some(Boolean); if (visivel) document.getElementById('btnLv186')?.classList.remove('hidden'); } catch { /* sem sessão */ }
  }, 8200);
})();
