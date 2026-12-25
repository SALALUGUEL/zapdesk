// 🗂️ Cadastros LOCAVIA (frente 186): telas das funções do LOCAVIA que faltavam, sobre /api/locavia-186.
// Abas: Reservas (origem, voucher, feriado, ocorrências negativas) · Pessoas (fornecedor PF/PJ, condutor principal,
// relatório) · Multas (infrações e recursos) · Frota (km em lote, histórico de km, restrição em lote) ·
// Compras (itens do contrato com fornecedor, pagamentos abertos por fornecedor) · Impressos (fechamento da locação,
// OS, preventiva, notas de entrada) · Tabelas.
// Também mostra, dentro do pedido de reserva, o aviso de feriado e a origem/voucher.
// Usa api/esc/state de app.js e o padrão visual de public/ds.js. Documentação: docs/LOCAVIA-186.md
(() => {
  const btn = document.getElementById('btnLv186');
  if (!btn) return;
  const API = '/api/locavia-186';
  const S = { meta: null, tab: 'resv' };
  const e = (v) => esc(v ?? '');
  const err = (x) => dsToast(x.message || String(x), 'danger');
  const can = (p) => !!S.meta?.can?.[p];
  const d8 = (iso) => (iso ? dsDate(iso) : '—');
  const opts = (map, cur = '', vazio = '— escolha —') => `<option value="">${vazio}</option>${Object.entries(map || {}).map(([k, v]) => `<option value="${e(k)}"${String(cur) === String(k) ? ' selected' : ''}>${e(v)}</option>`).join('')}`;
  const rowOpts = (rows, cur = '', vazio = '— escolha —') => `<option value="">${vazio}</option>${(rows || []).filter((r) => r.active !== 0 || String(r.id) === String(cur)).map((r) => `<option value="${r.id}"${String(cur) === String(r.id) ? ' selected' : ''}>${e(r.name)}</option>`).join('')}`;
  const table = (head, rows, vazio = 'Nada por aqui.') => `<div class="ds-table-wrap"><table class="ds-table p170-table"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.join('') : `<tr><td colspan="${head.length}" class="ds-muted">${vazio}</td></tr>`}</tbody></table></div>`;
  const campo = (rot, ctl, o = {}) => dsFormCampo(e(rot), ctl, o);
  const inp = (name, o = {}) => `<input name="${name}"${o.type ? ` type="${o.type}"` : ''}${o.mode ? ` inputmode="${o.mode}"` : ''}${o.ph ? ` placeholder="${e(o.ph)}"` : ''} value="${e(o.v)}">`;
  const read = (form) => { const out = {}; for (const el of form.querySelectorAll('[name]')) out[el.name] = el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.value; return out; };
  const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();
  const sem = (el, texto) => dsEmpty(el, { icone: '🔒', titulo: 'Sem acesso', texto });
  const baixar = (base, q) => `<a class="btn small ghost" href="${API}/${base}.csv?${q}" download>⬇️ CSV (Excel)</a> <a class="btn small ghost" href="${API}/${base}.pdf?${q}" download>⬇️ PDF</a>`;

  const dlg = document.createElement('dialog');
  dlg.id = 'lv186Dlg';
  dlg.className = 'dlg com-dlg p170-dlg';
  const TABS = [['resv', '🧭 Reservas'], ['pes', '👥 Pessoas'], ['mul', '🚦 Multas'], ['fro', '🚗 Frota'], ['com', '🛒 Compras'], ['imp', '🖨️ Impressos'], ['tab', '🗂️ Tabelas']];
  dlg.innerHTML = `<header class="dlg-head"><strong>🗂️ Cadastros LOCAVIA</strong><button class="icon" type="button" data-close aria-label="Fechar">✕</button></header>
    <label class="lv191-tabsel">Aba <select id="lv191TabSel" aria-label="Escolher a aba">${TABS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
    <nav class="ds-tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" class="ds-tab" role="tab" data-lv186tab="${k}">${l}</button>`).join('')}</nav>
    <div class="p170-body" id="lv186Body"></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  const body = () => dlg.querySelector('#lv186Body');
  dlg.querySelectorAll('[data-lv186tab]').forEach((b) => (b.onclick = () => go(b.dataset.lv186tab)));
  // 191 (P-185f): no celular a barra de abas dá lugar a um seletor (public/css/191.css); no computador ele fica escondido
  const tabSel = dlg.querySelector('#lv191TabSel');
  tabSel.onchange = () => go(tabSel.value);
  // 191 (P-185f): no celular as tabelas viram cartões. O rótulo de cada célula vem do cabeçalho da coluna (data-l),
  // posto aqui para todas as tabelas do módulo (as desta tela e as das abas de window.lv186.addTab).
  const rotular = () => {
    for (const t of body().querySelectorAll('table.p170-table:not([data-lv191])')) {
      t.setAttribute('data-lv191', '1');
      const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
      for (const tr of t.querySelectorAll('tbody tr')) [...tr.children].forEach((td, i) => { if (!td.hasAttribute('colspan') && heads[i]) td.setAttribute('data-l', heads[i]); });
    }
  };
  const observar = (el) => { if (typeof MutationObserver === 'function') new MutationObserver(rotular).observe(el, { childList: true, subtree: true }); };
  observar(body());
  const EXT = {};
  // 187: outra frente acrescenta abas neste mesmo módulo (public/locavia-187.js). fn(el) desenha a aba.
  window.lv186 = { addTab(key, label, fn) {
    if (EXT[key]) return; EXT[key] = fn;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'ds-tab'; b.setAttribute('role', 'tab'); b.dataset.lv186tab = key; b.textContent = label; b.onclick = () => go(key);
    dlg.querySelector('.ds-tabs').appendChild(b);
    const o = document.createElement('option'); o.value = key; o.textContent = label; tabSel.appendChild(o);
  }, go: (tab) => open(tab), body };
  // 224 (P-223b): cada troca de aba ganha uma ÁREA NOVA (o mesmo elemento, vazio, no lugar do anterior). Cada aba guarda a
  // área em que começou a desenhar; a resposta atrasada da aba anterior cai na área antiga, que já saiu da tela. Antes as
  // abas dividiam a mesma área: ao reabrir o módulo (que volta para a última aba) e trocar logo de aba — o "Abrir esta tela"
  // do Manual faz isso —, a resposta mais lenta escrevia por cima e a tela mostrava o conteúdo de uma aba com outra marcada.
  function novaArea() {
    const velha = body(); const nova = velha.cloneNode(false);
    velha.replaceWith(nova); observar(nova);
    return nova;
  }
  // 224 (P-223b): a aba escolhida fica à vista na fila de abas (a fila rola para o lado e guardava a rolagem da aba anterior)
  function abaAVista(b) {
    const nav = b?.parentElement;
    if (!nav || !b.getClientRects().length) return;
    const rb = b.getBoundingClientRect(); const rn = nav.getBoundingClientRect();
    if (rb.left < rn.left || rb.right > rn.right) nav.scrollLeft += (rb.left + rb.width / 2) - (rn.left + rn.width / 2);
  }
  function go(tab) {
    S.tab = tab;
    dlg.querySelectorAll('[data-lv186tab]').forEach((b) => { const sel = b.dataset.lv186tab === tab; b.setAttribute('aria-selected', String(sel)); if (sel) abaAVista(b); });
    tabSel.value = tab;
    const area = novaArea();
    dsLoading(area);
    const propria = { resv: tabResv, pes: tabPes, mul: tabMul, fro: tabFro, com: tabCom, imp: tabImp, tab: tabTab }[tab];
    // 187: abas acrescentadas por window.lv186.addTab recebem a área da aba; as próprias não recebem nada
    // (o 1º parâmetro delas é filtro/tabela — passar o elemento fazia a aba Tabelas pedir uma tabela inexistente: 404).
    Promise.resolve().then(() => (propria ? propria() : EXT[tab](area))).catch((x) => { if (area.isConnected) dsError(area, x, () => go(tab)); });
  }
  async function open(tab) {
    try { S.meta = await api(`${API}/meta`); } catch (x) { return err(x); }
    if (!dlg.open) dlg.showModal();
    return go(tab || S.tab);
  }

  // ------------------------------------------------------------------ reservas
  async function editarReserva(ref, depois) {
    const [x, origens] = await Promise.all([api(`${API}/reservas/${encodeURIComponent(ref)}`), api(`${API}/tabelas/origem_reserva`)]);
    if (!x.can_edit) return dsToast('Você pode ver, mas não alterar a origem e o voucher.', 'warn');
    const origem = await dsEscolher({ titulo: `🧭 Origem da reserva ${x.code}`, texto: 'De onde veio esta reserva. A lista é cadastrada na aba Tabelas.', opcoes: [{ valor: '', rotulo: 'Sem origem informada' }, ...origens.filter((o) => o.active || o.id === x.origin_id).map((o) => ({ valor: String(o.id), rotulo: o.name }))], valor: String(x.origin_id || '') });
    if (origem == null) return null;
    const voucher = await dsPrompt({ titulo: `🎟️ Voucher da reserva ${x.code}`, rotulo: 'Número do voucher (deixe vazio se não houver)', valor: x.voucher || '', obrigatorio: false, tipo: 'text' });
    if (voucher == null) return null;
    const r = await api(`${API}/reservas/${x.request_id}`, { method: 'PUT', body: { origin_id: origem, voucher } });
    dsToast('Origem e voucher salvos'); if (depois) depois(r);
    return r;
  }
  async function tabResv(f = {}) {
    const el = body();
    if (!can('reservas.ver')) return sem(el, 'Esta aba precisa de "Ver pedidos de reserva".');
    const [occ, motivos] = await Promise.all([api(`${API}/ocorrencias?${qs(f)}`), api(`${API}/tabelas/ocorrencia_negativa`)]);
    el.innerHTML = `${dsFormSecao('Origem, voucher e feriado de uma reserva', 'Digite o código do pedido (ex.: RES-2027-00012). O aviso de feriado também aparece dentro do pedido, em Comercial.')}
      <form class="ds-toolbar" id="lv186RF"><label>Código da reserva <input name="ref" required></label><button class="btn">Consultar</button></form><div id="lv186RV"></div>
      ${dsFormSecao('Ocorrências negativas', 'Reservas que não aconteceram: cancelamento, desistência, falta de carro, preço. Serve para saber por que a locadora perde negócio.')}
      <form class="ds-toolbar" id="lv186OF"><label>De <input type="date" name="from" value="${e(occ.from)}"></label><label>Até <input type="date" name="to" value="${e(occ.to)}"></label>
        <label>Tipo <select name="kind">${opts(occ.kinds, f.kind, 'Todos')}</select></label><label>Motivo <select name="reason_id">${rowOpts(motivos, f.reason_id, 'Todos')}</select></label><button class="btn">Filtrar</button>
        ${baixar('ocorrencias', qs({ from: occ.from, to: occ.to, kind: f.kind, reason_id: f.reason_id }))}</form>
      ${occ.by_reason.length ? `<p class="ds-hint">Por motivo: ${occ.by_reason.map((m) => `<b>${e(m.name)}</b> ${m.total}`).join(' · ')}</p>` : ''}
      ${window.avisoTetoHtml?.(occ, 'ocorrências', 'Aparecem as mais recentes do período; a contagem por motivo acima e o arquivo (CSV ou PDF) levam todas. Para ver as demais na tela, diminua o período ou escolha o tipo ou o motivo.') || ''}
      ${table(['Data', 'Tipo', 'Motivo', 'Reserva', 'Cliente', 'Observação', 'Registrado por'], occ.list.map((o) => `<tr><td>${d8(o.occurred_on)}</td><td>${e(o.kind_label)}</td><td>${e(o.reason_name)}</td><td>${e(o.request_code || '—')}</td><td>${e(o.customer_name || '—')}</td><td>${e(o.notes || '')}</td><td>${e(o.created_by_name || '')}</td></tr>`), 'Nenhuma ocorrência no período.')}
      ${can('reservas.criar') ? `<form class="ds-form" id="lv186ON">${dsFormSecao('Registrar ocorrência')}
        ${campo('Tipo', `<select name="kind" required>${opts(occ.kinds)}</select>`, { obrigatorio: true })}${campo('Motivo', `<select name="reason_id" required>${rowOpts(motivos.filter((m) => m.active))}</select>`, { obrigatorio: true, dica: motivos.some((m) => m.active) ? '' : 'Cadastre os motivos na aba Tabelas.' })}
        ${campo('Data', inp('occurred_on', { type: 'date' }), { dica: 'Vazio = hoje' })}${campo('Código da reserva', inp('request_id'), { dica: 'Se houver' })}${campo('Nome do cliente', inp('customer_name'), { dica: 'Quando não há reserva' })}
        ${campo('Observação', '<textarea name="notes" rows="2"></textarea>', { cheio: true })}<div class="ds-form-actions"><button class="btn primary">Registrar</button></div></form>` : ''}`;
    el.querySelector('#lv186RF').onsubmit = async (ev) => {
      ev.preventDefault();
      const ref = ev.target.ref.value.trim(); const box = el.querySelector('#lv186RV');
      const show = (x) => {
        box.innerHTML = `${x.holidays.map((h) => `<div class="ds-alert warn" role="alert">🎉 ${e(h.text)}</div>`).join('') || '<div class="ds-alert ok">Retirada e devolução fora de feriado.</div>'}
          <p>Reserva <b>${e(x.code)}</b> · origem: <b>${e(x.origin_name || 'não informada')}</b> · voucher: <b>${e(x.voucher || '—')}</b> ${x.can_edit ? '<button type="button" class="btn small" data-ed>Alterar</button>' : ''}</p>`;
        const b = box.querySelector('[data-ed]'); if (b) b.onclick = () => editarReserva(x.request_id, show).catch(err);
      };
      try { show(await api(`${API}/reservas/${encodeURIComponent(ref)}`)); } catch (x) { box.innerHTML = ''; err(x); }
    };
    el.querySelector('#lv186OF').onsubmit = (ev) => { ev.preventDefault(); tabResv(read(ev.target)).catch(err); };
    const fn = el.querySelector('#lv186ON');
    if (fn) fn.onsubmit = async (ev) => { ev.preventDefault(); try { await api(`${API}/ocorrencias`, { method: 'POST', body: read(fn) }); dsToast('Ocorrência registrada'); tabResv(f); } catch (x) { err(x); } };
  }

  // ------------------------------------------------------------------ pessoas
  async function tabPes(f = { kind: 'clientes' }) {
    const el = body();
    if (!can('crm.ver') && !can('fornecedores.aprovar')) return sem(el, 'Esta aba precisa de "Ver clientes" ou "Aprovar fornecedores".');
    if (f.kind === 'fornecedores' && !can('fornecedores.aprovar') && !can('compras.gerenciar')) f.kind = 'clientes';
    if (f.kind !== 'fornecedores' && !can('crm.ver')) f.kind = 'fornecedores';
    const r = await api(`${API}/pessoas?${qs(f)}`);
    const forn = r.kind === 'fornecedores'; const cli = r.kind === 'clientes';
    el.innerHTML = `${dsFormSecao('Relatório de pessoas', 'Filtre e baixe em CSV (abre no Excel) ou PDF.')}
      <form class="ds-toolbar" id="lv186PF"><label>Lista <select name="kind">${opts(r.kinds, r.kind, '').replace('<option value=""></option>', '')}</select></label><label>Nome ou documento <input name="q" value="${e(f.q)}"></label>
        ${r.kind !== 'condutores' ? `<label>Cidade <input name="city" value="${e(f.city)}"></label><label>Tipo <select name="type">${opts({ pf: 'Pessoa física', pj: 'Pessoa jurídica' }, f.type, 'Todos')}</select></label>` : `<label>CNH <select name="cnh">${opts({ valida: 'Válida', vencida: 'Vencida' }, f.cnh, 'Todas')}</select></label>`}
        <button class="btn">Filtrar</button> ${baixar('pessoas', qs(f))}</form>
      <p class="ds-hint">${r.total} registro(s).${cli ? ' Para marcar o condutor principal, use o botão "Condutores" na linha do cliente.' : ''}</p>
      ${table([...r.cols.map((c) => e(c[1])), ''], r.list.slice(0, 300).map((x) => `<tr>${r.cols.map((c) => `<td>${e(c[0] === 'phone' ? fmtTel(x[c[0]]) : x[c[0]])}</td>`).join('')}<td>${cli ? `<button type="button" class="btn small ghost" data-cond="${x.id}">Condutores</button>` : forn && can('fornecedores.aprovar') ? `<button type="button" class="btn small ghost" data-forn="${x.id}">Abrir</button>` : ''}</td></tr>`), 'Ninguém com esses filtros.')}
      ${r.total > 300 ? '<p class="ds-hint">Mostrando os 300 primeiros. O arquivo traz todos.</p>' : ''}<div id="lv186PX"></div>
      ${can('fornecedores.aprovar') ? `<form class="ds-form" id="lv186FN">${dsFormSecao('Novo fornecedor', 'Pessoa física ou jurídica. Os dados fiscais são só registro: o sistema não calcula imposto por eles.')}
        ${campo('Tipo', `<select name="person_type" required>${opts(S.meta.person_types)}</select>`, { obrigatorio: true })}${campo('CPF ou CNPJ', inp('doc', { mode: 'numeric' }), { obrigatorio: true })}${campo('Nome ou razão social', inp('name'), { obrigatorio: true })}
        ${campo('Nome fantasia', inp('trade_name'))}${campo('Contato', inp('contact_name'))}${campo('Telefone', inp('phone', { mode: 'tel' }))}${campo('E-mail', inp('email', { type: 'email' }))}${campo('Cidades atendidas', inp('cities'))}
        ${campo('Inscrição estadual', inp('state_registration'))}${campo('Inscrição municipal', inp('municipal_registration'))}${campo('Regime tributário', inp('tax_regime'), { dica: 'Como o fornecedor informou (ex.: Simples Nacional, MEI)' })}
        ${campo('Endereço', inp('address'), { cheio: true })}<div class="ds-form-actions"><button class="btn primary">Cadastrar fornecedor</button></div></form>` : ''}`;
    el.querySelector('#lv186PF').onsubmit = (ev) => { ev.preventDefault(); tabPes(read(ev.target)).catch(err); };
    el.querySelector('#lv186PF [name="kind"]').onchange = (ev) => tabPes({ kind: ev.target.value }).catch(err);
    const px = el.querySelector('#lv186PX');
    const condutores = async (cid) => {
      const list = await api(`${API}/clientes/${cid}/condutores`);
      px.innerHTML = `${dsFormSecao('Condutores do cliente')}${table(['Nome', 'CNH', 'Validade', 'Situação', ''], list.map((d) => `<tr><td>${e(d.name)} ${d.is_main ? dsBadge('Principal', 'ok') : ''}</td><td>${e(d.cnh_number || '—')} ${e(d.cnh_category || '')}</td><td>${d8(d.cnh_expires)}</td><td>${d.active ? 'Ativo' : 'Inativo'}</td><td>${!d.is_main && d.active && can('crm.editar') ? `<button type="button" class="btn small" data-main="${d.id}">Marcar como principal</button>` : ''}</td></tr>`), 'Este cliente não tem condutores cadastrados.')}`;
      px.querySelectorAll('[data-main]').forEach((b) => (b.onclick = async () => { try { await api(`${API}/clientes/${cid}/condutores/${b.dataset.main}/principal`, { method: 'POST' }); dsToast('Condutor principal marcado'); condutores(cid); } catch (x) { err(x); } }));
      px.scrollIntoView({ block: 'nearest' });
    };
    const fornecedor = async (sid) => {
      const s = await api(`${API}/fornecedores/${sid}`);
      px.innerHTML = `<form class="ds-form" id="lv186FE">${dsFormSecao(`Fornecedor: ${e(s.name)}`, `${e(s.person_type_label)} · ${e(s.doc)}${s.customer_id ? ' · já é cliente no CRM' : ''}`)}
        ${campo('Nome ou razão social', inp('name', { v: s.name }), { obrigatorio: true })}${campo('Nome fantasia', inp('trade_name', { v: s.trade_name }))}${campo('Contato', inp('contact_name', { v: s.contact_name }))}${campo('Telefone', inp('phone', { v: s.phone }))}${campo('E-mail', inp('email', { v: s.email }))}
        ${campo('Inscrição estadual', inp('state_registration', { v: s.state_registration }))}${campo('Inscrição municipal', inp('municipal_registration', { v: s.municipal_registration }))}${campo('Regime tributário', inp('tax_regime', { v: s.tax_regime }))}
        ${campo('Observação fiscal', `<textarea name="fiscal_notes" rows="2">${e(s.fiscal_notes)}</textarea>`, { cheio: true })}
        <div class="ds-form-actions"><button class="btn primary">Salvar</button>${can('crm.editar') ? '<button type="button" class="btn" data-gc>Gerar cliente</button>' : ''}</div></form>`;
      const fe = px.querySelector('#lv186FE');
      fe.onsubmit = async (ev) => { ev.preventDefault(); try { await api(`${API}/fornecedores/${sid}`, { method: 'PUT', body: read(fe) }); dsToast('Fornecedor salvo'); } catch (x) { err(x); } };
      const gc = px.querySelector('[data-gc]');
      if (gc) gc.onclick = async () => { if (!await dsConfirm({ titulo: 'Gerar cliente', texto: `Criar (ou ligar) o cliente do CRM com os dados de ${s.name}?` })) return; try { const g = await api(`${API}/fornecedores/${sid}/gerar-cliente`, { method: 'POST' }); dsToast(g.created ? 'Cliente criado no CRM' : 'Já existia um cliente com este documento: foi ligado ao fornecedor'); fornecedor(sid); } catch (x) { err(x); } };
      px.scrollIntoView({ block: 'nearest' });
    };
    el.querySelectorAll('[data-cond]').forEach((b) => (b.onclick = () => condutores(b.dataset.cond).catch(err)));
    el.querySelectorAll('[data-forn]').forEach((b) => (b.onclick = () => fornecedor(b.dataset.forn).catch(err)));
    const fn = el.querySelector('#lv186FN');
    if (fn) fn.onsubmit = async (ev) => { ev.preventDefault(); try { await api(`${API}/fornecedores`, { method: 'POST', body: read(fn) }); dsToast('Fornecedor cadastrado'); tabPes({ kind: 'fornecedores' }); } catch (x) { err(x); } };
  }

  // ------------------------------------------------------------------ multas
  async function tabMul(q = '') {
    const el = body();
    if (!can('frota.ver')) return sem(el, 'Esta aba precisa de "Ver a frota".');
    const [rInf, multas, venc] = await Promise.all([api(`${API}/infracoes?com_total=1`), api(`/api/frota/multas?q=${encodeURIComponent(q)}`).catch(() => ({ list: [] })), api(`${API}/multas-a-vencer`)]);
    const inf = rInf.list; // 222 (P-221a): a resposta leva total/limite/cortada
    const fines = (multas.list || multas.fines || []).slice(0, 100);
    const edita = can('frota.editar');
    const cartao = `${dsFormSecao('Pagamentos nos próximos 5 dias', 'Multas ainda não pagas ao órgão, com vencimento até ' + d8(venc.to) + ' (as vencidas também aparecem).')}
      ${venc.list.length ? `<p class="ds-hint">${venc.list.length} multa(s) · total ${dsMoney(venc.total_cents)}${venc.overdue ? ` · ${venc.overdue} vencida(s)` : ''}</p>` : ''}
      ${table(['Placa', 'AIT', 'Órgão', 'Vencimento', 'Valor'], venc.list.map((m) => `<tr><td>${e(m.plate)}</td><td>${e(m.ait || '—')}</td><td>${e(m.organ || '—')}</td><td>${d8(m.payment_due)} ${m.overdue ? dsBadge('vencida', 'danger') : ''}</td><td>${m.amount_cents == null ? '—' : dsMoney(m.amount_cents)}</td></tr>`), 'Nenhuma multa a pagar nos próximos 5 dias.')}`;
    el.innerHTML = `${cartao}${dsFormSecao('Recurso e órgão autuador de uma multa', 'Escolha a multa para registrar o recurso (datas, protocolo e resultado) e ligar o órgão ao cadastro de fornecedores.')}
      <form class="ds-toolbar" id="lv186MQ"><label>Placa, AIT ou cliente <input name="q" value="${e(q)}"></label><button class="btn">Buscar</button></form>
      ${table(['Placa', 'AIT', 'Data', 'Órgão', 'Situação', ''], fines.map((m) => `<tr><td>${e(m.plate)}</td><td>${e(m.ait || '—')}</td><td>${d8(m.infraction_date)}</td><td>${e(m.organ || '—')}</td><td>${e(m.status_label || m.status)}</td><td><button type="button" class="btn small ghost" data-fine="${m.id}">Recurso e órgão</button></td></tr>`), 'Nenhuma multa encontrada.')}<div id="lv186MX"></div>
      ${dsFormSecao('Tabela de infrações', 'Código, descrição, pontos e valor de referência digitados pela empresa. A multa acha a infração pelo código.')}
      ${window.avisoTetoHtml?.(rInf, 'infrações', 'As ativas vêm primeiro, pelo código.') || ''}
      ${table(['Código', 'Descrição', 'Gravidade', 'Pontos', 'Valor', 'Ativa', ''], inf.map((i) => `<tr><td>${e(i.code)}</td><td>${e(i.description)}</td><td>${e(S.meta.severities[i.severity] || '—')}</td><td>${i.points ?? '—'}</td><td>${i.amount_cents == null ? '—' : dsMoney(i.amount_cents)}</td><td>${i.active ? 'Sim' : 'Não'}</td><td>${edita ? `<button type="button" class="btn small ghost" data-inf="${i.id}">Editar</button>` : ''}</td></tr>`), 'Nenhuma infração cadastrada.')}
      ${edita ? `<form class="ds-form" id="lv186IF">${dsFormSecao('Incluir infração')}<input type="hidden" name="__id">${campo('Código', inp('code'), { obrigatorio: true })}${campo('Descrição', inp('description'), { obrigatorio: true, cheio: true })}
        ${campo('Gravidade', `<select name="severity">${opts(S.meta.severities, '', '—')}</select>`)}${campo('Pontos', inp('points', { mode: 'numeric' }))}${campo('Valor (R$)', inp('amount', { mode: 'decimal', ph: '0,00' }))}${campo('Ativa', '<input type="checkbox" name="active" value="1" checked>')}
        <div class="ds-form-actions"><button class="btn primary">Salvar</button></div></form>` : ''}`;
    el.querySelector('#lv186MQ').onsubmit = (ev) => { ev.preventDefault(); tabMul(ev.target.q.value).catch(err); };
    const mx = el.querySelector('#lv186MX');
    const abrir = async (id) => {
      const x = await api(`${API}/multas/${id}`);
      mx.innerHTML = `${dsFormSecao(`Multa ${e(x.plate)}${x.ait ? ` · AIT ${e(x.ait)}` : ''}`, `Órgão: ${e(x.organ || 'não informado')}${x.organ_supplier ? ` · fornecedor ligado: ${e(x.organ_supplier.name)}` : ' · sem fornecedor ligado'}${x.infraction ? ` · infração ${e(x.infraction.code)}: ${e(x.infraction.description)} (${x.infraction.points ?? '—'} pontos)` : ''}`)}
        ${edita ? '<div class="ds-toolbar"><button type="button" class="btn small" data-org>Ligar órgão a um fornecedor</button></div>' : ''}
        ${table(['Instância', 'Entrada', 'Limite', 'Protocolo', 'Resultado', 'Decisão', ''], x.appeals.map((a) => `<tr><td>${e(a.instance_label)}</td><td>${d8(a.filed_on)}</td><td>${d8(a.deadline_on)} ${a.late ? dsBadge('prazo vencido', 'danger') : ''}</td><td>${e(a.protocol || '—')}</td><td>${dsBadge(a.result_label, a.result === 'deferido' ? 'ok' : a.result === 'indeferido' ? 'danger' : 'warn')}</td><td>${d8(a.decided_on)}</td><td>${edita && a.result === 'em_julgamento' ? `<button type="button" class="btn small ghost" data-res="${a.id}">Informar resultado</button>` : ''}</td></tr>`), 'Nenhum recurso registrado.')}
        ${edita ? `<form class="ds-form" id="lv186AF">${dsFormSecao('Registrar recurso')}${campo('Instância', `<select name="instance" required>${opts(x.instances)}</select>`, { obrigatorio: true })}${campo('Data de entrada', inp('filed_on', { type: 'date' }), { obrigatorio: true })}${campo('Data limite', inp('deadline_on', { type: 'date' }))}${campo('Protocolo', inp('protocol'))}
          ${campo('Observação', '<textarea name="notes" rows="2"></textarea>', { cheio: true })}<div class="ds-form-actions"><button class="btn primary">Registrar recurso</button></div></form>` : ''}`;
      const af = mx.querySelector('#lv186AF');
      if (af) af.onsubmit = async (ev) => { ev.preventDefault(); try { await api(`${API}/multas/${id}/recursos`, { method: 'POST', body: read(af) }); dsToast('Recurso registrado'); abrir(id); } catch (z) { err(z); } };
      mx.querySelectorAll('[data-res]').forEach((b) => (b.onclick = async () => {
        const res = await dsEscolher({ titulo: 'Resultado do recurso', opcoes: [{ valor: 'deferido', rotulo: 'Deferido', dica: 'A multa foi cancelada pelo órgão' }, { valor: 'indeferido', rotulo: 'Indeferido', dica: 'A multa foi mantida' }] });
        if (!res) return;
        try { await api(`${API}/multas/${id}/recursos/${b.dataset.res}`, { method: 'PUT', body: { result: res } }); dsToast('Resultado registrado. A situação da multa não muda sozinha: confira na Frota › Multas.'); abrir(id); } catch (z) { err(z); }
      }));
      const org = mx.querySelector('[data-org]');
      if (org) org.onclick = async () => {
        try {
          const r = await api(`${API}/pessoas?kind=fornecedores`);
          const v = await dsEscolher({ titulo: 'Órgão autuador', texto: 'Escolha o fornecedor que representa o órgão.', opcoes: [{ valor: '', rotulo: 'Nenhum (desligar)' }, ...r.list.slice(0, 200).map((s) => ({ valor: String(s.id), rotulo: s.name, dica: s.documento }))], valor: String(x.organ_supplier?.id || '') });
          if (v == null) return;
          await api(`${API}/multas/${id}/orgao`, { method: 'PUT', body: { supplier_id: v || null } }); dsToast('Órgão atualizado'); abrir(id);
        } catch (z) { err(z); }
      };
      mx.scrollIntoView({ block: 'nearest' });
    };
    el.querySelectorAll('[data-fine]').forEach((b) => (b.onclick = () => abrir(b.dataset.fine).catch(err)));
    const f = el.querySelector('#lv186IF');
    if (f) {
      el.querySelectorAll('[data-inf]').forEach((b) => (b.onclick = () => { const i = inf.find((z) => String(z.id) === b.dataset.inf); f.__id.value = i.id; f.code.value = i.code; f.description.value = i.description; f.severity.value = i.severity || ''; f.points.value = i.points ?? ''; f.amount.value = i.amount_cents == null ? '' : (i.amount_cents / 100).toFixed(2).replace('.', ','); f.active.checked = !!i.active; f.querySelector('.ds-section-title').textContent = `Editar infração ${i.code}`; f.scrollIntoView({ block: 'nearest' }); }));
      f.onsubmit = async (ev) => { ev.preventDefault(); const b = read(f); const id = b.__id; delete b.__id; try { await api(`${API}/infracoes${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: b }); dsToast('Infração salva'); tabMul(q); } catch (z) { err(z); } };
    }
  }

  // ------------------------------------------------------------------ frota
  async function tabFro() {
    const el = body();
    if (!can('frota.ver')) return sem(el, 'Esta aba precisa de "Ver a frota".');
    const cars = await api(`${API}/frota/carros`);
    const edita = can('frota.editar');
    el.innerHTML = `${dsFormSecao('Km em lote e restrições', 'Digite o km novo só dos carros que quer atualizar (apenas carros disponíveis; o km nunca desce). Para restringir, marque os carros.')}
      <form id="lv186KF">${table(['', 'Placa', 'Carro', 'Situação', 'Restrição', 'Km atual', 'Km novo', ''], cars.map((v) => `<tr><td><input type="checkbox" data-sel="${v.id}" aria-label="Selecionar ${e(v.plate)}"></td><td>${e(v.plate)}</td><td>${e([v.brand, v.model].filter(Boolean).join(' '))}</td><td>${e(v.status_label || v.status)}</td><td>${v.restriction_label ? `${dsBadge(v.restriction_label, 'warn')} <small>${e(v.restriction_reason || '')}</small>` : '—'}</td><td>${v.km == null ? '—' : dsNum(v.km)}</td>
        <td>${edita && v.status === 'disponivel' ? `<input data-km="${v.id}" inputmode="numeric" size="8" aria-label="Km novo de ${e(v.plate)}">` : ''}</td><td><button type="button" class="btn small ghost" data-hist="${v.id}">Histórico</button></td></tr>`), 'Nenhum carro.')}
      ${edita ? `<div class="ds-toolbar"><label>Observação do km <input name="note" placeholder="ex.: conferência do pátio"></label><button class="btn primary">Atualizar km</button>
        <label>Restrição <select name="restriction">${opts(S.meta.restrictions, '', 'Remover a restrição')}</select></label><label>Motivo <input name="reason"></label><button type="button" class="btn" data-restr>Aplicar aos marcados</button></div>` : ''}</form><div id="lv186KX"></div>`;
    const f = el.querySelector('#lv186KF');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const items = [...f.querySelectorAll('[data-km]')].filter((i) => i.value.trim()).map((i) => ({ vehicle_id: Number(i.dataset.km), km: i.value.trim().replace(/\./g, '') }));
      if (!items.length) return dsToast('Digite o km novo de pelo menos um carro.', 'warn');
      if (!await dsConfirm({ titulo: 'Atualizar km', texto: `Atualizar o km de ${items.length} carro(s)?` })) return;
      try { const r = await api(`${API}/frota/km-lote`, { method: 'POST', body: { items, note: f.note.value } }); dsToast(`${r.updated} carro(s) atualizado(s)`); tabFro(); } catch (x) { err(x); }
    };
    const rb = f.querySelector('[data-restr]');
    if (rb) rb.onclick = async () => {
      const ids = [...f.querySelectorAll('[data-sel]:checked')].map((i) => Number(i.dataset.sel));
      if (!ids.length) return dsToast('Marque pelo menos um carro.', 'warn');
      try { const r = await api(`${API}/frota/restricao-lote`, { method: 'POST', body: { vehicle_ids: ids, restriction: f.restriction.value, reason: f.reason.value } }); dsToast(r.restriction ? `Restrição aplicada em ${r.updated} carro(s)` : `Restrição removida de ${r.updated} carro(s)`); tabFro(); } catch (x) { err(x); }
    };
    el.querySelectorAll('[data-hist]').forEach((b) => (b.onclick = async () => {
      try {
        const h = await api(`${API}/frota/carros/${b.dataset.hist}/km`);
        const kx = el.querySelector('#lv186KX');
        kx.innerHTML = `${dsFormSecao(`Histórico de km — ${e(h.vehicle.plate)} ${e(h.vehicle.name)}`, `Km atual: ${h.vehicle.km == null ? '—' : dsNum(h.vehicle.km)}`)}${table(['Data', 'Hora', 'Operação', 'Km anterior', 'Km novo', 'Observação', 'Por'], h.list.map((x) => `<tr><td>${d8(x.date)}</td><td>${e(x.time)}</td><td>${e(x.operation)}</td><td>${x.km_before == null ? '—' : dsNum(x.km_before)}</td><td>${dsNum(x.km_after)}</td><td>${e(x.note || '')}</td><td>${e(x.by_name || '')}</td></tr>`), 'Sem registros de km para este carro.')}`;
        kx.scrollIntoView({ block: 'nearest' });
      } catch (x) { err(x); }
    }));
  }

  // ------------------------------------------------------------------ compras
  async function tabCom(f = {}) {
    const el = body();
    const verJur = can('juridico.ver'); const verFin = can('financeiro.ver');
    if (!verJur && !verFin) return sem(el, 'Esta aba precisa de "Ver o Jurídico" (contratos) ou "Ver o financeiro" (pagamentos).');
    const [rCt, pag] = await Promise.all([verJur ? api(`${API}/contratos-fornecedor?com_total=1`) : { list: [] }, verFin ? api(`${API}/pagamentos-abertos?${qs(f)}`) : null]);
    const contratos = rCt.list; // 222 (P-221a)
    el.innerHTML = `${verFin ? `${dsFormSecao('Pagamentos abertos por fornecedor', 'Contas a pagar em aberto, somadas por fornecedor.')}
      <form class="ds-toolbar" id="lv186PG"><label>Fornecedor <input name="q" value="${e(f.q)}"></label><label>Vencimento de <input type="date" name="from" value="${e(f.from)}"></label><label>até <input type="date" name="to" value="${e(f.to)}"></label><button class="btn">Filtrar</button> ${baixar('pagamentos-abertos', qs(f))}</form>
      <p class="ds-hint">Total em aberto: <b>${dsMoney(pag.total_cents)}</b> em ${pag.list.length} conta(s).</p>
      ${table(['Fornecedor', 'CPF/CNPJ', 'Contas', 'Em aberto', 'Vencido'], pag.suppliers.map((s) => `<tr><td>${e(s.fornecedor)}</td><td>${e(s.documento)}</td><td>${s.entries}</td><td>${dsMoney(s.open_cents)}</td><td>${s.overdue_cents ? dsBadge(dsMoney(s.overdue_cents), 'danger') : '—'}</td></tr>`), 'Nenhuma conta a pagar em aberto.')}` : ''}
      ${verJur ? `${dsFormSecao('Itens do contrato com fornecedor', 'Material ou serviço, quantidade e valor unitário combinados no contrato (cadastrado em Jurídico › Contratos).')}
      ${window.avisoTetoHtml?.(rCt, 'contratos', 'Aparecem os cadastrados mais recentemente. Os demais estão em Jurídico › Contratos, que tem procura.') || ''}
      ${table(['Nº', 'Contraparte', 'Objeto', 'Situação', 'Itens', ''], contratos.map((c) => `<tr><td>${e(c.number)}</td><td>${e(c.counterparty)}</td><td>${e(c.object)}</td><td>${e(c.status)}</td><td>${c.items}</td><td><button type="button" class="btn small ghost" data-ct="${c.id}">Itens</button></td></tr>`), 'Nenhum contrato com terceiros cadastrado no Jurídico.')}<div id="lv186CX"></div>` : ''}`;
    const pg = el.querySelector('#lv186PG');
    if (pg) pg.onsubmit = (ev) => { ev.preventDefault(); tabCom(read(pg)).catch(err); };
    const cx = el.querySelector('#lv186CX');
    const itens = async (id) => {
      const r = await api(`${API}/contratos-fornecedor/${id}/itens`);
      const edita = can('juridico.gerenciar');
      cx.innerHTML = `${dsFormSecao(`Contrato ${e(r.contract.number)} — ${e(r.contract.counterparty)}`, `Total dos itens ativos: ${dsMoney(r.total_cents)}`)}
        ${table(['Tipo', 'Descrição', 'Unidade', 'Quantidade', 'Valor unitário', 'Total', ''], r.list.map((i) => `<tr${i.active ? '' : ' class="ds-muted"'}><td>${e(i.kind_label)}</td><td>${e(i.description)}${i.active ? '' : ' (inativo)'}</td><td>${e(i.unit || '—')}</td><td>${dsNum(i.qty_milli / 1000)}</td><td>${dsMoney(i.unit_cents)}</td><td>${dsMoney(i.total_cents)}</td><td>${edita ? `<button type="button" class="btn small ghost" data-it="${i.id}" data-act="${i.active ? 0 : 1}">${i.active ? 'Inativar' : 'Reativar'}</button>` : ''}</td></tr>`), 'Este contrato ainda não tem itens.')}
        ${edita ? `<form class="ds-form" id="lv186CI">${dsFormSecao('Incluir item')}${campo('Tipo', `<select name="kind">${opts(r.kinds, 'material', '').replace('<option value=""></option>', '')}</select>`)}${campo('Descrição', inp('description'), { obrigatorio: true })}${campo('Unidade', inp('unit', { ph: 'un, L, h' }))}${campo('Quantidade', inp('qty', { mode: 'decimal', v: '1' }))}${campo('Valor unitário (R$)', inp('unit_value', { mode: 'decimal', ph: '0,00' }))}
          <div class="ds-form-actions"><button class="btn primary">Incluir</button></div></form>` : ''}`;
      const ci = cx.querySelector('#lv186CI');
      if (ci) ci.onsubmit = async (ev) => { ev.preventDefault(); try { await api(`${API}/contratos-fornecedor/${id}/itens`, { method: 'POST', body: read(ci) }); dsToast('Item incluído'); itens(id); } catch (x) { err(x); } };
      cx.querySelectorAll('[data-it]').forEach((b) => (b.onclick = async () => { try { await api(`${API}/contratos-fornecedor/${id}/itens/${b.dataset.it}`, { method: 'PUT', body: { active: Number(b.dataset.act) } }); itens(id); } catch (x) { err(x); } }));
      cx.scrollIntoView({ block: 'nearest' });
    };
    el.querySelectorAll('[data-ct]').forEach((b) => (b.onclick = () => itens(b.dataset.ct).catch(err)));
  }

  // ------------------------------------------------------------------ impressos
  async function tabImp(f = {}) {
    const el = body();
    const verR = can('reservas.ver'); const verM = can('manutencao.ver'); const verNf = can('compras.nf_entrada') || can('compras.gerenciar') || can('financeiro.ver'); const verF = can('frota.ver');
    if (!verR && !verM && !verNf && !verF) return sem(el, 'Esta aba precisa de acesso a reservas, manutenção, notas de entrada ou frota.');
    const pdf = (url, rot = '⬇️ PDF') => `<a class="btn small ghost" href="${API}/impressos/${url}" download>${rot}</a>`;
    const [fech, os] = await Promise.all([verR ? api('/api/rent/fechamentos').catch(() => ({ list: [] })) : { list: [] }, verM ? api(`/api/manutencao/os?${qs({ status: f.status || 'abertas', q: f.q })}`).catch(() => ({ list: [] })) : { list: [] }]);
    const ordens = (Array.isArray(os) ? os : os.list || os.orders || []).slice(0, 100);
    el.innerHTML = `${verR ? `${dsFormSecao('Fechamento da locação', 'Resumo do encerramento (cobranças, créditos e saldo) para imprimir e entregar ao cliente, ou enviar por e-mail. Não é nota fiscal nem recibo.')}
      ${table(['Reserva', 'Cliente', 'Fechado em', 'Situação', 'Saldo', ''], (fech.list || []).slice(0, 100).map((c) => `<tr><td>${e(c.reservation_code)}</td><td>${e(c.customer_name)}</td><td>${c.closed_at ? dsDate(c.closed_at) : '—'}</td><td>${c.status === 'fechado' ? 'Fechado' : 'Cancelado'}</td><td>${dsMoney(c.net_cents)}</td><td>${pdf(`fechamento/${c.id}.pdf`, '🖨️ Imprimir')} <button type="button" class="btn small ghost" data-email203="fechamento:${c.id}">✉️ Enviar por e-mail</button></td></tr>`), 'Nenhum fechamento ainda.')}` : ''}
      ${verM ? `${dsFormSecao('Ordens de serviço', 'Imprima a OS para levar à oficina, envie por e-mail para a oficina, ou baixe a lista filtrada.')}
      <form class="ds-toolbar" id="lv186OS"><label>Situação <select name="status">${opts({ abertas: 'Abertas', atrasadas: 'Atrasadas', concluida: 'Concluídas', cancelada: 'Canceladas' }, f.status || 'abertas', 'Todas')}</select></label><label>Placa, nº ou fornecedor <input name="q" value="${e(f.q)}"></label><button class="btn">Filtrar</button>
        <a class="btn small ghost" href="${API}/impressos/os.csv?${qs({ status: f.status || 'abertas', q: f.q })}" download>⬇️ CSV (Excel)</a> ${pdf(`os.pdf?${qs({ status: f.status || 'abertas', q: f.q })}`)}</form>
      ${table(['OS', 'Placa', 'Tipo', 'Situação', 'Fornecedor', ''], ordens.map((o) => `<tr><td>${e(o.code)}</td><td>${e(o.plate)}</td><td>${e(o.kind_label)}</td><td>${e(o.status_label)}</td><td>${e(o.supplier_name || '—')}</td><td>${pdf(`os/${o.id}.pdf`, '🖨️ Imprimir')} <button type="button" class="btn small ghost" data-email203="os:${o.id}">✉️ Enviar por e-mail</button></td></tr>`), 'Nenhuma OS com esses filtros.')}` : ''}
      ${verF ? `${dsFormSecao('Manutenção preventiva', 'Relatório do que vence nos próximos dias e a lista dos planos, em PDF.')}
      <div class="ds-toolbar">${pdf('preventiva.pdf?days=30', '⬇️ Próximos 30 dias')} ${pdf('preventiva.pdf?days=60', '⬇️ Próximos 60 dias')} ${pdf('preventiva.pdf?days=60&level=vencido', '⬇️ Só vencidos')} ${pdf('planos-preventiva.pdf', '⬇️ Planos de manutenção')}</div>` : ''}
      ${verNf ? `${dsFormSecao('Notas fiscais de entrada', 'Lista das notas lançadas, em CSV ou PDF. Não é o "Excel Contábil": esse layout depende do contador.')}
      <form class="ds-toolbar" id="lv186NF"><label>Entrada de <input type="date" name="from"></label><label>até <input type="date" name="to"></label><label>Fornecedor ou número <input name="q"></label>
        <button class="btn" data-fmt="csv">⬇️ CSV (Excel)</button><button class="btn" data-fmt="pdf">⬇️ PDF</button></form>` : ''}`;
    const fo = el.querySelector('#lv186OS');
    if (fo) fo.onsubmit = (ev) => { ev.preventDefault(); tabImp(read(fo)).catch(err); };
    const nf = el.querySelector('#lv186NF');
    if (nf) nf.onsubmit = (ev) => { ev.preventDefault(); const fmt = ev.submitter?.dataset.fmt || 'csv'; const a = document.createElement('a'); a.href = `${API}/impressos/nf-entrada.${fmt}?${qs(read(nf))}`; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); };
  }

  // ------------------------------------------------------------------ tabelas
  async function tabTab(kind = 'origem_reserva') {
    const el = body();
    if (!can('reservas.ver')) return sem(el, 'Esta aba precisa de "Ver pedidos de reserva".');
    const rows = await api(`${API}/tabelas/${kind}`);
    const edita = can('locacoes.gerenciar');
    el.innerHTML = `<div class="ds-toolbar"><label>Tabela <select id="lv186TS">${opts(S.meta.lookup_kinds, kind, '').replace('<option value=""></option>', '')}</select></label></div>
      ${edita ? '' : '<p class="ds-hint">Só quem tem "Gerenciar locações" altera estas tabelas.</p>'}
      ${table(['Nome', 'Ativo', ''], rows.map((r) => `<tr><td>${e(r.name)}</td><td>${r.active ? 'Sim' : 'Não'}</td><td>${edita ? `<button type="button" class="btn small ghost" data-tg="${r.id}">${r.active ? 'Desativar' : 'Reativar'}</button>` : ''}</td></tr>`), 'Tabela vazia.')}
      ${edita ? `<form class="ds-toolbar" id="lv186TF"><label>Novo item <input name="name" required maxlength="80"></label><button class="btn primary">Incluir</button></form>` : ''}`;
    el.querySelector('#lv186TS').onchange = (ev) => tabTab(ev.target.value).catch(err);
    const tf = el.querySelector('#lv186TF');
    if (tf) tf.onsubmit = async (ev) => { ev.preventDefault(); try { await api(`${API}/tabelas/${kind}`, { method: 'POST', body: { name: tf.name.value } }); dsToast('Incluído'); tabTab(kind); } catch (x) { err(x); } };
    el.querySelectorAll('[data-tg]').forEach((b) => (b.onclick = async () => { const r = rows.find((z) => String(z.id) === b.dataset.tg); try { await api(`${API}/tabelas/${kind}/${r.id}`, { method: 'PUT', body: { name: r.name, active: r.active ? 0 : 1 } }); tabTab(kind); } catch (x) { err(x); } }));
  }

  // ------------------------------------------------------------------ dentro do pedido de reserva (Comercial)
  function ligarPedido() {
    const orig = window.resvDocs175;
    if (typeof orig !== 'function' || orig.lv186) return;
    const novo = async (d, reload) => {
      await orig(d, reload);
      const box = document.getElementById('cdDocs175');
      if (!box || box.querySelector('[data-lv186]')) return;
      let x;
      try { x = await api(`${API}/reservas/${d.id}`); } catch { return; }
      if (!document.getElementById('cdDocs175') || box.querySelector('[data-lv186]')) return;
      const desenhar = (r) => {
        box.querySelector('[data-lv186]')?.remove();
        box.insertAdjacentHTML('afterbegin', `<div data-lv186>${r.holidays.map((h) => `<div class="ds-alert warn" role="alert">🎉 ${e(h.text)}</div>`).join('')}
          <p class="ds-hint">Origem: <b>${e(r.origin_name || 'não informada')}</b> · Voucher: <b>${e(r.voucher || '—')}</b> ${r.can_edit ? '<button type="button" class="btn small ghost" data-lv186ed>Alterar</button>' : ''}</p></div>`);
        const b = box.querySelector('[data-lv186ed]'); if (b) b.onclick = () => editarReserva(d.id, desenhar).catch(err);
      };
      desenhar(x);
    };
    novo.lv186 = true; if (orig.f176) novo.f176 = true;
    window.resvDocs175 = novo;
  }

  async function refresh() {
    try {
      if (!state.me) return;
      const m = await api(`${API}/meta`);
      btn.classList.toggle('hidden', !['reservas.ver', 'crm.ver', 'fornecedores.aprovar', 'frota.ver', 'juridico.ver', 'financeiro.ver', 'manutencao.ver', 'compras.nf_entrada'].some((p) => m.can[p]) && !(window.lv187Visivel && window.lv187Visivel()));
      ligarPedido();
    } catch { btn.classList.add('hidden'); }
  }
  btn.onclick = () => open();
  setTimeout(refresh, 4800); // 211 (P-206c): era 7800 ms — espera só para escalonar as consultas da abertura; encurtada
  window.openLocavia186 = open;
})();
