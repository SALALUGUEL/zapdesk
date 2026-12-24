// Frente 174 — telas que fecham as lacunas internas da migração do LOCAVIA (lado da equipe).
// • 🦁 Comercial › 🗓️ Locações: abas 🗂️ Mapa de reservas, 📋 Kanban de reservas e 📄 Lista e exportação (CSV/PDF),
//   com filtros empresa (CNPJ), grupo, modelo e veículo (API /api/reservas-174, src/reservas-174.js).
// • Detalhe do pedido de reserva: cartão "🚗 Tipo da reserva e veículo" (por grupo, por modelo ou por veículo; pesquisar
//   e separar o carro, com os conflitos do período). Fica fora da proposta travada.
// • 🧾 Faturamento: "🔁 Substituir fatura" e "🏢 Alterar empresa" na fatura emitida (não paga) e "🏢 Alterar empresa"
//   no rascunho — sempre com motivo; só quem tem faturamento.substituir (src/faturamento-174.js).
// • CRM › Clientes: "💼 Carteira de vendedores" (transferir com motivo) e "🪪 Anexos dos condutores" (cifrados).
// Usa os utilitários globais de app.js e ds.js ($, api, esc, money, dsToast, dsConfirm, dsPrompt, dsEscolher, dsEmpty, dsError).
(() => {
  const E = (s) => esc(s ?? '');
  const fail = (err) => dsToast(err.message || String(err), 'danger');
  const todayIso = () => new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);
  const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const brDay = (iso) => String(iso || '').split('-').reverse().join('/');
  const brDT = (ts) => { if (!ts) return '—'; const s = new Date((ts - 4 * 3600) * 1000).toISOString(); return `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}`; };
  const opt = (list, cur, label, vazio = 'Todos') => `<option value="">${vazio}</option>${list.map((x) => `<option value="${x.id}"${String(x.id) === String(cur ?? '') ? ' selected' : ''}>${E(label(x))}</option>`).join('')}`;
  const qs = (o) => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const openResv = (id) => { if (typeof comPane === 'function') comPane('comDetail'); if (typeof openComDetail === 'function') openComDetail(Number(id)); };
  if (typeof ACTION_LABEL === 'object') Object.assign(ACTION_LABEL, { veiculo_definido: '🚗 Veículo da reserva', tipo_reserva: '🚗 Tipo da reserva' });

  /** Diálogo simples com formulário (padrão .dlg/.ds-dlg). aoSalvar(FormData, form) → true fecha. */
  function dialogo({ titulo, corpo, salvar = 'Salvar', largo = false, aoSalvar, perigo = false }) {
    const d = document.createElement('dialog');
    d.className = `dlg ds-dlg f174-dlg${largo ? ' f174-largo' : ''}`;
    d.innerHTML = `<form novalidate><header class="dlg-head"><strong style="flex:1">${titulo}</strong><button type="button" class="icon" data-x aria-label="Fechar">✕</button></header>
      <div class="ds-dlg-body">${corpo}<div class="error" data-err role="alert"></div></div>
      <footer class="ds-dlg-foot"><button type="button" class="btn" data-x>Fechar</button>${aoSalvar ? `<button class="btn ${perigo ? 'danger solid' : 'primary'}">${E(salvar)}</button>` : ''}</footer></form>`;
    document.body.appendChild(d);
    const fim = () => { d.close(); d.remove(); };
    d.querySelectorAll('[data-x]').forEach((b) => { b.onclick = fim; });
    d.addEventListener('cancel', (e) => { e.preventDefault(); fim(); });
    const f = d.querySelector('form');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!aoSalvar) return fim();
      const btn = f.querySelector('footer .btn.primary, footer .btn.danger');
      try { const ok = await dsBusy(btn, aoSalvar(new FormData(f), f)); if (ok !== false) fim(); } catch (err) { f.querySelector('[data-err]').textContent = err.message; }
    });
    d.showModal();
    return { d, f, fim };
  }

  // =================================================================== RESERVAS
  const st = { meta: null, f: { entity_id: '', category_id: '', model_id: '', vehicle_id: '', regional: '' }, from: null, days: 14, to: null, filtro: 'entregas' };
  async function meta() { if (!st.meta) st.meta = await api('/api/reservas-174/meta'); return st.meta; }
  function filtrosHtml(extra = '') {
    const m = st.meta; const f = st.f;
    const models = m.models.filter((x) => !f.category_id || String(x.category_id) === String(f.category_id));
    return `<div class="ds-toolbar f174-filtros">${extra}
      ${window.regional183?.lista().length ? `<label class="ds-filter">Regional <select data-f="regional">${regional183.opcoes(f.regional)}</select></label>` : '' /* 183 */}
      <label class="ds-filter">Empresa <select data-f="entity_id">${opt(m.entities, f.entity_id, (e) => `${e.fantasia || e.razao} (${e.cnpj})`, 'Todas')}</select></label>
      <label class="ds-filter">Grupo <select data-f="category_id">${opt(m.categories, f.category_id, (c) => c.name)}</select></label>
      <label class="ds-filter">Modelo <select data-f="model_id">${opt(models, f.model_id, (x) => `${x.brand} ${x.model}${x.year ? ` ${x.year}` : ''}`)}</select></label>
      <label class="ds-filter">Veículo <select data-f="vehicle_id">${opt(m.vehicles, f.vehicle_id, (v) => `${v.plate} · ${v.brand || ''} ${v.model || ''}`)}</select></label></div>`;
  }
  function ligarFiltros(body, render) {
    body.querySelectorAll('[data-f]').forEach((s) => { s.onchange = () => { st.f[s.dataset.f] = s.value; if (s.dataset.f === 'category_id') st.f.model_id = ''; render(body); }; });
  }
  async function preparar(body) {
    try { await meta(); return true; } catch (err) { dsError(body, err, () => preparar(body)); return false; }
  }

  async function mapa(body) {
    if (!(await preparar(body)) || !body.isConnected) return; // 191 (P-185e): a pessoa já trocou de sub-aba enquanto carregava → não desenha na área que saiu da tela
    st.from = st.from || todayIso();
    body.innerHTML = `${filtrosHtml(`<label class="ds-filter">A partir de <input type="date" id="f174From" value="${st.from}"></label>
      <label class="ds-filter">Dias <select id="f174Days">${[7, 14, 21, 31].map((n) => `<option${n === st.days ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="ds-filter f174-check"><input type="checkbox" id="f174Ana"${st.ana ? ' checked' : ''}> pedidos em análise</label>`)}
      <div id="f174MapOut"></div>`;
    ligarFiltros(body, mapa);
    $('#f174From').onchange = (e) => { st.from = e.target.value || todayIso(); mapa(body); };
    $('#f174Days').onchange = (e) => { st.days = Number(e.target.value); mapa(body); };
    $('#f174Ana').onchange = (e) => { st.ana = e.target.checked; mapa(body); };
    const out = $('#f174MapOut'); dsLoading(out);
    let m;
    try { m = await api(`/api/reservas-174/mapa?${qs({ ...st.f, from: st.from, days: st.days, incluir_analise: st.ana ? '1' : '' })}`); } catch (err) { return dsError(out, err, () => mapa(body)); }
    if (!m.lanes.length) return dsEmpty(out, { icone: '🗂️', titulo: 'Nenhuma reserva no período', texto: 'Mude o período ou os filtros.' });
    const head = `<tr><th class="f174-lane">Carro / grupo</th>${m.dates.map((d) => `<th class="f174-day${d === todayIso() ? ' hoje' : ''}">${brDay(d).slice(0, 5)}</th>`).join('')}</tr>`;
    const rows = m.lanes.map((l) => l.items.map((x, i) => {
      const cls = x.em_analise ? 'analise' : ['cancelada', 'rejeitada', 'expirada'].includes(x.status) ? 'cancelada' : x.com_cliente ? 'uso' : 'reserva';
      const tip = `${x.code} · ${x.customer_name} · ${brDT(x.start_at)} → ${brDT(x.end_at)} · ${x.status_label}${x.unit_name ? ` · ${x.unit_name}` : ''}`;
      return `<tr>${i === 0 ? `<th class="f174-lane" rowspan="${l.items.length}" scope="row">${E(l.label)}</th>` : ''}
        ${x.col_start > 0 ? `<td colspan="${x.col_start}"></td>` : ''}<td colspan="${x.col_end - x.col_start + 1}"><button type="button" class="f174-bar ${cls}${x.conflito ? ' conflito' : ''}" data-resv="${x.id}" title="${E(tip)}">${x.starts_before ? '◀ ' : ''}${E(x.code)} · ${E(x.customer_name)}${x.conflito ? ' ⚠️' : ''}${x.ends_after ? ' ▶' : ''}</button></td>
        ${x.col_end < m.days - 1 ? `<td colspan="${m.days - 1 - x.col_end}"></td>` : ''}</tr>`;
    }).join('')).join('');
    out.innerHTML = `${m.lista_cortada ? window.avisoTetoHtml?.({ cortada: true, total: m.lista_total, list: { length: m.lista_limite } }, 'reservas do período', 'O mapa desenha as de retirada mais antiga. Diminua o período ou filtre por empresa, grupo, modelo ou carro para ver as demais.') || '' : ''}<p class="muted small-note">${m.total} reserva(s). Linha por carro (o separado na reserva ou o que saiu na Frota); sem carro, por grupo. Clique na barra para abrir o pedido. ⚠️ = duas reservas no mesmo carro ao mesmo tempo.</p>
      <div class="ds-table-wrap f174-mapa"><table class="ds-table">${head}${rows}</table></div>
      <p class="f174-legenda"><span class="f174-bar reserva">Reserva</span> <span class="f174-bar uso">Com o cliente</span> <span class="f174-bar analise">Em análise</span> <span class="f174-bar cancelada">Cancelada</span></p>`;
    out.onclick = (e) => { const b = e.target.closest('[data-resv]'); if (b) openResv(b.dataset.resv); };
  }

  async function kanban(body) {
    if (!(await preparar(body)) || !body.isConnected) return; // 191 (P-185e): a pessoa já trocou de sub-aba enquanto carregava → não desenha na área que saiu da tela
    st.from = st.from || todayIso(); st.to = st.to || addDays(st.from, 6);
    body.innerHTML = `${filtrosHtml(`<div class="ds-tabs f174-ktabs" role="tablist">${Object.entries({ entregas: '📦 Entregas', devolucoes: '↩️ Devoluções' }).map(([k, l]) => `<button type="button" class="ds-tab${st.filtro === k ? ' active' : ''}" role="tab" aria-selected="${st.filtro === k}" data-k="${k}">${l}</button>`).join('')}</div>
      <label class="ds-filter">De <input type="date" id="f174KFrom" value="${st.from}"></label><label class="ds-filter">Até <input type="date" id="f174KTo" value="${st.to}"></label>`)}
      <div id="f174KOut"></div>`;
    ligarFiltros(body, kanban);
    body.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { st.filtro = b.dataset.k; kanban(body); }; });
    $('#f174KFrom').onchange = (e) => { st.from = e.target.value || todayIso(); kanban(body); };
    $('#f174KTo').onchange = (e) => { st.to = e.target.value || st.from; kanban(body); };
    const out = $('#f174KOut'); dsLoading(out);
    let k;
    try { k = await api(`/api/reservas-174/kanban?${qs({ ...st.f, from: st.from, to: st.to, filtro: st.filtro })}`); } catch (err) { return dsError(out, err, () => kanban(body)); }
    const card = (x) => `<button type="button" class="ds-card f174-kcard${(st.filtro === 'entregas' ? x.atrasada_entrega : x.atrasada_devolucao) ? ' atrasada' : ''}" data-resv="${x.id}">
      <strong>${E(x.code)}</strong> ${(st.filtro === 'entregas' ? x.atrasada_entrega : x.atrasada_devolucao) ? dsBadge('atrasada', 'danger') : ''}<span>${E(x.customer_name)}</span>
      <small class="muted">${st.filtro === 'entregas' ? `Retirada ${brDT(x.start_at)}` : `Devolução ${brDT(x.end_at)}`}</small>
      <small>${E(x.plate || x.category_name || 'sem carro definido')}${x.unit_name ? ` · ${E(x.unit_name)}` : ''}</small></button>`;
    out.innerHTML = `${k.lista_cortada ? window.avisoTetoHtml?.({ cortada: true, total: k.lista_total, list: { length: k.lista_limite } }, 'reservas do período', 'O quadro mostra as de data mais antiga. Diminua o período ou use os filtros para ver as demais.') || '' : ''}<p class="muted small-note">${st.filtro === 'entregas' ? 'Pela data de retirada.' : 'Pela data de devolução prevista (carro com o cliente e atrasado aparece mesmo antes do período).'} O quadro só mostra: as ações continuam no pedido, na Frota (saída/devolução) e no 🧾 Fechamento.</p>
      <div class="f174-kanban">${k.columns.map((c) => `<section class="f174-kcol" aria-label="${E(c.label)}"><h4 class="ds-section-title">${E(c.label)} <span class="ds-badge muted">${c.items.length}</span></h4>
        ${c.items.map(card).join('') || '<p class="muted small-note">Nada aqui.</p>'}</section>`).join('')}</div>`;
    out.onclick = (e) => { const b = e.target.closest('[data-resv]'); if (b) openResv(b.dataset.resv); };
  }

  async function lista(body) {
    if (!(await preparar(body)) || !body.isConnected) return; // 191 (P-185e): a pessoa já trocou de sub-aba enquanto carregava → não desenha na área que saiu da tela
    st.from = st.from || todayIso(); st.to = st.to || addDays(st.from, 30);
    body.innerHTML = `${filtrosHtml(`<label class="ds-filter">De <input type="date" id="f174LFrom" value="${st.from}"></label><label class="ds-filter">Até <input type="date" id="f174LTo" value="${st.to}"></label>
      <label class="ds-filter">Situação <select id="f174LSt"><option value="">Todas</option>${Object.entries(st.meta.status).map(([k, v]) => `<option value="${k}"${st.status === k ? ' selected' : ''}>${E(v)}</option>`).join('')}</select></label>`)}
      <div class="ds-toolbar"><a class="btn" id="f174Csv" href="#">⬇️ Excel (CSV)</a><a class="btn" id="f174Pdf" href="#">⬇️ PDF</a></div><div id="f174LOut"></div>`;
    ligarFiltros(body, lista);
    $('#f174LFrom').onchange = (e) => { st.from = e.target.value || todayIso(); lista(body); };
    $('#f174LTo').onchange = (e) => { st.to = e.target.value || st.from; lista(body); };
    $('#f174LSt').onchange = (e) => { st.status = e.target.value; lista(body); };
    const q = qs({ ...st.f, from: st.from, to: st.to, status: st.status || '' });
    $('#f174Csv').href = `/api/reservas-174/lista.csv?${q}`; $('#f174Pdf').href = `/api/reservas-174/lista.pdf?${q}`;
    const out = $('#f174LOut'); dsLoading(out);
    let r;
    try { r = await api(`/api/reservas-174/lista?${q}`); } catch (err) { return dsError(out, err, () => lista(body)); }
    if (!r.list.length) return dsEmpty(out, { icone: '📄', titulo: 'Nenhuma reserva no período', texto: 'Mude o período ou os filtros.' });
    out.innerHTML = `${window.avisoTetoHtml?.(r, 'reservas', 'Aparecem as de retirada mais antiga do período. Diminua o período ou use os filtros; os botões Excel e PDF levam todas.') || ''}<div class="ds-table-wrap"><table class="ds-table"><tr><th>Código</th><th>Situação</th><th>Cliente</th><th>Retirada</th><th>Devolução</th><th>Grupo / modelo</th><th>Placa</th><th>Unidade / empresa</th><th class="ds-num">Total</th></tr>
      ${r.list.map((x) => `<tr><td><button type="button" class="link" data-resv="${x.id}">${E(x.code)}</button></td><td>${E(x.status_label)}</td><td>${E(x.customer_name)}</td><td>${brDT(x.start_at)}</td><td>${brDT(x.end_at)}</td>
        <td>${E(x.category_name || '')}${x.model_label ? `<br><small class="muted">${E(x.model_label)}</small>` : ''}</td><td>${E(x.plate || '—')}</td><td>${E(x.unit_name || '—')}${x.entity_label ? `<br><small class="muted">${E(x.entity_label)}</small>` : ''}</td><td class="ds-num">${money(x.total_cents)}</td></tr>`).join('')}</table></div>`;
    out.onclick = (e) => { const b = e.target.closest('[data-resv]'); if (b) openResv(b.dataset.resv); };
  }
  window.r174 = { mapa, kanban, lista };

  // cartão do pedido: tipo da reserva e veículo
  window.resvVeic174 = async (d, reload) => {
    const box = $('#cdVeic174'); if (!box) return;
    let info;
    try { info = await api(`/api/reservas-174/reservas/${d.id}/veiculo`); } catch { box.remove(); return; }
    const fechado = ['cancelada', 'rejeitada', 'expirada'].includes(d.status);
    const podeEditar = !fechado && (typeof com === 'undefined' || !com.perms || com.perms.has('reservas.criar'));
    box.innerHTML = `<b>🚗 Tipo da reserva e veículo</b> <small class="muted">fora da proposta: não muda a aprovação</small>
      <p>${E(info.kinds[info.kind] || info.kind)}${info.vehicle ? `<br>Carro separado: <b>${E(info.vehicle.plate)}</b> · ${E(`${info.vehicle.brand || ''} ${info.vehicle.model || ''}`.trim())}${info.set_by ? ` <small class="muted">(por ${E(info.set_by)})</small>` : ''}` : '<br><span class="muted">Nenhum carro separado (qualquer carro do grupo serve).</span>'}</p>
      ${podeEditar ? `<div class="ds-toolbar"><button type="button" class="btn small" data-v174="escolher">🔎 Escolher veículo</button><button type="button" class="btn small" data-v174="tipo">Tipo da reserva</button>${info.vehicle ? '<button type="button" class="btn small danger" data-v174="tirar">Tirar o carro</button>' : ''}</div>` : ''}`;
    box.onclick = async (e) => {
      const a = e.target.closest('[data-v174]')?.dataset.v174; if (!a) return;
      try {
        if (a === 'tipo') {
          const k = await dsEscolher({ titulo: 'Tipo da reserva', opcoes: Object.entries(info.kinds).map(([valor, rotulo]) => ({ valor, rotulo })), valor: info.kind });
          if (!k) return;
          if (k === 'veiculo' && !info.vehicle) return escolher('veiculo');
          const r = await api(`/api/reservas-174/reservas/${d.id}/veiculo`, { method: 'PUT', body: { kind: k } });
          (r.avisos || []).forEach((t) => dsToast(t, 'warn')); dsToast('Tipo da reserva salvo'); reload();
        }
        if (a === 'tirar' && await dsConfirm({ titulo: 'Tirar o carro da reserva?', texto: 'A reserva volta a ser "por grupo".', confirmar: 'Tirar' })) {
          await api(`/api/reservas-174/reservas/${d.id}/veiculo`, { method: 'PUT', body: { kind: 'grupo', vehicle_id: null } }); dsToast('Carro retirado da reserva'); reload();
        }
        if (a === 'escolher') escolher(info.kind === 'grupo' ? 'veiculo' : info.kind);
      } catch (err) { fail(err); }
    };
    async function escolher(kind) {
      const dl = dialogo({ titulo: `🔎 Veículo para ${E(d.code)}`, largo: true, corpo: `<div class="ds-toolbar"><label class="ds-filter">Modelo <input id="v174Mod" placeholder="ex.: Mobi"></label>
        <label class="ds-filter">Placa <input id="v174Placa" placeholder="ABC1D23" maxlength="8"></label><button type="button" class="btn" id="v174Buscar">Pesquisar</button></div>
        <p class="muted small-note">Carros do grupo do pedido, livres primeiro. Pela placa aparece também carro de outro grupo (para conferir), mas só o do grupo pode ser separado.</p><div id="v174Out"></div>` });
      const buscar = async () => {
        const out = dl.d.querySelector('#v174Out'); dsLoading(out, 3);
        try {
          const r = await api(`/api/reservas-174/veiculos-disponiveis?${qs({ reservation_id: d.id, model: dl.d.querySelector('#v174Mod').value, plate: dl.d.querySelector('#v174Placa').value })}`);
          out.innerHTML = r.list.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Carro</th><th>Grupo na Frota</th><th>Situação no período</th><th></th></tr>
            ${r.list.map((v) => `<tr><td><b>${E(v.plate)}</b> ${E(`${v.brand || ''} ${v.model || ''}`.trim())}${v.year ? ` ${v.year}` : ''}</td><td>${E(v.category || '—')}${v.categoria_confere === false ? ` ${dsBadge('outro grupo', 'warn')}` : ''}</td>
              <td>${v.conflicts.length ? v.conflicts.map((c) => `<small>${E(c.texto)}</small>`).join('<br>') : dsBadge('livre', 'ok')}</td>
              <td>${v.livre ? `<button type="button" class="btn small primary" data-sel="${v.id}">Separar</button>` : ''}</td></tr>`).join('')}</table></div>`
            : '<p class="muted">Nenhum carro encontrado.</p>';
        } catch (err) { dsError(out, err, buscar); }
      };
      dl.d.querySelector('#v174Buscar').onclick = buscar;
      dl.d.querySelector('#v174Out').onclick = async (e) => {
        const b = e.target.closest('[data-sel]'); if (!b) return;
        try {
          const r = await dsBusy(b, api(`/api/reservas-174/reservas/${d.id}/veiculo`, { method: 'PUT', body: { kind, vehicle_id: Number(b.dataset.sel) } }));
          (r.avisos || []).forEach((t) => dsToast(t, 'warn')); dsToast(`Carro ${r.vehicle?.plate || ''} separado`); dl.fim(); reload();
        } catch (err) { fail(err); }
      };
      buscar();
    }
  };

  // =================================================================== FATURAMENTO
  let ftMeta = null;
  const entidades = async () => { if (!ftMeta) ftMeta = await api('/api/faturamento/meta'); return ftMeta.entities || []; };
  window.ft174Detail = async (x, root) => {
    if (!root) return;
    let s;
    try { s = await api(`/api/faturamento/faturas/${x.id}/substituicoes`); } catch { return; }
    const linha = [];
    if (s.substitui) linha.push(`Emitida em substituição à fatura nº <b>${s.substitui.original_number}</b> (${E(s.substitui.kind === 'troca_empresa' ? 'troca da empresa' : 'substituição')}, ${E(s.substitui.user_name || '')}): ${E(s.substitui.reason)} <button type="button" class="link" data-f174-ir="${s.substitui.original_invoice_id}">ver original</button>`);
    if (s.substituida_por) linha.push(`Substituída pela fatura nº <b>${s.substituida_por.new_number}</b>${s.substituida_por.to_entity_id !== s.substituida_por.from_entity_id ? ` de ${E(s.substituida_por.to_razao || '')}` : ''}: ${E(s.substituida_por.reason)} <button type="button" class="link" data-f174-ir="${s.substituida_por.new_invoice_id}">ver nova</button>`);
    const pode = s.pode_substituir && x.status === 'emitida' && !s.substituida_por;
    if (!linha.length && !pode) return;
    root.insertAdjacentHTML('beforeend', `<div class="ds-card fin-card f174-card" id="f174Inv"><h4>🔁 Substituição e empresa emissora</h4>
      ${linha.map((l) => `<p>${l}</p>`).join('')}
      ${pode ? `<p class="muted small-note">Fatura emitida não muda: a substituição cancela esta (com o motivo; o número continua dela) e emite a nova vinculada. Trocar a empresa emite a nova no outro CNPJ, com o número da sequência dele.</p>
      <div class="ds-toolbar"><button type="button" class="btn" data-f174="subst">🔁 Substituir fatura</button><button type="button" class="btn" data-f174="empresa">🏢 Alterar empresa</button></div>` : ''}</div>`);
    const card = root.querySelector('#f174Inv');
    card.onclick = async (e) => {
      const ir = e.target.closest('[data-f174-ir]'); if (ir) return window.openFaturaDetalhe?.(Number(ir.dataset.f174Ir));
      const a = e.target.closest('[data-f174]')?.dataset.f174; if (!a) return;
      let ents; try { ents = await entidades(); } catch (err) { return fail(err); }
      if (a === 'empresa') {
        const outras = ents.filter((en) => en.id !== x.entity_id);
        if (!outras.length) return dsToast('Não há outra empresa do grupo cadastrada', 'warn');
        const to = await dsEscolher({ titulo: 'Emitir a nova fatura por qual empresa?', opcoes: outras.map((en) => ({ valor: String(en.id), rotulo: `${en.fantasia || en.razao}`, dica: en.cnpj })) });
        if (!to) return;
        const motivo = await dsPrompt({ titulo: '🏢 Alterar empresa da fatura', texto: `A fatura nº ${x.number} será cancelada e uma nova será emitida no outro CNPJ.`, rotulo: 'Motivo', confirmar: 'Alterar empresa', perigo: true, min: 5 });
        if (!motivo) return;
        try { const r = await api(`/api/faturamento/faturas/${x.id}/alterar-empresa`, { method: 'POST', body: { entity_id: Number(to), motivo } }); dsToast(`Nova fatura nº ${r.nova.number} emitida`); window.openFaturaDetalhe?.(r.nova.id); } catch (err) { fail(err); }
      }
      if (a === 'subst') {
        dialogo({ titulo: `🔁 Substituir a fatura nº ${x.number}`, salvar: 'Cancelar esta e emitir a nova', perigo: true, corpo: `<div class="ds-form">
          <label class="ds-field ds-full"><span>Motivo <span class="ds-req">*</span></span><textarea name="motivo" rows="2" required minlength="5"></textarea></label>
          <label class="ds-field"><span>Empresa (CNPJ)</span><select name="entity_id">${ents.map((en) => `<option value="${en.id}"${en.id === x.entity_id ? ' selected' : ''}>${E(en.fantasia || en.razao)} (${E(en.cnpj)})</option>`).join('')}</select></label>
          <label class="ds-field"><span>Emissão</span><input type="date" name="issue_date" value="${E(x.issue_date)}"></label>
          <label class="ds-field"><span>Vencimento</span><input type="date" name="due_date" value="${E(x.due_date)}"></label>
          <label class="ds-field ds-full"><span>Observações impressas</span><textarea name="notes" rows="2">${E(x.notes || '')}</textarea><span class="ds-hint">Os itens, o cliente, a placa e as condições continuam os mesmos.</span></label></div>`,
          aoSalvar: async (fd) => {
            const body = { motivo: fd.get('motivo'), entity_id: Number(fd.get('entity_id')), issue_date: fd.get('issue_date') || undefined, due_date: fd.get('due_date') || undefined, notes: fd.get('notes') };
            if (String(body.motivo || '').trim().length < 5) throw new Error('Escreva o motivo (pelo menos 5 letras)');
            const r = await api(`/api/faturamento/faturas/${x.id}/substituir`, { method: 'POST', body });
            dsToast(`Fatura nº ${x.number} substituída pela nº ${r.nova.number}`); window.openFaturaDetalhe?.(r.nova.id);
          } });
      }
    };
  };
  window.fc174Draft = (d, root, rerender) => {
    if (!root || d.status !== 'rascunho') return;
    const bar = root.querySelector('.ds-form-actions'); if (!bar) return;
    bar.insertAdjacentHTML('beforeend', '<button type="button" class="btn" data-f174d="empresa">🏢 Alterar empresa</button>');
    bar.querySelector('[data-f174d]').addEventListener('click', async (e) => {
      e.stopPropagation();
      let ents; try { ents = await entidades(); } catch (err) { return fail(err); }
      const outras = ents.filter((en) => en.id !== d.entity_id);
      if (!outras.length) return dsToast('Não há outra empresa do grupo cadastrada', 'warn');
      const to = await dsEscolher({ titulo: 'Faturar por qual empresa?', opcoes: outras.map((en) => ({ valor: String(en.id), rotulo: en.fantasia || en.razao, dica: en.cnpj })) });
      if (!to) return;
      const motivo = await dsPrompt({ titulo: '🏢 Alterar empresa do rascunho', rotulo: 'Motivo', confirmar: 'Alterar', min: 5 });
      if (!motivo) return;
      try { const r = await api(`/api/faturamento/rascunhos/${d.id}/alterar-empresa`, { method: 'POST', body: { entity_id: Number(to), motivo } }); dsToast('Empresa do rascunho alterada'); rerender?.(r); } catch (err) { fail(err); }
    });
  };

  // =================================================================== CRM
  function botoesCrm() {
    const bar = $('#crmList .rep-filters'); if (!bar || $('#f174Carteira')) return;
    bar.insertAdjacentHTML('beforeend', ' <button type="button" class="btn" id="f174Carteira">💼 Carteira de vendedores</button> <button type="button" class="btn" id="f174Anexos">🪪 Anexos dos condutores</button>');
    $('#f174Carteira').onclick = () => carteira();
    $('#f174Anexos').onclick = () => condutores();
  }
  async function carteira(owner = null) {
    let p, h;
    try { [p, h] = await Promise.all([api(`/api/crm-174/carteira${owner != null ? `?owner=${owner}` : ''}`), api('/api/crm-174/carteira/historico')]); } catch (err) { return fail(err); }
    const users = p.usuarios;
    const dl = dialogo({ titulo: '💼 Carteira de vendedores', largo: true, corpo: `
      <p class="muted small-note">Clientes por responsável (o campo "Responsável" do cadastro). ${p.total} cliente(s) no total. Clique num vendedor para ver e transferir a carteira.</p>
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Responsável</th><th class="ds-num">Clientes</th><th class="ds-num">Clientes ativos</th><th class="ds-num">Oportunidades em aberto</th><th></th></tr>
        ${p.resumo.map((r) => `<tr class="${String(owner) === String(r.owner_id ?? 'sem') ? 'f174-sel' : ''}"><td>${E(r.owner_name)}${r.owner_active === false ? ` ${dsBadge('inativo', 'warn')}` : ''}</td><td class="ds-num">${r.clientes}</td><td class="ds-num">${r.ativos}</td><td class="ds-num">${r.oportunidades} · ${money(r.oportunidades_cents)}</td>
          <td><button type="button" class="btn small" data-own="${r.owner_id ?? 'sem'}">Ver clientes</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum cliente.</td></tr>'}</table></div>
      ${p.clientes ? `<h4 class="ds-section-title">Clientes de ${E(p.resumo.find((r) => String(r.owner_id ?? 'sem') === String(owner))?.owner_name || '')} (${(p.clientes_teto?.total ?? p.clientes.length).toLocaleString('pt-BR')})</h4>
        ${window.avisoTetoHtml?.({ ...p.clientes_teto, list: p.clientes }, 'clientes desta carteira', 'Aparecem em ordem de nome. Transferir sem marcar ninguém leva TODOS os clientes do responsável, inclusive os que não aparecem.') || ''}
        <div class="ds-table-wrap f174-cli"><table class="ds-table"><tr><th><input type="checkbox" id="f174All" aria-label="Marcar todos"></th><th>Cliente</th><th>CPF/CNPJ</th><th>Cidade</th><th>Situação</th></tr>
          ${p.clientes.map((c) => `<tr><td><input type="checkbox" name="cli" value="${c.id}" aria-label="Escolher ${E(c.name)}"></td><td>${E(c.name)}</td><td>${E(c.doc || '—')}</td><td>${E(c.city || '—')}</td><td>${E(c.stage)}</td></tr>`).join('')}</table></div>
        <div class="ds-form"><label class="ds-field"><span>Transferir para <span class="ds-req">*</span></span><select name="to"><option value="">—</option>${users.filter((u) => String(u.id) !== String(owner)).map((u) => `<option value="${u.id}">${E(u.name)}</option>`).join('')}</select></label>
          <label class="ds-field"><span>Motivo <span class="ds-req">*</span></span><input name="motivo" minlength="5" placeholder="ex.: vendedor saiu, redistribuição"></label>
          <label class="ds-field f174-check"><input type="checkbox" name="opps" value="1"> levar as oportunidades em aberto do funil</label>
          <div class="ds-form-actions"><button type="button" class="btn primary" id="f174Transf">Transferir (os marcados ou, sem marcar, todos)</button></div></div>` : ''}
      <h4 class="ds-section-title">Transferências feitas</h4>
      <ul class="com-hist">${h.list.slice(0, 30).map((t) => `<li><small class="muted">${brDT(t.at)}</small> · ${E(t.from_name || 'sem responsável')} → <b>${E(t.to_name || '')}</b> · ${t.clientes} cliente(s)${t.oportunidades ? `, ${t.oportunidades} oportunidade(s)` : ''} · ${E(t.user_name || '')}<br><i>${E(t.reason)}</i></li>`).join('') || '<li class="muted">Nenhuma.</li>'}</ul>` });
    dl.d.addEventListener('click', async (e) => {
      const o = e.target.closest('[data-own]'); if (o) { dl.fim(); carteira(o.dataset.own); return; }
      if (e.target.id === 'f174All') dl.d.querySelectorAll('[name=cli]').forEach((c) => { c.checked = e.target.checked; });
      if (e.target.id === 'f174Transf') {
        const ids = [...dl.d.querySelectorAll('[name=cli]:checked')].map((c) => Number(c.value));
        const to = dl.d.querySelector('[name=to]').value; const motivo = dl.d.querySelector('[name=motivo]').value.trim();
        if (!to) return dsToast('Escolha para quem vai a carteira', 'warn');
        if (motivo.length < 5) return dsToast('Escreva o motivo (pelo menos 5 letras)', 'warn');
        const n = ids.length || p.clientes.length;
        if (!(await dsConfirm({ titulo: 'Transferir carteira?', texto: `${n} cliente(s) passam para ${users.find((u) => String(u.id) === to)?.name || ''}.`, confirmar: 'Transferir' }))) return;
        try {
          const r = await dsBusy(e.target, api('/api/crm-174/carteira/transferir', { method: 'POST', body: { from_owner_id: owner, to_owner_id: Number(to), customer_ids: ids, motivo, levar_oportunidades: dl.d.querySelector('[name=opps]').checked } }));
          dsToast(`${r.clientes} cliente(s) transferido(s) para ${r.para.name}`); dl.fim(); carteira(to);
        } catch (err) { fail(err); }
      }
    });
  }
  async function condutores(q = '') {
    let list, r222;
    try { r222 = await api(`/api/crm/pessoas/condutores?q=${encodeURIComponent(q)}`); list = r222.list; } catch (err) { return fail(err); }
    // 222 (P-221a): a tela mostra 200; o servidor traz até 300 de cada origem e diz quantos existem
    const aviso222 = list.length > 200 || r222.cortada ? window.avisoTetoHtml?.({ cortada: true, total: r222.total, list: list.slice(0, 200) }, 'condutores', 'Aparecem em ordem alfabética. Para achar os demais, procure pelo nome ou pelo CPF — a procura olha todos.') || '' : '';
    const dl = dialogo({ titulo: '🪪 Anexos dos condutores', largo: true, corpo: `<div class="ds-toolbar"><label class="ds-filter">Procurar <input id="f174CQ" value="${E(q)}" placeholder="Nome ou CPF"></label><button type="button" class="btn" id="f174CBuscar">Procurar</button></div>${aviso222}
      <div class="ds-table-wrap"><table class="ds-table"><tr><th>Condutor</th><th>CPF</th><th>Ligado a</th><th></th></tr>
        ${list.slice(0, 200).map((x) => `<tr><td>${E(x.name)}</td><td>${E(x.cpf || x.passport || '—')}</td><td>${x.origem === 'avulso' ? 'sem cadastro de cliente' : E(x.customer_name || '')}</td>
          <td><button type="button" class="btn small" data-cond="${x.origem === 'avulso' ? 'condutor' : 'driver'}:${x.id}" data-nome="${E(x.name)}">📎 Anexos</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nenhum condutor.</td></tr>'}</table></div>` });
    dl.d.querySelector('#f174CBuscar').onclick = () => { const v = dl.d.querySelector('#f174CQ').value; dl.fim(); condutores(v); };
    dl.d.addEventListener('click', (e) => { const b = e.target.closest('[data-cond]'); if (b) { const [k, id] = b.dataset.cond.split(':'); anexos(k, id, b.dataset.nome); } });
  }
  async function anexos(kind, id, nome) {
    let r;
    try { r = await api(`/api/crm-174/condutores/${kind}/${id}/anexos`); } catch (err) { return fail(err); }
    const dl = dialogo({ titulo: `📎 Anexos de ${E(nome || r.condutor.name)}`, largo: true, salvar: 'Anexar', corpo: `
      <ul class="com-hist">${r.list.map((a) => `<li class="${a.status === 'retirado' ? 'inactive' : ''}"><b>${E(a.type_label)}</b>${a.expires_at ? ` · validade ${brDay(a.expires_at)}` : ''} · ${E(a.original_name || '')} <small class="muted">${brDT(a.created_at)} · ${E(a.uploader_name || '')}</small>
        ${a.has_file ? ` <a class="btn small" href="/api/crm-174/anexos/${a.id}/arquivo" target="_blank" rel="noopener">👁️ Ver</a>` : ' <small class="muted">arquivo apagado</small>'}
        ${a.status === 'ativo' ? ` <button type="button" class="btn small danger" data-ret="${a.id}">Retirar</button>` : ` <small class="muted">retirado: ${E(a.remove_reason || '')}</small>`}</li>`).join('') || '<li class="muted">Nenhum anexo.</li>'}</ul>
      <div class="ds-form"><label class="ds-field"><span>Tipo <span class="ds-req">*</span></span><select name="type">${Object.entries(r.tipos).map(([k, v]) => `<option value="${k}">${E(v)}</option>`).join('')}</select></label>
        <label class="ds-field"><span>Validade</span><input type="date" name="expires_at"></label>
        <label class="ds-field ds-full"><span>Arquivo (foto ou PDF, até 15 MB) <span class="ds-req">*</span></span><input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf" required><span class="ds-hint">Guardado cifrado, como os documentos do cliente. Cada visualização fica registrada.</span></label></div>`,
      aoSalvar: async (fd) => {
        if (!fd.get('file')?.size) throw new Error('Escolha o arquivo');
        await api(`/api/crm-174/condutores/${kind}/${id}/anexos`, { method: 'POST', body: fd });
        dsToast('Anexo guardado'); setTimeout(() => anexos(kind, id, nome), 0);
      } });
    dl.d.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-ret]'); if (!b) return;
      const motivo = await dsPrompt({ titulo: 'Retirar o anexo', texto: 'O registro continua; só o administrador apaga o arquivo.', rotulo: 'Motivo', confirmar: 'Retirar', perigo: true, min: 3 });
      if (!motivo) return;
      try { await api(`/api/crm-174/anexos/${b.dataset.ret}/retirar`, { method: 'POST', body: { motivo } }); dsToast('Anexo retirado'); dl.fim(); anexos(kind, id, nome); } catch (err) { fail(err); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', botoesCrm); else botoesCrm();
})();
