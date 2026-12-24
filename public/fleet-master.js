// 🚚 Fleet / CaaS (frente 167): Contrato Master (terceirização de frota e carro por assinatura), contratinhos por placa
// e ciclo, Faturar Contrato Master (Calcular → Fechar → Faturar em RASCUNHO → aprovação humana), medição, encerramento
// e tarifas CaaS. Formulários montados pelos campos que o servidor manda em /api/fleet-master/meta (mesma validação
// dos dois lados). Dinheiro na tela em reais; na API em centavos. Percentual na tela em %; na API × 100.
// Usa os globais de app.js ($, api, esc, state) e os diálogos do padrão (public/ds.js). Documentação: docs/FLEET-MASTER.md
(() => {
  const btn = document.getElementById('btnFleet');
  if (!btn) return;
  const T = '🚚 Fleet / CaaS';
  const fm = { meta: null, master: null, tab: 'fmMasters', sel: new Set() };
  const money = (c) => (c == null || c === '' ? '—' : dsMoney(c));
  const pct = (v) => (v ? `${(Number(v) / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` : '—');
  const brDt = (s) => (s ? `${String(s).slice(8, 10)}/${String(s).slice(5, 7)}/${String(s).slice(0, 4)}${String(s).length > 10 ? ` ${String(s).slice(11, 16)}` : ''}` : '—');
  const ts = (t) => (t ? new Date(Number(t) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const fmtDoc = (d) => { const s = String(d || '').replace(/\D/g, ''); if (s.length === 11) return s.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'); if (s.length === 14) return s.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5'); return d || ''; };
  const err = (e) => dsToast(e.message, 'danger');
  const toCents = (v) => { const s = String(v ?? '').trim(); if (!s) return ''; const n = Number(s.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) : 'x'; };
  const fromCents = (c) => (c == null || c === '' ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));
  const STATUS_TIPO = { aberto: 'info', em_assinatura: 'warn', em_vigencia: 'ok', vencido: 'danger', encerrado: 'muted', cancelado: 'danger', liquidado_com_compra: 'muted', liquidado_sem_compra: 'muted', fechado: 'warn', faturado: 'ok', rascunho: 'warn', emitida: 'ok', descartada: 'muted', gerada: 'warn', aprovada: 'ok', reprovada: 'danger' };
  const badge = (st, label) => dsBadge(label || st, STATUS_TIPO[st] || 'muted');

  // ------------------------------------------------------------------ diálogos
  function mkDialog(id, titulo, extraClass = '') {
    const d = document.createElement('dialog');
    d.id = id;
    d.className = `dlg com-dlg fm-dlg ${extraClass}`;
    d.setAttribute('aria-labelledby', `${id}T`);
    d.innerHTML = `<header class="dlg-head"><strong id="${id}T">${esc(titulo)}</strong><button class="icon" type="button" data-close aria-label="Fechar">✕</button></header><div class="fm-body"></div>`;
    document.body.appendChild(d);
    d.querySelector('[data-close]').onclick = () => d.close();
    return d;
  }
  const dlg = mkDialog('fmDlg', T, 'fm-main');
  dlg.querySelector('.fm-body').innerHTML = `<nav class="tabs" id="fmTabs" aria-label="Seções do Fleet / CaaS">
      <button type="button" data-fmpane="fmMasters" class="active">📑 Contratos master</button>
      <button type="button" data-fmpane="fmFaturar">🧮 Faturar contrato master</button>
      <button type="button" data-fmpane="fmRascunhos">🧾 Rascunhos e faturas</button>
      <button type="button" data-fmpane="fmMedicoes">📏 Medições</button>
      <button type="button" data-fmpane="fmTarifas">🏷️ Tarifas CaaS</button>
      <button type="button" data-fmpane="fmConfig">⚙️ Configuração</button>
    </nav>
    ${['fmMasters', 'fmFaturar', 'fmRascunhos', 'fmMedicoes', 'fmTarifas', 'fmConfig'].map((p, i) => `<div id="${p}" class="fm-pane com-pane${i ? ' hidden' : ''}"></div>`).join('')}`;
  const sub = mkDialog('fmSub', '');
  const pane = (id) => dlg.querySelector(`#${id}`);
  function openSub(titulo, html) {
    sub.querySelector('#fmSubT').textContent = titulo;
    const body = sub.querySelector('.fm-body');
    body.innerHTML = html;
    if (!sub.open) sub.showModal();
    return body;
  }

  function go(id) {
    fm.tab = id;
    dlg.querySelectorAll('#fmTabs button').forEach((b) => b.classList.toggle('active', b.dataset.fmpane === id));
    dlg.querySelectorAll('.fm-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    ({ fmMasters: () => (fm.master ? renderMaster(fm.master) : renderMasters()), fmFaturar: renderFaturar, fmRascunhos: renderBillings, fmMedicoes: renderMeasurements, fmTarifas: renderTariffs, fmConfig: renderConfig })[id]?.();
  }
  dlg.querySelectorAll('#fmTabs button').forEach((b) => (b.onclick = () => { if (b.dataset.fmpane === 'fmMasters') fm.master = null; go(b.dataset.fmpane); }));

  async function open() {
    try { fm.meta = await api('/api/fleet-master/meta'); } catch (e) { return err(e); }
    if (!dlg.open) dlg.showModal();
    fm.master = null;
    return go('fmMasters');
  }

  // ------------------------------------------------------------------ formulário genérico pelos campos do servidor
  function input(f, v) {
    const n = `name="${f.col}"`;
    const req = f.required ? ' required' : '';
    switch (f.type) {
      case 'bool': return `<label class="ds-check fm-check"><input type="checkbox" ${n}${v ? ' checked' : ''}> <span>${esc(f.label)}</span></label>`;
      case 'long': return `<textarea ${n} rows="3" maxlength="${f.max || 2000}"${req}>${esc(v ?? '')}</textarea>`;
      case 'int': return `<input ${n} type="number" min="0" step="1" inputmode="numeric" value="${esc(v ?? '')}"${req}>`;
      case 'money': return `<input ${n} inputmode="decimal" placeholder="0,00" value="${esc(fromCents(v))}"${req}>`;
      case 'pct': return `<input ${n} inputmode="decimal" placeholder="0,00" value="${esc(v ? String(v / 100).replace('.', ',') : '')}"${req}>`;
      case 'date': return `<input ${n} type="date" value="${esc(v ? String(v).slice(0, 10) : '')}"${req}>`;
      case 'datetime': return `<input ${n} type="datetime-local" value="${esc(v ? String(v).slice(0, 16) : '')}"${req}>`;
      case 'email': return `<input ${n} type="email" autocomplete="off" value="${esc(v ?? '')}"${req}>`;
      case 'phone': return `<input ${n} type="tel" inputmode="tel" value="${esc(v ?? '')}"${req}>`;
      case 'doc': return `<input ${n} inputmode="numeric" placeholder="CPF ou CNPJ" value="${esc(fmtDoc(v))}"${req}>`;
      case 'plate': return `<input ${n} maxlength="8" placeholder="ABC1D23" value="${esc(v ?? '')}"${req}>`;
      case 'list': case 'idlist': return `<input ${n} placeholder="separe por vírgula" value="${esc(Array.isArray(v) ? v.join(', ') : (v ?? ''))}">`;
      case 'enum': return `<select ${n}${req}><option value="">—</option>${Object.entries(f.options).map(([k, l]) => `<option value="${esc(k)}"${String(v ?? f.def ?? '') === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
      case 'entity': return `<select ${n}${req}><option value="">—</option>${fm.meta.entities.map((e) => `<option value="${e.id}"${Number(v) === e.id ? ' selected' : ''}>${esc(e.fantasia || e.razao)} — ${esc(fmtDoc(e.cnpj))}</option>`).join('')}</select>`;
      case 'unit': return `<select ${n}><option value="">— sem unidade —</option>${fm.meta.units.map((u) => `<option value="${u.id}"${Number(v) === u.id ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select>`;
      case 'model': return `<select ${n}><option value="">—</option>${fm.meta.models.map((m) => `<option value="${m.id}"${Number(v) === m.id ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`;
      case 'tariff': return `<select ${n}><option value="">— sem tarifa —</option>${fm.meta.tariffs.map((t) => `<option value="${t.id}"${Number(v) === t.id ? ' selected' : ''}>${esc(t.model_name)} · ${t.term_months} meses · ${esc(t.description)}</option>`).join('')}</select>`;
      default: return `<input ${n} maxlength="${f.max || 200}" value="${esc(v ?? '')}"${req}>`;
    }
  }
  function fieldsHtml(fields, row = {}, { creating = false } = {}) {
    return fields.filter((f) => creating || !f.createOnly).map((f) => {
      if (f.type === 'bool') return `<div class="ds-field fm-bool">${input(f, row[f.col] ?? (creating ? f.def : 0))}</div>`;
      return dsFormCampo(f.label, input(f, row[f.col] ?? (creating ? f.def : undefined)), { obrigatorio: !!f.required && f.col !== 'description', dica: f.hint || '', cheio: f.type === 'long' });
    }).join('');
  }
  function readFields(form, fields) {
    const out = {};
    for (const f of fields) {
      const el = form.elements[f.col];
      if (!el) continue;
      if (f.type === 'bool') { out[f.col] = el.checked ? 1 : 0; continue; }
      const v = el.value.trim();
      if (f.type === 'money') { const c = toCents(v); if (c === 'x') throw new Error(`${f.label}: valor inválido`); out[f.col] = c; }
      else if (f.type === 'pct') { const c = toCents(v); if (c === 'x') throw new Error(`${f.label}: percentual inválido`); out[f.col] = c; }
      else if (f.type === 'list' || f.type === 'idlist') out[f.col] = v.split(',').map((x) => x.trim()).filter(Boolean);
      else out[f.col] = v;
    }
    return out;
  }
  /** Abre um formulário no diálogo secundário; onSave(body) → promessa. */
  function formDialog(titulo, fields, row, onSave, { creating = false, intro = '', botao = 'Salvar' } = {}) {
    const body = openSub(titulo, `${intro ? `<p class="ds-hint">${intro}</p>` : ''}<form class="ds-form fm-form" novalidate><div class="ds-form-grid">${fieldsHtml(fields, row || {}, { creating })}</div>
      <p class="ds-field-error" data-msg role="alert"></p><div class="ds-form-actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">${esc(botao)}</button></div></form>`);
    const form = body.querySelector('form');
    form.querySelector('[data-cancel]').onclick = () => sub.close();
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!dsFormValidar(form)) return;
      let data;
      try { data = readFields(form, fields); } catch (x) { form.querySelector('[data-msg]').textContent = x.message; return; }
      try { await dsBusy(form.querySelector('.btn.primary'), onSave(data)); sub.close(); } catch (x) { dsFormErroServidor(form, x, form.querySelector('[data-msg]')); }
    };
    return form;
  }

  // ------------------------------------------------------------------ lista de masters
  async function renderMasters() {
    const el = pane('fmMasters');
    dsLoading(el);
    const f = fm.filtroMaster || {};
    let list; let resp219;
    try { resp219 = await api(`/api/fleet-master/masters?${new URLSearchParams(f)}`); ({ list } = resp219); } catch (e) { return dsError(el, e, renderMasters); }
    el.innerHTML = `<form class="ds-toolbar fm-filtros" id="fmMF">
        <label>Busca <input name="q" value="${esc(f.q || '')}" placeholder="nº, cliente, CPF/CNPJ"></label>
        <label>Situação <select name="status"><option value="">Todas</option>${Object.entries(fm.meta.master_status).map(([k, l]) => `<option value="${k}"${f.status === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label>Tipo <select name="kind"><option value="">Fleet e CaaS</option><option value="fleet"${f.kind === 'fleet' ? ' selected' : ''}>Fleet</option><option value="caas"${f.kind === 'caas' ? ' selected' : ''}>CaaS</option></select></label>
        <button class="btn">Filtrar</button>${fm.meta.can.editar ? '<button type="button" class="btn primary" id="fmNovo">+ Novo contrato master</button>' : ''}</form>
      <div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Nº</th><th>Descrição / cliente</th><th>Tipo</th><th>Empresa</th><th>Vigência</th><th>Renovação</th><th>Abertos</th><th>Situação</th><th></th></tr></thead><tbody>
      ${list.map((m) => `<tr><td class="ds-num">${m.number}</td><td><b>${esc(m.description)}</b><br><small class="muted">${esc(m.customer_name)} · ${esc(fmtDoc(m.customer_doc))}</small></td><td>${m.kind === 'caas' ? 'CaaS' : 'Fleet'}</td>
        <td>${esc(m.entity_name || '—')}</td><td>${brDt(m.start_date)} a ${brDt(m.end_date)}</td><td>${esc(m.renewal_label || '')}</td><td class="ds-num">${m.open_contracts}</td><td>${badge(m.status, m.status_label)}</td>
        <td><button class="btn small" type="button" data-open="${m.id}">Abrir</button></td></tr>`).join('')}</tbody></table></div>`;
    window.avisoTeto?.(el.querySelector('.ds-table-wrap'), resp219, 'contratos master', 'Aparecem os de número mais alto. Para achar os demais, escolha a situação ou o tipo, ou procure pelo número, cliente ou CPF/CNPJ — a procura olha todos.'); // 219 (P-215a)
    if (!list.length) dsEmpty(el.querySelector('.ds-table-wrap'), { icone: '📑', titulo: 'Nenhum contrato master', texto: 'Cadastre o primeiro contrato master (ou importe os do LOCAVIA pela Migração quando o importador existir).' });
    el.querySelector('#fmMF').onsubmit = (e) => { e.preventDefault(); fm.filtroMaster = Object.fromEntries(new FormData(e.target)); renderMasters(); };
    el.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => { fm.master = Number(b.dataset.open); renderMaster(fm.master); }));
    const nv = el.querySelector('#fmNovo');
    if (nv) nv.onclick = () => {
      const fields = fm.meta.master_sections.filter((s) => ['principal', 'cliente', 'rescisao'].includes(s.id)).flatMap((s) => s.fields);
      formDialog('Novo contrato master', fields, {}, async (body) => { const m = await api('/api/fleet-master/masters', { method: 'POST', body }); dsToast(`Contrato master nº ${m.number} criado`); fm.master = m.id; renderMaster(m.id); }, { creating: true, intro: 'Os demais dados (faturamento, operações, pessoas, itens, impostos, pagamentos) ficam nas abas do contrato depois de salvar.' });
    };
  }

  // ------------------------------------------------------------------ detalhe do master
  const SUBTABS = [['dados', '📝 Dados'], ['pessoas', '👥 Pessoas'], ['grupo', '🏢 Grupo faturamento'], ['itens', '🚗 Itens e placas'], ['impostos', '🧮 Impostos'], ['pagamentos', '💳 Pagamentos'], ['contratos', '📄 Contratos'], ['faturas', '🧾 Faturas'], ['anexos', '📎 Anexos'], ['historico', '🕘 Histórico']];
  async function renderMaster(id, subtab = fm.subtab || 'dados') {
    fm.subtab = subtab;
    const el = pane('fmMasters');
    let m;
    try { m = await api(`/api/fleet-master/masters/${id}`); } catch (e) { fm.master = null; return dsError(el, e, renderMasters); }
    const ed = m.can.editar && !['encerrado', 'cancelado', 'liquidado_com_compra', 'liquidado_sem_compra'].includes(m.status);
    el.innerHTML = `<div class="fm-head"><button type="button" class="btn small" data-back>← Contratos master</button>
        <h3>Contrato master nº ${m.number} — ${esc(m.description)}</h3>${badge(m.status, m.status_label)}</div>
      <p class="muted">${esc(m.customer_name)} · ${esc(fmtDoc(m.customer_doc))} · ${esc(m.entity_name || 'sem empresa')} · ${m.kind === 'caas' ? 'Carro por assinatura' : 'Terceirização de frota'} · ${esc(m.renewal_label || '')}</p>
      ${m.bloqueio.count ? `<div class="ds-alert ${m.bloqueio.blocked ? 'danger' : 'warn'}" role="status"><div><strong>${m.bloqueio.blocked ? '⛔ Cliente inadimplente — BLOQUEADO' : '⚠️ Cliente inadimplente — desbloqueado pelo administrador'}</strong>
        ${m.bloqueio.count} cobrança(s) vencida(s), ${money(m.bloqueio.overdue_cents)} desde ${brDt(m.bloqueio.oldest_due)}. ${m.bloqueio.blocked ? 'Não gera contrato nem abre ciclo novo até pagar ou o administrador desbloquear.' : `Motivo: ${esc(m.bloqueio.unblock.reason)}${m.bloqueio.unblock.until ? ` (até ${brDt(m.bloqueio.unblock.until)})` : ''}.`}</div>
        ${m.can.admin ? (m.bloqueio.blocked ? '<button type="button" class="btn" data-a="desbloquear">Desbloquear (administrador)</button>' : '<button type="button" class="btn" data-a="rebloquear">Encerrar desbloqueio</button>') : ''}</div>` : ''}
      <p class="ds-hint">Taxa administrativa: ${m.admin_fee.kind === 'pct' ? pct(m.admin_fee.value) : m.admin_fee.kind === 'valor' ? money(m.admin_fee.value) : 'isento'}${m.admin_fee.padrao ? ' (padrão da empresa)' : ' (própria deste cliente)'}.</p>
      <div class="ds-toolbar fm-acoes">
        ${ed ? '<button type="button" class="btn primary" data-a="gerar">Gerar contratos</button>' : ''}
        ${m.can.faturar ? '<button type="button" class="btn" data-a="primeira">Gerar primeira cobrança</button>' : ''}
        ${m.can.editar || m.can.encerrar ? '<button type="button" class="btn" data-a="situacao">Alterar situação</button>' : ''}
        <a class="btn" href="/api/fleet-master/masters/${m.id}/imprimir" target="_blank" rel="noopener">🖨️ Imprimir</a>
        ${m.can.editar ? '<button type="button" class="btn" data-a="email">✉️ Enviar por e-mail</button>' : ''}
        ${ed && !m.contracts.length ? '<button type="button" class="btn danger" data-a="excluir">Excluir</button>' : ''}
      </div>
      <nav class="tabs fm-subtabs" aria-label="Abas do contrato master">${SUBTABS.map(([k, l]) => `<button type="button" data-sub="${k}" class="${k === subtab ? 'active' : ''}">${l}</button>`).join('')}</nav>
      <div class="fm-subpane"></div>`;
    el.querySelector('[data-back]').onclick = () => { fm.master = null; fm.subtab = 'dados'; renderMasters(); };
    el.querySelectorAll('[data-sub]').forEach((b) => (b.onclick = () => renderMaster(id, b.dataset.sub)));
    const acts = { gerar: () => gerarContratos(m), primeira: () => primeiraCobranca(m), situacao: () => alterarSituacao(m), email: () => enviarEmail(`/api/fleet-master/masters/${m.id}/email`, m.customer_email), excluir: () => excluirMaster(m), desbloquear: () => desbloquear(m), rebloquear: () => rebloquear(m) };
    el.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => acts[b.dataset.a]()));
    const sp = el.querySelector('.fm-subpane');
    ({ dados: subDados, pessoas: subChild, grupo: subChild, impostos: subChild, pagamentos: subChild, itens: subItens, contratos: subContratos, faturas: subFaturas, anexos: subAnexos, historico: subHistorico })[subtab](sp, m, ed, subtab);
  }
  const reload = () => renderMaster(fm.master, fm.subtab);

  function subDados(sp, m, ed) {
    const fmtVal = (f, v) => {
      if (f.type === 'bool') return v ? 'Sim' : 'Não';
      if (f.type === 'enum') return f.options[v] || '—';
      if (f.type === 'money') return money(v);
      if (f.type === 'pct') return pct(v);
      if (f.type === 'date' || f.type === 'datetime') return brDt(v);
      if (f.type === 'doc') return fmtDoc(v) || '—';
      if (f.type === 'entity') return m.entity_name || '—';
      if (f.type === 'unit') return fm.meta.units.find((u) => u.id === v)?.name || '—';
      return v == null || v === '' ? '—' : String(v);
    };
    sp.innerHTML = fm.meta.master_sections.map((s) => `<section class="ds-card fm-sec"><div class="fm-sec-head"><h4 class="ds-section-title">${esc(s.label)}</h4>${ed ? `<button type="button" class="btn small" data-edit="${s.id}">Alterar</button>` : ''}</div>
      <dl class="fm-dl">${s.fields.map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(fmtVal(f, m[f.col]))}</dd>`).join('')}</dl></section>`).join('')
      + (m.purchase_option_cents != null ? `<p>Opção de compra: <b>${money(m.purchase_option_cents)}</b></p>` : '') + (m.status_note ? `<p class="muted">Última mudança de situação: ${esc(m.status_note)}</p>` : '');
    sp.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => {
      const s = fm.meta.master_sections.find((x) => x.id === b.dataset.edit);
      formDialog(`Alterar — ${s.label}`, s.fields, m, async (body) => { await api(`/api/fleet-master/masters/${m.id}`, { method: 'PUT', body }); dsToast('Contrato master atualizado'); reload(); });
    }));
  }

  function childTable(kind, rows, ed, parentId) {
    const spec = fm.meta.children[kind];
    const cols = spec.fields.filter((f) => !['long', 'list'].includes(f.type)).slice(0, 7);
    const cell = (f, v) => (f.type === 'bool' ? (v ? 'Sim' : '') : f.type === 'money' ? money(v) : f.type === 'pct' ? pct(v) : f.type === 'enum' ? (f.options[v] || '') : f.type === 'doc' ? fmtDoc(v) : f.type === 'datetime' ? brDt(v) : f.type === 'tariff' ? (fm.meta.tariffs.find((t) => t.id === v)?.description || '') : f.type === 'model' ? '' : (v ?? ''));
    return `<div class="fm-child" data-kind="${kind}" data-parent="${parentId}"><div class="fm-sec-head"><h4 class="ds-section-title">${esc(spec.label)}</h4>${ed ? `<button type="button" class="btn small" data-add="${kind}" data-parent="${parentId}">+ Incluir</button>` : ''}</div>
      <div class="ds-table-wrap"><table class="ds-table"><thead><tr>${cols.map((f) => `<th>${esc(f.label)}</th>`).join('')}<th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr>${cols.map((f) => `<td>${esc(cell(f, r[f.col]))}</td>`).join('')}<td class="fm-row-acts">${ed ? `<button type="button" class="btn small" data-ed="${kind}:${r.id}">Alterar</button><button type="button" class="btn small danger" data-rm="${kind}:${r.id}">Remover</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="${cols.length + 1}" class="muted">Nada cadastrado.</td></tr>`}
      </tbody></table></div></div>`;
  }
  function bindChildren(sp, rowsByKind) {
    sp.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => {
      const spec = fm.meta.children[b.dataset.add];
      formDialog(`Incluir — ${spec.label}`, spec.fields, {}, async (body) => { await api(`/api/fleet-master/filhos/${b.dataset.add}/${b.dataset.parent}`, { method: 'POST', body }); dsToast('Incluído'); reload(); }, { creating: true });
    }));
    sp.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => {
      const [kind, id] = b.dataset.ed.split(':');
      const spec = fm.meta.children[kind];
      const row = rowsByKind(kind).find((r) => r.id === Number(id));
      formDialog(`Alterar — ${spec.label}`, kind === 'veiculos' ? spec.fields.filter((f) => f.col !== 'plate') : spec.fields, row, async (body) => { await api(`/api/fleet-master/filhos/${kind}/item/${id}`, { method: 'PUT', body }); dsToast('Alterado'); reload(); });
    }));
    sp.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = async () => {
      const [kind, id] = b.dataset.rm.split(':');
      if (!(await dsConfirm({ titulo: T, texto: 'Remover este registro? Fica anotado no histórico do contrato.', confirmar: 'Remover', perigo: true }))) return;
      try { await api(`/api/fleet-master/filhos/${kind}/item/${id}`, { method: 'DELETE' }); dsToast('Removido'); reload(); } catch (e) { err(e); }
    }));
  }
  function subChild(sp, m, ed, kind) {
    sp.innerHTML = childTable(kind, m[kind], ed, m.id) + (kind === 'impostos' ? '<p class="ds-hint">Registro dos impostos do contrato. A retenção calculada na fatura depende da orientação do contador.</p>' : '')
      + (kind === 'pagamentos' ? '<p class="ds-hint">Cartão: guarde só os 4 últimos dígitos. A forma marcada como principal define a regra de vencimento no fim de semana das faturas. Boleto registrado depende da integração com o banco, ainda não ligada.</p>' : '');
    bindChildren(sp, (k) => m[k]);
  }
  function subItens(sp, m, ed) {
    sp.innerHTML = childTable('itens', m.itens, ed, m.id) + m.itens.map((it) => `<section class="ds-card fm-sec"><h4 class="ds-section-title">🚗 ${esc(it.model_name)} — qtde ${it.qty} · ${money(it.period_cents)} por período · total nominal ${money(it.nominal_total_cents)}</h4>
        <p class="muted">Franquia ${it.franchise_km || 0} km · ${money(it.km_cents)}/km excedente · hora extra ${money(it.extra_hour_cents)} · retirada: ${esc(it.pickup_location || '—')}${it.repair_location ? ` · reparo: ${esc(it.repair_location)}` : ''}${it.equipment?.length ? ` · equipamentos: ${esc(it.equipment.join(', '))}` : ''}</p>
        ${childTable('servicos', it.services, ed, it.id)}${childTable('veiculos', it.vehicles, ed, it.id)}</section>`).join('');
    bindChildren(sp, (k) => (k === 'itens' ? m.itens : m.itens.flatMap((i) => (k === 'servicos' ? i.services : i.vehicles))));
  }
  function contractsTable(list, { select = false } = {}) {
    return `<div class="ds-table-wrap"><table class="ds-table fm-contracts"><thead><tr>${select ? '<th><input type="checkbox" data-all aria-label="Marcar todos"></th>' : ''}<th>Contrato</th><th>Cliente</th><th>Placa</th><th>Início</th><th>Término</th><th>Período</th><th>Calculado</th><th>Situação</th><th>Pendências</th><th></th></tr></thead><tbody>
      ${list.map((c) => `<tr>${select ? `<td><input type="checkbox" data-sel="${c.id}" aria-label="Marcar ${esc(c.plate)}"${fm.sel.has(c.id) ? ' checked' : ''}></td>` : ''}<td class="ds-num">${c.master_number ?? ''}${c.master_number ? '/' : ''}${c.seq}</td><td>${esc(c.customer_name || '')}</td><td><b>${esc(c.plate)}</b><br><small class="muted">${esc(c.model_name || '')}</small></td>
        <td>${brDt(c.start_at)}</td><td>${brDt(c.end_at)}</td><td class="ds-num">${money(c.period_cents)}</td><td class="ds-num">${c.calc_total_cents != null ? money(c.calc_total_cents) : '—'}${c.cycle_closed_at ? ' 🔒' : ''}</td>
        <td>${badge(c.status, c.status_label)}</td><td>${c.pendencias.map((p) => dsBadge(p, 'warn')).join(' ')}</td><td><button type="button" class="btn small" data-c="${c.id}">Abrir</button></td></tr>`).join('') || `<tr><td colspan="${select ? 11 : 10}" class="muted">Nenhum contratinho.</td></tr>`}
      </tbody></table></div>`;
  }
  function subContratos(sp, m) {
    sp.innerHTML = `<h4 class="ds-section-title">Placas no contrato</h4><div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Placa</th><th>Disponibilização</th><th>Entrega</th><th>Término</th><th>Contratinhos</th></tr></thead><tbody>
      ${m.plates.map((p) => `<tr><td><b>${esc(p.plate)}</b></td><td>${brDt(p.available_at)}</td><td>${brDt(p.delivered_at)}</td><td>${brDt(p.end_at)}</td><td class="ds-num">${p.contracts}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Gere os contratos para ver as placas aqui.</td></tr>'}</tbody></table></div>
      <h4 class="ds-section-title">Contratinhos (um por placa e por ciclo)</h4>${contractsTable(m.contracts.map((c) => ({ ...c, master_number: m.number, customer_name: m.customer_name })))}`;
    sp.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => openContract(Number(b.dataset.c))));
  }
  function subFaturas(sp, m) {
    sp.innerHTML = `<div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Nº</th><th>Tipo</th><th>Documento</th><th>Placa</th><th>Emissão</th><th>Vencimento</th><th>Total</th><th>Situação</th><th></th></tr></thead><tbody>
      ${m.billings.map((x) => `<tr><td class="ds-num">${x.number}</td><td>${esc(x.kind_label)}</td><td>${esc(x.doc_label)}${x.doc_number ? ` nº ${x.doc_number}` : ''}${x.invoice_id ? ` (fatura nº ${esc(x.fatura_vigente?.number ?? x.invoice_id)})` : ''}${x.faturas_substituidas?.length ? `<br><small class="muted">🔁 substituiu ${x.faturas_substituidas.map((f) => `nº ${esc(f.number)}`).join(', ')}</small>` : ''}</td><td>${esc(x.plate || 'todas')}</td><td>${brDt(x.issue_date)}</td><td>${brDt(x.due_date)}</td><td class="ds-num">${money(x.total_cents)}</td><td>${badge(x.status, x.status)}</td><td><button type="button" class="btn small" data-b="${x.id}">Abrir</button></td></tr>`).join('') || '<tr><td colspan="9" class="muted">Nenhuma fatura deste contrato.</td></tr>'}
      </tbody></table></div><h4 class="ds-section-title">Medições</h4><div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Nº</th><th>Período</th><th>Total</th><th>Situação</th><th></th></tr></thead><tbody>
      ${m.measurements.map((x) => `<tr><td class="ds-num">${x.number}</td><td>${brDt(x.period_from)} a ${brDt(x.period_to)}</td><td class="ds-num">${money(x.total_cents)}</td><td>${badge(x.status, x.status_label)}</td><td><button type="button" class="btn small" data-me="${x.id}">Abrir</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhuma medição.</td></tr>'}</tbody></table></div>`;
    sp.querySelectorAll('[data-b]').forEach((b) => (b.onclick = () => openBilling(Number(b.dataset.b))));
    sp.querySelectorAll('[data-me]').forEach((b) => (b.onclick = () => openMeasurement(Number(b.dataset.me))));
  }
  function subAnexos(sp, m, ed) {
    sp.innerHTML = `${ed ? `<form class="ds-toolbar" id="fmAnx"><label>Arquivo (PDF ou imagem, até 10 MB) <input type="file" name="file" accept=".pdf,image/*" required></label><button class="btn">Anexar</button></form>` : ''}
      <ul class="fm-anexos">${m.attachments.map((a) => `<li><a href="/api/fleet-master/anexos/${a.id}" target="_blank" rel="noopener">📎 ${esc(a.file_name)}</a> <small class="muted">${Math.ceil(a.size / 1024)} KB · ${ts(a.created_at)}</small></li>`).join('') || '<li class="muted">Nenhum anexo.</li>'}</ul>
      <p class="ds-hint">Arquivos guardados cifrados. Assinatura digital do contrato depende do provedor de assinatura digital, ainda não contratado.</p>`;
    const f = sp.querySelector('#fmAnx');
    if (f) f.onsubmit = async (e) => { e.preventDefault(); try { await dsBusy(f.querySelector('button'), api(`/api/fleet-master/masters/${m.id}/anexos`, { method: 'POST', body: new FormData(f) })); dsToast('Anexado'); reload(); } catch (x) { err(x); } };
  }
  function subHistorico(sp, m) {
    sp.innerHTML = `<div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Detalhe</th></tr></thead><tbody>
      ${m.history.map((h) => `<tr><td>${ts(h.at)}</td><td>${esc(h.user_name || '')}</td><td>${esc(h.action.replace(/_/g, ' '))}</td><td>${esc(h.detail || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Sem histórico.</td></tr>'}</tbody></table></div>`;
  }

  // ------------------------------------------------------------------ ações do master
  function gerarContratos(m) {
    const vs = m.itens.flatMap((i) => i.vehicles.filter((v) => !v.contracts).map((v) => ({ ...v, model: i.model_name })));
    if (!vs.length) return dsAlert({ titulo: T, texto: 'Inclua as placas na aba "Itens e placas" (Veículos) antes de gerar os contratos.', tipo: 'warn' });
    const body = openSub('Gerar contratos', `<form class="ds-form" novalidate><p class="ds-hint">Um contratinho por placa. Aceita datas passadas (contratos em andamento vindos do LOCAVIA). Renovação: ${esc(m.renewal_label)}.</p><div class="ds-form-grid">
      ${dsFormCampo('Data hora início do 1º contrato', '<input type="datetime-local" name="start_at" required>', { obrigatorio: true })}
      ${dsFormCampo('Data hora término do 1º contrato', '<input type="datetime-local" name="end_at">', { dica: 'Vazio = calculado pela renovação do master' })}
      <div class="ds-field fm-bool"><label class="ds-check fm-check"><input type="checkbox" name="alongar"> <span>Alongar o 1º contrato (mensal: até o fim do mês seguinte)</span></label></div>
      ${dsFormCampo('Vigência', '<input type="number" min="1" name="validity">', { dica: 'Só se o master ainda não tem data de término' })}
      ${dsFormCampo('Unidade da vigência', '<select name="validity_unit"><option value="meses">meses</option><option value="dias">dias</option></select>')}
      <div class="ds-field fm-bool"><label class="ds-check fm-check"><input type="checkbox" name="gerar_movimentacao"> <span>Gerar movimentação (saída do carro)</span></label></div>
      ${dsFormCampo('Data hora movimentação', '<input type="datetime-local" name="movement_at">')}
      ${dsFormCampo('Data hora disponibilização', '<input type="datetime-local" name="available_at">')}
      ${dsFormCampo('Data hora entrega / considerada', '<input type="datetime-local" name="delivered_at">')}
      </div><fieldset class="fm-veiculos"><legend>Veículos</legend>${vs.map((v) => `<label class="ds-check fm-check"><input type="checkbox" name="v" value="${v.id}" checked> <span><b>${esc(v.plate)}</b> — ${esc(v.model)}${v.driver_name ? ` · ${esc(v.driver_name)}` : ''}</span></label>`).join('')}</fieldset>
      <p class="ds-field-error" data-msg role="alert"></p><div class="ds-form-actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">Gerar</button></div></form>`);
    const form = body.querySelector('form');
    form.querySelector('[data-cancel]').onclick = () => sub.close();
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!dsFormValidar(form)) return;
      const fd = new FormData(form);
      const b = { start_at: fd.get('start_at'), end_at: fd.get('end_at'), alongar: fd.get('alongar') ? 1 : 0, validity: fd.get('validity'), validity_unit: fd.get('validity_unit'), gerar_movimentacao: fd.get('gerar_movimentacao') ? 1 : 0, movement_at: fd.get('movement_at'), available_at: fd.get('available_at'), delivered_at: fd.get('delivered_at'), vehicles: fd.getAll('v') };
      try { const r = await dsBusy(form.querySelector('.btn.primary'), api(`/api/fleet-master/masters/${m.id}/gerar-contratos`, { method: 'POST', body: b })); sub.close(); dsToast(`${r.created.length} contrato(s) gerado(s)`); renderMaster(m.id, 'contratos'); } catch (x) { dsFormErroServidor(form, x, form.querySelector('[data-msg]')); }
    };
  }
  async function primeiraCobranca(m) {
    if (!(await dsConfirm({ titulo: T, texto: `Gerar a primeira cobrança (fatura antecipada) de todos os contratinhos abertos do contrato ${m.number}? Fica em RASCUNHO para aprovação.`, confirmar: 'Gerar rascunho' }))) return;
    try { const r = await api(`/api/fleet-master/masters/${m.id}/primeira-cobranca`, { method: 'POST', body: {} }); dsToast(`${r.drafts.length} rascunho(s) gerado(s)`); renderMaster(m.id, 'faturas'); } catch (e) { err(e); }
  }
  async function alterarSituacao(m) {
    const st = await dsEscolher({ titulo: 'Alterar situação', texto: 'Encerrado, Liquidado e Cancelado exigem todos os contratinhos faturados ou cancelados.', valor: m.status, opcoes: Object.entries(fm.meta.master_status).filter(([k]) => k !== m.status).map(([k, l]) => ({ valor: k, rotulo: l })) });
    if (!st) return;
    const b = { status: st };
    if (st === 'cancelado' || st.startsWith('liquidado') || st === 'encerrado') {
      const note = await dsPrompt({ titulo: 'Alterar situação', rotulo: 'Motivo / observação', obrigatorio: st === 'cancelado', min: st === 'cancelado' ? 5 : 0 });
      if (note === null) return;
      b.note = note;
    }
    if (st === 'liquidado_com_compra') {
      const v = await dsPrompt({ titulo: 'Opção de compra', rotulo: 'Valor da opção de compra (R$)', tipo: 'text', obrigatorio: false, placeholder: '0,00' });
      if (v === null) return;
      const c = toCents(v); if (c === 'x') return dsToast('Valor inválido', 'danger'); b.purchase_option_cents = c;
    }
    try { await api(`/api/fleet-master/masters/${m.id}/situacao`, { method: 'POST', body: b }); dsToast('Situação alterada'); reload(); } catch (e) { err(e); }
  }
  async function enviarEmail(url, def) {
    const to = await dsPrompt({ titulo: 'Enviar por e-mail', rotulo: 'E-mail', tipo: 'email', valor: def || '' });
    if (!to) return;
    try { await api(url, { method: 'POST', body: { to } }); dsToast('E-mail enviado'); } catch (e) { err(e); }
  }
  async function desbloquear(m) {
    const reason = await dsPrompt({ titulo: 'Desbloquear cliente inadimplente', texto: `${m.customer_name}: ${money(m.bloqueio.overdue_cents)} vencidos. O desbloqueio fica auditado.`, rotulo: 'Motivo', min: 5, confirmar: 'Desbloquear' });
    if (!reason) return;
    const until = await dsPrompt({ titulo: 'Desbloquear cliente inadimplente', rotulo: 'Vale até (opcional)', tipo: 'date', obrigatorio: false });
    if (until === null) return;
    try { await api('/api/fleet-master/desbloqueios', { method: 'POST', body: { doc: m.customer_doc, reason, until } }); dsToast('Cliente desbloqueado'); reload(); } catch (e) { err(e); }
  }
  async function rebloquear(m) {
    if (!(await dsConfirm({ titulo: T, texto: 'Encerrar o desbloqueio? O cliente volta a ficar bloqueado enquanto estiver inadimplente.', confirmar: 'Encerrar', perigo: true }))) return;
    try { await api(`/api/fleet-master/desbloqueios/${m.bloqueio.unblock.id}/encerrar`, { method: 'POST', body: {} }); dsToast('Desbloqueio encerrado'); reload(); } catch (e) { err(e); }
  }
  async function excluirMaster(m) {
    if (!(await dsConfirm({ titulo: T, texto: `Excluir o contrato master nº ${m.number}? Só é possível sem contratinhos gerados; fica no histórico.`, confirmar: 'Excluir', perigo: true }))) return;
    try { await api(`/api/fleet-master/masters/${m.id}`, { method: 'DELETE' }); dsToast('Excluído'); fm.master = null; renderMasters(); } catch (e) { err(e); }
  }

  // ------------------------------------------------------------------ contratinho
  async function openContract(id) {
    let c;
    try { c = await api(`/api/fleet-master/contratos/${id}`); } catch (e) { return err(e); }
    const can = fm.meta.can;
    const ab = c.status === 'aberto';
    const linhas = c.calc ? `<h4 class="ds-section-title">Resumo da locação (cálculo de ${ts(c.calc_at)})</h4><div class="ds-table-wrap"><table class="ds-table"><tbody>${c.calc.lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="ds-num">${money(l.cents)}</td></tr>`).join('')}<tr><th>Total</th><th class="ds-num">${money(c.calc.total_cents)}</th></tr></tbody></table></div>` : '';
    const body = openSub(`Contrato ${c.master.number}/${c.seq} — ${c.plate}`, `<p>${badge(c.status, c.status_label)} ${c.pendencias.map((p) => dsBadge(p, 'warn')).join(' ')}</p>
      <dl class="fm-dl"><dt>Cliente</dt><dd>${esc(c.master.customer_name)} · ${esc(fmtDoc(c.master.customer_doc))}</dd><dt>Período</dt><dd>${brDt(c.start_at)} a ${brDt(c.end_at)}</dd>
      <dt>Valor período</dt><dd>${money(c.period_cents)}${c.discount_pct_e2 ? ` · desconto ${pct(c.discount_pct_e2)}` : ''}${c.discount_cents ? ` · desconto ${money(c.discount_cents)}` : ''}</dd>
      <dt>Franquia</dt><dd>${c.franchise_km || 0} km · ${money(c.km_cents)}/km${c.km_carry_in ? ` · ${c.km_carry_in} km acumulados` : ''}</dd><dt>Hora extra</dt><dd>${money(c.extra_hour_cents)}</dd>
      <dt>Saída</dt><dd>${brDt(c.moved_out_at)}${c.start_km != null ? ` · ${c.start_km} km` : ''}${c.fuel_out ? ` · ${esc(c.fuel_out)}` : ''}</dd><dt>Devolução</dt><dd>${brDt(c.returned_at)}${c.return_km != null ? ` · ${c.return_km} km` : ''}${c.return_fuel ? ` · ${esc(c.return_fuel)}` : ''}</dd>
      <dt>Condutor</dt><dd>${esc(c.driver_name || '—')}</dd><dt>Combustível (litro)</dt><dd>${money(c.fuel_price_cents)}</dd><dt>Adiantamento</dt><dd>${money(c.advance_cents)} (usado ${money(c.advance_used_cents)})</dd>
      ${c.close_reason ? `<dt>Motivo encerramento</dt><dd>${esc(c.close_reason)}</dd>` : ''}${c.cancel_reason ? `<dt>Motivo cancelamento</dt><dd>${esc(c.cancel_reason)}</dd>` : ''}${c.no_renew_reason ? `<dt>Não renovou</dt><dd>${esc(c.no_renew_reason)}</dd>` : ''}</dl>
      ${linhas}
      ${c.substitutions.length ? `<h4 class="ds-section-title">Substituições</h4><ul>${c.substitutions.map((s) => `<li>${brDt(s.at)}: ${esc(s.old_plate)} (${s.old_km ?? '—'} km) → ${esc(s.new_plate)} (${s.new_km ?? '—'} km) — ${esc(s.reason)}</li>`).join('')}</ul>` : ''}
      ${c.billings.length ? `<h4 class="ds-section-title">Faturamento</h4><ul>${c.billings.map((x) => `<li>${esc(x.kind_label)} — ${esc(x.doc_label)} ${x.doc_number ? `nº ${x.doc_number}` : ''} · ${money(x.cents)} · ${esc(x.status)}</li>`).join('')}</ul>` : ''}
      <div class="ds-toolbar fm-acoes">
        ${ab && can.editar ? '<button type="button" class="btn" data-x="saida">Movimentar: saída</button><button type="button" class="btn" data-x="entrada">Movimentar: entrada</button><button type="button" class="btn" data-x="editar">Editar</button><button type="button" class="btn" data-x="substituir">Substituir veículo</button><button type="button" class="btn" data-x="combustivel">Preço do combustível</button>' : ''}
        ${ab && can.encerrar ? '<button type="button" class="btn primary" data-x="encerrar">Encerrar contrato</button>' : ''}
        ${c.status === 'fechado' && can.encerrar ? '<button type="button" class="btn" data-x="reabrir">Reabrir</button>' : ''}
        ${c.status === 'faturado' && !c.renewed_to_id && !c.close && can.editar ? '<button type="button" class="btn" data-x="renovar">Renovar ciclo</button>' : ''}
        ${['aberto', 'fechado'].includes(c.status) && can.encerrar ? '<button type="button" class="btn danger" data-x="cancelar">Cancelar</button>' : ''}
        <a class="btn" href="/api/fleet-master/contratos/${c.id}/imprimir" target="_blank" rel="noopener">🖨️ Imprimir</a>
        ${can.editar ? '<button type="button" class="btn" data-x="email">✉️ E-mail</button>' : ''}
      </div>`);
    const after = (msg) => { dsToast(msg); openContract(c.id); if (fm.master) reload(); if (fm.tab === 'fmFaturar') renderFaturar(); };
    const X = {
      saida: () => movimentar(c, 'saida', after), entrada: () => movimentar(c, 'entrada', after),
      editar: () => formDialog(`Editar contrato ${c.master.number}/${c.seq}`, fm.meta.contract_fields, c, async (b) => { await api(`/api/fleet-master/contratos/${c.id}`, { method: 'PUT', body: b }); setTimeout(() => after('Contratinho atualizado'), 0); }),
      substituir: () => substituir(c, after),
      combustivel: async () => { const v = await dsPrompt({ titulo: 'Preço do combustível', rotulo: 'Preço do litro (R$)', tipo: 'text', valor: fromCents(c.fuel_price_cents) }); if (!v) return; const ct = toCents(v); if (ct === 'x' || !ct) return dsToast('Valor inválido', 'danger'); try { await api(`/api/fleet-master/contratos/${c.id}/combustivel`, { method: 'POST', body: { fuel_price_cents: ct } }); after('Preço atualizado'); } catch (e) { err(e); } },
      encerrar: () => encerrar(c, after),
      reabrir: async () => { if (!(await dsConfirm({ titulo: T, texto: 'Reabrir o contratinho encerrado? Só é possível sem faturamento.' }))) return; try { await api(`/api/fleet-master/contratos/${c.id}/reabrir`, { method: 'POST', body: {} }); after('Reaberto'); } catch (e) { err(e); } },
      cancelar: async () => { const reason = await dsPrompt({ titulo: 'Cancelar contratinho', rotulo: 'Motivo', min: 5, perigo: true, confirmar: 'Cancelar contratinho' }); if (!reason) return; try { await api(`/api/fleet-master/contratos/${c.id}/cancelar`, { method: 'POST', body: { reason } }); after('Cancelado'); } catch (e) { err(e); } },
      email: () => enviarEmail(`/api/fleet-master/contratos/${c.id}/email`, ''),
      renovar: async () => { try { const n = await api(`/api/fleet-master/contratos/${c.id}/renovar`, { method: 'POST', body: {} }); dsToast(`Ciclo ${n.seq} aberto`); openContract(n.id); if (fm.master) reload(); } catch (e) { err(e); } },
    };
    body.querySelectorAll('[data-x]').forEach((b) => (b.onclick = () => X[b.dataset.x]()));
  }
  const FUEL = () => `<select name="fuel"><option value="">—</option>${Object.entries(fm.meta.fuel_levels).map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('')}</select>`;
  function simpleForm(titulo, campos, botao, onSave) {
    const body = openSub(titulo, `<form class="ds-form" novalidate><div class="ds-form-grid">${campos}</div><p class="ds-field-error" data-msg role="alert"></p><div class="ds-form-actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">${esc(botao)}</button></div></form>`);
    const form = body.querySelector('form');
    form.querySelector('[data-cancel]').onclick = () => sub.close();
    form.onsubmit = async (e) => { e.preventDefault(); if (!dsFormValidar(form)) return; try { await dsBusy(form.querySelector('.btn.primary'), onSave(Object.fromEntries(new FormData(form)), form)); } catch (x) { dsFormErroServidor(form, x, form.querySelector('[data-msg]')); } };
    return form;
  }
  function movimentar(c, tipo, after) {
    simpleForm(`Movimentar (${tipo === 'saida' ? 'saída / entrega' : 'entrada / devolução'}) — ${c.plate}`,
      `${dsFormCampo('Data hora', '<input type="datetime-local" name="at" required>', { obrigatorio: true })}${dsFormCampo('Hodômetro (km)', '<input type="number" min="0" name="km"' + (tipo === 'entrada' ? ' required' : '') + '>', { obrigatorio: tipo === 'entrada' })}${dsFormCampo('Combustível', FUEL())}`,
      'Registrar', async (b) => { await api(`/api/fleet-master/contratos/${c.id}/movimentar`, { method: 'POST', body: { ...b, tipo } }); after('Movimentação registrada'); });
  }
  function substituir(c, after) {
    simpleForm(`Substituir veículo — ${c.plate}`, `${dsFormCampo('Placa nova', '<input name="plate" maxlength="8" required placeholder="ABC1D23">', { obrigatorio: true })}${dsFormCampo('Data hora', '<input type="datetime-local" name="at">')}
      ${dsFormCampo('Km do carro que sai', '<input type="number" min="0" name="old_km">')}${dsFormCampo('Km do carro que entra', '<input type="number" min="0" name="new_km">')}${dsFormCampo('Motivo', '<textarea name="reason" rows="2" required></textarea>', { obrigatorio: true, cheio: true })}`,
    'Substituir', async (b) => { await api(`/api/fleet-master/contratos/${c.id}/substituir`, { method: 'POST', body: b }); after('Veículo substituído'); });
  }
  function encerrar(c, after) {
    const lista = (nome, rot) => `<fieldset class="fm-lista" data-lista="${nome}"><legend>${rot}</legend><div data-rows></div><button type="button" class="btn small" data-addrow>+ Incluir</button></fieldset>`;
    const form = simpleForm(`Encerrar contrato ${c.master.number}/${c.seq} — ${c.plate}`,
      `<p class="ds-hint ds-full">1) Confira a devolução; 2) informe os valores; 3) <b>Simular</b> mostra o resumo; 4) <b>Encerrar</b> grava (status Fechado, pronto para faturar; não renova).</p>
      ${dsFormCampo('Data hora devolução', `<input type="datetime-local" name="returned_at" value="${esc(c.returned_at ? c.returned_at.slice(0, 16) : '')}" required>`, { obrigatorio: true })}
      ${dsFormCampo('Hodômetro devolução (km)', `<input type="number" min="0" name="return_km" value="${c.return_km ?? ''}" required>`, { obrigatorio: true })}
      ${dsFormCampo('Combustível na devolução', FUEL().replace('name="fuel"', 'name="return_fuel"'))}
      ${dsFormCampo('Motivo de encerramento', '<input name="reason" required maxlength="300">', { obrigatorio: true })}
      ${dsFormCampo('Litros de combustível a cobrar', '<input type="number" min="0" step="0.01" name="fuel_liters">', { dica: 'Só se o master cobra combustível; usa o preço do litro do contratinho' })}
      ${dsFormCampo('Dias de preparação (diferença da diária)', '<input type="number" min="0" name="prep_days">', { dica: 'Só se o master cobra diferença da diária na devolução' })}
      ${lista('damages', 'Avarias')}${lista('adds', 'Repasses de custo (multas, guincho, etc.)')}${lista('discounts', 'Descontos (acima do limite da alçada exige aprovação)')}<p class="ds-hint ds-full">A taxa administrativa do contrato (padrão 20%) é somada sobre avarias e repasses.</p>
      ${dsFormCampo('Observações', '<textarea name="notes" rows="2"></textarea>', { cheio: true })}<div class="fm-resumo ds-full" data-resumo></div>`,
      'Encerrar', async (b, f) => { const body = collect(b, f); await api(`/api/fleet-master/contratos/${c.id}/encerrar`, { method: 'POST', body }); sub.close(); after('Contratinho encerrado'); });
    function collect(b, f) {
      const out = { ...b };
      for (const n of ['damages', 'adds', 'discounts']) out[n] = [...f.querySelectorAll(`[data-lista="${n}"] .fm-lrow`)].map((r) => ({ description: r.querySelector('[data-d]').value.trim(), cents: toCents(r.querySelector('[data-val]').value) })).filter((x) => x.description || x.cents);
      return out;
    }
    form.querySelectorAll('[data-addrow]').forEach((bt) => (bt.onclick = () => {
      const row = document.createElement('div');
      row.className = 'fm-lrow';
      row.innerHTML = '<input data-d placeholder="Descrição" aria-label="Descrição"><input data-val inputmode="decimal" placeholder="0,00" aria-label="Valor (R$)"><button type="button" class="icon" aria-label="Remover linha">✕</button>';
      row.querySelector('button').onclick = () => row.remove();
      bt.parentElement.querySelector('[data-rows]').appendChild(row);
    }));
    const sim = document.createElement('button');
    sim.type = 'button'; sim.className = 'btn'; sim.textContent = 'Simular';
    form.querySelector('.ds-form-actions').insertBefore(sim, form.querySelector('.btn.primary'));
    sim.onclick = async () => {
      if (!dsFormValidar(form)) return;
      try {
        const r = await dsBusy(sim, api(`/api/fleet-master/contratos/${c.id}/encerrar/simular`, { method: 'POST', body: collect(Object.fromEntries(new FormData(form)), form) }));
        form.querySelector('[data-resumo]').innerHTML = `<h4 class="ds-section-title">Resumo da locação</h4><div class="ds-table-wrap"><table class="ds-table"><tbody>${r.lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="ds-num">${money(l.cents)}</td></tr>`).join('')}<tr><th>Total</th><th class="ds-num">${money(r.total_cents)}</th></tr></tbody></table></div>`;
      } catch (x) { dsFormErroServidor(form, x, form.querySelector('[data-msg]')); }
    };
  }

  // ------------------------------------------------------------------ Faturar contrato master
  async function renderFaturar() {
    const el = pane('fmFaturar');
    const f = fm.filtroFat || { pending: '1' };
    dsLoading(el);
    let list; let resp219;
    try { resp219 = await api(`/api/fleet-master/contratos?${new URLSearchParams(f)}`); ({ list } = resp219); } catch (e) { return dsError(el, e, renderFaturar); }
    fm.sel = new Set([...fm.sel].filter((id) => list.some((c) => c.id === id)));
    const can = fm.meta.can;
    el.innerHTML = `<form class="ds-toolbar fm-filtros" id="fmFF">
        <label>Nº contrato master <input name="master_number" type="number" min="1" value="${esc(f.master_number || '')}"></label>
        <label>Cliente <input name="customer" value="${esc(f.customer || '')}"></label>
        <label>Placa <input name="plate" maxlength="8" value="${esc(f.plate || '')}"></label>
        <label>Término até <input name="end_to" type="date" value="${esc(f.end_to || '')}"></label>
        <label>Empresa <select name="entity_id"><option value="">Todas</option>${fm.meta.entities.map((e) => `<option value="${e.id}"${String(f.entity_id) === String(e.id) ? ' selected' : ''}>${esc(e.fantasia || e.razao)}</option>`).join('')}</select></label>
        <label>Situação <select name="status"><option value="">Todas</option>${Object.entries(fm.meta.contract_status).map(([k, l]) => `<option value="${k}"${f.status === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label class="ds-check fm-check"><input type="checkbox" name="pending" value="1"${f.pending === '1' ? ' checked' : ''}> <span>Só pendentes de faturar</span></label>
        <button class="btn">Pesquisar</button><a class="btn" href="/api/fleet-master/contratos.csv?${new URLSearchParams(f)}">⬇️ Exportar (Excel/CSV)</a></form>
      <div class="ds-toolbar fm-acoes" role="group" aria-label="Ações com os marcados">
        ${can.faturar ? `<button type="button" class="btn" data-f="calcular">Calcular</button><button type="button" class="btn" data-f="fechar">Fechar</button><button type="button" class="btn" data-f="reabrir">Reabrir</button>
        <button type="button" class="btn primary" data-f="faturar">Faturar (gera rascunho)</button><button type="button" class="btn" data-f="antecipado">Faturar antecipado</button><button type="button" class="btn" data-f="medicao">Gerar medição</button>` : `<p class="muted" title="código interno: fleet.faturar">Sem a permissão "${esc(permNome(fm.meta.perm_nomes?.faturar || 'Contrato Master Fleet/CaaS: calcular, fechar e reabrir ciclos, gerar rascunhos de fatura e medições'))}": só consulta. Peça ao administrador: a permissão é dada em Compliance › Perfis e acessos.</p>`}
        <span class="muted" data-cnt>${fm.sel.size} marcado(s)</span></div>
      ${contractsTable(list, { select: can.faturar })}
      <p class="ds-hint">Calcular monta os valores (locação com pró-rata, descontos, km excedente pela franquia, serviços e o encerramento). Fechar trava o cálculo. Faturar gera RASCUNHO: a fatura só existe quando uma pessoa com a permissão "Contrato Master Fleet: aprovar o rascunho" aprova em "Rascunhos e faturas"; aí o ciclo seguinte abre sozinho.</p>`;
    window.avisoTeto?.(el.querySelector('.ds-table-wrap'), resp219, 'contratos', 'Aparecem os dos contratos master de número mais alto. Para achar os demais, filtre por contrato master, cliente, placa, término, empresa ou situação — os filtros olham todos. A exportação leva todos os contratos do filtro.'); // 219 (P-215a)
    el.querySelector('#fmFF').onsubmit = (e) => { e.preventDefault(); fm.filtroFat = Object.fromEntries(new FormData(e.target)); if (!fm.filtroFat.pending) fm.filtroFat.pending = ''; renderFaturar(); };
    const cnt = () => { el.querySelector('[data-cnt]').textContent = `${fm.sel.size} marcado(s)`; };
    el.querySelectorAll('[data-sel]').forEach((cb) => (cb.onchange = () => { const id = Number(cb.dataset.sel); if (cb.checked) fm.sel.add(id); else fm.sel.delete(id); cnt(); }));
    const all = el.querySelector('[data-all]');
    if (all) all.onchange = () => { el.querySelectorAll('[data-sel]').forEach((cb) => { cb.checked = all.checked; const id = Number(cb.dataset.sel); if (all.checked) fm.sel.add(id); else fm.sel.delete(id); }); cnt(); };
    el.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => openContract(Number(b.dataset.c))));
    const ids = () => [...fm.sel];
    const need = () => { if (!fm.sel.size) { dsToast('Marque os contratinhos primeiro', 'warn'); return false; } return true; };
    const run = async (bt, url, msg, body = {}) => { try { const r = await dsBusy(bt, api(url, { method: 'POST', body: { contracts: ids(), ...body } })); dsToast(msg(r)); renderFaturar(); return r; } catch (e) { err(e); return null; } };
    const F = {
      calcular: (bt) => run(bt, '/api/fleet-master/calcular', (r) => `${r.calculated.length} contratinho(s) calculado(s)`),
      fechar: (bt) => run(bt, '/api/fleet-master/fechar', () => 'Fechado(s) para faturar'),
      reabrir: (bt) => run(bt, '/api/fleet-master/reabrir', () => 'Reaberto(s) para recalcular'),
      faturar: async (bt) => { if (!(await dsConfirm({ titulo: T, texto: `Gerar RASCUNHO de fatura para ${fm.sel.size} contratinho(s)? Nada é emitido até a aprovação.`, confirmar: 'Gerar rascunho' }))) return; const r = await run(bt, '/api/fleet-master/faturar', (x) => `${x.drafts.length} rascunho(s) gerado(s)`); if (r) fm.sel.clear(); },
      antecipado: async (bt) => { if (!(await dsConfirm({ titulo: T, texto: 'Faturar antecipado (o contratinho continua aberto; o valor é abatido na próxima fatura do ciclo)? Gera RASCUNHO.', confirmar: 'Gerar rascunho' }))) return; run(bt, '/api/fleet-master/faturar-antecipado', (x) => `${x.drafts.length} rascunho(s) antecipado(s)`); },
      medicao: async (bt) => { const r = await run(bt, '/api/fleet-master/medicoes', (x) => `Medição nº ${x.number} gerada`); if (r) openMeasurement(r.id); },
    };
    el.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { if (need()) F[b.dataset.f](b); }));
  }

  // ------------------------------------------------------------------ rascunhos e faturas
  async function renderBillings() {
    const el = pane('fmRascunhos');
    const st = fm.filtroBill ?? 'rascunho';
    dsLoading(el);
    let list; let resp219;
    // 220 (P-219b): procura e vencimento de/até, no servidor — a lista para nas 500 mais recentes da situação
    const fb = fm.filtroBillQ || {};
    const qs220 = new URLSearchParams({ status: st, ...Object.fromEntries(Object.entries(fb).filter(([, v]) => v)) });
    try { resp219 = await api(`/api/fleet-master/faturas?${qs220}`); ({ list } = resp219); } catch (e) { return dsError(el, e, renderBillings); }
    el.innerHTML = `<form class="ds-toolbar fm-filtros" id="fmBF"><label>Situação <select id="fmBS"><option value="rascunho"${st === 'rascunho' ? ' selected' : ''}>Rascunhos (aguardando aprovação)</option><option value="emitida"${st === 'emitida' ? ' selected' : ''}>Emitidas</option><option value="descartada"${st === 'descartada' ? ' selected' : ''}>Descartadas</option><option value=""${st === '' ? ' selected' : ''}>Todas</option></select></label>
        <label>Procura <input name="q" value="${esc(fb.q || '')}" placeholder="nº, master, cliente, placa ou CPF/CNPJ"></label>
        <label>Vence de <input type="date" name="de" value="${esc(fb.de || '')}"></label><label>Vence até <input type="date" name="ate" value="${esc(fb.ate || '')}"></label>
        <button class="btn">Filtrar</button>${fb.q || fb.de || fb.ate ? '<button type="button" class="btn" id="fmBL">Limpar</button>' : ''}</form>
      <div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Nº</th><th>Master</th><th>Cliente</th><th>Tipo</th><th>Documento</th><th>Vencimento</th><th>Total</th><th>Situação</th><th></th></tr></thead><tbody>
      ${list.map((x) => `<tr><td class="ds-num">${x.number}</td><td class="ds-num">${x.master_number}</td><td>${esc(x.customer_name)}</td><td>${esc(x.kind_label)}${x.group_kind !== 'locacao' ? ` (${esc(x.group_kind)})` : ''}</td><td>${esc(x.doc_label)}${x.doc_number ? ` nº ${x.doc_number}` : ''}</td><td>${brDt(x.due_date)}</td><td class="ds-num">${money(x.total_cents)}</td><td>${badge(x.status, x.status)}</td><td><button type="button" class="btn small" data-b="${x.id}">Abrir</button></td></tr>`).join('')}</tbody></table></div>`;
    window.avisoTeto?.(el.querySelector('.ds-table-wrap'), resp219, 'faturas do Fleet', 'Aparecem as mais recentes desta situação. Para achar as demais, procure pelo número, master, cliente, placa ou CPF/CNPJ, ou informe o vencimento — a procura olha todas.'); // 219 (P-215a); 220 (P-219b)
    if (!list.length) dsEmpty(el.querySelector('.ds-table-wrap'), fb.q || fb.de || fb.ate ? { icone: '🔎', titulo: 'Nada encontrado', texto: 'Nenhuma fatura desta situação com a procura e o vencimento informados.' } : { icone: '🧾', titulo: 'Nada aqui', texto: 'Os rascunhos aparecem quando alguém usa "Faturar" na aba Faturar contrato master.' });
    el.querySelector('#fmBS').onchange = (e) => { fm.filtroBill = e.target.value; renderBillings(); };
    el.querySelector('#fmBF').onsubmit = (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)); fm.filtroBillQ = { q: String(v.q || '').trim(), de: v.de || '', ate: v.ate || '' }; renderBillings(); };
    const lb = el.querySelector('#fmBL'); if (lb) lb.onclick = () => { fm.filtroBillQ = {}; renderBillings(); };
    el.querySelectorAll('[data-b]').forEach((b) => (b.onclick = () => openBilling(Number(b.dataset.b))));
  }
  async function openBilling(id) {
    let x;
    try { x = await api(`/api/fleet-master/faturas/${id}`); } catch (e) { return err(e); }
    const can = fm.meta.can;
    const body = openSub(`${x.doc_label} — rascunho nº ${x.number}`, `<p>${badge(x.status, x.status)} · ${esc(x.kind_label)} · contrato master nº ${x.master.number}</p>
      <dl class="fm-dl"><dt>Cliente</dt><dd>${esc(x.customer_name)} · ${esc(fmtDoc(x.customer_doc))}</dd><dt>Emissão</dt><dd>${brDt(x.issue_date)}</dd><dt>Vencimento</dt><dd>${brDt(x.due_date)}</dd>
      <dt>Pagamento</dt><dd>${esc(fm.meta.pay_methods[x.payment_method] || x.payment_method || '—')} · ${x.installments}x</dd>${x.plate ? `<dt>Placa</dt><dd>${esc(x.plate)}</dd>` : ''}
      ${x.invoice_id ? `<dt>Fatura vigente</dt><dd>nº ${esc(x.fatura_vigente?.number ?? x.invoice_id)}${x.fatura_vigente?.status ? ` · ${esc(x.fatura_vigente.status)}` : ''} <button type="button" class="link" data-fat175="${x.invoice_id}">ver no Faturamento</button></dd>` : ''}
      ${x.faturas_substituidas?.length ? `<dt>Faturas substituídas</dt><dd>${x.faturas_substituidas.map((f) => `nº ${esc(f.number)} (cancelada) → nº ${esc(f.replaced_by_number ?? '')}${f.reason ? `: ${esc(f.reason)}` : ''}${f.user_name ? ` <small class="muted">· ${esc(f.user_name)}</small>` : ''} <button type="button" class="link" data-fat175="${f.invoice_id}">ver</button>`).join('<br>')}</dd>` : ''}${x.doc_number ? `<dt>Documento</dt><dd><a href="/api/fleet-master/faturas/${x.id}/documento" target="_blank" rel="noopener">${esc(x.doc_label)} nº ${x.doc_number}</a></dd>` : ''}
      ${x.discard_reason ? `<dt>Motivo do descarte</dt><dd>${esc(x.discard_reason)}</dd>` : ''}</dl>
      <div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Contrato</th><th>Descrição</th><th>Valor</th></tr></thead><tbody>${x.lines.map((l) => `<tr><td>${l.seq ?? ''} ${esc(l.plate || '')}</td><td>${esc(l.description)}</td><td class="ds-num">${money(l.cents)}</td></tr>`).join('')}
      <tr><th colspan="2">Subtotal</th><th class="ds-num">${money(x.subtotal_cents)}</th></tr><tr><th colspan="2">Descontos / adiantamento</th><th class="ds-num">-${money(x.discount_cents)}</th></tr><tr><th colspan="2">Total</th><th class="ds-num">${money(x.total_cents)}</th></tr></tbody></table></div>
      ${x.notes ? `<p class="muted">${esc(x.notes)}</p>` : ''}
      ${x.status === 'rascunho' && x.draft168_id ? `<p class="ds-hint">📤 Enviado ao 🧾 Faturamento (rascunho #${x.draft168_id}): emita ou descarte lá — ao emitir, o ciclo do master fecha e renova sozinho; descartado, volta para cá.</p>` : ''}
      ${x.status === 'rascunho' && !x.draft168_id ? `<div class="ds-toolbar fm-acoes">${can.aprovar ? '<button type="button" class="btn primary" data-y="aprovar">Aprovar e emitir</button>' : '<span class="muted">Aprovar exige a permissão "Contrato Master Fleet: aprovar o rascunho".</span>'}${can.faturar && x.doc_type === 'fatura' && x.total_cents > 0 ? '<button type="button" class="btn" data-y="enviar168">📤 Enviar ao Faturamento</button>' : ''}${can.faturar ? '<button type="button" class="btn danger" data-y="descartar">Descartar</button>' : ''}</div>
        <p class="ds-hint">Ao aprovar: fatura vai para o Faturamento (exige também a permissão de emitir faturas); recibo e nota de débito são numerados aqui e lançados no Financeiro. Boleto e NFS-e dependem de integrações ainda não ligadas (banco e prefeitura).</p>` : ''}`);
    const Y = {
      aprovar: async () => { if (!(await dsConfirm({ titulo: 'Aprovar rascunho', texto: `Emitir ${x.doc_label.toLowerCase()} de ${money(x.total_cents)} para ${x.customer_name}?`, confirmar: 'Aprovar e emitir' }))) return; try { await api(`/api/fleet-master/faturas/${x.id}/aprovar`, { method: 'POST', body: {} }); dsToast('Aprovado e emitido'); openBilling(x.id); renderBillings(); } catch (e) { err(e); } },
      enviar168: async () => { if (!(await dsConfirm({ titulo: 'Enviar ao Faturamento', texto: `Mandar a fatura de ${money(x.total_cents)} para o rascunho do 🧾 Faturamento (parcelas, medição, desconto pela alçada e emissão ficam lá)?`, confirmar: 'Enviar' }))) return; try { const r = await api(`/api/fleet-master/faturas/${x.id}/enviar-faturamento`, { method: 'POST', body: {} }); dsToast(`Enviado: rascunho #${r.draft168.id} no Faturamento`); openBilling(x.id); renderBillings(); } catch (e) { err(e); } }, // 171
      descartar: async () => { const reason = await dsPrompt({ titulo: 'Descartar rascunho', rotulo: 'Motivo', min: 5, perigo: true, confirmar: 'Descartar' }); if (!reason) return; try { await api(`/api/fleet-master/faturas/${x.id}/descartar`, { method: 'POST', body: { reason } }); dsToast('Descartado'); openBilling(x.id); renderBillings(); } catch (e) { err(e); } },
    };
    body.querySelectorAll('[data-y]').forEach((b) => (b.onclick = () => Y[b.dataset.y]()));
    body.querySelectorAll('[data-fat175]').forEach((b) => (b.onclick = () => window.openFaturaDetalhe?.(Number(b.dataset.fat175)))); // 175: fatura vigente/substituída no Faturamento
  }

  // ------------------------------------------------------------------ medições
  async function renderMeasurements() {
    const el = pane('fmMedicoes');
    dsLoading(el);
    let list; let resp219;
    // 220 (P-219b): situação, procura e período, no servidor — a lista para nas 500 mais recentes
    const fq = fm.filtroMed || {};
    try { resp219 = await api(`/api/fleet-master/medicoes?${new URLSearchParams(Object.fromEntries(Object.entries(fq).filter(([, v]) => v)))}`); ({ list } = resp219); } catch (e) { return dsError(el, e, renderMeasurements); }
    el.innerHTML = `<p class="ds-hint">Medição: documento prévio para o cliente privado conferir os valores do ciclo. Gere pela aba "Faturar contrato master" (marque os contratinhos já calculados). Quando o master exige medição, só fatura com ela aprovada.</p>
      <form class="ds-toolbar fm-filtros" id="fmMeF"><label>Situação <select name="status"><option value="">Todas</option>${Object.entries(fm.meta.meas_status || {}).map(([k, l]) => `<option value="${esc(k)}"${fq.status === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label>Procura <input name="q" value="${esc(fq.q || '')}" placeholder="nº, master, cliente ou CPF/CNPJ"></label>
        <label>Período de <input type="date" name="de" value="${esc(fq.de || '')}"></label><label>Período até <input type="date" name="ate" value="${esc(fq.ate || '')}"></label>
        <button class="btn">Filtrar</button>${fq.status || fq.q || fq.de || fq.ate ? '<button type="button" class="btn" id="fmMeL">Limpar</button>' : ''}</form>
      <div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Nº</th><th>Master</th><th>Cliente</th><th>Período</th><th>Total</th><th>Situação</th><th>Enviada</th><th></th></tr></thead><tbody>
      ${list.map((x) => `<tr><td class="ds-num">${x.number}</td><td class="ds-num">${x.master_number}</td><td>${esc(x.customer_name)}</td><td>${brDt(x.period_from)} a ${brDt(x.period_to)}</td><td class="ds-num">${money(x.total_cents)}</td><td>${badge(x.status, x.status_label)}</td><td>${ts(x.sent_at)}</td><td><button type="button" class="btn small" data-me="${x.id}">Abrir</button></td></tr>`).join('')}</tbody></table></div>`;
    window.avisoTeto?.(el.querySelector('.ds-table-wrap'), resp219, 'medições', 'Aparecem as mais recentes. Para achar as demais, escolha a situação, procure pelo número, master, cliente ou CPF/CNPJ, ou informe o período — a procura olha todas.'); // 219 (P-215a); 220 (P-219b)
    if (!list.length) dsEmpty(el.querySelector('.ds-table-wrap'), fq.status || fq.q || fq.de || fq.ate ? { icone: '🔎', titulo: 'Nada encontrado', texto: 'Nenhuma medição com a situação, a procura e o período informados.' } : { icone: '📏', titulo: 'Nenhuma medição' });
    el.querySelector('#fmMeF').onsubmit = (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)); fm.filtroMed = { status: v.status || '', q: String(v.q || '').trim(), de: v.de || '', ate: v.ate || '' }; renderMeasurements(); };
    const lm = el.querySelector('#fmMeL'); if (lm) lm.onclick = () => { fm.filtroMed = {}; renderMeasurements(); };
    el.querySelectorAll('[data-me]').forEach((b) => (b.onclick = () => openMeasurement(Number(b.dataset.me))));
  }
  async function openMeasurement(id) {
    let x;
    try { x = await api(`/api/fleet-master/medicoes/${id}`); } catch (e) { return err(e); }
    const can = fm.meta.can;
    const body = openSub(`Medição nº ${x.number} — contrato ${x.master.number}`, `<p>${badge(x.status, x.status_label)} · ${esc(x.master.customer_name)} · ${brDt(x.period_from)} a ${brDt(x.period_to)}</p>
      <div class="ds-table-wrap"><table class="ds-table"><tbody>${x.lines.map((l) => `<tr><td>${x.master.number}/${l.seq} ${esc(l.plate)}</td><td>${esc(l.description)}</td><td class="ds-num">${money(l.cents)}</td></tr>`).join('')}<tr><th colspan="2">Total</th><th class="ds-num">${money(x.total_cents)}</th></tr></tbody></table></div>
      ${x.decision_note ? `<p class="muted">Decisão: ${esc(x.decision_note)}</p>` : ''}${x.sent_at ? `<p class="muted">Enviada para ${esc(x.sent_to)} em ${ts(x.sent_at)}</p>` : ''}
      <div class="ds-toolbar fm-acoes"><a class="btn" href="/api/fleet-master/medicoes/${x.id}/pdf" target="_blank" rel="noopener">📄 PDF (imprimir)</a>
      ${x.status === 'gerada' && can.aprovar ? '<button type="button" class="btn primary" data-z="aprovar">Aprovar</button><button type="button" class="btn danger" data-z="reprovar">Reprovar</button>' : ''}
      ${x.status === 'aprovada' && can.faturar ? '<button type="button" class="btn" data-z="enviar">✉️ Enviar ao cliente</button>' : ''}</div>`);
    const Z = {
      aprovar: async () => { try { await api(`/api/fleet-master/medicoes/${x.id}/decidir`, { method: 'POST', body: { decision: 'aprovar' } }); dsToast('Medição aprovada'); openMeasurement(x.id); } catch (e) { err(e); } },
      reprovar: async () => { const note = await dsPrompt({ titulo: 'Reprovar medição', rotulo: 'Motivo', min: 5 }); if (!note) return; try { await api(`/api/fleet-master/medicoes/${x.id}/decidir`, { method: 'POST', body: { decision: 'reprovar', note } }); dsToast('Medição reprovada'); openMeasurement(x.id); } catch (e) { err(e); } },
      enviar: async () => { const to = await dsPrompt({ titulo: 'Enviar medição', rotulo: 'E-mail do cliente', tipo: 'email', valor: x.master.customer_email || '' }); if (!to) return; try { await api(`/api/fleet-master/medicoes/${x.id}/enviar`, { method: 'POST', body: { to } }); dsToast('Medição enviada'); openMeasurement(x.id); } catch (e) { err(e); } },
    };
    body.querySelectorAll('[data-z]').forEach((b) => (b.onclick = () => Z[b.dataset.z]()));
    if (fm.tab === 'fmMedicoes') renderMeasurements();
  }

  // ------------------------------------------------------------------ tarifas CaaS
  async function renderTariffs() {
    const el = pane('fmTarifas');
    const f = fm.filtroTar || {};
    dsLoading(el);
    let list;
    try { ({ list } = await api(`/api/fleet-master/tarifas?${new URLSearchParams(f)}`)); } catch (e) { return dsError(el, e, renderTariffs); }
    const ed = fm.meta.can.editar;
    el.innerHTML = `<form class="ds-toolbar fm-filtros" id="fmTF"><label>Busca <input name="q" value="${esc(f.q || '')}" placeholder="descrição ou modelo"></label>
        <label>Prazo (meses) <input name="term_months" type="number" min="1" value="${esc(f.term_months || '')}"></label>
        <label>Ativa <select name="active"><option value="">Todas</option><option value="1"${f.active === '1' ? ' selected' : ''}>Sim</option><option value="0"${f.active === '0' ? ' selected' : ''}>Não</option></select></label>
        <button class="btn">Pesquisar</button>${ed ? '<button type="button" class="btn primary" id="fmTN">+ Nova tarifa</button>' : ''}<a class="btn" href="/api/fleet-master/tarifas.csv?${new URLSearchParams(f)}">⬇️ Exportar planilha</a>
        ${ed ? '<label class="btn fm-file">⬆️ Importar planilha<input type="file" accept=".csv,text/csv" id="fmTI" class="fm-file-input"></label>' : ''}</form>
      <div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Descrição</th><th>Modelo</th><th>Prazo</th><th>Período</th><th>Valor período</th><th>Franquia</th><th>Km excedente</th><th>Ativa</th><th></th></tr></thead><tbody>
      ${list.map((t) => `<tr><td><b>${esc(t.description)}</b><br><small class="muted">${esc(t.caas_description || '').slice(0, 80)}</small></td><td>${esc(t.model_name)}</td><td class="ds-num">${t.term_months} meses</td><td>${esc(t.period_description)}</td><td class="ds-num">${money(t.period_cents)}</td><td>${t.free_km ? 'Km livre' : `${t.franchise_km} km`}</td><td class="ds-num">${money(t.km_cents)}</td><td>${t.active ? dsBadge('Sim', 'ok') : dsBadge('Não', 'muted')}</td>
        <td class="fm-row-acts">${ed ? `<button type="button" class="btn small" data-te="${t.id}">Alterar</button><button type="button" class="btn small danger" data-td="${t.id}">Excluir</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
    if (!list.length) dsEmpty(el.querySelector('.ds-table-wrap'), { icone: '🏷️', titulo: 'Nenhuma tarifa CaaS', texto: 'Cadastre por modelo e prazo (meses). No item do contrato master, escolher a tarifa preenche os valores.' });
    el.querySelector('#fmTF').onsubmit = (e) => { e.preventDefault(); fm.filtroTar = Object.fromEntries(new FormData(e.target)); renderTariffs(); };
    const refreshMeta = async () => { try { fm.meta = await api('/api/fleet-master/meta'); } catch { /* segue com o meta antigo */ } };
    const nv = el.querySelector('#fmTN');
    if (nv) nv.onclick = () => formDialog('Nova tarifa CaaS', fm.meta.tariff_fields, {}, async (b) => { await api('/api/fleet-master/tarifas', { method: 'POST', body: b }); dsToast('Tarifa criada'); await refreshMeta(); renderTariffs(); }, { creating: true });
    el.querySelectorAll('[data-te]').forEach((b) => (b.onclick = () => { const t = list.find((x) => x.id === Number(b.dataset.te)); formDialog('Alterar tarifa CaaS', fm.meta.tariff_fields, t, async (body) => { await api(`/api/fleet-master/tarifas/${t.id}`, { method: 'PUT', body }); dsToast('Tarifa alterada'); await refreshMeta(); renderTariffs(); }); }));
    el.querySelectorAll('[data-td]').forEach((b) => (b.onclick = async () => { if (!(await dsConfirm({ titulo: T, texto: 'Excluir esta tarifa? Itens que já a usaram mantêm os valores.', confirmar: 'Excluir', perigo: true }))) return; try { await api(`/api/fleet-master/tarifas/${b.dataset.td}`, { method: 'DELETE' }); dsToast('Tarifa excluída'); await refreshMeta(); renderTariffs(); } catch (e) { err(e); } }));
    const imp = el.querySelector('#fmTI');
    if (imp) imp.onchange = async () => {
      if (!imp.files[0]) return;
      const fd = new FormData(); fd.append('file', imp.files[0]);
      try { const r = await api('/api/fleet-master/tarifas/importar', { method: 'POST', body: fd }); dsToast(`Planilha importada: ${r.created} nova(s), ${r.updated} alterada(s)`); await refreshMeta(); renderTariffs(); } catch (e) { dsAlert({ titulo: 'Importar tarifas', texto: e.message, tipo: 'danger' }); }
      imp.value = '';
    };
  }

  // ------------------------------------------------------------------ configuração
  function renderConfig() {
    const el = pane('fmConfig');
    const c = fm.meta.config;
    const ok = fm.meta.can.aprovar;
    const dis = ok ? '' : ' disabled';
    el.innerHTML = `<form class="ds-form" id="fmCF" novalidate><div class="ds-alert info ds-full"><div><strong>Decidido pelo dono em 21/12/2026</strong>Taxa administrativa padrão de 20% (multas, encerramento, repasses de custo), editável aqui ou por cliente no contrato master; desconto de até 10% sem alçada superior; cliente inadimplente fica bloqueado para novo contrato/ciclo e só o administrador desbloqueia.</div></div><div class="ds-form-grid">
      ${dsFormCampo('Taxa administrativa padrão — tipo', `<select name="admin_fee_kind"${dis}><option value="pct"${c.admin_fee_kind === 'pct' ? ' selected' : ''}>Percentual</option><option value="valor"${c.admin_fee_kind === 'valor' ? ' selected' : ''}>Valor fixo</option><option value="nenhuma"${c.admin_fee_kind === 'nenhuma' ? ' selected' : ''}>Nenhuma</option></select>`)}
      ${dsFormCampo('Taxa administrativa padrão — valor', `<input name="admin_fee_value" inputmode="decimal" value="${esc(c.admin_fee_kind === 'valor' ? fromCents(c.admin_fee_value) : String(c.admin_fee_value / 100).replace('.', ','))}"${dis}>`, { dica: 'Percentual (ex.: 20) ou reais (ex.: 150,00), conforme o tipo' })}
      ${dsFormCampo('Desconto máximo sem alçada superior (%)', `<input name="max_discount" inputmode="decimal" value="${esc(String(c.max_discount_pct_e2 / 100).replace('.', ','))}"${dis}>`, { dica: 'Acima disso vale a alçada de desconto: o limite do perfil da pessoa e, por fim, o administrador' })}
      ${dsFormCampo('Regra de atraso na devolução (após o término)', `<select name="late_hours_rule"${dis}><option value="hora_extra"${c.late_hours_rule === 'hora_extra' ? ' selected' : ''}>Cobrar horas extras (valor hora extra do contrato)</option><option value="diaria"${c.late_hours_rule === 'diaria' ? ' selected' : ''}>Cobrar diárias pró-rata</option></select>`, { dica: 'Hora extra é o padrão confirmado em 22/12/2026' })}
      ${dsFormCampo('Franquia de km no mês quebrado (período cobrado pró-rata)', `<select name="km_franchise_partial"${dis}><option value="proporcional"${c.km_franchise_partial === 'proporcional' ? ' selected' : ''}>Proporcional aos dias cobrados</option><option value="inteira"${c.km_franchise_partial !== 'proporcional' ? ' selected' : ''}>Franquia inteira</option></select>`, { dica: 'Padrão decidido em 22/12/2026: proporcional. Vale para os próximos cálculos; ciclo já fechado ou faturado não muda' })}
      </div><p class="ds-field-error" data-msg role="alert"></p>${ok ? '<div class="ds-form-actions"><button class="btn primary">Salvar</button></div>' : '<p class="muted">Só quem tem a permissão "Contrato Master Fleet: aprovar o rascunho" altera.</p>'}</form>`;
    const form = el.querySelector('#fmCF');
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(form));
      const v = toCents(fd.admin_fee_value); const md = toCents(fd.max_discount);
      if (v === 'x' || md === 'x') { form.querySelector('[data-msg]').textContent = 'Valor inválido'; return; }
      const body = { admin_fee_kind: fd.admin_fee_kind, admin_fee_value: v === '' ? 0 : v, max_discount_pct_e2: md === '' ? 0 : md, late_hours_rule: fd.late_hours_rule, km_franchise_partial: fd.km_franchise_partial };
      try { fm.meta.config = await dsBusy(form.querySelector('.btn.primary'), api('/api/fleet-master/config', { method: 'PUT', body })); dsToast('Configuração salva'); } catch (x) { dsFormErroServidor(form, x, form.querySelector('[data-msg]')); }
    };
  }

  async function refresh() {
    try { if (!state.me) return; await api('/api/fleet-master/meta'); btn.classList.remove('hidden'); } catch { btn.classList.add('hidden'); } // sem permissão: esconde o botão
  }
  btn.onclick = () => open();
  setTimeout(refresh, 4700); // 211 (P-206c): era 7600 ms — espera só para escalonar as consultas da abertura; encurtada
})();
