// 171 — Migração do LOCAVIA sem perda: abas extras no 📥 Migração de dados (public/migracao.js) e botão
// "Dados de origem (LOCAVIA)" nas fichas do carro e do cliente. Rotas: /api/migracao/conferencia-locavia,
// /lotes/:id/conferencia, /origem, /origem/busca, /anexos/* (src/migracao-locavia.js). Documentação: docs/MIGRACAO.md
// Usa os utilitários globais de app.js/ds.js: api, esc, dsToast, dsConfirm, dsPrompt, dsError.
(() => {
  const money = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const fmtDoc = (d) => { const s = String(d || '').replace(/\D/g, ''); if (s.length === 11) return s.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'); if (s.length === 14) return s.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5'); return d || ''; };
  const table = (head, rows) => `<div class="ds-table-wrap"><table class="ds-table"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="muted">Nada ainda.</td></tr>`}</tbody></table></div>`;
  const oops = (el, err) => { if (window.dsError) dsError(el, err); else el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; };

  /** Relatório de conferência (o mesmo da simulação de um lote). */
  function relatorioHtml(r) {
    if (!r) return '<p class="muted">Sem relatório: simule o lote (a simulação é obrigatória antes de importar).</p>';
    const c = r.contagens || {};
    return `<p class="m171-kpis"><span>Linhas <b>${c.linhas ?? 0}</b></span><span>✅ <b>${c.importaria ?? 0}</b></span><span>❌ <b>${c.recusada ?? 0}</b></span><span>♻️ <b>${c.duplicada ?? 0}</b></span>${r.soma_cents ? `<span>Soma <b>${money(r.soma_cents)}</b></span>` : ''}${r.abertos_total_cents ? `<span>Em aberto <b>${money(r.abertos_total_cents)}</b> (${r.abertos_clientes} cliente(s))</span>` : ''}</p>
      ${r.abertos_por_cliente?.length ? `<h5>Em aberto por cliente (compare com o relatório do LOCAVIA)</h5>${table(['Cliente', 'CPF/CNPJ', 'Títulos', 'Valor'], r.abertos_por_cliente.map((x) => `<tr><td>${esc(x.nome || '—')}</td><td>${esc(fmtDoc(x.doc))}</td><td class="ds-num">${x.abertos}</td><td class="ds-num">${money(x.soma_cents)}</td></tr>`))}` : ''}
      ${r.divergencias?.length ? `<h5>Divergências</h5>${table(['Tipo', 'Motivo', 'Linhas'], r.divergencias.map((d) => `<tr><td>${esc(d.tipo)}</td><td>${esc(d.motivo)}</td><td class="ds-num">${d.linhas}</td></tr>`))}` : ''}
      <h5>Colunas sem par</h5>${r.colunas_sem_par?.length ? `${table(['Coluna da planilha', 'Linhas preenchidas'], r.colunas_sem_par.map((x) => `<tr><td>${esc(x.coluna)}</td><td class="ds-num">${x.preenchidas}</td></tr>`))}` : '<p class="muted">Todas as colunas preenchidas têm campo na SAL.</p>'}
      <p class="ds-hint">${esc(r.nota || '')}</p>`;
  }

  // ------------------------------------------------------------------ abas no diálogo da migração
  function wire() {
    const dlg = document.getElementById('migDlg');
    const tabs = dlg?.querySelector('#migTabs');
    if (!tabs || tabs.querySelector('[data-migpane="m171Conf"]')) return;
    tabs.insertAdjacentHTML('beforeend', '<button type="button" data-migpane="m171Conf">🧮 Conferência LOCAVIA</button><button type="button" data-migpane="m171Orig">🔎 Dados de origem</button><button type="button" data-migpane="m171Anx">📎 Anexos</button>');
    dlg.insertAdjacentHTML('beforeend', '<div id="m171Conf" class="mig-pane com-pane hidden"></div><div id="m171Orig" class="mig-pane com-pane hidden"></div><div id="m171Anx" class="mig-pane com-pane hidden"></div>');
    const render = { m171Conf: renderConf, m171Orig: renderOrig, m171Anx: renderAnx };
    tabs.querySelectorAll('[data-migpane^="m171"]').forEach((b) => (b.onclick = () => {
      tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      dlg.querySelectorAll('.mig-pane').forEach((p) => p.classList.toggle('hidden', p.id !== b.dataset.migpane));
      render[b.dataset.migpane](dlg.querySelector(`#${b.dataset.migpane}`));
    }));
  }

  async function renderConf(el) {
    el.innerHTML = '<p class="ds-loading">Carregando…</p>';
    let c, lotes;
    try { [c, { list: lotes }] = await Promise.all([api('/api/migracao/conferencia-locavia'), api('/api/migracao/lotes')]); } catch (err) { return oops(el, err); }
    el.innerHTML = `<p class="ds-hint">${esc(c.nota)}</p>
      <h4 class="dash-h">Por entidade</h4>
      ${table(['Entidade', 'Lotes importados', 'Linhas', 'Importadas', 'Recusadas', 'Duplicadas', 'Soma', 'Colunas sem par'], c.por_entidade.map((e) => `<tr><td>${esc(e.label)}</td><td class="ds-num">${e.lotes_importados}${e.lotes_simulados ? ` <small class="muted">(+${e.lotes_simulados} simulado)</small>` : ''}</td><td class="ds-num">${e.linhas}</td><td class="ds-num">${e.importadas}</td><td class="ds-num">${e.recusadas}</td><td class="ds-num">${e.duplicadas}</td><td class="ds-num">${money(e.soma_cents)}</td><td>${e.colunas_sem_par.map((x) => esc(x.coluna)).join(', ') || '—'}</td></tr>`))}
      ${c.entidades_sem_lote.length ? `<p class="small-note muted">Ainda sem lote: ${c.entidades_sem_lote.map((x) => esc(x.label)).join(' · ')}</p>` : ''}
      <h4 class="dash-h">Numeração (continua do LOCAVIA)</h4>
      ${table(['Sequência', 'Último importado', 'Próximo na SAL', 'Onde ajustar'], c.numeracao.map((n) => `<tr><td>${esc(n.sequencia)}</td><td class="ds-num">${esc(n.ultimo_importado ?? '—')}</td><td class="ds-num">${esc(n.proximo_sal ?? '—')}${n.confere ? '' : ' ⚠️'}</td><td>${esc(n.onde)}</td></tr>`))}
      <h4 class="dash-h">Em aberto por cliente (contas a receber importadas)</h4>
      <p>Total: <b>${money(c.abertos_total_cents)}</b> em ${c.abertos_titulos ?? '—'} título(s) de ${c.abertos_clientes ?? '—'} cliente(s)${c.abertos_clientes > c.abertos_listados ? ` — a lista abaixo mostra os ${c.abertos_listados} maiores saldos; o total é de todos` : ''} · a pagar importado: <b>${money(c.a_pagar_aberto.soma_cents)}</b> (${c.a_pagar_aberto.titulos} título(s))</p>
      ${table(['Cliente', 'CPF/CNPJ', 'Títulos', 'Valor', 'Vencimento mais antigo'], c.abertos_por_cliente.map((x) => `<tr><td>${esc(x.nome || '—')}</td><td>${esc(fmtDoc(x.doc))}</td><td class="ds-num">${x.titulos}</td><td class="ds-num">${money(x.soma_cents)}</td><td>${brDate(x.vencimento_mais_antigo)}</td></tr>`))}
      <h4 class="dash-h">Relatório de conferência por lote</h4>
      ${table(['Lote', 'Entidade', 'Situação', ''], lotes.filter((b) => b.status !== 'carregado').map((b) => `<tr><td>#${b.id}</td><td>${esc(b.entity_label || b.entity)}</td><td>${esc(b.status)}</td><td><button type="button" class="btn small" data-m171-rel="${b.id}">Ver relatório</button></td></tr>`))}
      <div data-m171-relbox></div>
      <p class="small-note muted">${esc(c.ordem)}</p>`;
    el.querySelectorAll('[data-m171-rel]').forEach((b) => (b.onclick = async () => {
      const box = el.querySelector('[data-m171-relbox]');
      try { const r = await api(`/api/migracao/lotes/${b.dataset.m171Rel}/conferencia`); box.innerHTML = `<div class="ds-section"><h4 class="ds-section-title">Lote #${r.lote} — ${esc(r.entidade_label)}</h4>${relatorioHtml(r.relatorio)}</div>`; box.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (err) { oops(box, err); }
    }));
  }

  const origemHtml = (list) => list.map((r) => `<details class="m171-raw"><summary><b>${esc(r.entidade_label)}</b> · chave <code>${esc(r.chave || '—')}</code> · lote #${r.lote}, linha ${r.linha}${r.tabela ? ` · ${esc(r.tabela)} #${r.registro}` : ''}</summary>
    <dl class="m171-dl">${Object.entries(r.dados).map(([k, v]) => `<dt>${esc(k)}${r.sem_par.includes(k) ? ' <small class="muted">(sem campo na SAL)</small>' : ''}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>`).join('');

  async function renderOrig(el) {
    el.innerHTML = `<form class="ds-toolbar" data-m171-q><label>Buscar nos dados de origem <input name="q" placeholder="CPF/CNPJ, placa, nº do contrato, nome…" maxlength="80"></label><button class="btn">Buscar</button></form>
      <p class="ds-hint">Toda linha importada fica guardada inteira, com todas as colunas — inclusive as que não têm campo na SAL. Também aparece no botão "Dados de origem" da ficha.</p><div data-m171-res></div>`;
    const f = el.querySelector('[data-m171-q]');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const box = el.querySelector('[data-m171-res]');
      try { const { list } = await api(`/api/migracao/origem/busca?q=${encodeURIComponent(new FormData(f).get('q') || '')}`); box.innerHTML = list.length ? origemHtml(list) : '<p class="muted">Nada encontrado.</p>'; } catch (err) { oops(box, err); }
    };
  }

  async function renderAnx(el) {
    let meta;
    try { meta = await api('/api/migracao/meta'); } catch (err) { return oops(el, err); }
    const ents = Array.isArray(meta.entities) ? meta.entities : Object.entries(meta.entities || {}).map(([key, e]) => ({ key, label: e.label || key }));
    el.innerHTML = `<p class="ds-hint">Envie o pacote ZIP (ou os arquivos) com o nome <code>CHAVE__arquivo.pdf</code> ou dentro da pasta <code>CHAVE/</code> — CHAVE é a chave de origem do registro já importado (CPF/CNPJ do cliente, placa, nº do contrato…). Primeiro simule; gravar pede IMPORTAR. Os arquivos ficam cifrados.</p>
      <form data-m171-anx class="ds-toolbar"><label>Os arquivos são de <select name="entity">${ents.map((e) => `<option value="${esc(e.key)}">${esc(e.label)}</option>`).join('')}</select></label>
      <input type="file" name="files" multiple accept=".zip,.pdf,.jpg,.jpeg,.png,.webp,.txt,.csv,.xml,.doc,.docx,.xls,.xlsx" required>
      <button class="btn" type="submit">▶️ Simular</button><button class="btn primary" type="button" data-m171-gravar>💾 Gravar</button></form><div data-m171-anxres></div>`;
    const f = el.querySelector('[data-m171-anx]');
    const box = el.querySelector('[data-m171-anxres]');
    const send = async (commit) => {
      const fd = new FormData(f);
      if (commit) { const c = await dsPrompt({ titulo: '📎 Gravar anexos', rotulo: 'Digite IMPORTAR para ligar os arquivos aos registros', confirmar: 'Gravar' }); if (!c) return; fd.append('confirmacao', c); }
      try {
        const r = await api(`/api/migracao/anexos/${commit ? 'importar' : 'simular'}`, { method: 'POST', body: fd });
        const s = r.resumo;
        box.innerHTML = `<p>Arquivos <b>${s.arquivos}</b> · ligaria <b>${s.ligaria}</b> · sem registro <b>${s.sem_registro}</b> · duplicados <b>${s.duplicado}</b> · recusados <b>${s.recusado}</b>${s.gravados != null ? ` · gravados <b>${s.gravados}</b>` : ''}</p>
          ${table(['Arquivo', 'Chave', 'Situação', 'Motivo / destino'], r.itens.map((i) => `<tr><td>${esc(i.arquivo)}</td><td><code>${esc(i.chave || '—')}</code></td><td>${esc(i.situacao)}</td><td>${esc(i.motivo || `${i.tabela} #${i.registro}`)}</td></tr>`))}`;
        if (commit) dsToast(`${s.gravados} anexo(s) gravado(s)`);
      } catch (err) { oops(box, err); }
    };
    f.onsubmit = (e) => { e.preventDefault(); send(false); };
    el.querySelector('[data-m171-gravar]').onclick = () => { if (f.reportValidity()) send(true); };
  }

  // ------------------------------------------------------------------ fichas: botão "Dados de origem (LOCAVIA)"
  async function origemBotao(root, tabela, id, anchorSel) {
    if (!root || !id || root.querySelector(`[data-m171-orig="${tabela}"]`)) return;
    let d;
    try { d = await api(`/api/migracao/origem?tabela=${tabela}&id=${id}`); } catch { return; } // sem permissão ou não migrado: nada aparece
    if (!d.list.length && !d.anexos.length) return;
    const box = document.createElement('div');
    box.className = 'ds-section m171-box'; box.dataset.m171Orig = tabela;
    box.innerHTML = `<button type="button" class="btn small" data-m171-ver>🗂️ Dados de origem (LOCAVIA) — ${d.list.length} registro(s)${d.anexos.length ? `, ${d.anexos.length} anexo(s)` : ''}</button><div data-m171-corpo hidden>${origemHtml(d.list)}
      ${d.anexos.length ? `<h5>Anexos do sistema de origem</h5><ul>${d.anexos.map((a) => `<li><a href="/api/migracao/anexos/${a.id}" target="_blank" rel="noopener">${esc(a.file_name)}</a> <small class="muted">${Math.ceil(a.size / 1024)} KB</small></li>`).join('')}</ul>` : ''}</div>`;
    box.querySelector('[data-m171-ver]').onclick = () => { const c = box.querySelector('[data-m171-corpo]'); c.hidden = !c.hidden; };
    (root.querySelector(anchorSel) || root).appendChild(box);
  }
  const chainFicha = window.frFichaAfter;
  window.frFichaAfter = (v, root) => { const r = chainFicha?.(v, root); origemBotao(root, 'fleet_vehicles', v?.id, '.fr-detail-body'); return r; };
  const chain360 = window.crm360Box;
  window.crm360Box = (d) => { chain360?.(d); origemBotao(document.getElementById('crmDetail'), 'customers', d?.id, '.com-d-body'); };

  document.getElementById('btnMig')?.addEventListener('click', () => setTimeout(wire, 0));
  if (document.readyState !== 'loading') setTimeout(wire, 0); else document.addEventListener('DOMContentLoaded', () => setTimeout(wire, 0));
})();
