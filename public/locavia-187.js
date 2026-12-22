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
    el.innerHTML = `${sec('Imprimir a requisição de compra', 'Sai em PDF em qualquer situação — inclusive antes de virar pedido, para assinatura do solicitante e de quem aprova.')}
      ${table(['', 'Nº', 'Descrição', 'Situação', 'Fornecedor', 'Total', ''], reqs.map((p) => `<tr><td><input type="checkbox" data-pc="${p.id}" aria-label="Selecionar ${e(p.code)}"></td><td>${e(p.po_code || p.code)}</td><td>${e(p.title)}</td><td>${e(p.status_label)}</td><td>${e(p.supplier_name || '—')}</td><td>${money(p.total_cents)}</td>
        <td><a class="btn small ghost" href="${API}/requisicoes/${p.id}.pdf" download>⬇️ PDF</a></td></tr>`), 'Nenhuma requisição. Abra em Compras › Nova requisição.')}
      <div id="lv187CL"></div><div id="lv187CM"></div><div id="lv187CO"></div><div id="lv187CP"></div>`;
    if (T.c187.extra) await T.c187.extra(el, reqs);
  }];

  // ------------------------------------------------------------------ 📄 contratos: observação (5) e forma de pagamento no encerramento (6)
  T.k187 = ['📄 Contratos e encerramento', async (el) => {
    await meta();
    if (!can('contratos.ver') && !can('reservas.ver')) return sem(el, 'Esta aba precisa de "Ver contratos" ou "Ver pedidos de reserva".');
    const fech = can('reservas.ver') ? await api(`${API}/fechamentos`) : [];
    el.innerHTML = `${can('contratos.ver') ? `${sec('Observação no contrato', 'Anotação com autor e data num contrato já emitido. Não muda o texto, as cláusulas nem os valores do contrato.')}
      <form class="ds-toolbar" id="lv187KF"><label>Número do contrato <input name="ref" required placeholder="ex.: SAL-2027-00012"></label><button class="btn">Abrir</button></form><div id="lv187KX"></div>` : ''}
      ${can('reservas.ver') ? `${sec('Forma de pagamento do encerramento', 'Registre como o cliente pagou (ou vai pagar) o fechamento da locação. É só registro: a cobrança e a baixa continuam no Financeiro.')}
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
    el.querySelectorAll('[data-fp]').forEach((b) => (b.onclick = async () => {
      try {
        const x = await api(`${API}/fechamentos/${b.dataset.fp}/pagamento`); const box = el.querySelector('#lv187KP');
        const linha = (p = {}) => `<div class="lv187-linha"><select name="method" aria-label="Forma de pagamento">${opts(x.methods, p.method)}</select><input name="amount" inputmode="decimal" placeholder="Valor (R$)" aria-label="Valor" value="${p.amount_cents ? (p.amount_cents / 100).toFixed(2).replace('.', ',') : ''}"><input name="note" placeholder="Observação (ex.: 2x no cartão)" aria-label="Observação" value="${e(p.note)}"></div>`;
        box.innerHTML = `<form class="ds-form" id="lv187KPF">${sec(`Encerramento da reserva ${e(x.reservation_code)} — a receber ${money(Math.max(x.net_cents, 0))}`, 'Uma linha por forma de pagamento. A soma não pode passar do valor a receber. Deixe tudo vazio para limpar.')}
          <div class="ds-full" id="lv187KPL">${(x.payments.length ? x.payments : [{}]).map(linha).join('')}</div>
          <div class="ds-form-actions"><button type="button" class="btn ghost" data-mais>+ Outra forma</button><button class="btn primary">Salvar</button></div></form>`;
        const f = box.querySelector('#lv187KPF');
        f.querySelector('[data-mais]').onclick = () => f.querySelector('#lv187KPL').insertAdjacentHTML('beforeend', linha());
        f.onsubmit = async (ev) => {
          ev.preventDefault();
          const payments = [...f.querySelectorAll('.lv187-linha')].map((l) => ({ method: l.querySelector('[name=method]').value, amount: l.querySelector('[name=amount]').value, note: l.querySelector('[name=note]').value })).filter((p) => p.method || p.amount);
          try { await api(`${API}/fechamentos/${x.closing_id}/pagamento`, { method: 'PUT', body: { payments } }); dsToast('Forma de pagamento registrada'); reabrir('k187'); } catch (z) { err(z); }
        };
        box.scrollIntoView({ block: 'nearest' });
      } catch (z) { err(z); }
    }));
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
