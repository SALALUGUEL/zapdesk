// 🔌 Central de integrações (Missão M23): status de todas as integrações (o que já existe e o que aguarda
// pendência do dono, M24), credenciais guardadas no cofre (o valor NUNCA volta para a tela: só "configurada em
// DD/MM por Fulano" e no máximo os 4 últimos caracteres) e logs de sucesso/erro com filtro.
// Só o administrador (ou quem tiver "Integrações: gerenciar") vê o botão.
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/INTEGRACOES.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const ask = (texto, padrao = '') => { const p = dsPrompt({ titulo: '🔌 Integrações', texto: String(texto), rotulo: 'Resposta', obrigatorio: false }); const d = [...document.querySelectorAll('body > dialog.dlg')].pop(); d?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); const v = d?.querySelector('[data-v]'); if (v && padrao != null && padrao !== '') v.value = padrao; return p; };
  const sure = (texto, perigo = false) => { const p = dsConfirm({ titulo: '🔌 Integrações', texto: String(texto), perigo }); [...document.querySelectorAll('body > dialog.dlg')].pop()?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); return p; };
  const ix = { meta: null, list: [], open: null, logFilter: { key: '', ok: '', days: '7' } };
  const el = (id) => $(`#${id}`);
  const fail = (err) => dsToast(err.message, 'danger');
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const HEALTH = {
    ok: { c: '#2e7d32', bg: '#e8f5e9', t: '● Ativa' },
    erro: { c: '#b42318', bg: '#fdecea', t: '● Com erro' },
    pendente: { c: '#b8860b', bg: '#fff8e1', t: '● Pendente' },
    inativa: { c: '#6b7280', bg: '#f3f4f6', t: '○ Inativa' },
    bloqueada: { c: '#5b3fa8', bg: '#f1ecfb', t: '⛔ Bloqueada' },
  };
  const tag = (h, label) => { const x = HEALTH[h] || HEALTH.inativa; return `<span class="ds-badge ${({ ok: 'ok', erro: 'danger', pendente: 'warn', bloqueada: 'p-violet' })[h] || 'muted'}">${esc(label || x.t)}</span>`; }; // 136

  function pane(id) {
    $$('#intTabs button').forEach((b) => b.classList.toggle('active', b.dataset.intpane === id));
    $$('#intDlg .int-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#intDlg').scrollTop = 0;
  }
  async function open(tab) {
    try { ix.meta = await api('/api/integracoes/meta'); } catch (err) { return dsToast(err.message, 'danger'); }
    if (!$('#intDlg').open) $('#intDlg').showModal();
    go(tab || 'intLista');
  }
  function go(tab) { pane(tab); ({ intLista: renderList, intLogs: renderLogs })[tab]?.(); }

  // ======================================================== LISTA
  async function renderList() {
    el('intLista').innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/integracoes'); } catch (err) { el('intLista').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    ix.list = r.list;
    const s = r.summary;
    const groups = {};
    for (const i of r.list) (groups[i.future ? '_futuras' : i.category] ||= []).push(i);
    const row = (i) => `<tr class="fr-row" data-int="${esc(i.key)}" style="cursor:pointer">
        <td><b>${esc(i.name)}</b>${i.scope === 'instalacao' ? ' <small class="muted" title="Vale para o sistema todo (empresa 1)">· instalação</small>' : ''}<br><small class="muted">${esc(i.detail || '')}</small></td>
        <td>${i.health === 'erro' ? tag('erro', `● ${i.situation_label}, com erro`) : tag(i.situation === 'ativa' ? 'ok' : i.situation, i.situation === 'bloqueada' ? `⛔ Bloqueada${i.pending ? ` — ${i.pending}` : ''}` : null)}${i.errors_24h ? `<br><small style="color:#b42318">${i.errors_24h} erro(s) em 24 h</small>` : ''}${i.warning ? `<br><small style="color:#b42318">⚠️ ${esc(i.warning)}</small>` : ''}</td>
        <td><small>${dt(i.last_at)}</small>${i.last_log ? `<br><small class="muted">${i.last_log.ok ? '✅' : '❌'} ${esc(i.last_log.message)}</small>` : ''}</td>
        <td><small>${i.pending ? `<b>${esc(i.pending)}</b>` : '—'}</small></td>
        <td><small>${i.credentials.length ? `${i.credentials.filter((c) => c.configured).length} de ${i.credentials.length} guardada(s)` : `<span class="muted">${esc(i.where ? `em ${i.where}` : '—')}</span>`}</small></td></tr>`;
    const table = (title, items) => `<h4 class="pane-title" style="margin-top:14px">${esc(title)}</h4>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Integração</th><th>Situação</th><th>Última atividade</th><th>Pendência</th><th>Credenciais</th></tr>${items.map(row).join('')}</table></div>`;
    el('intLista').innerHTML = `
      <p class="row wrap" style="gap:6px">${tag('ok', `${s.ativas} ativa(s)`)} ${tag('erro', `${s.com_erro_24h} com erro em 24 h`)} ${tag('pendente', `${s.pendentes} pendente(s)`)} ${tag('inativa', `${s.inativas} inativa(s)`)} ${tag('bloqueada', `${s.bloqueadas} bloqueada(s)`)}
        <button type="button" class="btn small" data-intact="atualizar">↻ Atualizar</button></p>
      <p class="muted small-note">O status vem só do que o sistema já sabe (ajustes, último backup, importações, estado do WhatsApp): nenhuma chamada externa é feita para montar esta tela. Clique numa linha para ver os detalhes, escrever uma observação e guardar credenciais.</p>
      <div id="intDetail"></div>
      ${Object.entries(groups).filter(([k]) => k !== '_futuras').map(([k, items]) => table(ix.meta.categories[k] || k, items)).join('')}
      ${groups._futuras ? table('Integrações futuras (M24) — aguardando pendências do dono', groups._futuras) : ''}
      <p class="muted small-note">Bloqueada = depende de algo de fora (contratação, conta, convênio: ver as pendências P-xx). Nada é simulado: quando a pendência for resolvida, a integração ainda precisa ser desenvolvida.</p>`;
    if (ix.open) showDetail(ix.open);
  }

  async function showDetail(key) {
    ix.open = key;
    let d;
    try { d = await api(`/api/integracoes/${encodeURIComponent(key)}`); } catch (err) { return fail(err); }
    const creds = d.credentials.length ? `<h4 style="margin:10px 0 4px">🔐 Credenciais (cofre)</h4>
      <p class="muted small-note">O valor fica cifrado no servidor e nunca volta para a tela nem para o Lion. Gravar de novo substitui (rotaciona) o anterior. Tudo fica no registro de auditoria.</p>
      ${d.credentials.map((c) => (c.readonly ? `<div class="row wrap" style="gap:6px;align-items:center;margin:4px 0">
        <span style="min-width:240px"><b>${esc(c.label)}</b><br><small class="${c.configured ? '' : 'muted'}">${c.configured ? '✅ ' : ''}${esc(c.status_text)}</small></span>
        <small class="muted">Troca e exclusão: em <b>${esc(d.where || '—')}</b></small></div>` : `<form class="row wrap int-cred" data-field="${esc(c.field)}" autocomplete="off" style="gap:6px;align-items:center;margin:4px 0">
        <span style="min-width:240px"><b>${esc(c.label)}</b><br><small class="${c.configured ? '' : 'muted'}">${c.configured ? '✅ ' : ''}${esc(c.status_text)}${c.version ? ` · versão ${c.version}` : ''}</small></span>
        <input type="password" name="value" placeholder="${c.configured ? 'Cole o valor novo para rotacionar' : 'Cole o valor aqui'}" autocomplete="new-password" style="min-width:240px" />
        <button class="btn small primary">${c.configured ? '🔄 Rotacionar' : '💾 Guardar'}</button>
        ${c.configured ? '<button type="button" class="btn small" data-intact="revogar">Revogar</button>' : ''}
      </form>`)).join('')}` : `<p class="muted small-note">Esta integração não guarda credencial neste cofre${d.where ? `: configure em <b>${esc(d.where)}</b>` : ''}.</p>`;
    $('#intDetail').innerHTML = `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0;width:100%;box-sizing:border-box">
      <div class="row" style="justify-content:space-between"><b>${esc(d.name)}</b><button type="button" class="link" data-intact="fechar">✕ fechar</button></div>
      <p>${d.health === 'erro' ? tag('erro', `● ${d.situation_label}, com erro`) : tag(d.situation === 'ativa' ? 'ok' : d.situation)} <small class="muted">${esc(d.category_label)} · ${esc(d.scope_label)}</small></p>
      <p>${esc(d.detail || '')}</p>
      ${d.pending ? `<p><b>Pendência ${esc(d.pending)}:</b> ${esc(d.pending_label || '')} <small class="muted">(sal/PENDENCIAS.md)</small></p>` : ''}
      ${d.where ? `<p class="muted small-note">Onde se configura: ${esc(d.where)}</p>` : ''}
      <div class="row wrap" style="gap:8px;align-items:center;margin:6px 0">
        <button type="button" class="btn small" data-intact="testar"${d.test?.available ? '' : ` disabled title="${esc(d.test?.reason || '')}"`}>🔄 Testar conexão agora</button>
        <span id="intTestRes">${d.test?.available ? '<small class="muted">Só leitura: nada é enviado, criado nem cobrado. 1 teste a cada 30 s.</small>' : `<small class="muted">${esc(d.test?.reason || '')}</small>`}</span>
      </div>
      ${creds}
      ${d.key === 'gateway_pagamento' ? '<div id="intGw"></div>' : ''}
      <h4 style="margin:10px 0 4px">Observação</h4>
      <form id="intNotesF" class="row wrap" style="gap:6px"><textarea name="notes" rows="2" style="flex:1;min-width:260px" maxlength="2000" placeholder="Ex.: contrato com o fornecedor X em negociação">${esc(d.notes || '')}</textarea><button class="btn small">Salvar observação</button></form>
      <h4 style="margin:10px 0 4px">Últimos eventos (30 dias)</h4>
      ${d.logs.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Quando</th><th></th><th>Mensagem</th></tr>${d.logs.slice(0, 15).map((l) => `<tr><td><small>${dt(l.at)}</small></td><td>${l.ok ? '✅' : '❌'}</td><td><small>${esc(l.message)}</small></td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum evento registrado.</p>'}
    </div>`;
    $('#intDetail').scrollIntoView({ block: 'nearest' });
    if (d.key === 'gateway_pagamento') gwConfig(); // 077
  }

  // 077: gateway de pagamento (Asaas) — ambiente, endereço do webhook, token gerado uma vez e teste da chave
  async function gwConfig() {
    const box = $('#intGw'); if (!box) return;
    let g;
    try { g = await api('/api/pagamentos/config'); } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    box.innerHTML = `<h4 style="margin:10px 0 4px">💳 Asaas: ambiente e webhook</h4>
      <p class="row wrap" style="gap:6px;align-items:center">Ambiente: <select id="intGwAmb">${opt(g.ambientes, g.ambiente)}</select>
        ${g.chave_configurada ? '<button type="button" class="btn small" data-gw="testar">Testar a chave</button>' : ''}</p>
      <p class="muted small-note">A chave de API tem que ser do MESMO ambiente (a do sandbox não vale em produção, e vice-versa).</p>
      <p>Endereço do webhook para colar no Asaas: <code style="user-select:all">${esc(g.webhook_url)}</code></p>
      <p class="row wrap" style="gap:6px;align-items:center"><button type="button" class="btn small" data-gw="token">${g.token_configurado ? '🔄 Gerar token novo do webhook' : '🔑 Gerar token do webhook'}</button>
        <small class="muted">O token aparece uma única vez: cole no Asaas (Integrações › Webhooks › Token de autenticação). Ou cole um token seu no campo do cofre acima.</small></p>
      <div id="intGwTok"></div>`;
    $('#intGwAmb').onchange = async (e) => {
      if (e.target.value === 'producao' && !await sure('Mudar para PRODUÇÃO? As cobranças passam a valer de verdade. Cole a chave de produção no cofre.')) { e.target.value = g.ambiente; return; }
      try { await api('/api/pagamentos/config', { method: 'PUT', body: { ambiente: e.target.value } }); toast('Ambiente alterado'); renderList(); } catch (err) { fail(err); }
    };
    box.onclick = async (e) => {
      const b = e.target.closest('[data-gw]'); if (!b) return;
      try {
        if (b.dataset.gw === 'testar') { await api('/api/pagamentos/config/testar', { method: 'POST', body: {} }); toast('Chave conferida: o Asaas respondeu'); return; }
        if (b.dataset.gw === 'token') {
          if (g.token_configurado && !await sure('Gerar um token novo? O antigo deixa de valer: atualize no painel do Asaas logo em seguida.')) return;
          const r = await api('/api/pagamentos/config/token-webhook', { method: 'POST', body: {} });
          $('#intGwTok').innerHTML = `<p><b>Token (copie agora):</b> <code style="user-select:all">${esc(r.token)}</code></p><p class="muted small-note">${esc(r.aviso)}</p>`;
        }
      } catch (err) { fail(err); }
    };
  }

  // Teste ao vivo, só leitura (src/integracoes-testar.js): mostra ✅/❌, o tempo e a mensagem
  async function testar(b) {
    const key = ix.open; const out = $('#intTestRes');
    b.disabled = true; out.innerHTML = '<small class="muted">Testando… (até 10 s)</small>';
    try {
      const r = await api(`/api/integracoes/${encodeURIComponent(key)}/testar`, { method: 'POST', body: {} });
      if (ix.open !== key) return;
      out.innerHTML = `<b style="color:${r.ok ? '#2e7d32' : '#b42318'}">${r.ok ? '✅ Funcionando' : '❌ Falhou'}</b> <small class="muted">(${r.ms} ms)</small> <small>${esc(r.message)}</small>`;
    } catch (err) {
      out.innerHTML = `<small style="color:#b42318">${esc(err.message)}</small>`;
    } finally {
      setTimeout(() => { b.disabled = false; }, 30000);
    }
  }

  // ======================================================== LOGS
  async function renderLogs() {
    const f = ix.logFilter;
    el('intLogs').innerHTML = `<div class="rep-filters ds-toolbar">
        <label>Integração <select id="intLfK">${opt(Object.fromEntries(ix.meta.integrations.map((i) => [i.key, i.name])), f.key, 'Todas')}</select></label>
        <label>Resultado <select id="intLfO">${opt({ 0: 'Só erros', 1: 'Só sucessos' }, f.ok, 'Todos')}</select></label>
        <label>Período <select id="intLfD">${opt({ 1: 'Últimas 24 h', 7: 'Últimos 7 dias', 30: 'Últimos 30 dias', 90: 'Últimos 90 dias', 365: 'Último ano' }, f.days)}</select></label>
      </div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="intLTable"><tr><td class="muted">Carregando…</td></tr></table></div>
      <p class="muted small-note">Mensagens curtas, sem senhas, tokens nem dados de clientes. Nada é apagado. Mostra até 500 eventos.</p>`;
    $('#intLfK').onchange = () => { f.key = $('#intLfK').value; loadLogs(); };
    $('#intLfO').onchange = () => { f.ok = $('#intLfO').value; loadLogs(); };
    $('#intLfD').onchange = () => { f.days = $('#intLfD').value; loadLogs(); };
    loadLogs();
  }
  async function loadLogs() {
    try {
      const { list } = await api(`/api/integracoes/logs?${qs(ix.logFilter)}`);
      $('#intLTable').innerHTML = list.length ? `<tr><th>Quando</th><th>Integração</th><th>Resultado</th><th>Mensagem</th><th>Origem</th></tr>${list.map((l) => `
        <tr><td><small>${dt(l.at)}</small></td><td><small>${esc(l.name)}</small></td><td>${l.ok ? tag('ok', '✅ Sucesso') : tag('erro', '❌ Erro')}</td><td><small>${esc(l.message)}</small></td><td><small class="muted">${esc(l.actor || '')}</small></td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum evento neste filtro.</td></tr>';
    } catch (err) { $('#intLTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  // ======================================================== EVENTOS
  $$('#intTabs button').forEach((b) => { b.onclick = () => go(b.dataset.intpane); });
  $('#intDlg').addEventListener('click', async (ev) => {
    const row = ev.target.closest('[data-int]');
    if (row) return showDetail(row.dataset.int);
    const b = ev.target.closest('[data-intact]'); if (!b) return;
    const a = b.dataset.intact;
    if (a === 'atualizar') return renderList();
    if (a === 'fechar') { ix.open = null; $('#intDetail').innerHTML = ''; return; }
    if (a === 'testar') return testar(b);
    if (a === 'revogar') {
      const f = b.closest('form');
      if (!await sure('Revogar esta credencial? O valor guardado é descartado (fica o registro de quem revogou e quando).')) return;
      api(`/api/integracoes/${encodeURIComponent(ix.open)}/credenciais/${encodeURIComponent(f.dataset.field)}/revogar`, { method: 'POST', body: {} })
        .then(() => { toast('Credencial revogada'); renderList(); }).catch(fail);
    }
  });
  $('#intDlg').addEventListener('submit', (ev) => {
    const f = ev.target; ev.preventDefault();
    if (f.id === 'intNotesF') {
      return api(`/api/integracoes/${encodeURIComponent(ix.open)}/observacao`, { method: 'PUT', body: { notes: f.elements.notes.value } })
        .then(() => { toast('Observação salva'); renderList(); }).catch(fail);
    }
    if (f.classList.contains('int-cred')) {
      const value = f.elements.value.value;
      if (!value.trim()) return dsToast('Cole o valor da credencial.', 'warn');
      f.elements.value.value = ''; // não deixa o valor na tela
      return api(`/api/integracoes/${encodeURIComponent(ix.open)}/credenciais/${encodeURIComponent(f.dataset.field)}`, { method: 'PUT', body: { value } })
        .then((c) => { toast(`Credencial guardada (${c.status_text})`); renderList(); refreshBadge(); }).catch(fail);
    }
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/integracoes/resumo');
      $('#btnInt').classList.remove('hidden');
      const c = $('#intBadge'); c.textContent = s.com_erro_24h; c.classList.toggle('hidden', !s.com_erro_24h);
    } catch { $('#btnInt').classList.add('hidden'); } // sem permissão: esconde o botão
  }
  $('#btnInt').onclick = () => open();
  setTimeout(refreshBadge, 6000);
  setInterval(refreshBadge, 600000);
  window.openIntegracoes = open;
})();
