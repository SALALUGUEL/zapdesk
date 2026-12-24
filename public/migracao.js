// 📥 Migração de dados (M25, migração 118): trazer planilhas (XLSX/CSV) do sistema antigo para a SAL.
// Lotes (um arquivo por entidade) → mapeamento coluna → campo (salvo e reaproveitável) → SIMULAÇÃO obrigatória
// (relatório por linha) → IMPORTAR (confirmação) → DESFAZER enquanto nada mudou. Abas de numeração (último contrato
// e última fatura/recibo por CNPJ), conferência lado a lado e histórico importado.
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/MIGRACAO.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '📥 Migração'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const note = (texto) => { const p = dsConfirm({ titulo: '📥 Migração', texto: String(texto), confirmar: 'Entendi' }); const d = [...document.querySelectorAll('body > dialog.dlg')].pop(); d?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); const n = d?.querySelector('[data-n]'); if (n) n.hidden = true; return p; }; // aviso longo que precisa ser lido
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const btn = document.getElementById('btnMig');
  if (!btn) return;
  const mg = { meta: null, batch: null, filter: '' };
  const money = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const fmtDoc = (d) => { const s = String(d || '').replace(/\D/g, ''); if (s.length === 11) return s.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'); if (s.length === 14) return s.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5'); return d || ''; };
  const STATUS = { carregado: ['#6b7280', 'Carregado (falta simular)'], simulado: ['#3b5bdb', 'Simulado'], importado: ['#2e7d32', 'Importado'], desfeito: ['#b42318', 'Desfeito'] };
  const RES = { importaria: ['#2e7d32', 'Importaria'], importada: ['#2e7d32', 'Importada'], recusada: ['#b42318', 'Recusada'], duplicada: ['#b8860b', 'Duplicada'], desfeita: ['#6b7280', 'Desfeita'] };
  const tag = ([c, l]) => `<span class="fr-al" style="color:${c};font-weight:600">${esc(l)}</span>`;
  const fail = (err) => note(err.data?.blockers?.length ? `${err.message}\n\n• ${err.data.blockers.join('\n• ')}` : err.message);

  const dlg = document.createElement('dialog');
  dlg.id = 'migDlg';
  dlg.className = 'dlg com-dlg';
  dlg.innerHTML = `<header class="dlg-head"><strong>📥 Migração de dados</strong><button class="icon" type="button" data-close>✕</button></header>
    <nav class="tabs" id="migTabs">
      <button type="button" data-migpane="migLotes" class="active">📦 Lotes</button>
      <button type="button" data-migpane="migNum">🔢 Numeração</button>
      <button type="button" data-migpane="migConf">⚖️ Conferência</button>
      <button type="button" data-migpane="migHist">🗃️ Histórico importado</button>
    </nav>
    <div id="migLotes" class="mig-pane com-pane"></div>
    <div id="migNum" class="mig-pane com-pane hidden"></div>
    <div id="migConf" class="mig-pane com-pane hidden"></div>
    <div id="migHist" class="mig-pane com-pane hidden"></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  const pane = (id) => dlg.querySelector(`#${id}`);

  function go(id) {
    dlg.querySelectorAll('#migTabs button').forEach((b) => b.classList.toggle('active', b.dataset.migpane === id));
    dlg.querySelectorAll('.mig-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    ({ migLotes: () => (mg.batch ? renderBatch(mg.batch.id) : renderLotes()), migNum: renderNum, migConf: renderConf, migHist: renderHist })[id]?.();
  }
  dlg.querySelectorAll('#migTabs button').forEach((b) => (b.onclick = () => { if (b.dataset.migpane === 'migLotes') mg.batch = null; go(b.dataset.migpane); }));

  async function open() {
    try { mg.meta = await api('/api/migracao/meta'); } catch (err) { return dsToast(err.message, 'danger'); }
    if (!dlg.open) dlg.showModal();
    mg.batch = null;
    return go('migLotes');
  }

  // ------------------------------------------------------------------ lotes
  async function renderLotes() {
    const el = pane('migLotes');
    let list;
    let r221; // 221 (P-219a)
    try { r221 = await api('/api/migracao/lotes'); ({ list } = r221); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const ents = mg.meta.entities;
    el.innerHTML = `<p class="small-note">⚠️ Faça primeiro numa <b>base de teste (cópia)</b>, nunca direto em produção. Um arquivo por entidade. ${esc(mg.meta.order_hint)}</p>
      ${mg.meta.can_import ? `<form id="migUp" class="rep-filters ds-toolbar">
        <label>O arquivo contém <select name="entity" required><option value="">— escolha —</option>${Object.entries(ents).map(([k, e]) => `<option value="${k}">${esc(e.label)}</option>`).join('')}</select></label>
        <label>Planilha (XLSX ou CSV) <input type="file" name="file" accept=".xlsx,.csv,.txt" required></label>
        <label>Observação <input name="notes" maxlength="500" placeholder="ex.: exportação de 20/12"></label>
        <button class="btn">Carregar</button></form>` : `<p class="muted" title="código interno: migracao.importar">Você só consulta: falta a permissão "${esc(permNome(mg.meta.perm_importar || 'Migração de dados: carregar planilhas, mapear colunas, simular, importar e desfazer lotes'))}". Peça ao administrador: a permissão é dada em Compliance › Perfis e acessos.</p>`}
      ${window.avisoTetoHtml?.(r221, 'lotes', 'Aparecem os carregados mais recentemente.') || ''}
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><thead><tr><th>#</th><th>Entidade</th><th>Arquivo</th><th>Linhas</th><th>Situação</th><th>Resultado</th><th>Quando</th><th></th></tr></thead><tbody>
      ${list.map((b) => `<tr><td>${b.id}</td><td>${esc(b.entity_label)}</td><td>${esc(b.file_name || '')}</td><td>${b.rows_total}</td><td>${tag(STATUS[b.status] || ['#666', b.status])}</td>
        <td>${b.summary ? `✅ ${b.summary.importaria} · ❌ ${b.summary.recusada} · ♻️ ${b.summary.duplicada}` : '—'}</td><td>${dt(b.created_at)}<br><small class="muted">${esc(b.created_by_name || '')}</small></td>
        <td><button class="btn small" type="button" data-open="${b.id}">Abrir</button></td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nenhum lote ainda.</td></tr>'}
      </tbody></table></div>`;
    el.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => renderBatch(b.dataset.open)));
    const f = el.querySelector('#migUp');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      const bt = f.querySelector('button[type="submit"], button:not([type])'); const rotulo = bt?.textContent; // 209: andamento (arquivo grande leva alguns segundos)
      if (bt) { bt.disabled = true; bt.textContent = 'Carregando…'; }
      try {
        const b = await api('/api/migracao/lotes', { method: 'POST', body: new FormData(f) });
        toast(`Lote #${b.id} carregado: ${b.rows_total} linha(s)`);
        if (b.warning) dsToast(b.warning, 'warn');
        renderBatch(b.id);
      } catch (err) { fail(err); if (bt) { bt.disabled = false; bt.textContent = rotulo; } }
    };
  }

  async function renderBatch(id) {
    const el = pane('migLotes');
    let b;
    try { b = await api(`/api/migracao/lotes/${id}`); } catch (err) { return fail(err); }
    mg.batch = b;
    const editable = mg.meta.can_import && (b.status === 'carregado' || b.status === 'simulado');
    const sample = (i) => b.sample.map((r) => r.cells[i]).filter(Boolean).slice(0, 3).map((x) => esc(String(x).slice(0, 40))).join(' · ');
    const opts = (cur) => `<option value="">— sem par (vira observação) —</option>${b.fields.map((f) => `<option value="${f.key}"${f.key === cur ? ' selected' : ''}>${esc(f.label)}${f.required ? ' *' : ''}</option>`).join('')}`;
    const s = b.summary;
    el.innerHTML = `<p><button class="btn small" type="button" id="migBack">← Lotes</button> <b>Lote #${b.id}</b> · ${esc(b.entity_label)} · ${esc(b.file_name || '')} · ${b.rows_total} linha(s) · ${tag(STATUS[b.status] || ['#666', b.status])}</p>
      ${b.undo_reason ? `<p class="small-note">Desfeito em ${dt(b.undone_at)}: ${esc(b.undo_reason)}</p>` : ''}
      <h4 class="dash-h">1. Mapeamento das colunas</h4>
      <p class="small-note muted">Ligue cada coluna da planilha a um campo da SAL (* = obrigatório). Coluna sem par NÃO é descartada: o conteúdo vai para a observação do registro.</p>
      ${editable && b.mappings.length ? `<p><label>Usar mapeamento salvo <select id="migSaved"><option value="">—</option>${b.mappings.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label></p>` : ''}
      <form id="migMap"><div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><thead><tr><th>Coluna da planilha</th><th>Exemplos</th><th>Campo da SAL</th></tr></thead><tbody>
      ${b.headers.map((h, i) => `<tr><td><b>${esc(h)}</b></td><td><small class="muted">${sample(i)}</small></td><td><select name="c${i}" ${editable ? '' : 'disabled'}>${opts(b.mapping[i])}</select></td></tr>`).join('')}
      </tbody></table></div>
      ${editable ? `<p class="rep-filters ds-toolbar"><label>Salvar este mapeamento como <input name="save_as" maxlength="80" placeholder="opcional, ex.: clientes sistema antigo"></label> <button class="btn">Salvar mapeamento</button></p>` : ''}</form>
      <h4 class="dash-h">2. Simulação (obrigatória — nada é gravado)</h4>
      ${editable ? '<p><button class="btn" type="button" id="migSim">▶️ Simular</button></p>' : ''}
      ${s ? `<p>Linhas: <b>${s.linhas}</b> · ✅ ${b.status === 'importado' ? 'importadas' : 'importaria'}: <b>${s.importaria}</b> · ❌ recusadas: <b>${s.recusada}</b> · ♻️ duplicadas: <b>${s.duplicada}</b>${s.avisos ? ` · ⚠️ com aviso: ${s.avisos}` : ''}${s.soma_cents ? ` · soma dos valores: <b>${money(s.soma_cents)}</b>` : ''}</p>${s.limite_plano ? `<p class="pt-late">${esc(s.limite_plano)}</p>` : ''}
        <p class="rep-filters ds-toolbar"><label>Mostrar <select id="migFilt"><option value="">todas</option><option value="importaria">importaria</option><option value="importada">importadas</option><option value="recusada">recusadas</option><option value="duplicada">duplicadas</option></select></label>
        <a class="btn small" href="/api/migracao/lotes/${b.id}/relatorio.csv" target="_blank" rel="noopener">⬇️ Relatório por linha (CSV)</a></p>
        <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="migLines"></table></div>` : '<p class="muted">Ainda não simulado.</p>'}
      <h4 class="dash-h">3. Importar / desfazer</h4>
      ${mg.meta.can_import && b.status === 'simulado' ? '<p><button class="btn" type="button" id="migImp">💾 Importar de verdade</button> <small class="muted">grava as linhas "importaria", em uma transação, com o nº do lote em cada registro</small></p>' : ''}
      ${mg.meta.can_import && b.status === 'importado' ? `<p>Importado em ${dt(b.imported_at)}. <button class="btn" type="button" id="migUndo">↩️ Desfazer o lote inteiro</button> <small class="muted">só enquanto nada foi alterado depois</small></p>` : ''}`;
    el.querySelector('#migBack').onclick = () => { mg.batch = null; renderLotes(); };
    if (s) { const sel = el.querySelector('#migFilt'); sel.value = mg.filter; sel.onchange = () => { mg.filter = sel.value; loadLines(b); }; loadLines(b); }
    const saved = el.querySelector('#migSaved');
    if (saved) saved.onchange = async () => { if (!saved.value) return; try { await api(`/api/migracao/lotes/${b.id}/mapeamento/${saved.value}`, { method: 'POST' }); toast('Mapeamento aplicado'); renderBatch(b.id); } catch (err) { fail(err); } };
    const f = el.querySelector('#migMap');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      const mapping = b.headers.map((_, i) => fd.get(`c${i}`) || '');
      try { await api(`/api/migracao/lotes/${b.id}/mapeamento`, { method: 'PUT', body: { mapping, save_as: fd.get('save_as') || '' } }); toast('Mapeamento salvo — simule de novo'); renderBatch(b.id); } catch (err) { fail(err); }
    };
    const sim = el.querySelector('#migSim');
    if (sim) sim.onclick = async () => {
      sim.disabled = true; sim.textContent = 'Simulando…';
      try {
        // salva o que está na tela antes de simular
        const fd = new FormData(f);
        const mapping = b.headers.map((_, i) => fd.get(`c${i}`) || '');
        if (JSON.stringify(mapping) !== JSON.stringify(b.mapping)) await api(`/api/migracao/lotes/${b.id}/mapeamento`, { method: 'PUT', body: { mapping } });
        await api(`/api/migracao/lotes/${b.id}/simular`, { method: 'POST' }); toast('Simulação pronta (nada foi gravado)');
      } catch (err) { fail(err); }
      renderBatch(b.id);
    };
    const imp = el.querySelector('#migImp');
    if (imp) imp.onclick = async () => {
      const txt = await dsPrompt({ titulo: TITULO_DLG, texto: `Importar ${s.importaria} linha(s) de ${b.entity_label} para a SAL?\nRecomendado: base de teste primeiro.\n\nDigite IMPORTAR para confirmar:`, rotulo: 'Confirmação', tipo: 'text', placeholder: 'IMPORTAR', obrigatorio: false });
      if (txt == null) return;
      const rotulo = imp.textContent; imp.disabled = true; imp.textContent = 'Importando…'; // 209: sem isto a tela parecia parada e dava para clicar de novo
      try { const r = await api(`/api/migracao/lotes/${b.id}/importar`, { method: 'POST', body: { confirmacao: txt } }); toast(`Importado: ${r.summary.importaria} registro(s)`); renderBatch(b.id); } catch (err) { fail(err); imp.disabled = false; imp.textContent = rotulo; }
    };
    const undo = el.querySelector('#migUndo');
    if (undo) undo.onclick = async () => {
      try {
        const p = await api(`/api/migracao/lotes/${b.id}/desfazer`);
        if (!p.can_undo) return note(`Não dá para desfazer este lote:\n\n• ${p.blockers.join('\n• ')}`);
        const motivo = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo para desfazer o lote inteiro (apaga só o que este lote criou):', rotulo: 'Motivo' });
        if (!motivo) return;
        const rotulo = undo.textContent; undo.disabled = true; undo.textContent = 'Desfazendo…'; // 209
        try {
          const r = await api(`/api/migracao/lotes/${b.id}/desfazer`, { method: 'POST', body: { motivo } });
          toast(`Lote desfeito: ${r.removed} registro(s) removido(s)`); renderBatch(b.id);
        } catch (err) { undo.disabled = false; undo.textContent = rotulo; throw err; }
      } catch (err) { fail(err); }
    };
  }

  async function loadLines(b) {
    const t = pane('migLotes').querySelector('#migLines');
    if (!t) return;
    try {
      const d = await api(`/api/migracao/lotes/${b.id}/linhas?${new URLSearchParams({ resultado: mg.filter, limite: 300 })}`);
      t.innerHTML = `<thead><tr><th>Linha</th><th>Resultado</th><th>Motivo / aviso</th><th>Dados</th></tr></thead><tbody>
        ${d.list.map((r) => `<tr><td>${r.line}</td><td>${tag(RES[r.result] || ['#666', r.result || '—'])}</td><td>${esc(r.reason || '')}</td><td><small class="muted">${esc(r.cells.filter(Boolean).slice(0, 4).join(' · ').slice(0, 120))}</small></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nada.</td></tr>'}
        ${d.total > d.list.length ? `<tr><td colspan="4" class="muted">Mostrando ${d.list.length} de ${d.total}. Baixe o relatório CSV para ver todas.</td></tr>` : ''}</tbody>`;
    } catch (err) { t.innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  // ------------------------------------------------------------------ numeração
  async function renderNum() {
    const el = pane('migNum');
    let n;
    try { n = await api('/api/migracao/numeracao'); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const c = n.contrato;
    const edit = mg.meta.can_import && n.can_edit;
    el.innerHTML = `<p class="small-note">Informe o <b>último</b> número usado no sistema antigo: a SAL continua do seguinte e nunca volta para número já usado (nem os da SAL, nem os do histórico importado). Só administrador com a permissão de migração altera.</p>
      <h4 class="dash-h">Contratos (padrão base/renovação: 3218/1, renovação 3218/2)</h4>
      <p>Modo atual: <b>${c.mode === 'base' ? 'número-base (3218/1)' : 'CT-AAAA-00001'}</b> · próximo contrato novo: <b>${c.mode === 'base' && c.next_base ? `${Math.max(c.next_base, c.suggested_next || 0)}/1` : '—'}</b>
        · último já usado na SAL: ${c.ultimo_sal ?? '—'} · maior do histórico importado: ${c.ultimo_legado ?? '—'}</p>
      ${edit ? `<form id="migNumCt" class="rep-filters ds-toolbar"><label>Último nº de contrato no sistema antigo <input name="ultimo" inputmode="numeric" required placeholder="ex.: 3218"></label><button class="btn">Salvar</button></form>` : ''}
      <h4 class="dash-h">Faturas e recibos por CNPJ</h4>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><thead><tr><th>Empresa (CNPJ)</th><th>Fatura: última SAL / histórico → próxima</th><th>Recibo: último SAL / histórico → próximo</th>${edit ? '<th>Informar últimos do sistema antigo</th>' : ''}</tr></thead><tbody>
      ${n.cnpjs.map((e) => `<tr><td><b>${esc(e.fantasia || e.razao)}</b><br><small class="muted">${esc(fmtDoc(e.cnpj))}${e.active ? '' : ' · inativa'}</small></td>
        <td>${e.last_invoice ?? '—'} / ${e.ultima_fatura_legado ?? '—'} → <b>${e.next_invoice}</b></td><td>${e.last_receipt ?? '—'} / ${e.ultimo_recibo_legado ?? '—'} → <b>${e.next_receipt}</b></td>
        ${edit ? `<td><form class="rep-filters ds-toolbar" data-ent="${e.entity_id}"><input name="ultima_fatura" inputmode="numeric" placeholder="última fatura" size="10"><input name="ultimo_recibo" inputmode="numeric" placeholder="último recibo" size="10"><button class="btn small">Salvar</button></form></td>` : ''}</tr>`).join('') || '<tr><td colspan="4" class="muted">Cadastre as empresas do grupo (CNPJ) em Ajustes › Empresas.</td></tr>'}
      </tbody></table></div>`;
    const fc = el.querySelector('#migNumCt');
    if (fc) fc.onsubmit = async (e) => {
      e.preventDefault();
      const ultimo = new FormData(fc).get('ultimo');
      if (!await sure(`O próximo contrato novo da SAL será ${Number(String(ultimo).replace(/\D/g, '')) + 1}/1 e o modo passa a ser número-base. Confirmar?`)) return;
      try { await api('/api/migracao/numeracao/contrato', { method: 'PUT', body: { ultimo } }); toast('Numeração de contratos salva'); renderNum(); } catch (err) { fail(err); }
    };
    el.querySelectorAll('form[data-ent]').forEach((f) => (f.onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(f));
      if (!await sure('Salvar a continuação da numeração deste CNPJ? Número usado nunca é reaproveitado.')) return;
      try { await api(`/api/migracao/numeracao/cnpj/${f.dataset.ent}`, { method: 'PUT', body }); toast('Numeração salva'); renderNum(); } catch (err) { fail(err); }
    }));
  }

  // ------------------------------------------------------------------ conferência
  async function renderConf() {
    const el = pane('migConf');
    let c;
    try { c = await api('/api/migracao/conferencia'); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const table = (rows) => `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><thead><tr><th></th><th>Arquivo: linhas</th><th>Arquivo: válidas</th><th>Recusadas</th><th>Duplicadas</th><th>Arquivo: soma</th><th>SAL: registros</th><th>SAL: soma</th><th>Confere?</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td><b>${esc(r.nome)}</b></td><td>${r.arquivo_linhas || '—'}</td><td>${r.arquivo_validas}</td><td>${r.recusadas || '—'}</td><td>${r.duplicadas || '—'}</td><td>${money(r.arquivo_soma_cents)}</td><td>${r.sal_registros}</td><td>${money(r.sal_soma_cents)}</td>
        <td>${r.confere ? '✅' : `⚠️ ${r.diferenca_registros > 0 ? '+' : ''}${r.diferenca_registros} reg. · ${money(r.diferenca_cents)}`}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Nada simulado ou importado ainda.</td></tr>'}</tbody></table></div>`;
    const t = c.totais_sal;
    el.innerHTML = `<p class="small-note muted">${esc(c.nota)}</p>
      <h4 class="dash-h">Por entidade</h4>${table(c.por_entidade)}
      <h4 class="dash-h">Por CNPJ (contratos, faturas, recibos e contas)</h4>${table(c.por_cnpj)}
      <h4 class="dash-h">Totais da SAL hoje (para comparar com os do sistema antigo)</h4>
      <p>Clientes: <b>${t.clientes}</b> · veículos (sem vendidos): <b>${t.veiculos}</b> · contratos abertos no histórico: <b>${t.contratos_abertos_legado}</b> · a receber em aberto: <b>${money(t.receber_aberto_cents)}</b> · a pagar em aberto: <b>${money(t.pagar_aberto_cents)}</b></p>`;
  }

  // ------------------------------------------------------------------ histórico importado
  async function renderHist(q = '', tipo = '') {
    const el = pane('migHist');
    let list;
    try { ({ list } = await api(`/api/migracao/historico?${new URLSearchParams({ q, tipo })}`)); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    el.innerHTML = `<form id="migHistF" class="rep-filters ds-toolbar"><label>Tipo <select name="tipo"><option value="">todos</option><option value="contrato"${tipo === 'contrato' ? ' selected' : ''}>contratos</option><option value="fatura"${tipo === 'fatura' ? ' selected' : ''}>faturas</option><option value="recibo"${tipo === 'recibo' ? ' selected' : ''}>recibos</option></select></label>
      <label>Busca <input name="q" value="${esc(q)}" placeholder="número, cliente, CPF/CNPJ, placa"></label><button class="btn">Buscar</button></form>
      <p class="small-note muted">Documentos do sistema antigo guardados como histórico (consulta). Não são reemitidos pela SAL.</p>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><thead><tr><th>Tipo</th><th>Número</th><th>Cliente</th><th>Placa</th><th>Situação</th><th>Datas</th><th>Valor</th><th>Lote</th></tr></thead><tbody>
      ${list.map((d) => `<tr><td>${esc(d.kind)}</td><td><b>${esc(d.number)}</b>${d.ref_number ? `<br><small class="muted">ref. ${esc(d.ref_number)}</small>` : ''}</td><td>${esc(d.customer_name || '')}<br><small class="muted">${esc(fmtDoc(d.customer_doc))}</small></td><td>${esc(d.plate || '')}</td><td>${esc(d.status || '')}</td>
        <td>${brDate(d.date1)}${d.date2 ? ` → ${brDate(d.date2)}` : ''}${d.paid_date ? `<br><small class="muted">pago ${brDate(d.paid_date)}</small>` : ''}</td><td>${money(d.amount_cents)}</td><td>#${d.migr_batch_id}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nada encontrado.</td></tr>'}
      </tbody></table></div>`;
    const f = el.querySelector('#migHistF');
    f.onsubmit = (e) => { e.preventDefault(); const d = Object.fromEntries(new FormData(f)); renderHist(d.q, d.tipo); };
  }

  async function refresh() {
    try { if (!state.me) return; await api('/api/migracao/meta'); btn.classList.remove('hidden'); } catch { btn.classList.add('hidden'); } // sem permissão: esconde o botão
  }
  btn.onclick = () => open();
  setTimeout(refresh, 4650); // 211 (P-206c): era 7500 ms — espera só para escalonar as consultas da abertura; encurtada
  window.openMigracao = open;
})();
