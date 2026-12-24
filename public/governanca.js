// 🧭 Governança (SAL GOVERNANCE, migração 099): fila única "aguardando minha decisão" (só lista e leva ao módulo;
// a decisão continua no módulo), SLA das aprovações, reuniões e atas (aprovação trava o texto), plano de ação
// 5W2H com tarefa, obrigações societárias e canal de ética (relato anônimo ou identificado).
// O diálogo é montado aqui (index.html só tem o botão #btnGov e o <script>). Usa os utilitários globais de app.js:
// $, $$, api, esc, toast, state. Documentação: docs/GOVERNANCA.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '🧭 Governança'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const gx = { meta: null, tab: 'govDec', acao: null, reuniao: null, caso: null, segue: null, novaChave: null, filtros: { acoes: 'abertas', obr: 'pendentes', etica: 'abertos', dec: '' } };
  const fail = (err) => dsToast(err.message, 'danger');
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const dia = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleDateString('pt-BR') : '—');
  const br = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const form = (f) => Object.fromEntries(new FormData(f).entries());
  const fxTxt = (fx) => fx.map((x) => `${x.ate_cents != null ? `até ${brl(x.ate_cents)}` : 'acima'}: ${x.horas} h`).join(' · '); // 115
  const card = (inner) => `<div style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0">${inner}</div>`;
  const grid = 'class="grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px"';
  const tag = (bg, fg, label) => `<span class="ds-badge ${({ '#e3f2fd': 'info', '#fdecea': 'danger', '#fff4e5': 'warn', '#e8f5e9': 'ok' })[bg] || 'muted'}">${esc(label)}</span>`; // 136: cores do padrão (funcionam no escuro)
  const SLA = { estourado: ['#fdecea', '#b42318', 'prazo estourado'], vencendo: ['#fff4e5', '#8a5300', 'vencendo'], no_prazo: ['#e8f5e9', '#2e7d32', 'no prazo'], sem_sla: ['#eee', '#555', 'sem SLA'] };
  const SIT = { vencida: ['#fdecea', '#b42318', 'vencida'], alerta: ['#fff4e5', '#8a5300', 'em alerta'], em_dia: ['#e8f5e9', '#2e7d32', 'em dia'], cumprida: ['#e3f2fd', '#0b5394', 'cumprida'], cancelada: ['#eee', '#555', 'cancelada'] };
  const opts = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${esc(k)}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const optUsers = (cur, empty = 'Escolha') => `<option value="">${esc(empty)}</option>` + (gx.meta?.usuarios || []).map((u) => `<option value="${u.id}"${Number(cur) === u.id ? ' selected' : ''}>${esc(u.name)}</option>`).join('');
  const optEnt = (cur) => '<option value="">— grupo / não se aplica —</option>' + (gx.meta?.entities || []).map((e) => `<option value="${e.id}"${Number(cur) === e.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('');
  const box = (id) => $(`#${id}`);
  const loading = (id) => { box(id).innerHTML = '<p class="muted">Carregando…</p>'; };
  const errBox = (id, err) => { box(id).innerHTML = `<p>${esc(err.message)}</p>`; };

  const TABS = [
    ['govDec', '⏳ Minhas decisões'], ['govAcoes', '🎯 Plano de ação'], ['govReun', '📝 Reuniões e atas'], ['govObr', '📅 Obrigações societárias'],
    ['govSla', '⏱️ SLA das aprovações', 'ver'], ['govEtica', '📣 Canal de ética'], ['govAvisos', '🔔 Avisos', 'ger'], ['govPerm', '🔑 Permissões', 'admin'],
  ];
  function build() {
    if ($('#govDlg')) return;
    const d = document.createElement('dialog');
    d.id = 'govDlg'; d.className = 'dlg com-dlg';
    d.innerHTML = `<header class="dlg-head"><strong>🧭 Governança</strong><button class="icon" data-close>✕</button></header>
      <nav class="tabs" id="govTabs">${TABS.map(([id, l, need]) => `<button data-govpane="${id}"${need ? ` data-need="${need}"` : ''}>${l}</button>`).join('')}</nav>
      ${TABS.map(([id]) => `<div id="${id}" class="gov-pane com-pane hidden"></div>`).join('')}`;
    document.body.appendChild(d);
    d.querySelector('[data-close]').onclick = () => d.close();
    $$('#govTabs button').forEach((b) => { b.onclick = () => go(b.dataset.govpane); });
    d.addEventListener('click', onClick);
    d.addEventListener('submit', onSubmit);
  }
  async function open(tab) {
    build();
    try { gx.meta = await api('/api/governanca/meta'); } catch (err) { return dsToast(err.message, 'danger'); }
    $$('#govTabs [data-need]').forEach((b) => b.classList.toggle('hidden', b.dataset.need === 'ver' ? !gx.meta.pode_ver : b.dataset.need === 'ger' ? !gx.meta.pode_gerenciar : !gx.meta.admin));
    if (!$('#govDlg').open) $('#govDlg').showModal();
    go(tab || gx.tab);
    return null;
  }
  function go(tab) {
    gx.tab = tab;
    $$('#govTabs button').forEach((b) => b.classList.toggle('active', b.dataset.govpane === tab));
    $$('#govDlg .gov-pane').forEach((p) => p.classList.toggle('hidden', p.id !== tab));
    $('#govDlg').scrollTop = 0;
    ({ govDec: renderDec, govAcoes: renderAcoes, govReun: renderReun, govObr: renderObr, govSla: renderSla, govEtica: renderEtica, govAvisos: renderAvisos, govPerm: renderPerm })[tab]?.();
  }

  // ======================================================== MINHAS DECISÕES
  async function renderDec() {
    loading('govDec');
    let r;
    try { r = await api(`/api/governanca/decisoes${gx.filtros.dec ? `?tipo=${encodeURIComponent(gx.filtros.dec)}` : ''}`); } catch (err) { return errBox('govDec', err); }
    const tipos = Object.fromEntries(Object.entries(gx.meta.tipos).map(([k, t]) => [k, t.label]));
    const rows = r.list.map((q) => `<tr><td>${tag(...SLA[q.sla_status])}${q.sla_horas ? `<br><small class="muted">SLA ${q.sla_horas} h</small>` : ''}</td>
      <td><small>${esc(q.tipo_label)}</small></td><td><b>${esc(q.label)}</b>${q.voce_pediu ? '<br><small class="muted">✍️ você pediu (administrador: fica marcada autoaprovada)</small>' : ''}</td>
      <td>${q.valor_cents == null ? '—' : brl(q.valor_cents)}</td><td><small>${dt(q.desde)}<br>${q.idade_horas != null ? `há ${q.idade_horas} h` : ''}</small></td>
      <td><button class="btn small" data-gov-abrir="${esc(q.btn)}" title="${esc(q.onde)}">Abrir no módulo ↗</button><br><small class="muted">${esc(q.onde)}</small></td></tr>`).join('');
    box('govDec').innerHTML = `<p class="muted small-note">Tudo o que aguarda a <b>sua</b> decisão, de todos os módulos, num lugar só. Esta lista <b>não aprova nada</b>: clique em "Abrir no módulo" e decida lá, com as conferências e as alçadas de sempre. Itens com regra de alçada só aparecem quando a etapa da vez é sua; o que você mesmo pediu não aparece (administrador vê, marcado). O Lion nunca decide.</p>
      <div class="row wrap" style="gap:6px;margin:6px 0"><select id="govDecTipo">${opts(tipos, gx.filtros.dec, 'Todos os tipos')}</select><button class="btn small" data-gov-reload>↻ Atualizar</button></div>
      ${window.avisoTetoHtml?.(r, 'itens', `A fila olha os 500 pedidos mais antigos de cada tipo, e há mais do que isso em: ${(r.origens || []).join(', ')}. Decida os que aparecem (ou os mais antigos, no módulo) para os seguintes entrarem na fila.`) || ''}
      ${r.list.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Prazo</th><th>Tipo</th><th>Item</th><th>Valor</th><th>Desde</th><th></th></tr>${rows}</table></div>` : '<div class="ds-empty"><div class="ds-empty-icon" aria-hidden="true">🎉</div><div class="ds-empty-title">Nada aguardando a sua decisão</div><div>Quando algum módulo precisar da sua aprovação, o item aparece aqui com o prazo.</div></div>'}`;
    box('govDec').querySelector('#govDecTipo').onchange = (e) => { gx.filtros.dec = e.target.value; renderDec(); };
    return null;
  }

  // ======================================================== PLANO DE AÇÃO 5W2H
  const form5w2h = (a = {}, extra = '') => `<div ${grid}>
      <label style="grid-column:1/-1">O quê (o que será feito)<input name="what" required maxlength="300" value="${esc(a.what || '')}" /></label>
      <label style="grid-column:1/-1">Por quê<input name="why" maxlength="1000" value="${esc(a.why || '')}" /></label>
      <label>Onde<input name="where_txt" maxlength="300" value="${esc(a.where_txt || '')}" placeholder="Ex.: unidade Cuiabá" /></label>
      <label>Quando (prazo)<input type="date" name="due_date" required value="${esc(a.due_date || '')}" /></label>
      <label>Quem (responsável)<select name="who_id" required>${optUsers(a.who_id)}</select></label>
      <label>Quanto custa (R$, opcional)<input name="cost" inputmode="decimal" value="${a.cost_cents != null ? (a.cost_cents / 100).toFixed(2).replace('.', ',') : ''}" /></label>
      <label style="grid-column:1/-1">Como<textarea name="how" rows="2" maxlength="2000">${esc(a.how || '')}</textarea></label>${extra}</div>`;
  async function renderAcoes() {
    if (gx.acao) return renderAcao(gx.acao);
    loading('govAcoes');
    let r;
    try { r = await api(`/api/governanca/acoes?status=${gx.filtros.acoes}`); } catch (err) { return errBox('govAcoes', err); }
    const rows = r.list.map((a) => `<tr><td><b>${esc(a.code)}</b></td><td>${esc(a.what)}<br><small class="muted">${esc(a.origin_label)}${a.reuniao ? ` · ${esc(a.reuniao.code)}` : ''}${a.risco ? ` · ${esc(a.risco.code)}` : ''}</small></td>
      <td>${esc(a.who_name || '—')}</td><td>${a.atrasada ? tag('#fdecea', '#b42318', `atrasada · ${br(a.due_date)}`) : br(a.due_date)}</td>
      <td>${esc(a.status_label)}${a.tarefa_concluida ? '<br><small>✅ tarefa concluída: registre o resultado</small>' : ''}</td><td>${a.tarefa ? `📋 #${a.tarefa.id}` : '—'}</td>
      <td><button class="btn small" data-gov-acao="${a.id}">Abrir</button></td></tr>`).join('');
    const novo = gx.meta.pode_gerenciar ? card(`<b>Nova ação (5W2H)</b><form id="govAcaoF">${form5w2h({}, `
      <label>Origem: risco do Compliance (opcional)<select name="risk_id"><option value="">— avulsa —</option>${gx.meta.riscos.map((x) => `<option value="${x.id}">${esc(x.label)}</option>`).join('')}</select></label>
      <label class="check" style="align-self:end"><input type="checkbox" name="criar_tarefa" value="1" checked /> Criar tarefa em 📋 Tarefas para o responsável</label>`)}
      <div class="row" style="margin-top:8px"><button class="btn primary">Cadastrar ação</button></div></form>
      <p class="muted small-note">Deliberações de reunião são cadastradas dentro da reunião (aba 📝 Reuniões e atas).</p>`) : '';
    box('govAcoes').innerHTML = `<p class="muted small-note">Plano de ação no formato 5W2H (o quê, por quê, onde, quando, quem, como e quanto). ${gx.meta.pode_ver ? 'Você vê todas as ações da empresa.' : 'Você vê as ações em que é o responsável.'} O responsável registra o acompanhamento e conclui com o resultado.</p>
      <div class="row wrap" style="gap:6px;margin:6px 0"><select id="govAcoesSt">${opts({ abertas: 'Em aberto', atrasadas: 'Atrasadas', concluida: 'Concluídas', cancelada: 'Canceladas', todas: 'Todas' }, gx.filtros.acoes)}</select></div>
      ${window.avisoTetoHtml?.(r, 'ações', 'As em aberto vêm primeiro, pelo prazo. Para ver as demais, escolha a situação.') || ''}
      ${r.list.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Código</th><th>O quê</th><th>Quem</th><th>Quando</th><th>Situação</th><th>Tarefa</th><th></th></tr>${rows}</table></div>` : '<p class="muted">Nenhuma ação neste filtro.</p>'}${novo}`;
    box('govAcoes').querySelector('#govAcoesSt').onchange = (e) => { gx.filtros.acoes = e.target.value; renderAcoes(); };
    return null;
  }
  async function renderAcao(id) {
    loading('govAcoes');
    let a;
    try { a = await api(`/api/governanca/acoes/${id}`); } catch (err) { gx.acao = null; return errBox('govAcoes', err); }
    const hist = a.historico.map((e) => `<li><small>${dt(e.at)} · ${esc(e.user_name || 'sistema')} · <b>${esc(e.action)}</b>${e.note ? `: ${esc(e.note)}` : ''}</small></li>`).join('');
    box('govAcoes').innerHTML = `<button class="btn small" data-gov-voltar="acao">← Voltar</button>
      <h3>${esc(a.code)} · ${esc(a.what)}</h3>
      <p>${tag(a.atrasada ? '#fdecea' : '#eee', a.atrasada ? '#b42318' : '#333', a.atrasada ? `${a.status_label} · atrasada` : a.status_label)} <small class="muted">${esc(a.origin_label)}${a.reuniao ? ` · ${esc(a.reuniao.code)} ${esc(a.reuniao.title)}` : ''}${a.risco ? ` · ${esc(a.risco.code)} ${esc(a.risco.title)}` : ''}</small></p>
      <table class="table com-table ds-table"><tr><th>O quê</th><td>${esc(a.what)}</td></tr><tr><th>Por quê</th><td>${esc(a.why || '—')}</td></tr><tr><th>Onde</th><td>${esc(a.where_txt || '—')}</td></tr>
      <tr><th>Quando</th><td>${br(a.due_date)}</td></tr><tr><th>Quem</th><td>${esc(a.who_name)}</td></tr><tr><th>Como</th><td>${esc(a.how || '—')}</td></tr><tr><th>Quanto</th><td>${a.cost_cents == null ? '—' : brl(a.cost_cents)}</td></tr>
      <tr><th>Tarefa</th><td>${a.tarefa ? `📋 #${a.tarefa.id} (${esc(a.tarefa.status)})` : '—'} ${a.pode_editar ? '<button class="btn small" data-gov-acao-tarefa>Criar tarefa</button>' : ''}</td></tr>
      ${a.result_note ? `<tr><th>Resultado</th><td>${esc(a.result_note)} <small class="muted">(${esc(a.done_by_name || '')}, ${dt(a.done_at)})</small></td></tr>` : ''}${a.cancel_reason ? `<tr><th>Cancelada</th><td>${esc(a.cancel_reason)}</td></tr>` : ''}</table>
      ${a.pode_acompanhar ? card(`<form id="govAcompF" class="grid"><label>Acompanhamento<textarea name="nota" rows="2" maxlength="2000" required></textarea></label>
        ${a.status === 'aberta' ? '<label class="check"><input type="checkbox" name="andamento" value="1" /> Marcar como em andamento</label>' : ''}<div class="row" style="margin-top:6px"><button class="btn">Registrar acompanhamento</button></div></form>
        <form id="govConclF" class="grid" style="margin-top:10px"><label>Resultado (o que foi feito)<textarea name="resultado" rows="2" maxlength="2000" required></textarea></label><div class="row" style="margin-top:6px"><button class="btn primary">✅ Concluir ação</button></div></form>`) : ''}
      ${a.pode_editar ? `<details><summary>✏️ Editar 5W2H</summary><form id="govAcaoEditF">${form5w2h(a)}<div class="row" style="margin-top:6px"><button class="btn">Salvar</button> <button type="button" class="btn" data-gov-acao-cancelar>Cancelar ação…</button></div></form></details>` : ''}
      <h4>Histórico</h4><ul>${hist || '<li class="muted">—</li>'}</ul>`;
    return null;
  }

  // ======================================================== REUNIÕES E ATAS
  const usersChecks = (sel = []) => (gx.meta.usuarios || []).map((u) => `<label style="display:inline-flex;gap:4px;margin-right:10px"><input type="checkbox" name="p" value="${u.id}"${sel.includes(u.id) ? ' checked' : ''} /> ${esc(u.name)}</label>`).join('');
  async function renderReun() {
    if (gx.reuniao) return renderReuniao(gx.reuniao);
    loading('govReun');
    let r;
    // 220 (P-219b): procura e período, no servidor — a lista para nas 500 de data mais recente
    const fr = gx.filtros.reun || {};
    try { r = await api(`/api/governanca/reunioes?${new URLSearchParams(Object.fromEntries(Object.entries(fr).filter(([, v]) => v)))}`); } catch (err) { return errBox('govReun', err); }
    const filtrando = !!(fr.q || fr.de || fr.ate);
    const filtro = `<form id="govReunFiltro" class="rep-filters ds-toolbar"><label>Procura <input name="q" value="${esc(fr.q || '')}" maxlength="80" placeholder="título, local, pauta ou código" /></label>
      <label>De <input type="date" name="de" value="${esc(fr.de || '')}" /></label><label>Até <input type="date" name="ate" value="${esc(fr.ate || '')}" /></label>
      <button class="btn">Filtrar</button>${filtrando ? '<button type="button" class="btn" data-gov-reun-limpar>Limpar</button>' : ''}</form>`;
    const rows = r.list.map((m) => `<tr><td><b>${esc(m.code)}</b></td><td>${br(m.date)}${m.time ? ` ${esc(m.time)}` : ''}</td><td>${esc(m.title)}<br><small class="muted">${esc(m.kind_label)}${m.entity_name ? ` · ${esc(m.entity_name)}` : ''}</small></td>
      <td>${esc(m.status_label)}</td><td>${m.deliberacoes} (${m.deliberacoes_abertas} em aberto)</td><td><button class="btn small" data-gov-reuniao="${m.id}">Abrir</button></td></tr>`).join('');
    const novo = gx.meta.pode_gerenciar ? card(`<b>Nova reunião</b><form id="govReunF"><div ${grid}>
      <label style="grid-column:1/-1">Título<input name="title" required maxlength="200" placeholder="Ex.: Reunião mensal de diretoria" /></label>
      <label>Tipo<select name="kind">${opts(gx.meta.kinds, 'diretoria')}</select></label><label>Data<input type="date" name="date" required /></label>
      <label>Horário<input type="time" name="time" /></label><label>Local<input name="location" maxlength="200" /></label><label>CNPJ<select name="entity_id">${optEnt()}</select></label>
      <label style="grid-column:1/-1">Convidados de fora (nomes)<input name="externos" maxlength="1000" /></label>
      <label style="grid-column:1/-1">Pauta<textarea name="pauta" rows="3" maxlength="8000"></textarea></label></div>
      <p style="margin:8px 0 4px"><b>Participantes</b> <small class="muted">(veem a reunião e dão ciência da ata)</small></p><div>${usersChecks()}</div>
      <div class="row" style="margin-top:8px"><button class="btn primary">Cadastrar reunião</button></div></form>`) : '';
    box('govReun').innerHTML = `<p class="muted small-note">Reuniões da diretoria, de sócios, conselho e comitês: pauta, participantes, ata e deliberações. Ao <b>aprovar a ata</b>, o texto fica travado (com código de integridade SHA-256); correções depois disso entram como <b>retificação</b>, sem apagar nada. ${gx.meta.pode_ver ? '' : 'Você vê as reuniões de que participa.'}</p>
      ${filtro}
      ${window.avisoTetoHtml?.(r, 'reuniões', 'Aparecem as de data mais recente. Para achar as demais, procure pelo título, local, pauta ou código, ou informe o período — a procura olha todas.') || ''}
      ${r.list.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Código</th><th>Data</th><th>Reunião</th><th>Situação</th><th>Deliberações</th><th></th></tr>${rows}</table></div>` : `<p class="muted">${filtrando ? 'Nenhuma reunião com a procura e o período informados.' : 'Nenhuma reunião.'}</p>`}${novo}`;
    return null;
  }
  async function renderReuniao(id) {
    loading('govReun');
    let m;
    try { m = await api(`/api/governanca/reunioes/${id}`); } catch (err) { gx.reuniao = null; return errBox('govReun', err); }
    gx.reuniaoObj = m;
    const acoes = m.acoes.map((a) => `<tr><td><b>${esc(a.code)}</b></td><td>${esc(a.what)}</td><td>${esc(a.who_name)}</td><td>${a.atrasada ? tag('#fdecea', '#b42318', br(a.due_date)) : br(a.due_date)}</td><td>${esc(a.status_label)}</td><td><button class="btn small" data-gov-acao-ir="${a.id}">Abrir</button></td></tr>`).join('');
    const ciencias = m.ciencias ? m.ciencias.map((c) => `<li>${esc(c.name)}: ${c.valida ? `✅ ciente em ${dt(c.at)}` : c.at ? '⚠️ ciência de um texto anterior' : '⏳ pendente'}</li>`).join('') : '';
    const edit = m.pode_editar ? `<form id="govReunEditF" data-updated="${m.updated_at}"><div ${grid}>
      <label style="grid-column:1/-1">Título<input name="title" required maxlength="200" value="${esc(m.title)}" /></label>
      <label>Tipo<select name="kind">${opts(gx.meta.kinds, m.kind)}</select></label><label>Data<input type="date" name="date" required value="${esc(m.date)}" /></label>
      <label>Horário<input type="time" name="time" value="${esc(m.time || '')}" /></label><label>Local<input name="location" maxlength="200" value="${esc(m.location || '')}" /></label>
      <label>CNPJ<select name="entity_id">${optEnt(m.entity_id)}</select></label><label>Situação<select name="status">${opts({ agendada: 'Agendada', realizada: 'Realizada' }, m.status)}</select></label>
      <label style="grid-column:1/-1">Convidados de fora<input name="externos" maxlength="1000" value="${esc(m.externos || '')}" /></label>
      <label style="grid-column:1/-1">Pauta<textarea name="pauta" rows="3" maxlength="8000">${esc(m.pauta || '')}</textarea></label>
      <label style="grid-column:1/-1">Ata<textarea name="ata" rows="10" maxlength="50000" placeholder="Abertura, presentes, assuntos tratados, deliberações e encerramento">${esc(m.ata || '')}</textarea></label></div>
      <p style="margin:8px 0 4px"><b>Participantes</b></p><div>${usersChecks(m.participant_ids)}</div>
      <div class="row wrap" style="gap:6px;margin-top:8px"><button class="btn primary">Salvar</button>${m.status === 'realizada' ? ' <button type="button" class="btn" data-gov-aprovar-ata>✅ Aprovar e travar a ata</button>' : ''} <button type="button" class="btn" data-gov-reun-cancelar>Cancelar reunião…</button></div></form>`
      : `<p><b>Pauta</b></p><pre style="white-space:pre-wrap">${esc(m.pauta || '—')}</pre><p><b>Ata</b>${m.status === 'ata_aprovada' ? ` <small class="muted">aprovada por ${esc(m.approved_by_name || '')} em ${dt(m.approved_at)} · integridade ${m.hash_confere ? '✅ confere' : '⚠️ NÃO confere'} (${esc((m.ata_hash || '').slice(0, 16))}…)</small>` : ''}</p><pre style="white-space:pre-wrap">${esc(m.ata || '—')}</pre>`;
    const retif = m.retificacoes.map((e) => `<li><small>${dt(e.at)} · ${esc(e.user_name || '')}</small>: ${esc(e.note)}</li>`).join('');
    box('govReun').innerHTML = `<button class="btn small" data-gov-voltar="reuniao">← Voltar</button> <button class="btn small" data-gov-imprimir>🖨️ Imprimir</button>
      <h3>${esc(m.code)} · ${esc(m.title)}</h3><p>${esc(m.kind_label)} · ${br(m.date)}${m.time ? ` ${esc(m.time)}` : ''}${m.location ? ` · ${esc(m.location)}` : ''}${m.entity_name ? ` · ${esc(m.entity_name)}` : ''} · <b>${esc(m.status_label)}</b>${m.cancel_reason ? ` (${esc(m.cancel_reason)})` : ''}</p>
      <p><small>Participantes: ${m.participantes.map((p) => esc(p.name)).join(', ') || '—'}${m.externos ? ` · Convidados: ${esc(m.externos)}` : ''}</small></p>
      ${m.minha_ciencia_pendente ? card('<b>A ata foi aprovada.</b> Leia e registre a sua ciência. <button class="btn primary" data-gov-ciencia>Li e estou ciente</button>') : ''}
      ${edit}
      ${m.status === 'ata_aprovada' ? `<h4>Retificações</h4><ul>${retif || '<li class="muted">nenhuma</li>'}</ul>${gx.meta.pode_gerenciar ? '<form id="govRetifF" class="grid"><label>Nova retificação<textarea name="texto" rows="2" maxlength="4000" required></textarea></label><button class="btn">Registrar retificação</button></form>' : ''}<h4>Ciência dos participantes</h4><ul>${ciencias || '<li class="muted">sem participantes</li>'}</ul>` : ''}
      <h4>Deliberações (plano de ação)</h4>${m.acoes.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Código</th><th>O quê</th><th>Quem</th><th>Quando</th><th>Situação</th><th></th></tr>${acoes}</table></div>` : '<p class="muted">Nenhuma deliberação.</p>'}
      ${gx.meta.pode_gerenciar && m.status !== 'cancelada' ? card(`<b>Nova deliberação (5W2H)</b><form id="govDelibF">${form5w2h({}, '<label class="check" style="align-self:end"><input type="checkbox" name="criar_tarefa" value="1" checked /> Criar tarefa para o responsável</label>')}<div class="row" style="margin-top:6px"><button class="btn primary">Cadastrar deliberação</button></div></form>`) : ''}`;
    return null;
  }
  function imprimirAta() {
    const m = gx.reuniaoObj; if (!m) return;
    // 144: impressão pelo quadro oculto (printHtml de app.js), sem janela nova nem document.write
    printHtml(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(m.code)} ${esc(m.title)}</title><style>body{font-family:sans-serif;max-width:800px;margin:24px auto;line-height:1.45}pre{white-space:pre-wrap;font-family:inherit}small{color:#555}</style></head><body>
      <h2>${esc(m.code)} · ${esc(m.title)}</h2><p>${esc(m.kind_label)} · ${br(m.date)}${m.time ? ` ${esc(m.time)}` : ''}${m.location ? ` · ${esc(m.location)}` : ''}${m.entity_name ? ` · ${esc(m.entity_name)}` : ''}</p>
      <p><b>Participantes:</b> ${m.participantes.map((p) => esc(p.name)).join(', ') || '—'}${m.externos ? `<br><b>Convidados:</b> ${esc(m.externos)}` : ''}</p>
      <h3>Pauta</h3><pre>${esc(m.pauta || '—')}</pre><h3>Ata</h3><pre>${esc(m.ata || '—')}</pre>
      ${m.retificacoes.length ? `<h3>Retificações</h3>${m.retificacoes.map((e) => `<p><small>${dt(e.at)} · ${esc(e.user_name || '')}</small><br>${esc(e.note)}</p>`).join('')}` : ''}
      ${m.acoes.length ? `<h3>Deliberações</h3><ol>${m.acoes.map((a) => `<li>${esc(a.code)}: ${esc(a.what)} — ${esc(a.who_name)}, até ${br(a.due_date)} (${esc(a.status_label)})</li>`).join('')}</ol>` : ''}
      ${m.status === 'ata_aprovada' ? `<p><small>Ata aprovada por ${esc(m.approved_by_name || '')} em ${dt(m.approved_at)}. Código de integridade (SHA-256): ${esc(m.ata_hash)}</small></p><p><small>Ciência: ${m.ciencias.map((c) => `${esc(c.name)} ${c.valida ? `(${dt(c.at)})` : '(pendente)'}`).join('; ')}</small></p>` : '<p><small>Ata ainda não aprovada.</small></p>'}
      </body></html>`);
  }

  // ======================================================== OBRIGAÇÕES SOCIETÁRIAS
  async function renderObr() {
    loading('govObr');
    let r;
    try { r = await api(`/api/governanca/obrigacoes?status=${gx.filtros.obr}`); } catch (err) { return errBox('govObr', err); }
    const linhas = [...r.list.map((o) => ({ ...o, _k: 'g' })), ...r.cadastro.map((o) => ({ ...o, _k: 'e' }))].sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
    const rows = linhas.map((o) => (o._k === 'e'
      ? `<tr style="opacity:.85"><td>${tag(...(SIT[o.situacao] || SIT.em_dia))}</td><td>${br(o.due_date)}</td><td>${esc(o.title)}<br><small class="muted">do cadastro: ${esc(o.onde)}</small></td><td>${esc(o.entity_name || '—')}</td><td>—</td><td><small class="muted">só leitura</small></td></tr>`
      : `<tr><td>${tag(...(SIT[o.situacao] || SIT.em_dia))}</td><td>${br(o.due_date)}${o.recurrence ? `<br><small class="muted">${esc(o.recurrence_label)}</small>` : ''}</td>
        <td><b>${esc(o.title)}</b><br><small class="muted">${esc(o.category_label)}${o.base_info ? ` · base: ${esc(o.base_info)}` : ''}${o.done_note ? ` · cumprida: ${esc(o.done_note)}` : ''}</small></td>
        <td>${esc(o.entity_name || '—')}</td><td>${esc(o.owner_name || '—')}${o.tarefa ? `<br><small>📋 #${o.tarefa.id}</small>` : ''}</td>
        <td>${o.pode_cumprir ? `<button class="btn small" data-gov-obr-cumprir="${o.id}">✅ Cumprida</button> ` : ''}${o.pode_editar ? `<button class="btn small" data-gov-obr-tarefa="${o.id}">📋 Tarefa</button> <button class="btn small" data-gov-obr-cancelar="${o.id}">Cancelar</button>` : ''}</td></tr>`)).join('');
    const novo = gx.meta.pode_gerenciar ? card(`<b>Nova obrigação</b><form id="govObrF"><div ${grid}>
      <label style="grid-column:1/-1">Obrigação<input name="title" required maxlength="200" placeholder="Ex.: Reunião anual de sócios para aprovar as contas" /></label>
      <label>Categoria<select name="category">${opts(gx.meta.categorias, 'outra')}</select></label><label>Data limite<input type="date" name="due_date" required /></label>
      <label>Repetir<select name="recurrence">${opts(gx.meta.recorrencias, '')}</select></label><label>Avisar com quantos dias de antecedência<input type="number" name="alert_days" min="0" max="365" value="30" /></label>
      <label>Responsável<select name="owner_id">${optUsers(null, '— ninguém —')}</select></label><label>CNPJ<select name="entity_id">${optEnt()}</select></label>
      <label style="grid-column:1/-1">Base/fonte (quem informou o prazo: contrato social, contador, jurídico…)<input name="base_info" maxlength="500" /></label>
      <label style="grid-column:1/-1">Observações<textarea name="notes" rows="2" maxlength="2000"></textarea></label></div>
      <div class="row" style="margin-top:8px"><button class="btn primary">Cadastrar obrigação</button></div></form>`) : '';
    box('govObr').innerHTML = `<p class="muted small-note">Calendário das obrigações societárias de cada CNPJ. <b>Nada vem pronto e o sistema não presume prazos legais</b>: a empresa cadastra cada obrigação com a data e a fonte (contrato social, contador, jurídico). Entram também, só para leitura, as validades dos documentos societários e o fim do prazo de sócios/administradores cadastrados em 🏢 Empresas.</p>
      <div class="row wrap" style="gap:6px;margin:6px 0"><select id="govObrSt">${opts({ pendentes: 'Pendentes', cumprida: 'Cumpridas', cancelada: 'Canceladas', todas: 'Todas' }, gx.filtros.obr)}</select></div>
      ${window.avisoTetoHtml?.(r, 'obrigações cadastradas', 'Aparecem as de data mais próxima. Para ver as demais, escolha a situação.') || ''}
      ${linhas.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Situação</th><th>Data</th><th>Obrigação</th><th>CNPJ</th><th>Responsável</th><th></th></tr>${rows}</table></div>` : '<p class="muted">Nenhuma obrigação neste filtro.</p>'}${novo}`;
    box('govObr').querySelector('#govObrSt').onchange = (e) => { gx.filtros.obr = e.target.value; renderObr(); };
    return null;
  }

  // ======================================================== SLA
  async function renderSla(de = '', ate = '') {
    loading('govSla');
    let r;
    try { r = await api(`/api/governanca/sla?from=${encodeURIComponent(de)}&to=${encodeURIComponent(ate)}`); } catch (err) { return errBox('govSla', err); }
    const n = (v, suf = '') => (v == null ? '—' : `${String(v).replace('.', ',')}${suf}`);
    const rows = r.tipos.map((t) => (!t.aplica ? `<tr style="opacity:.6"><td>${esc(t.tipo_label)}</td><td colspan="7"><small>${esc(t.nota || '')}</small></td></tr>`
      : !t.permitido ? `<tr style="opacity:.6"><td>${esc(t.tipo_label)}</td><td colspan="7"><small>🔒 sem permissão do módulo</small></td></tr>`
        : `<tr><td>${esc(t.tipo_label)}</td><td>${t.sla_faixas ? `<small>${fxTxt(t.sla_faixas)}</small>` : t.sla_horas ? `${t.sla_horas} h` : '<small class="muted">não definido</small>'}</td><td>${t.decididos}</td><td>${n(t.tempo_medio_horas, ' h')}</td><td>${n(t.mediana_horas, ' h')}</td>
          <td>${t.pct_no_prazo == null ? '—' : `${n(t.pct_no_prazo, '%')} <small class="muted">(${t.no_prazo}/${t.decididos})</small>`}</td><td>${t.pendentes}</td><td>${t.pendentes_fora_do_prazo == null ? '—' : t.pendentes_fora_do_prazo ? tag('#fdecea', '#b42318', String(t.pendentes_fora_do_prazo)) : '0'}</td></tr>`)).join('');
    const cfg = r.pode_configurar ? card(`<b>Prazos (SLA) por tipo, em horas</b> <small class="muted">(vazio = sem SLA; a empresa decide)</small><form id="govSlaF"><div ${grid}>
      ${Object.entries(gx.meta.tipos).filter(([, t]) => t.sla).map(([k, t]) => `<label>${esc(t.label)}<input name="${k}" type="number" min="1" max="2160" value="${r.sla[k] || ''}" /></label>`).join('')}</div>
      <div class="row" style="margin-top:8px"><button class="btn primary">Salvar prazos</button></div></form>`)
      // 115: SLA por faixa de valor (opcional; sem faixas vale o prazo único acima)
      + card(`<b>Prazos por faixa de valor</b> <small class="muted">(opcional: até 3 faixas por tipo; "até" vazio = acima da última; sem faixas = vale o prazo único)</small><form id="govSlaFxF">
      ${(gx.meta.sla_faixa_tipos || []).map((k) => { const fx = (r.sla_faixas || {})[k] || []; return `<div class="row wrap" style="gap:6px;margin:4px 0"><b style="min-width:220px">${esc(gx.meta.tipos[k]?.label || k)}</b>${[0, 1, 2].map((i) => `<label>Até R$ <input name="${k}_ate_${i}" inputmode="decimal" style="width:100px" value="${fx[i]?.ate_cents != null ? (fx[i].ate_cents / 100).toFixed(2).replace('.', ',') : ''}" placeholder="${i ? 'acima' : ''}" /></label><label>h <input name="${k}_h_${i}" type="number" min="1" max="2160" style="width:70px" value="${fx[i]?.horas || ''}" /></label>`).join('')}</div>`; }).join('')}
      <div class="row" style="margin-top:8px"><button class="btn primary">Salvar faixas</button></div></form>`) : '';
    box('govSla').innerHTML = `<form id="govSlaPer" class="row wrap" style="gap:6px;margin:6px 0"><label>De <input type="date" name="from" value="${esc(r.de)}" /></label><label>Até <input type="date" name="to" value="${esc(r.ate)}" /></label><button class="btn small">Ver</button></form>
      <p><b>Total:</b> ${r.total.decididos} decididos · ${r.total.pct_no_prazo == null ? 'sem SLA definido' : `${n(r.total.pct_no_prazo, '%')} no prazo`} · ${r.total.pendentes} pendentes (${r.total.pendentes_fora_do_prazo} fora do prazo)</p>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Tipo</th><th>SLA</th><th>Decididos</th><th>Tempo médio</th><th>Mediana</th><th>No prazo</th><th>Pendentes</th><th>Fora do prazo</th></tr>${rows}</table></div>
      <p class="muted small-note">${esc(r.nota)}</p>${cfg}`;
    return null;
  }

  // ======================================================== CANAL DE ÉTICA
  const msgsHtml = (list) => list.map((m) => `<li style="margin:4px 0${m.internal ? ';background:#fff8e1' : ''}"><small>${m.author === 'comite' ? '🛡️' : '🗣️'} ${esc(m.user_name)} · ${m.at ? (m.author === 'denunciante' && m.user_name.includes('anônimo') ? dia(m.at) : dt(m.at)) : ''}${m.internal ? ' · <b>nota interna</b>' : ''}</small><br>${esc(m.body)}</li>`).join('');
  const reporterCase = (v, how) => card(`<b>${esc(v.protocol)}</b> · ${esc(v.category_label)}${v.subject ? ` · ${esc(v.subject)}` : ''}<br>Situação: <b>${esc(v.status_label)}</b> · enviado em ${dia(v.created_at)}
    ${v.conclusion ? `<p><b>Conclusão:</b> ${esc(v.conclusion)}</p>` : ''}<ul style="list-style:none;padding:0">${msgsHtml(v.mensagens) || '<li class="muted">Sem mensagens ainda.</li>'}</ul>
    ${v.closed_at ? '' : `<form class="grid" data-gov-etica-resp="${how}" data-protocol="${esc(v.protocol)}"><label>Responder ao comitê<textarea name="texto" rows="2" maxlength="4000" required></textarea></label><button class="btn small">Enviar</button></form>`}`);
  async function renderEtica() {
    if (gx.caso) return renderCaso(gx.caso);
    loading('govEtica');
    let meus = []; let casos = null; let casosR = null; let em;
    try {
      em = await api('/api/governanca/etica/meta');
      meus = (await api('/api/governanca/etica/meus')).list;
      if (em.pode_tratar) { casosR = await api(`/api/governanca/etica/casos?status=${gx.filtros.etica}`); casos = casosR.list; } // 221 (P-219a)
    } catch (err) { return errBox('govEtica', err); }
    gx.etica = em;
    const chave = gx.novaChave ? card(`<b>✅ Relato recebido.</b> Guarde estes dados — eles <b>não aparecem de novo</b>:<p style="font-size:1.2em">Protocolo: <code>${esc(gx.novaChave.protocol)}</code><br>Chave: <code>${esc(gx.novaChave.chave)}</code></p>
      <button class="btn small" data-gov-etica-baixar>⬇️ Baixar .txt</button> <button class="btn small" data-gov-etica-ok>Já guardei</button>`) : '';
    const casosHtml = casos ? `<h4>🛡️ Relatos recebidos (comitê)</h4><div class="row wrap" style="gap:6px;margin:6px 0"><select id="govEticaSt">${opts({ abertos: 'Em aberto', ...em.status, todos: 'Todos' }, gx.filtros.etica)}</select></div>
      ${window.avisoTetoHtml?.(casosR, 'relatos', 'Aparecem os mais recentes. Para ver os demais, escolha a situação.') || ''}
      ${casos.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Protocolo</th><th>Assunto</th><th>Quem relatou</th><th>Recebido</th><th>Situação</th><th>Responsável</th><th></th></tr>${casos.map((c) => `<tr><td><b>${esc(c.protocol)}</b></td><td>${esc(c.category_label)}${c.subject ? `<br><small>${esc(c.subject)}</small>` : ''}</td>
        <td>${c.anonymous ? '<i>anônimo</i>' : esc(c.reporter_name || '—')}</td><td>${dia(c.created_at)}</td><td>${esc(c.status_label)}${c.mensagens_novas ? `<br>${tag('#fff4e5', '#8a5300', `${c.mensagens_novas} mensagem(ns) nova(s)`)}` : ''}</td><td>${esc(c.assignee_name || '—')}</td>
        <td><button class="btn small" data-gov-caso="${c.id}">Abrir</button></td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum relato neste filtro.</p>'}
      <p class="muted small-note">Cada abertura de relato fica registrada na auditoria. Quem estiver impedido num caso (ex.: a pessoa citada) deixa de vê-lo, mesmo sendo administrador.</p>` : '';
    box('govEtica').innerHTML = `${chave}
      <p class="muted small-note">Canal para relatar condutas contrárias à ética, à lei ou às regras da empresa (assédio, discriminação, fraude, corrupção, conflito de interesses, segurança, uso indevido de dados…). Só o comitê de ética lê os relatos. O conteúdo fica cifrado no servidor.</p>
      ${card(`<b>📣 Fazer um relato</b><form id="govEticaF"><div ${grid}>
        <label>Assunto<select name="category" required>${opts(em.categorias, '', 'Escolha')}</select></label><label>Resumo (opcional)<input name="subject" maxlength="160" /></label>
        <label style="grid-column:1/-1">O que aconteceu (o quê, quando, onde, quem estava envolvido, se souber)<textarea name="description" rows="5" minlength="20" maxlength="10000" required></textarea></label>
        <label style="grid-column:1/-1">Pessoas ou áreas envolvidas (opcional)<input name="envolvidos" maxlength="1000" /></label></div>
        <label style="display:block;margin-top:6px"><input type="checkbox" name="anonymous" value="1" checked /> <b>Enviar anonimamente</b></label>
        <p class="muted small-note">Anônimo: o sistema não grava quem enviou, nem o horário exato (só o dia), e o envio não entra na auditoria. Você acompanha pelo protocolo e pela chave que aparecem ao enviar. Evite escrever detalhes que identifiquem você, se quiser manter o anonimato. Desmarcando, o comitê vê o seu nome e o relato aparece em "Meus relatos".</p>
        <button class="btn primary">Enviar relato</button></form>`)}
      ${card(`<b>🔎 Acompanhar relato anônimo</b><form id="govEticaSegueF" class="row wrap" style="gap:6px"><input name="protocolo" placeholder="Protocolo (ET-…)" required /><input name="chave" placeholder="Chave" required autocomplete="off" /><button class="btn">Abrir</button></form>
        ${gx.segue ? reporterCase(gx.segue.view, 'chave') : ''}`)}
      ${meus.length ? `<h4>Meus relatos identificados</h4>${meus.map((v) => reporterCase(v, 'meu')).join('')}` : ''}
      ${casosHtml}`;
    const st = box('govEtica').querySelector('#govEticaSt'); if (st) st.onchange = (e) => { gx.filtros.etica = e.target.value; renderEtica(); };
    return null;
  }
  async function renderCaso(id) {
    loading('govEtica');
    let c;
    try { c = await api(`/api/governanca/etica/casos/${id}`); } catch (err) { gx.caso = null; return errBox('govEtica', err); }
    const fechado = ['procedente', 'improcedente', 'arquivada'].includes(c.status);
    const impIds = c.impedidos.map((x) => x.id);
    box('govEtica').innerHTML = `<button class="btn small" data-gov-voltar="caso">← Voltar</button>
      <h3>${esc(c.protocol)} · ${esc(c.category_label)}</h3><p>${c.anonymous ? '<i>Relato anônimo</i>' : `Relatado por <b>${esc(c.reporter_name)}</b>`} · recebido em ${c.anonymous ? dia(c.created_at) : dt(c.created_at)} · <b>${esc(c.status_label)}</b></p>
      ${c.subject ? `<p><b>Resumo:</b> ${esc(c.subject)}</p>` : ''}<p><b>Relato</b></p><pre style="white-space:pre-wrap">${esc(c.description)}</pre>${c.envolvidos ? `<p><b>Envolvidos:</b> ${esc(c.envolvidos)}</p>` : ''}
      ${c.conclusion ? `<p><b>Conclusão:</b> ${esc(c.conclusion)}</p>` : ''}
      <h4>Mensagens</h4><ul style="list-style:none;padding:0">${msgsHtml(c.mensagens) || '<li class="muted">—</li>'}</ul>
      ${card(`<form id="govCasoMsgF" class="grid"><label>Mensagem<textarea name="texto" rows="2" maxlength="4000" required></textarea></label><label class="check"><input type="checkbox" name="interna" value="1"${fechado ? ' checked disabled' : ''} /> Nota interna (o denunciante não vê)</label> <button class="btn">Enviar</button></form>`)}
      ${fechado ? '' : card(`<form id="govCasoF"><div ${grid}><label>Situação<select name="status">${opts(gx.etica.status, c.status)}</select></label>
        <label>Responsável<select name="assignee_id"><option value="">— ninguém —</option>${c.tratadores.map((t) => `<option value="${t.id}"${t.id === c.assignee_id ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
        <label style="grid-column:1/-1">Conclusão (obrigatória para concluir ou arquivar; o denunciante vê)<textarea name="conclusion" rows="3" maxlength="8000"></textarea></label></div>
        <p style="margin:8px 0 4px"><b>Impedidos neste caso</b> <small class="muted">(deixam de ver o caso; você não pode se marcar)</small></p>
        <div>${(gx.meta.usuarios || []).filter((u) => u.id !== state.me?.id).map((u) => `<label style="display:inline-flex;gap:4px;margin-right:10px"><input type="checkbox" name="imp" value="${u.id}"${impIds.includes(u.id) ? ' checked' : ''} /> ${esc(u.name)}</label>`).join('')}</div>
        <button class="btn primary" style="margin-top:8px">Salvar</button></form>`)}`;
    return null;
  }

  // ======================================================== PERMISSÕES (administrador)
  async function renderPerm() {
    loading('govPerm');
    let r;
    try { r = await api('/api/governanca/permissoes'); } catch (err) { return errBox('govPerm', err); }
    gx.perm = r;
    const keys = Object.keys(r.perms);
    const rows = r.list.map((u) => `<tr><td>${esc(u.name)}</td>${keys.map((k) => `<td>${u.admin ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${u.permissions.includes(k) ? 'on' : ''}" data-gov-perm="${k}" data-id="${u.id}">${u.permissions.includes(k) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}</tr>`).join('');
    box('govPerm').innerHTML = `<p class="muted small-note">Quem tem as permissões da Governança. Todas são só de pessoas: o Lion nunca recebe. Administrador tem todas (inclusive o canal de ética; se o administrador for citado num relato, o comitê pode marcá-lo como impedido naquele caso).</p>
      <ul class="small-note">${keys.map((k) => `<li title="código interno: ${esc(k)}">${esc(permNome(r.perms[k]))}</li>`).join('')}</ul>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Pessoa</th><th>Ver</th><th>Gerenciar</th><th>Canal de ética</th></tr>${rows}</table></div>`;
    return null;
  }

  // ======================================================== AÇÕES (cliques e formulários)
  // ======================================================== AVISOS ATIVOS (109)
  async function renderAvisos() {
    loading('govAvisos');
    let r;
    try { r = await api('/api/governanca/avisos'); } catch (err) { return errBox('govAvisos', err); }
    const ST = { enviado: ['#e8f5e9', '#2e7d32', 'enviado'], falhou: ['#fdecea', '#b42318', 'falhou'], sem_aparelho: ['#eee', '#555', 'sem notificação no aparelho'], enviando: ['#fff4e5', '#8a5300', 'enviando'] };
    const chk = (n, on, label) => `<label class="check p-check"><input type="checkbox" name="${n}" value="1"${on ? ' checked' : ''}/> ${label}</label>`;
    const rows = r.registro.map((l) => `<tr><td>${br(l.day)}</td><td>${l.kind === 'acao' ? '📌 Ação' : '🏛️ Obrigação'} #${l.item_id}</td><td>${esc(l.user_name || '—')}</td><td>${l.channel === 'whatsapp' ? 'WhatsApp' : 'Notificação'}</td><td>${tag(...(ST[l.status] || ST.enviando))}${l.error ? `<br><small class="muted">${esc(l.error)}</small>` : ''}</td></tr>`).join('');
    box('govAvisos').innerHTML = `<p class="muted small-note">Lembra o responsável das <b>obrigações societárias</b> dentro da antecedência de alerta de cada uma (ou vencidas) e das <b>ações do plano 5W2H</b> que vencem em poucos dias (ou atrasadas), por notificação no celular/computador e, se ligado, pelo <b>WhatsApp da própria pessoa</b> (telefone do cadastro de usuário). Uma vez por item, por pessoa e por dia, das ${esc(r.horario)}. Vem desligado. Não muda nada nas obrigações nem nas ações.</p>
      <div class="row wrap" style="gap:8px;margin:6px 0">${tag('#e3f2fd', '#0b5394', `hoje: ${r.hoje.obrigacoes} obrigação(ões)`)} ${tag('#e3f2fd', '#0b5394', `${r.hoje.acoes} ação(ões)`)}${r.hoje.sem_responsavel ? ` ${tag('#fff4e5', '#8a5300', `${r.hoje.sem_responsavel} sem responsável (não avisa)`)}` : ''}${r.hoje.responsaveis_sem_telefone ? ` ${tag('#fff4e5', '#8a5300', `${r.hoje.responsaveis_sem_telefone} responsável(is) sem telefone`)}` : ''}</div>
      ${card(`<form id="govAvisosF"><div ${grid}>${chk('ativo', r.ativo, '<b>Avisos ligados</b>')}${chk('obrigacoes', r.obrigacoes, 'Obrigações societárias')}${chk('acoes', r.acoes, 'Ações 5W2H')}
        <label>Ações: avisar quantos dias antes do prazo<input type="number" name="dias_acoes" min="0" max="30" value="${r.dias_acoes}" /></label>
        ${chk('whatsapp', r.whatsapp, 'Também pelo WhatsApp da própria pessoa')}</div>
        <div class="row" style="margin-top:8px;gap:6px"><button class="btn primary">Salvar</button>${r.ativo ? ' <button type="button" class="btn" data-gov-avisos-rodar>▶️ Rodar agora</button>' : ''}</div></form>`)}
      <h4>Últimos avisos</h4>${rows ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Dia</th><th>Item</th><th>Para</th><th>Canal</th><th>Situação</th></tr>${rows}</table></div>` : '<p class="muted">Nenhum aviso enviado ainda.</p>'}`;
    return null;
  }

  async function onClick(e) {
    const t = e.target;
    const d = (sel) => t.closest(sel);
    try {
      if (d('[data-gov-abrir]')) { const sel = d('[data-gov-abrir]').dataset.govAbrir; $('#govDlg').close(); const b = document.querySelector(sel); if (b) b.click(); else dsToast('Abra o módulo pela barra lateral.', 'warn'); return null; }
      if (d('[data-gov-reload]')) return renderDec();
      if (d('[data-gov-voltar]')) { const k = d('[data-gov-voltar]').dataset.govVoltar; gx[k] = null; return go(gx.tab); }
      if (d('[data-gov-acao]')) { gx.acao = Number(d('[data-gov-acao]').dataset.govAcao); return renderAcoes(); }
      if (d('[data-gov-acao-ir]')) { gx.acao = Number(d('[data-gov-acao-ir]').dataset.govAcaoIr); return go('govAcoes'); }
      if (d('[data-gov-acao-tarefa]')) { await api(`/api/governanca/acoes/${gx.acao}/tarefa`, { method: 'POST' }); toast('Tarefa criada'); return renderAcoes(); }
      if (d('[data-gov-acao-cancelar]')) { const motivo = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento da ação:', rotulo: 'Motivo' }); if (!motivo) return null; await api(`/api/governanca/acoes/${gx.acao}/cancelar`, { method: 'POST', body: { motivo } }); toast('Ação cancelada'); return renderAcoes(); }
      if (d('[data-gov-reuniao]')) { gx.reuniao = Number(d('[data-gov-reuniao]').dataset.govReuniao); return renderReun(); }
      if (d('[data-gov-imprimir]')) return imprimirAta();
      if (d('[data-gov-aprovar-ata]')) {
        const f = $('#govReunEditF');
        if (!await sure('Aprovar a ata? O texto fica TRAVADO (com código de integridade). Correções depois só por retificação. Salve antes as alterações que fez.')) return null;
        await api(`/api/governanca/reunioes/${gx.reuniao}/aprovar-ata`, { method: 'POST', body: { updated_at: Number(f?.dataset.updated) || null } }); toast('Ata aprovada'); refreshBadge(); return renderReun();
      }
      if (d('[data-gov-reun-limpar]')) { gx.filtros.reun = {}; return renderReun(); } // 220 (P-219b)
      if (d('[data-gov-reun-cancelar]')) { const motivo = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento da reunião:', rotulo: 'Motivo' }); if (!motivo) return null; await api(`/api/governanca/reunioes/${gx.reuniao}/cancelar`, { method: 'POST', body: { motivo } }); toast('Reunião cancelada'); return renderReun(); }
      if (d('[data-gov-ciencia]')) { await api(`/api/governanca/reunioes/${gx.reuniao}/ciencia`, { method: 'POST' }); toast('Ciência registrada'); refreshBadge(); return renderReun(); }
      if (d('[data-gov-obr-cumprir]')) { const nota = await dsPrompt({ titulo: TITULO_DLG, texto: 'Como foi cumprida? (ex.: nº do protocolo, onde está o documento)', rotulo: 'Resposta' }); if (!nota) return null; const r = await api(`/api/governanca/obrigacoes/${d('[data-gov-obr-cumprir]').dataset.govObrCumprir}/cumprir`, { method: 'POST', body: { nota } }); toast(r.proxima ? `Cumprida. Próxima: ${br(r.proxima.due_date)}` : 'Cumprida'); refreshBadge(); return renderObr(); }
      if (d('[data-gov-obr-tarefa]')) { await api(`/api/governanca/obrigacoes/${d('[data-gov-obr-tarefa]').dataset.govObrTarefa}/tarefa`, { method: 'POST' }); toast('Tarefa criada'); return renderObr(); }
      if (d('[data-gov-obr-cancelar]')) { const motivo = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento:', rotulo: 'Motivo' }); if (!motivo) return null; await api(`/api/governanca/obrigacoes/${d('[data-gov-obr-cancelar]').dataset.govObrCancelar}/cancelar`, { method: 'POST', body: { motivo } }); toast('Cancelada'); return renderObr(); }
      if (d('[data-gov-avisos-rodar]')) { const r = await api('/api/governanca/avisos/rodar', { method: 'POST' }); toast(`${r.enviados} aviso(s) enviado(s)${r.ja_avisados ? ` · ${r.ja_avisados} já avisado(s) hoje` : ''}${r.falhas ? ` · ${r.falhas} falha(s)` : ''}`); return renderAvisos(); }
      if (d('[data-gov-caso]')) { gx.caso = Number(d('[data-gov-caso]').dataset.govCaso); return renderEtica(); }
      if (d('[data-gov-etica-ok]')) { gx.novaChave = null; return renderEtica(); }
      if (d('[data-gov-etica-baixar]')) {
        const k = gx.novaChave; const blob = new Blob([`Canal de ética\nProtocolo: ${k.protocol}\nChave: ${k.chave}\n\nGuarde fora do sistema. Com eles você acompanha o relato em Governança › Canal de ética.\n`], { type: 'text/plain' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `relato-${k.protocol}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); return null;
      }
      if (d('[data-gov-perm]')) {
        const b = d('[data-gov-perm]'); const u = gx.perm.list.find((x) => x.id === Number(b.dataset.id)); const k = b.dataset.govPerm;
        const on = u.permissions.includes(k);
        if (!on && !await sure(`Dar a ${u.name} a permissão abaixo?\n${permNome(gx.perm.perms[k])}`)) return null;
        const next = on ? u.permissions.filter((x) => x !== k) : [...new Set([...u.permissions, k])];
        await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } }); toast('Permissão atualizada'); return renderPerm();
      }
    } catch (err) { return fail(err); }
    return null;
  }
  async function onSubmit(e) {
    const f = e.target;
    if (!f.closest('#govDlg')) return null;
    e.preventDefault();
    const v = form(f);
    try {
      if (f.id === 'govReunFiltro') { gx.filtros.reun = { q: String(v.q || '').trim(), de: v.de || '', ate: v.ate || '' }; return renderReun(); } // 220 (P-219b)
      if (f.id === 'govAcaoF') { const a = await api('/api/governanca/acoes', { method: 'POST', body: { ...v, criar_tarefa: !!v.criar_tarefa } }); toast(`Ação ${a.code} cadastrada`); gx.acao = a.id; return renderAcoes(); }
      if (f.id === 'govAcaoEditF') { await api(`/api/governanca/acoes/${gx.acao}`, { method: 'PUT', body: v }); toast('Ação salva'); return renderAcoes(); }
      if (f.id === 'govAcompF') { await api(`/api/governanca/acoes/${gx.acao}/acompanhamento`, { method: 'POST', body: { nota: v.nota, status: v.andamento ? 'andamento' : '' } }); toast('Acompanhamento registrado'); return renderAcoes(); }
      if (f.id === 'govConclF') { if (!await sure('Concluir a ação com este resultado?')) return null; await api(`/api/governanca/acoes/${gx.acao}/concluir`, { method: 'POST', body: v }); toast('Ação concluída'); refreshBadge(); return renderAcoes(); }
      if (f.id === 'govReunF') { const fd = new FormData(f); const m = await api('/api/governanca/reunioes', { method: 'POST', body: { ...v, participant_ids: fd.getAll('p').map(Number) } }); toast(`Reunião ${m.code} cadastrada`); gx.reuniao = m.id; return renderReun(); }
      if (f.id === 'govReunEditF') { const fd = new FormData(f); delete v.p; await api(`/api/governanca/reunioes/${gx.reuniao}`, { method: 'PUT', body: { ...v, participant_ids: fd.getAll('p').map(Number), updated_at: Number(f.dataset.updated) } }); toast('Reunião salva'); return renderReun(); }
      if (f.id === 'govRetifF') { await api(`/api/governanca/reunioes/${gx.reuniao}/retificar`, { method: 'POST', body: v }); toast('Retificação registrada'); return renderReun(); }
      if (f.id === 'govDelibF') { const a = await api(`/api/governanca/reunioes/${gx.reuniao}/deliberacoes`, { method: 'POST', body: { ...v, criar_tarefa: !!v.criar_tarefa } }); toast(`Deliberação ${a.code} cadastrada`); return renderReun(); }
      if (f.id === 'govAvisosF') { await api('/api/governanca/avisos', { method: 'PUT', body: { ativo: v.ativo ? 1 : 0, obrigacoes: v.obrigacoes ? 1 : 0, acoes: v.acoes ? 1 : 0, whatsapp: v.whatsapp ? 1 : 0, dias_acoes: v.dias_acoes } }); toast('Avisos salvos'); return renderAvisos(); }
      if (f.id === 'govObrF') { await api('/api/governanca/obrigacoes', { method: 'POST', body: v }); toast('Obrigação cadastrada'); return renderObr(); }
      if (f.id === 'govSlaPer') return renderSla(v.from, v.to);
      if (f.id === 'govSlaFxF') { const faixas = Object.fromEntries((gx.meta.sla_faixa_tipos || []).map((k) => [k, [0, 1, 2].map((i) => ({ ate: v[`${k}_ate_${i}`] || '', horas: v[`${k}_h_${i}`] || '' }))])); await api('/api/governanca/sla', { method: 'PUT', body: { faixas } }); toast('Faixas salvas'); return renderSla(); }
      if (f.id === 'govSlaF') { await api('/api/governanca/sla', { method: 'PUT', body: { sla: v } }); toast('Prazos salvos'); return renderSla(); }
      if (f.id === 'govEticaF') {
        if (!await sure(v.anonymous ? 'Enviar o relato ANONIMAMENTE? Guarde o protocolo e a chave que vão aparecer.' : 'Enviar o relato IDENTIFICADO (o comitê verá o seu nome)?')) return null;
        gx.novaChave = await api('/api/governanca/etica/relatos', { method: 'POST', body: { ...v, anonymous: !!v.anonymous } }); return renderEtica();
      }
      if (f.id === 'govEticaSegueF') { const view = await api('/api/governanca/etica/acompanhar', { method: 'POST', body: v }); gx.segue = { ...v, view }; return renderEtica(); }
      if (f.dataset.govEticaResp === 'chave') { const view = await api('/api/governanca/etica/acompanhar/mensagem', { method: 'POST', body: { protocolo: gx.segue.protocolo, chave: gx.segue.chave, texto: v.texto } }); gx.segue.view = view; toast('Mensagem enviada'); return renderEtica(); }
      if (f.dataset.govEticaResp === 'meu') { await api(`/api/governanca/etica/meus/${encodeURIComponent(f.dataset.protocol)}/mensagens`, { method: 'POST', body: v }); toast('Mensagem enviada'); return renderEtica(); }
      if (f.id === 'govCasoMsgF') { await api(`/api/governanca/etica/casos/${gx.caso}/mensagens`, { method: 'POST', body: { texto: v.texto, interna: !!v.interna || f.querySelector('[name=interna]').disabled } }); toast('Mensagem registrada'); return renderEtica(); }
      if (f.id === 'govCasoF') {
        const fd = new FormData(f);
        const r = await api(`/api/governanca/etica/casos/${gx.caso}`, { method: 'PUT', body: { status: v.status, assignee_id: v.assignee_id || null, conclusion: v.conclusion, impedidos: fd.getAll('imp').map(Number) } }).catch((err) => { if (err.data?.code === 'NAO_ENCONTRADO') { gx.caso = null; } throw err; });
        toast('Caso atualizado'); if (!r) gx.caso = null; refreshBadge(); return renderEtica();
      }
    } catch (err) { return fail(err); }
    return null;
  }

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/governanca/resumo');
      $('#btnGov').classList.remove('hidden');
      const c = $('#govBadge'); c.textContent = s.selo; c.classList.toggle('hidden', !s.selo);
      c.title = [`${s.decisoes} decisão(ões) aguardando você`, s.minhas_acoes_atrasadas ? `${s.minhas_acoes_atrasadas} ação(ões) suas atrasadas` : '', s.atas_para_ciencia ? `${s.atas_para_ciencia} ata(s) para dar ciência` : '',
        s.obrigacoes_vencidas ? `${s.obrigacoes_vencidas} obrigação(ões) societária(s) vencida(s)` : '', s.etica_novos ? `${s.etica_novos} relato(s) novo(s) no canal de ética` : ''].filter(Boolean).join(' · ');
    } catch { $('#btnGov')?.classList.add('hidden'); }
  }
  const btn = $('#btnGov');
  if (btn) btn.onclick = () => open();
  setTimeout(refreshBadge, 4900); // 211 (P-206c): era 8000 ms — espera só para escalonar as consultas da abertura; encurtada
  setInterval(refreshBadge, 300000);
  window.openGovernanca = open;
  window.refreshGovernancaBadge = refreshBadge;
})();
