// 🧾 Fiscal e tributário (Missão M16): apuração ESTIMADA de tributos por CNPJ conforme o regime do período
// (Simples, Presumido, Real só referência), guias pagas registradas à mão (comprovante cifrado) e diferença,
// tabelas tributárias versionadas ("vale a partir de"; referência só por clique, marcada "conferir com o contador"),
// simulação da Reforma (IBS/CBS) e calendário de obrigações. Tudo é ESTIMATIVA para conferência com o contador:
// nada é emitido nem transmitido (NFS-e bloqueada — P-11; sem DAS/DARF).
// Botão "🧾 Fiscal" na barra lateral (só para quem tem permissão). Usa os utilitários globais de app.js:
// $, $$, api, esc, toast, state. Documentação: docs/FISCAL.md
(() => {
  const fx = { meta: null, last: null, types: [], tables: [] };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const reais = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const pctTxt = (p) => (p == null ? '—' : `${String(p).replace('.', ',')}%`);
  const pv = (p) => (p == null ? '' : String(p).replace('.', ','));
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const ents = (cur, empty = null) => `${empty ? `<option value="">${esc(empty)}</option>` : ''}${fx.meta.entities.map((e) => `<option value="${e.id}"${Number(cur) === e.id ? ' selected' : ''}>${esc(e.label)} — ${esc(e.regime_label)}</option>`).join('')}`;
  const el = (id) => $(`#${id}`);
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const can = () => fx.meta?.can_manage;
  const tag = (label, cls = '') => `<span class="fr-al ${cls}">${esc(label)}</span>`;
  const triSel = (name, cur) => `<select name="${name}"><option value=""${cur == null ? ' selected' : ''}>A definir</option><option value="1"${cur === 1 ? ' selected' : ''}>Sim</option><option value="0"${cur === 0 ? ' selected' : ''}>Não</option></select>`;
  const BANNER = () => `<div class="pt-new"><b>⚠️</b> ${esc(fx.meta.disclaimer)}<br><small>🧾 ${esc(fx.meta.nfse.label)}: ${esc(fx.meta.nfse.msg)}</small></div>`;
  const act = async (fn, msg, then) => { try { const r = await fn(); if (msg) toast(msg); if (then) await then(r); return r; } catch (err) { alert(err.message); return null; } };
  const lastMonth = () => { const [y, m] = fx.meta.today.split('-').map(Number); const t = y * 12 + m - 2; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
  const quarters = () => { const [y, m] = fx.meta.today.split('-').map(Number); let q = Math.floor((m - 1) / 3) + 1; let yy = y; const out = []; for (let i = 0; i < 8; i++) { out.push(`${yy}-T${q}`); q--; if (!q) { q = 4; yy--; } } return out; };

  function pane(id) {
    $$('#fisTabs button').forEach((b) => b.classList.toggle('active', b.dataset.fispane === id));
    $$('#fisDlg .fis-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#fisDlg').scrollTop = 0;
  }
  async function loadMeta() { fx.meta = await api('/api/fiscal/meta'); return fx.meta; }
  async function open(tab) {
    try { await loadMeta(); } catch (err) { return alert(err.message); }
    if (!$('#fisDlg').open) $('#fisDlg').showModal();
    go(tab || (fx.meta.has_reference ? 'fisApur' : 'fisTab'));
  }
  function go(tab) { pane(tab); ({ fisApur: renderApur, fisGuias: renderGuias, fisTab: renderTables, fisRef: renderReform, fisObr: renderObr })[tab]?.(); }
  const noRef = () => (fx.meta.has_reference ? '' : `<div class="pt-new"><b>Ainda não há tabelas tributárias.</b> Na aba 📚 Tabelas, carregue a <b>referência</b> (Simples Anexos I e III, Presumido, Real, IBS/CBS 2026 e obrigações — tudo marcado "conferir com o contador") ou cadastre as tabelas com o contador. <button type="button" class="btn small" data-fis-go="fisTab">📚 Abrir as tabelas</button></div>`);

  // ======================================================== APURAÇÃO
  function renderApur() {
    const m = fx.meta;
    el('fisApur').innerHTML = `${BANNER()}${noRef()}
      <div class="rep-filters">
        <label>Empresa (CNPJ) <select id="fisAE">${ents(m.entities[0]?.id)}</select></label>
        <label>Apuração <select id="fisAT">${opt(m.period_types, 'mensal')}</select></label>
        <label id="fisAPm">Mês <input type="month" id="fisAM" value="${lastMonth()}" /></label>
        <label id="fisAPq" class="hidden">Trimestre <select id="fisAQ">${quarters().map((q) => `<option>${q}</option>`).join('')}</select></label>
        <button type="button" class="btn primary" data-fis="calcular">🧮 Calcular (prévia)</button>
        ${can() ? '<button type="button" class="btn" data-fis="salvar">💾 Salvar como rascunho</button> <button type="button" class="btn" data-fis="itens">🏷️ Tipos dos itens das faturas</button>' : ''}
      </div>
      <div id="fisAOut"></div>
      <h3>📁 Apurações salvas</h3><div class="table-wrap"><table class="table com-table" id="fisAList"></table></div>
      <h3>⚖️ Estimado × pago (diferença)</h3><p class="muted small-note">Estimado = última apuração salva (rascunho ou conferida) de cada competência; pago = guias registradas na aba 💳 Guias pagas.</p>
      <div class="table-wrap"><table class="table com-table" id="fisDiff"></table></div>`;
    $('#fisAT').onchange = () => { const q = $('#fisAT').value === 'trimestral'; $('#fisAPm').classList.toggle('hidden', q); $('#fisAPq').classList.toggle('hidden', !q); };
    loadSaved(); loadDiff();
  }
  const apurArgs = () => ({ entity_id: $('#fisAE').value, period_type: $('#fisAT').value, period: $('#fisAT').value === 'trimestral' ? $('#fisAQ').value : $('#fisAM').value });
  function resultHtml(r, saved = null) {
    return `<div class="pt-new">
      <h3 style="margin:4px 0">${esc(r.entity.name)} · ${esc(r.period_type === 'mensal' ? brDate(`${r.period}-01`).slice(3) : r.period)} ${tag(r.regime_label, 'fr-al-info')} ${saved ? tag(saved.status_label, saved.status === 'conferido' ? 'fr-al-info' : 'fr-al-soon') : tag('Prévia — não salva', 'fr-al-soon')}</h3>
      <p class="muted small-note">Base da receita: ${esc(r.revenue_basis_label)} · ${r.faturas} fatura(s) · calculado em ${brDate(r.calculado_em)}${saved?.checked_by_name ? ` · conferido por ${esc(saved.checked_by_name)}` : ''}</p>
      <div class="rep-filters"><div><small class="muted">Receita bruta</small><br><b>${brl(r.receita_bruta_cents)}</b></div><div><small class="muted">Fora da receita bruta</small><br>${brl(r.receita_excluida_cents)}</div>
        <div><small class="muted">Tipo "a definir" (fora do cálculo)</small><br>${brl(r.receita_a_definir_cents)}</div><div><small class="muted">Total ESTIMADO</small><br><b>${brl(r.total_estimado_cents)}</b></div>
        <div><small class="muted">Notas fiscais registradas (M06)</small><br>${r.notas_registradas.quantidade} · ${brl(r.notas_registradas.total_cents)}</div></div>
      ${r.receita.length ? `<table class="table com-table"><tr><th>Tipo de receita</th><th>Valor</th><th>Compõe a receita bruta</th></tr>${r.receita.map((x) => `<tr><td>${esc(x.name)}</td><td>${brl(x.cents)}</td><td>${x.in_gross === 1 ? 'Sim' : x.in_gross === 0 ? 'Não' : '⚠️ A definir'}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma fatura no período (receita zero).</p>'}
      ${r.rbt12 ? `<details><summary>RBT12 (Simples): <b>${brl(r.rbt12.total_cents)}</b> — ${esc(r.rbt12.rule)}</summary><table class="table com-table"><tr><th>Mês</th><th>Receita bruta</th><th>Origem</th></tr>${r.rbt12.months.map((x) => `<tr><td>${esc(x.period)}</td><td>${brl(x.gross_cents)}</td><td>${x.source === 'informado' ? 'informado à mão' : 'faturas'}</td></tr>`).join('')}</table></details>` : ''}
      <table class="table com-table"><tr><th>Tributo</th><th>Base</th><th>Alíquota (efetiva)</th><th>Valor ESTIMADO</th><th>Competência</th><th>Vencimento</th><th>Observação</th></tr>
        ${r.tributos.map((t) => `<tr${t.informativo ? ' class="muted"' : ''}><td><b>${esc(t.label)}</b></td><td>${brl(t.base_cents)}</td><td>${pctTxt(t.aliquota)}</td><td><b>${t.valor_cents == null ? '⚠️ não calculado' : brl(t.valor_cents)}</b></td>
          <td>${esc(t.competence || '—')}</td><td>${t.vencimento ? brDate(t.vencimento) : '—'}</td><td><small>${esc(t.obs || '')}${(t.detalhe || []).filter((d) => !d.error).map((d) => `<br>${esc(d.name)} · Anexo ${esc(d.anexo)} · faixa ${d.faixa} · nominal ${pctTxt(d.nominal)} · efetiva ${pctTxt(d.efetiva)}${d.obs ? ` · ${esc(d.obs)}` : ''}`).join('')}</small></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhum tributo calculado.</td></tr>'}</table>
      ${r.warnings.length ? `<ul class="small-note">${r.warnings.map((w) => `<li>⚠️ ${esc(w)}</li>`).join('')}</ul>` : ''}
      ${r.tabelas.length ? `<p class="muted small-note">Tabelas usadas: ${r.tabelas.map((t) => `${esc(t.kind_label)}${t.scope ? ` ${esc(t.scope)}` : ''} (vale de ${brDate(t.valid_from)}, ${t.status === 'conferido' ? 'conferida' : '⚠️ a conferir com o contador'})`).join('; ')}</p>` : ''}
      ${saved && saved.status === 'rascunho' && can() ? `<p><button type="button" class="btn primary" data-fis-conferir="${saved.id}">✅ Marcar como conferida</button> <small class="muted">Conferida = uma pessoa revisou com o contador. Não significa paga nem transmitida.</small></p>` : ''}
      <p class="muted small-note">${esc(r.disclaimer)}</p></div>`;
  }
  async function calc() {
    try { fx.last = await api(`/api/fiscal/apuracao?${qs(apurArgs())}`); el('fisAOut').innerHTML = resultHtml(fx.last); } catch (err) { el('fisAOut').innerHTML = `<p class="pt-new">${esc(err.message)}</p>`; }
  }
  async function loadSaved() {
    try {
      const { list } = await api('/api/fiscal/apuracoes');
      $('#fisAList').innerHTML = list.length ? `<tr><th>CNPJ</th><th>Período</th><th>Regime</th><th>Receita bruta</th><th>Total estimado</th><th>Situação</th><th>Salva por</th><th></th></tr>${list.map((a) => `<tr>
        <td><small>${esc(a.entity_name)}</small></td><td>${esc(a.period)}</td><td>${esc(a.regime_label)}</td><td>${brl(a.gross_cents)}</td><td>${brl(a.total_cents)}</td>
        <td>${tag(a.status_label, a.status === 'conferido' ? 'fr-al-info' : 'fr-al-soon')}${a.checked_by_name ? `<br><small class="muted">${esc(a.checked_by_name)}</small>` : ''}</td><td><small>${esc(a.created_by_name || '')}</small></td>
        <td><button type="button" class="btn small" data-fis-ver="${a.id}">Abrir</button>${a.status === 'rascunho' && can() ? ` <button type="button" class="btn small" data-fis-conferir="${a.id}">✅ Conferir</button>` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhuma apuração salva.</td></tr>';
      const n = list.filter((a) => a.status === 'rascunho').length;
      const c = $('#fisDraftCount'); c.textContent = n; c.classList.toggle('hidden', !n);
    } catch (err) { $('#fisAList').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function loadDiff() {
    try {
      const { list } = await api('/api/fiscal/diferencas');
      $('#fisDiff').innerHTML = list.length ? `<tr><th>CNPJ</th><th>Tributo</th><th>Competência</th><th>Estimado</th><th>Pago (guias)</th><th>Diferença (pago − estimado)</th></tr>${list.map((d) => `<tr>
        <td><small>${esc(d.entity_name)}</small></td><td>${esc(d.tributo_label)}</td><td>${esc(d.competence)}</td><td>${d.estimado_cents == null ? '<small class="muted">sem apuração salva</small>' : `${brl(d.estimado_cents)}<br><small class="muted">${esc(d.apuracao_status || '')}</small>`}</td>
        <td>${brl(d.pago_cents)} <small class="muted">(${d.guias} guia(s))</small></td><td>${d.diferenca_cents == null ? '—' : `<b>${brl(d.diferenca_cents)}</b>`}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nada para comparar ainda (salve uma apuração e registre as guias pagas).</td></tr>';
    } catch (err) { $('#fisDiff').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function openItems() {
    const a = apurArgs();
    if (a.period_type !== 'mensal') return alert('Escolha a apuração mensal para ver os itens de um mês.');
    try {
      const [{ list }, { list: types }] = await Promise.all([api(`/api/fiscal/itens?${qs({ entity_id: a.entity_id, period: a.period })}`), api('/api/fiscal/tipos-receita')]);
      fx.types = types;
      const tOpts = (cur) => types.filter((t) => t.active).map((t) => `<option value="${esc(t.key)}"${t.key === cur ? ' selected' : ''}>${esc(t.name)}</option>`).join('');
      el('fisAOut').innerHTML = `<div class="pt-new"><h3 style="margin:4px 0">🏷️ Itens das faturas de ${esc(a.period)}</h3>
        <p class="muted small-note">Cada item conta para o tipo de receita escolhido (padrão: locação). A troca fica na auditoria. A fatura em si não muda.</p>
        ${list.length ? `<table class="table com-table"><tr><th>Fatura</th><th>Cliente</th><th>Item</th><th>Valor líquido</th><th>Tipo de receita</th></tr>${list.map((it) => `<tr><td>${it.number}</td><td><small>${esc(it.customer_name)}</small></td><td>${esc(it.description)}</td><td>${brl(it.net_cents)}</td>
          <td>${types.length ? `<select data-fis-item="${it.item_id}">${tOpts(it.revenue_type)}</select>` : esc(it.revenue_type_name)}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum item de fatura neste mês.</p>'}
        ${types.length ? '' : '<p class="muted">Cadastre os tipos de receita (📚 Tabelas) para classificar.</p>'}</div>`;
    } catch (err) { alert(err.message); }
  }

  // ======================================================== GUIAS PAGAS
  function renderGuias() {
    const m = fx.meta;
    el('fisGuias').innerHTML = `${BANNER()}
      ${can() ? `<form class="pt-new" id="fisGForm" novalidate><h3 style="margin:4px 0">➕ Registrar guia paga</h3>
        <p class="muted small-note">Registre a guia que foi paga (DAS, DARF, ISS...). O sistema não gera nem paga guias: só guarda o registro e o comprovante (cifrado) para comparar com a estimativa.</p>
        <div class="rep-filters">
          <label>Empresa (CNPJ) * <select name="entity_id">${ents(m.entities[0]?.id)}</select></label>
          <label>Tributo * <select name="tributo">${opt(m.tributos, '', '— escolha —')}</select></label>
          <label>Competência * <input name="competence" placeholder="AAAA-MM ou AAAA-T1" value="${lastMonth()}" maxlength="7" /></label>
          <label>Valor pago * <input name="amount" inputmode="decimal" placeholder="0,00" /></label>
          <label>Data do pagamento * <input type="date" name="paid_at" value="${m.today}" /></label>
          <label>Nº do documento <input name="doc_number" maxlength="80" /></label>
          <label style="flex:1">Observação <input name="note" maxlength="500" /></label>
          <label>Comprovante (PDF/imagem) <input type="file" name="file" accept="application/pdf,image/*" /></label>
          <button class="btn primary">💾 Registrar</button>
        </div></form>` : ''}
      <div class="rep-filters"><label>Empresa <select id="fisGE">${ents('', 'Todas as empresas do grupo')}</select></label><label><input type="checkbox" id="fisGAll" /> Mostrar anulados</label></div>
      <div class="table-wrap"><table class="table com-table" id="fisGList"></table></div>`;
    $('#fisGE').onchange = loadGuias; $('#fisGAll').onchange = loadGuias;
    loadGuias();
  }
  async function loadGuias() {
    try {
      const { list } = await api(`/api/fiscal/guias?${qs({ entity_id: $('#fisGE').value, all: $('#fisGAll').checked ? '1' : '' })}`);
      $('#fisGList').innerHTML = list.length ? `<tr><th>CNPJ</th><th>Tributo</th><th>Competência</th><th>Valor</th><th>Pago em</th><th>Documento</th><th>Comprovante</th><th></th></tr>${list.map((p) => `<tr${p.voided_at ? ' class="muted"' : ''}>
        <td><small>${esc(p.entity_name)}</small></td><td>${esc(p.tributo_label)}</td><td>${esc(p.competence)}</td><td>${brl(p.amount_cents)}</td><td>${brDate(p.paid_at)}</td><td><small>${esc(p.doc_number || '')}${p.note ? `<br>${esc(p.note)}` : ''}</small></td>
        <td>${p.has_file ? `<a href="/api/fiscal/guias/${p.id}/arquivo?view=1" target="_blank" rel="noopener">📎 ${esc(p.file_name || 'arquivo')}</a>` : '—'}</td>
        <td>${p.voided_at ? `<small>Anulado: ${esc(p.void_reason || '')}</small>` : can() ? `<button type="button" class="btn small" data-fis-anular="${p.id}">Anular registro</button>` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhuma guia registrada.</td></tr>';
    } catch (err) { $('#fisGList').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  // ======================================================== TABELAS
  async function renderTables() {
    const m = fx.meta;
    el('fisTab').innerHTML = `${BANNER()}
      <p>Tabelas tributárias <b>versionadas</b>: cada versão vale a partir de uma data; corrigir cria uma versão nova e a anterior fica guardada. Os valores de referência vêm com a fonte legal e ficam <b>"a conferir com o contador"</b> até uma pessoa marcar como conferidos. Campo em branco = a preencher (não calculado).</p>
      ${can() ? '<p class="row"><button type="button" class="btn" data-fis="referencia">📥 Carregar referência (conferir com o contador)</button> <label><input type="checkbox" id="fisTAll" /> Mostrar versões antigas</label></p>' : '<p><label><input type="checkbox" id="fisTAll" /> Mostrar versões antigas</label></p>'}
      <div id="fisTForm"></div>
      <h3>🏷️ Tipos de receita</h3><div class="table-wrap"><table class="table com-table" id="fisTypes"></table></div>
      ${can() ? '<p><button type="button" class="btn small" data-fis="novo-tipo">➕ Novo tipo de receita</button></p>' : ''}
      <h3>📚 Tabelas</h3>
      ${can() ? `<p class="row">${Object.entries(m.table_kinds).map(([k, v]) => `<button type="button" class="btn small" data-fis-nova="${k}">➕ ${esc(v)}</button>`).join(' ')}</p>` : ''}
      <div id="fisTables"></div>
      <h3>🏢 Configuração por CNPJ e receita de meses anteriores (RBT12)</h3>
      <div class="rep-filters"><label>Empresa <select id="fisCE">${ents(m.entities[0]?.id)}</select></label></div>
      <div id="fisCfg"></div>`;
    $('#fisTAll').onchange = loadTables; $('#fisCE').onchange = loadCfg;
    await Promise.all([loadTypes(), loadTables(), loadCfg()]);
  }
  async function loadTypes() {
    try {
      fx.types = (await api('/api/fiscal/tipos-receita')).list;
      $('#fisTypes').innerHTML = fx.types.length ? `<tr><th>Chave</th><th>Nome</th><th>Compõe a receita bruta</th><th>ISS</th><th>Anexo do Simples</th><th>Tira o ISS no Simples</th><th>Observação / fonte</th><th></th></tr>${fx.types.map((t) => `<tr${t.active ? '' : ' class="muted"'}>
        <td><code>${esc(t.key)}</code></td><td>${esc(t.name)}</td><td>${t.in_gross == null ? '⚠️ ' : ''}${esc(t.in_gross_label)}</td><td>${t.iss_applies == null ? '⚠️ ' : ''}${esc(t.iss_label)}</td><td>${esc(t.simples_anexo || '—')}</td><td>${t.simples_deduct_iss ? 'Sim' : 'Não'}</td>
        <td><small>${esc(t.note || '')}${t.source ? `<br><i>${esc(t.source)}</i>` : ''}</small></td><td>${can() ? `<button type="button" class="btn small" data-fis-tipo="${esc(t.key)}">✏️</button>` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum tipo de receita cadastrado.</td></tr>';
    } catch (err) { $('#fisTypes').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  function typeForm(t = null) {
    el('fisTForm').innerHTML = `<form class="pt-new" id="fisTypeForm" novalidate><h3 style="margin:4px 0">${t ? `✏️ ${esc(t.name)}` : '➕ Novo tipo de receita'}</h3>
      <div class="rep-filters">
        <label>Chave * <input name="key" value="${esc(t?.key || '')}" ${t ? 'readonly' : ''} placeholder="ex.: locacao" maxlength="30" /></label>
        <label style="flex:1">Nome * <input name="name" value="${esc(t?.name || '')}" maxlength="120" /></label>
        <label>Compõe a receita bruta ${triSel('in_gross', t?.in_gross ?? null)}</label>
        <label>Tem ISS (Presumido/Real) ${triSel('iss_applies', t?.iss_applies ?? null)}</label>
        <label>Anexo do Simples <select name="simples_anexo">${opt({ I: 'I', II: 'II', III: 'III', IV: 'IV', V: 'V' }, t?.simples_anexo, '— a definir —')}</select></label>
        <label>Tira a parcela do ISS no Simples <select name="simples_deduct_iss"><option value="0"${!t?.simples_deduct_iss ? ' selected' : ''}>Não</option><option value="1"${t?.simples_deduct_iss ? ' selected' : ''}>Sim</option></select></label>
        <label>Ativo <select name="active"><option value="1"${t?.active !== 0 ? ' selected' : ''}>Sim</option><option value="0"${t?.active === 0 ? ' selected' : ''}>Não</option></select></label>
      </div>
      <div class="rep-filters"><label style="flex:1">Observação <input name="note" value="${esc(t?.note || '')}" maxlength="1000" /></label><label style="flex:1">Fonte / base legal <input name="source" value="${esc(t?.source || '')}" maxlength="500" /></label></div>
      <p class="muted small-note">Locação de bens móveis em geral não tem ISS (STF, Súmula Vinculante 31) — confirme com o contador para cada tipo.</p>
      <p class="row"><button class="btn primary">💾 Salvar</button> <button type="button" class="btn" data-fis="fecha-form">Cancelar</button></p></form>`;
  }
  async function loadTables() {
    try {
      fx.tables = (await api(`/api/fiscal/tabelas?${qs({ all: $('#fisTAll')?.checked ? '1' : '' })}`)).list;
      const by = {}; for (const t of fx.tables) (by[t.kind] ||= []).push(t);
      el('fisTables').innerHTML = Object.keys(fx.meta.table_kinds).map((k) => `<h4>${esc(fx.meta.table_kinds[k])}</h4>${(by[k] || []).length ? (by[k] || []).map((t) => `
        <div class="pt-new${t.active ? '' : ' muted'}"><b>${t.scope ? `${esc(t.scope)} · ` : ''}vale a partir de ${brDate(t.valid_from)}</b> ${t.active ? '' : tag('versão substituída')} ${tag(t.status === 'conferido' ? `conferida${t.checked_by_name ? ` por ${t.checked_by_name}` : ''}` : 'a conferir com o contador', t.status === 'conferido' ? 'fr-al-info' : 'fr-al-soon')} ${t.reference ? tag('referência') : ''}
          ${tableSummary(t)}
          ${t.source ? `<p class="small-note"><b>Fonte:</b> ${esc(t.source)}</p>` : ''}${t.note ? `<p class="small-note muted">${esc(t.note)}</p>` : ''}
          ${t.active && can() ? `<p class="row"><button type="button" class="btn small" data-fis-editab="${t.id}">✏️ Nova versão / corrigir</button>${t.status !== 'conferido' ? ` <button type="button" class="btn small" data-fis-conftab="${t.id}">✅ Marcar como conferida</button>` : ''}</p>` : ''}</div>`).join('') : '<p class="muted">Nenhuma versão cadastrada.</p>'}`).join('');
    } catch (err) { el('fisTables').innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  function tableSummary(t) {
    const d = t.data;
    if (t.kind === 'simples') return `<table class="table com-table"><tr><th>Faixa</th><th>RBT12 até</th><th>Alíquota nominal</th><th>Parcela a deduzir</th><th>ISS na repartição</th></tr>${d.faixas.map((f, i) => `<tr><td>${i + 1}ª</td><td>${brl(f.ate_cents)}</td><td>${pctTxt(f.aliquota)}</td><td>${brl(f.deduzir_cents)}</td><td>${f.reparticao?.iss == null ? '<small class="muted">a preencher</small>' : pctTxt(f.reparticao.iss)}</td></tr>`).join('')}</table>`;
    if (t.kind === 'presumido' || t.kind === 'real') return `<p class="small-note">IRPJ ${pctTxt(d.irpj_aliquota)} · adicional ${pctTxt(d.irpj_adicional_aliquota)} acima de ${brl(d.irpj_adicional_limite_mensal_cents)}/mês · CSLL ${pctTxt(d.csll_aliquota)}${t.kind === 'presumido' ? ` · PIS ${pctTxt(d.pis_aliquota)} · COFINS ${pctTxt(d.cofins_aliquota)}` : ''}</p>${t.kind === 'presumido' ? `<table class="table com-table"><tr><th>Tipo de receita</th><th>Presunção IRPJ</th><th>Presunção CSLL</th></tr>${Object.entries(d.presuncao || {}).map(([k, v]) => `<tr><td>${esc(fx.types.find((x) => x.key === k)?.name || k)}</td><td>${pctTxt(v.irpj)}</td><td>${pctTxt(v.csll)}</td></tr>`).join('')}</table>` : ''}`;
    if (t.kind === 'iss') return `<p class="small-note">${Object.entries(d.aliquotas || {}).map(([k, v]) => `${esc(fx.types.find((x) => x.key === k)?.name || k)}: ${pctTxt(v)}`).join(' · ') || 'sem alíquotas'}</p>`;
    if (t.kind === 'ibs_cbs') return `<table class="table com-table"><tr><th>Ano</th><th>CBS</th><th>IBS</th><th>Nota</th></tr>${d.anos.map((a) => `<tr><td>${a.ano}</td><td>${a.cbs == null ? '<small class="muted">a preencher</small>' : pctTxt(a.cbs)}</td><td>${a.ibs == null ? '<small class="muted">a preencher</small>' : pctTxt(a.ibs)}</td><td><small>${esc(a.nota || '')}</small></td></tr>`).join('')}</table>`;
    return '';
  }
  function tableForm(kind, t = null) {
    const d = t?.data || {};
    const head = `<div class="rep-filters">
      ${kind === 'simples' ? `<label>Anexo * <select name="scope">${opt({ I: 'I', II: 'II', III: 'III', IV: 'IV', V: 'V' }, t?.scope || 'III')}</select></label>` : ''}
      ${kind === 'iss' ? `<label>Município (Cidade/UF) * <input name="scope" value="${esc(t?.scope || '')}" placeholder="ex.: Cuiabá/MT" maxlength="80" /></label>` : ''}
      <label>Vale a partir de * <input type="date" name="valid_from" value="${esc(t?.valid_from || fx.meta.today)}" /></label>
      <label style="flex:1">Fonte legal <input name="source" value="${esc(t?.source || '')}" maxlength="1000" /></label></div>
      <div class="rep-filters"><label style="flex:1">Observação <input name="note" value="${esc(t?.note || '')}" maxlength="1000" /></label></div>`;
    let body = '';
    if (kind === 'simples') {
      const fxs = d.faixas || Array.from({ length: 6 }, () => ({}));
      body = `<table class="table com-table" id="fisFaixas"><tr><th>Faixa</th><th>RBT12 até (R$)</th><th>Alíquota nominal (%)</th><th>Parcela a deduzir (R$)</th><th>ISS na repartição (%)</th></tr>${fxs.map((f, i) => `<tr class="fis-fx" data-rep="${esc(JSON.stringify(f.reparticao || {}))}"><td>${i + 1}ª</td>
        <td><input name="ate" inputmode="decimal" value="${reais(f.ate_cents)}" /></td><td><input name="aliquota" inputmode="decimal" value="${pv(f.aliquota)}" style="width:80px" /></td>
        <td><input name="deduzir" inputmode="decimal" value="${reais(f.deduzir_cents)}" /></td><td><input name="iss" inputmode="decimal" value="${pv(f.reparticao?.iss)}" style="width:80px" placeholder="a preencher" /></td></tr>`).join('')}</table>`;
    } else if (kind === 'presumido' || kind === 'real') {
      body = `<div class="rep-filters">
        <label>IRPJ (%) <input name="irpj_aliquota" value="${pv(d.irpj_aliquota)}" /></label><label>Adicional IRPJ (%) <input name="irpj_adicional_aliquota" value="${pv(d.irpj_adicional_aliquota)}" /></label>
        <label>Limite mensal do adicional (R$) <input name="irpj_adicional_limite_mensal" value="${reais(d.irpj_adicional_limite_mensal_cents)}" /></label><label>CSLL (%) <input name="csll_aliquota" value="${pv(d.csll_aliquota)}" /></label>
        ${kind === 'presumido' ? `<label>PIS (%) <input name="pis_aliquota" value="${pv(d.pis_aliquota)}" /></label><label>COFINS (%) <input name="cofins_aliquota" value="${pv(d.cofins_aliquota)}" /></label>` : ''}</div>
        ${kind === 'presumido' ? `<table class="table com-table"><tr><th>Tipo de receita</th><th>Presunção IRPJ (%)</th><th>Presunção CSLL (%)</th></tr>${fx.types.map((ty) => `<tr class="fis-pres" data-key="${esc(ty.key)}"><td>${esc(ty.name)}</td><td><input name="irpj" value="${pv(d.presuncao?.[ty.key]?.irpj)}" placeholder="a preencher" /></td><td><input name="csll" value="${pv(d.presuncao?.[ty.key]?.csll)}" placeholder="a preencher" /></td></tr>`).join('')}</table>` : ''}`;
    } else if (kind === 'iss') {
      body = `<table class="table com-table"><tr><th>Tipo de receita</th><th>Alíquota do ISS (%)</th></tr>${fx.types.map((ty) => `<tr class="fis-iss" data-key="${esc(ty.key)}"><td>${esc(ty.name)} <small class="muted">(ISS: ${esc(ty.iss_label)})</small></td><td><input name="aliq" value="${pv(d.aliquotas?.[ty.key])}" placeholder="a preencher" /></td></tr>`).join('')}</table>`;
    } else if (kind === 'ibs_cbs') {
      const anos = d.anos || [2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033].map((ano) => ({ ano }));
      body = `<table class="table com-table"><tr><th>Ano</th><th>CBS (%)</th><th>IBS (%)</th><th>Nota</th></tr>${anos.map((a) => `<tr class="fis-ano"><td><input name="ano" value="${a.ano}" style="width:70px" /></td><td><input name="cbs" value="${pv(a.cbs)}" placeholder="a preencher" /></td><td><input name="ibs" value="${pv(a.ibs)}" placeholder="a preencher" /></td><td><input name="nota" value="${esc(a.nota || '')}" /></td></tr>`).join('')}</table>`;
    }
    el('fisTForm').innerHTML = `<form class="pt-new" id="fisTableForm" data-kind="${kind}" novalidate><h3 style="margin:4px 0">${t ? '✏️ Nova versão / corrigir' : '➕ Nova tabela'}: ${esc(fx.meta.table_kinds[kind])}</h3>
      ${head}${body}
      <p class="muted small-note">Mesma data de uma versão ativa = correção (a anterior fica guardada). Data nova = nova vigência. Toda versão nova fica "a conferir com o contador".</p>
      <p class="row"><button class="btn primary">💾 Salvar versão</button> <button type="button" class="btn" data-fis="fecha-form">Cancelar</button></p></form>`;
    el('fisTForm').scrollIntoView({ block: 'nearest' });
  }
  function tableBody(f) {
    const kind = f.dataset.kind; const v = (n) => f.querySelector(`[name="${n}"]`)?.value ?? '';
    const base = { kind, scope: v('scope'), valid_from: v('valid_from'), source: v('source'), note: v('note') };
    if (kind === 'simples') base.data = { faixas: $$('.fis-fx', f).map((r) => ({ ate: $('[name=ate]', r).value, aliquota: $('[name=aliquota]', r).value, deduzir: $('[name=deduzir]', r).value, reparticao: { ...JSON.parse(r.dataset.rep || '{}'), iss: $('[name=iss]', r).value } })).filter((x) => x.ate) };
    if (kind === 'presumido' || kind === 'real') {
      base.data = { irpj_aliquota: v('irpj_aliquota'), irpj_adicional_aliquota: v('irpj_adicional_aliquota'), irpj_adicional_limite_mensal: v('irpj_adicional_limite_mensal'), csll_aliquota: v('csll_aliquota') };
      if (kind === 'presumido') Object.assign(base.data, { pis_aliquota: v('pis_aliquota'), cofins_aliquota: v('cofins_aliquota'), presuncao: Object.fromEntries($$('.fis-pres', f).map((r) => [r.dataset.key, { irpj: $('[name=irpj]', r).value, csll: $('[name=csll]', r).value }])) });
    }
    if (kind === 'iss') base.data = { aliquotas: Object.fromEntries($$('.fis-iss', f).map((r) => [r.dataset.key, $('[name=aliq]', r).value])) };
    if (kind === 'ibs_cbs') base.data = { anos: $$('.fis-ano', f).map((r) => ({ ano: $('[name=ano]', r).value, cbs: $('[name=cbs]', r).value, ibs: $('[name=ibs]', r).value, nota: $('[name=nota]', r).value })).filter((a) => a.ano) };
    return base;
  }
  async function loadCfg() {
    const id = $('#fisCE')?.value; if (!id) return;
    try {
      const [c, { list }] = await Promise.all([api(`/api/fiscal/empresas/${id}/config`), api(`/api/fiscal/receita-historica?entity_id=${id}`)]);
      const dis = can() ? '' : ' disabled';
      el('fisCfg').innerHTML = `<form class="pt-new" id="fisCfgForm" data-id="${id}" novalidate><div class="rep-filters">
          <label>Base da receita <select name="revenue_basis"${dis}>${opt(fx.meta.bases, c.revenue_basis)}</select></label>
          <label>Início de atividade <input type="date" name="activity_start" value="${esc(c.activity_start || '')}"${dis} /></label>
          <label style="flex:1">Observação <input name="note" value="${esc(c.note || '')}" maxlength="500"${dis} /></label>
          ${can() ? '<button class="btn">💾 Salvar</button>' : ''}</div>
          <p class="muted small-note">Início de atividade nos últimos 12 meses: o RBT12 do Simples usa a média dos meses de atividade × 12 (no 1º mês, a receita do mês × 12). Conferir com o contador. O regime tributário de cada período é cadastrado em Ajustes › 🏢 Empresas e unidades.</p></form>
        <h4>Receita bruta de meses anteriores (para o RBT12)</h4>
        <p class="muted small-note">Para meses sem faturas no sistema (ex.: antes de usar a plataforma). O valor informado substitui as faturas daquele mês no RBT12; um valor novo substitui o anterior (fica guardado).</p>
        ${can() ? `<form class="rep-filters" id="fisHistForm" data-id="${id}" novalidate><label>Mês <input type="month" name="period" /></label><label>Receita bruta (R$) <input name="amount" inputmode="decimal" /></label><label style="flex:1">Observação <input name="note" maxlength="300" placeholder="ex.: conforme PGDAS-D do contador" /></label><button class="btn">➕ Informar</button></form>` : ''}
        <table class="table com-table">${list.length ? `<tr><th>Mês</th><th>Receita bruta</th><th>Observação</th><th>Por</th></tr>${list.map((h) => `<tr${h.active ? '' : ' class="muted"'}><td>${esc(h.period)}</td><td>${brl(h.amount_cents)}${h.active ? '' : ' <small>(substituído)</small>'}</td><td><small>${esc(h.note || '')}</small></td><td><small>${esc(h.created_by_name || '')}</small></td></tr>`).join('')}` : '<tr><td class="muted">Nenhum mês informado.</td></tr>'}</table>`;
    } catch (err) { el('fisCfg').innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  // ======================================================== REFORMA IBS/CBS
  function renderReform() {
    const m = fx.meta;
    el('fisRef').innerHTML = `${BANNER()}
      <p><b>Simulação</b> da Reforma tributária do consumo (EC 132/2023 e LC 214/2025): aplica as alíquotas de CBS e IBS do ano escolhido sobre a receita bruta dos últimos 12 meses (faturas) e compara com PIS/COFINS/ISS (ou DAS) estimados hoje. Não considera créditos, regimes específicos nem redutores. As alíquotas vêm da tabela (📚 Tabelas) ou podem ser digitadas aqui só para a simulação (não são salvas).</p>
      <div class="rep-filters">
        <label>Empresa (CNPJ) <select id="fisRE">${ents(m.entities[0]?.id)}</select></label>
        <label>Ano <select id="fisRA">${[2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033].map((y) => `<option${y === 2027 ? ' selected' : ''}>${y}</option>`).join('')}</select></label>
        <label>CBS (%) <input id="fisRC" inputmode="decimal" placeholder="da tabela" style="width:90px" /></label>
        <label>IBS (%) <input id="fisRI" inputmode="decimal" placeholder="da tabela" style="width:90px" /></label>
        <button type="button" class="btn primary" data-fis="simular">🔮 Simular</button>
      </div><div id="fisROut"></div>`;
  }
  async function simulate() {
    try {
      const r = await api(`/api/fiscal/reforma?${qs({ entity_id: $('#fisRE').value, ano: $('#fisRA').value, cbs: $('#fisRC').value, ibs: $('#fisRI').value })}`);
      el('fisROut').innerHTML = `<div class="pt-new"><h3 style="margin:4px 0">${esc(r.entity.name)} · ${r.ano}</h3>
        <div class="rep-filters"><div><small class="muted">Receita bruta (12 meses)</small><br><b>${brl(r.receita_12m_cents)}</b></div><div><small class="muted">CBS + IBS</small><br>${pctTxt(r.cbs)} + ${pctTxt(r.ibs)} = <b>${pctTxt(r.aliquota_total)}</b></div>
          <div><small class="muted">IBS/CBS simulados</small><br><b>${brl(r.simulado_cents)}</b></div><div><small class="muted">Hoje (estimado)</small><br>${brl(r.atual_estimado_cents)}${r.atual_completo ? '' : ' ⚠️'}</div><div><small class="muted">Diferença</small><br><b>${brl(r.diferenca_cents)}</b></div></div>
        ${r.fonte ? `<p class="small-note muted">Tabela: vale de ${brDate(r.fonte.valid_from)} (${r.fonte.status === 'conferido' ? 'conferida' : 'a conferir com o contador'}). ${esc(r.fonte.nota || '')}<br>${esc(r.fonte.source || '')}</p>` : ''}
        <ul class="small-note">${[...r.avisos, ...r.atual_notas].map((a) => `<li>⚠️ ${esc(a)}</li>`).join('')}</ul>
        <details><summary>Mês a mês</summary><table class="table com-table"><tr><th>Mês</th><th>Receita bruta</th><th>Tributos de hoje (estimado)</th></tr>${r.meses.map((x) => `<tr><td>${esc(x.period)}</td><td>${brl(x.gross_cents)}</td><td>${brl(x.atual_cents)}</td></tr>`).join('')}</table></details>
        <p class="muted small-note">${esc(r.disclaimer)}</p></div>`;
    } catch (err) { el('fisROut').innerHTML = `<p class="pt-new">${esc(err.message)}</p>`; }
  }

  // ======================================================== OBRIGAÇÕES
  async function renderObr() {
    el('fisObr').innerHTML = `${BANNER()}
      <h3>📅 Próximos vencimentos (60 dias)</h3><div class="table-wrap"><table class="table com-table" id="fisCal"></table></div><p class="muted small-note" id="fisCalNote"></p>
      <h3>⚙️ Obrigações por regime</h3>${can() ? '<p><button type="button" class="btn small" data-fis="nova-obr">➕ Nova obrigação</button></p>' : ''}<div id="fisOForm"></div>
      <div class="table-wrap"><table class="table com-table" id="fisObrList"></table></div>`;
    try {
      const [cal, { list }] = await Promise.all([api('/api/fiscal/calendario?days=60'), api('/api/fiscal/obrigacoes?all=1')]);
      fx.obrs = list;
      $('#fisCalNote').textContent = cal.aviso;
      $('#fisCal').innerHTML = cal.list.length ? `<tr><th>Vencimento</th><th>Obrigação</th><th>CNPJ</th><th>Competência</th><th>Situação</th></tr>${cal.list.map((c) => `<tr><td>${c.due ? brDate(c.due) : '—'}</td><td>${esc(c.name)}</td><td><small>${esc(c.entity_name)}</small></td><td>${esc(c.competence || '—')}</td>
        <td>${tag(c.status_label, c.status === 'vencendo' ? 'fr-al-soon' : c.status === 'guia_registrada' ? 'fr-al-info' : '')}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nada no período (cadastre as obrigações e o regime de cada CNPJ).</td></tr>';
      const n = cal.list.filter((c) => c.status === 'vencendo').length; const b = $('#fisDueCount'); b.textContent = n; b.classList.toggle('hidden', !n);
      $('#fisObrList').innerHTML = list.length ? `<tr><th>Regime</th><th>Obrigação</th><th>Tributo</th><th>Periodicidade</th><th>Vencimento</th><th>Fonte / observação</th><th></th></tr>${list.map((o) => `<tr${o.active ? '' : ' class="muted"'}>
        <td>${esc(o.regime_label)}</td><td>${esc(o.name)}</td><td>${esc(o.tributo_label || '—')}</td><td>${esc(o.periodicity_label)}</td>
        <td>${o.last_business_day ? 'último dia útil' : o.due_day ? `dia ${o.due_day}` : '⚠️ a definir'}${o.periodicity === 'anual' ? (o.annual_month ? ` de ${String(o.annual_month).padStart(2, '0')} do ano seguinte` : '') : ` · ${o.month_offset} mês(es) depois`}${o.business_rule !== 'nenhuma' ? `<br><small>${esc(o.business_rule_label)}</small>` : ''}</td>
        <td><small>${esc(o.source || '')}${o.note ? `<br>${esc(o.note)}` : ''}</small></td><td>${can() ? `<button type="button" class="btn small" data-fis-obr="${o.id}">✏️</button>` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhuma obrigação cadastrada (carregue a referência na aba 📚 Tabelas ou cadastre).</td></tr>';
    } catch (err) { $('#fisCal').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  function obrForm(o = null) {
    const m = fx.meta;
    el('fisOForm').innerHTML = `<form class="pt-new" id="fisObrForm" data-id="${o?.id || ''}" novalidate><div class="rep-filters">
      <label>Regime <select name="regime">${opt(m.oblig_regimes, o?.regime || 'simples')}</select></label>
      <label style="flex:1">Obrigação * <input name="name" value="${esc(o?.name || '')}" maxlength="160" /></label>
      <label>Tributo (liga à guia) <select name="tributo">${opt(m.tributos, o?.tributo || '', '— nenhum —')}</select></label>
      <label>Periodicidade <select name="periodicity">${opt(m.periodicities, o?.periodicity || 'mensal')}</select></label>
      <label>Dia do vencimento <input name="due_day" type="number" min="1" max="31" value="${o?.due_day ?? ''}" placeholder="a definir" /></label>
      <label>Último dia útil <select name="last_business_day"><option value="0">Não</option><option value="1"${o?.last_business_day ? ' selected' : ''}>Sim</option></select></label>
      <label>Meses depois do período <input name="month_offset" type="number" min="0" max="12" value="${o?.month_offset ?? 1}" /></label>
      <label>Anual: mês do vencimento <input name="annual_month" type="number" min="1" max="12" value="${o?.annual_month ?? ''}" /></label>
      <label>Dia não útil <select name="business_rule">${opt(m.business_rules, o?.business_rule || 'nenhuma')}</select></label>
      <label>Ativa <select name="active"><option value="1">Sim</option><option value="0"${o && !o.active ? ' selected' : ''}>Não</option></select></label></div>
      <div class="rep-filters"><label style="flex:1">Fonte <input name="source" value="${esc(o?.source || '')}" maxlength="500" /></label><label style="flex:1">Observação <input name="note" value="${esc(o?.note || '')}" maxlength="500" /></label></div>
      <p class="row"><button class="btn primary">💾 Salvar</button> <button type="button" class="btn" data-fis="fecha-obr">Cancelar</button></p></form>`;
  }

  // ======================================================== EVENTOS
  $('#fisDlg').addEventListener('click', async (ev) => {
    const t = ev.target;
    const g = t.closest('[data-fis-go]'); if (g) return go(g.dataset.fisGo);
    const v = t.closest('[data-fis-ver]'); if (v) { try { const a = await api(`/api/fiscal/apuracoes/${v.dataset.fisVer}`); el('fisAOut').innerHTML = resultHtml(a.data, a); el('fisAOut').scrollIntoView({ block: 'nearest' }); } catch (err) { alert(err.message); } return; }
    const c = t.closest('[data-fis-conferir]'); if (c) {
      const note = prompt('Marcar a apuração como CONFERIDA (por você, com o contador)? Isto não marca como paga nem transmite nada.\n\nObservação (opcional):', ''); if (note === null) return;
      return act(() => api(`/api/fiscal/apuracoes/${c.dataset.fisConferir}/conferir`, { method: 'POST', body: { note } }), 'Apuração conferida', (a) => { el('fisAOut').innerHTML = resultHtml(a.data, a); loadSaved(); loadDiff(); });
    }
    const an = t.closest('[data-fis-anular]'); if (an) { const reason = prompt('Anular o REGISTRO desta guia (ele fica guardado)? Motivo:'); if (!reason) return; return act(() => api(`/api/fiscal/guias/${an.dataset.fisAnular}/anular`, { method: 'POST', body: { reason } }), 'Registro anulado', loadGuias); }
    const tp = t.closest('[data-fis-tipo]'); if (tp) return typeForm(fx.types.find((x) => x.key === tp.dataset.fisTipo));
    const nv = t.closest('[data-fis-nova]'); if (nv) return tableForm(nv.dataset.fisNova);
    const et = t.closest('[data-fis-editab]'); if (et) { const tb = fx.tables.find((x) => x.id === Number(et.dataset.fisEditab)); return tableForm(tb.kind, tb); }
    const ct = t.closest('[data-fis-conftab]'); if (ct) { if (!confirm('Marcar esta versão como CONFERIDA com o contador?')) return; return act(() => api(`/api/fiscal/tabelas/${ct.dataset.fisConftab}/conferir`, { method: 'POST', body: {} }), 'Tabela conferida', loadTables); }
    const ob = t.closest('[data-fis-obr]'); if (ob) return obrForm(fx.obrs.find((x) => x.id === Number(ob.dataset.fisObr)));
    const b = t.closest('[data-fis]'); if (!b) return;
    const a = b.dataset.fis;
    if (a === 'calcular') return calc();
    if (a === 'salvar') { if (!confirm('Salvar esta apuração ESTIMADA como rascunho? Uma apuração anterior do mesmo CNPJ e período vira "substituída" (fica guardada).')) return; return act(() => api('/api/fiscal/apuracoes', { method: 'POST', body: apurArgs() }), 'Apuração salva como rascunho', (r) => { el('fisAOut').innerHTML = resultHtml(r.data, r); loadSaved(); loadDiff(); }); }
    if (a === 'itens') return openItems();
    if (a === 'referencia') {
      if (!confirm('Carregar a REFERÊNCIA?\n\nTipos de receita, Simples (Anexos I e III), Presumido, Real, IBS/CBS (só o ano-teste de 2026) e obrigações — com a fonte legal citada e marcados "a conferir com o contador". O que já existe não é alterado.')) return;
      return act(() => api('/api/fiscal/referencia', { method: 'POST', body: {} }), null, async (r) => { toast(`${r.tipos} tipo(s), ${r.tabelas} tabela(s), ${r.obrigacoes} obrigação(ões) carregados`); await loadMeta(); await renderTables(); });
    }
    if (a === 'novo-tipo') return typeForm();
    if (a === 'fecha-form') { el('fisTForm').innerHTML = ''; return; }
    if (a === 'simular') return simulate();
    if (a === 'nova-obr') return obrForm();
    if (a === 'fecha-obr') { el('fisOForm').innerHTML = ''; return; }
  });
  $('#fisDlg').addEventListener('change', (ev) => {
    const s = ev.target.closest('[data-fis-item]'); if (!s) return;
    act(() => api('/api/fiscal/itens/classificar', { method: 'POST', body: { item_ids: [s.dataset.fisItem], revenue_type: s.value } }), 'Tipo do item salvo');
  });
  $('#fisDlg').addEventListener('submit', (ev) => {
    const f = ev.target; ev.preventDefault();
    if (f.id === 'fisGForm') return act(() => api('/api/fiscal/guias', { method: 'POST', body: new FormData(f) }), 'Guia registrada', () => { f.reset(); loadGuias(); });
    if (f.id === 'fisTypeForm') return act(() => api('/api/fiscal/tipos-receita', { method: 'PUT', body: Object.fromEntries(new FormData(f)) }), 'Tipo de receita salvo', async () => { el('fisTForm').innerHTML = ''; await loadMeta(); await loadTypes(); });
    if (f.id === 'fisTableForm') return act(() => api('/api/fiscal/tabelas', { method: 'POST', body: tableBody(f) }), 'Versão salva (a conferir com o contador)', async () => { el('fisTForm').innerHTML = ''; await loadMeta(); await loadTables(); });
    if (f.id === 'fisCfgForm') return act(() => api(`/api/fiscal/empresas/${f.dataset.id}/config`, { method: 'PUT', body: Object.fromEntries(new FormData(f)) }), 'Configuração salva', loadCfg);
    if (f.id === 'fisHistForm') return act(() => api('/api/fiscal/receita-historica', { method: 'POST', body: { ...Object.fromEntries(new FormData(f)), entity_id: f.dataset.id } }), 'Receita informada', loadCfg);
    if (f.id === 'fisObrForm') { const body = Object.fromEntries(new FormData(f)); if (f.dataset.id) body.id = f.dataset.id; return act(() => api('/api/fiscal/obrigacoes', { method: 'POST', body }), 'Obrigação salva', renderObr); }
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/fiscal/resumo');
      $('#btnFis').classList.remove('hidden');
      const n = s.a_conferir + s.obrigacoes_vencendo;
      const c = $('#fisBadge'); c.textContent = n; c.classList.toggle('hidden', !n);
    } catch { $('#btnFis').classList.add('hidden'); } // sem permissão: esconde o botão
  }
  $('#btnFis').onclick = () => open();
  $('#fisTabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-fispane]'); if (b) go(b.dataset.fispane); });
  setTimeout(refreshBadge, 5200);
  setInterval(refreshBadge, 600000);
  window.openFiscal = open;
})();
