// 👥 RH e departamento pessoal (Missão M13): colaboradores (dados sensíveis só para quem gerencia o RH),
// documentos com validade (CNH, ASO...), férias com aprovação humana, afastamentos/atestados/faltas, importação do
// ponto, espelho de ponto com horas extras e banco de horas (075; regras da empresa vazias por padrão) e o aviso de
// tarefas por WhatsApp (desligado por padrão; só o administrador liga).
// Botão "👥 RH" na barra lateral (só para quem tem alguma permissão de RH).
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/RH.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '👥 RH'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const note = (texto) => { const p = dsConfirm({ titulo: '👥 RH', texto: String(texto), confirmar: 'Entendi' }); const d = [...document.querySelectorAll('body > dialog.dlg')].pop(); d?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); const n = d?.querySelector('[data-n]'); if (n) n.hidden = true; return p; }; // aviso longo que precisa ser lido
  // 136: estado vazio/erro do padrão (dsEmpty/dsError) logo abaixo da tabela, que some quando não há linhas
  const emptySlot = (table) => { const wrap = table.closest('.table-wrap') || table; let s = wrap.nextElementSibling; if (!s || !s.classList.contains('p-empty-slot')) { s = document.createElement('div'); s.className = 'p-empty-slot'; wrap.after(s); } return { wrap, s }; };
  const showEmpty = (table, o) => { const { wrap, s } = emptySlot(table); wrap.classList.toggle('hidden', !!o); if (o) dsEmpty(s, o); else s.innerHTML = ''; };
  const showError = (table, err, retry) => { const { wrap, s } = emptySlot(table); wrap.classList.add('hidden'); dsError(s, err, retry); };
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const rh = { meta: null, cur: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brDT = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const money2 = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const phoneTxt = (p) => (p ? String(p).replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '—');
  const cpfTxt = (c) => (c ? String(c).replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : '—');
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const list = (arr, cur, empty, label = (x) => x.name) => `<option value="">${esc(empty)}</option>${arr.map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(label(x))}</option>`).join('')}`;
  const info = (l, x) => `<div><small class="muted">${l}</small><br>${x ?? '—'}</div>`;
  const ST = { vencido: 'fr-al-late', vencida: 'fr-al-late', sem_direito: 'fr-al-late', nao_gozado: 'fr-al-late', vencendo: 'fr-al-soon', solicitada: 'fr-al-soon', aprovada: 'fr-al-info', disponivel: 'fr-al-info', em_aquisicao: '', ok: '', sem_validade: '' };
  const tag = (k, label) => `<span class="fr-al ${ST[k] || ''}">${esc(label)}</span>`;
  const fail = (err) => dsToast(err.message, 'danger');
  const el = (id) => $(`#${id}`);

  function pane(id) {
    $$('#rhTabs button').forEach((b) => b.classList.toggle('active', b.dataset.rhpane === id));
    $$('#rhDlg .rh-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#rhDlg').scrollTop = 0;
  }
  async function loadMeta() {
    rh.meta = await api('/api/rh/meta');
    window.rhMetaCache = rh.meta; // 089: lido por public/rh-pessoal.js
    $$('#rhDlg .rh-manage-only').forEach((b) => b.classList.toggle('hidden', !rh.meta.can_manage));
    return rh.meta;
  }
  async function open(tab) {
    try { await loadMeta(); } catch (err) { if (window.rhPessoal && await window.rhPessoal.openSelf()) return null; return dsToast(err.message, 'danger'); } // 089: autoatendimento
    if (!$('#rhDlg').open) $('#rhDlg').showModal();
    go(tab || 'rhCol');
  }
  function go(tab) {
    pane(tab);
    if (tab === 'rhCol') renderList();
    if (tab === 'rhDocs') renderDocs();
    if (tab === 'rhFer') renderLeaves();
    if (tab === 'rhPonto') renderPonto();
    window.rhPessoal?.go(tab); // 089: abas do departamento pessoal (public/rh-pessoal.js)
    window.rhGestao?.go(tab); // 104: avaliações, escalas, férias coletivas, fechamento e ASO (public/rh-gestao.js)
  }

  // ======================================================== resumo
  async function cards(target) {
    const s = await api('/api/rh/resumo');
    const c = (n, label, tab, alertOn) => `<button type="button" class="pt-card ds-kpi ${alertOn && n ? 'pt-card-late' : ''}" data-rh-go="${tab}"><b>${n}</b><span>${label}</span></button>`;
    target.innerHTML = c(s.colaboradores_ativos, 'Colaboradores ativos', 'rhCol')
      + (rh.meta.can_manage ? c(s.documentos_vencendo, `Documentos vencendo/vencidos (${s.cnh_aso_vencendo} CNH/ASO)`, 'rhDocs', true) : '')
      + c(s.ferias_vencendo, 'Férias vencendo', 'rhFer', true) + c(s.ferias_vencidas, 'Férias vencidas', 'rhFer', true)
      + c(s.ferias_aguardando_aprovacao, 'Férias aguardando aprovação', 'rhFer', true)
      + (rh.meta.can_manage && s.banco_horas_a_vencer ? c(s.banco_horas_a_vencer, 'Banco de horas com saldo a vencer (30 dias)', 'rhPonto', true) : '');
    setCounts(s);
    window.rhPessoal?.cards(target, c); // 089
    window.rhGestao?.cards(target, c); // 104
  }
  function setCounts(s) {
    const d = $('#rhDocCount'); const nd = rh.meta?.can_manage ? s.documentos_vencendo : 0; d.textContent = nd; d.classList.toggle('hidden', !nd);
    const f = $('#rhFerCount'); const nf = s.ferias_aguardando_aprovacao + s.ferias_vencidas; f.textContent = nf; f.classList.toggle('hidden', !nf);
    const n = nd + (rh.meta?.can_approve ? s.ferias_aguardando_aprovacao : 0) + s.ferias_vencidas;
    $('#rhBadge').textContent = n; $('#rhBadge').classList.toggle('hidden', !n);
  }

  // ======================================================== colaboradores
  function renderList() {
    const m = rh.meta;
    el('rhCol').innerHTML = `
      <div class="pt-cards ds-kpis" id="rhCards"></div>
      <div class="rep-filters ds-toolbar">
        <label>Procurar <input type="search" id="rhQ" placeholder="Nome, matrícula${m.can_manage ? ', CPF' : ''} ou cargo" /></label>
        <label>Situação <select id="rhSt"><option value="ativo">Ativos</option><option value="inativo">Desligados</option><option value="todos">Todos</option></select></label>
        <label>Setor <select id="rhDep">${list(m.departments, '', 'Todos')}</select></label>
        <label>Vínculo <select id="rhBond">${opt(m.bonds, '', 'Todos')}</select></label>
        ${m.can_manage ? '<button type="button" class="btn primary" data-rh="novo">➕ Novo colaborador</button>' : ''}
      </div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="rhTable"></table></div>
      ${m.can_manage ? '' : '<p class="muted small-note">CPF, salário, dados bancários e documentos só aparecem para quem tem "RH: gerenciar".</p>'}
      ${m.is_admin ? '<div id="rhNotice" class="pt-new" style="margin-top:12px"></div>' : ''}`;
    let tmr; $('#rhQ').oninput = () => { clearTimeout(tmr); tmr = setTimeout(loadList, 300); };
    ['#rhSt', '#rhDep', '#rhBond'].forEach((s) => { $(s).onchange = loadList; });
    loadList();
    if (m.is_admin) renderNotice();
  }
  async function loadList() {
    const q = new URLSearchParams({ q: $('#rhQ').value, status: $('#rhSt').value, department_id: $('#rhDep').value, bond: $('#rhBond').value });
    try {
      const [resp219] = await Promise.all([api(`/api/rh/colaboradores?${q}`), cards($('#rhCards'))]); const { list: rows } = resp219;
      window.avisoTeto?.('#rhTable', resp219, 'colaboradores', 'Aparecem em ordem alfabética. Para achar os demais, escolha a situação, o setor ou o vínculo, ou procure pelo nome, matrícula ou cargo — a procura olha todos.'); // 219 (P-215a)
      showEmpty($('#rhTable'), rows.length ? null : { icone: '👥', titulo: 'Nenhum colaborador encontrado', texto: ($('#rhQ').value || $('#rhDep').value || $('#rhBond').value || $('#rhSt').value !== 'ativo') ? 'Nenhum cadastro com esses filtros. Mude a busca ou os filtros.' : (rh.meta.can_manage ? 'Cadastre o primeiro colaborador para controlar documentos, férias e ponto.' : 'Ainda não há colaboradores cadastrados.'), acao: rh.meta.can_manage ? { rotulo: '➕ Novo colaborador', onClick: () => form({}) } : null });
      $('#rhTable').innerHTML = rows.length ? `<tr><th>Nome</th><th>Cargo</th><th>Setor</th><th>Empresa / unidade</th><th>Vínculo</th><th>Admissão</th><th>WhatsApp</th>${rh.meta.can_manage ? '<th>Documentos</th>' : ''}</tr>${rows.map((e) => `
        <tr class="fr-row${e.status !== 'ativo' ? ' inactive' : ''}" data-rh-emp="${e.id}"><td><b>${esc(e.name)}</b>${e.registration ? ` <small class="muted">${esc(e.registration)}</small>` : ''}${e.status !== 'ativo' ? ` <small class="muted">desligado em ${brDate(e.termination_date)}</small>` : ''}</td>
        <td>${esc(e.role_title || '—')}</td><td>${esc(e.department_name || '—')}</td><td>${esc([e.entity_name, e.unit_name].filter(Boolean).join(' · ') || '—')}</td>
        <td>${esc(e.bond_label)}</td><td>${brDate(e.admission_date)}</td><td>${esc(phoneTxt(e.phone))}</td>
        ${rh.meta.can_manage ? `<td>${e.docs_expired ? tag('vencido', `${e.docs_expired} vencido(s)`) : ''} ${e.docs_alert - (e.docs_expired || 0) > 0 ? tag('vencendo', `${e.docs_alert - e.docs_expired} vencendo`) : ''}</td>` : ''}</tr>`).join('')}`
        : `<tr><td class="muted">Nenhum colaborador${rh.meta.can_manage ? '. Cadastre em ➕ Novo colaborador.' : '.'}</td></tr>`;
    } catch (err) { showError($('#rhTable'), err, loadList); }
  }

  function form(e = {}) {
    const m = rh.meta;
    const F = dsFormCampo; const S = dsFormSecao; // 144: padrão .ds-form/.ds-field (public/form-campos.js)
    const voltar = e.id ? 'voltar-detalhe' : 'lista';
    el('rhCol').innerHTML = `<form class="pt-new fc-form" id="rhEmpForm" novalidate>
      <div class="fc-topo"><button type="button" class="link" data-rh="${voltar}">← Voltar</button>
      <h3 class="ds-h2">${e.id ? `✏️ ${esc(e.name)}` : '➕ Novo colaborador'}</h3><p class="ds-hint">Os campos com * são obrigatórios.</p></div>
      <div class="ds-form">
        ${S('Identificação')}
        ${F('Nome completo', `<input name="name" maxlength="160" required autocomplete="off" value="${esc(e.name || '')}" />`, { obrigatorio: true, cheio: true, chave: 'nome' })}
        ${F('Matrícula', `<input name="registration" maxlength="30" value="${esc(e.registration || '')}" />`, { chave: 'matricula' })}
        ${F('CPF', `<input name="cpf" inputmode="numeric" maxlength="14" value="${esc(e.cpf ? cpfTxt(e.cpf) : '')}" placeholder="000.000.000-00" />`, { chave: 'cpf' })}
        ${F('PIS/NIS', `<input name="pis" inputmode="numeric" maxlength="14" value="${esc(e.pis || '')}" />`, { chave: 'pis|nis' })}
        ${F('Nascimento', `<input type="date" name="birth_date" value="${esc(e.birth_date || '')}" />`, { chave: 'nascimento' })}
        ${S('Cargo e lotação')}
        ${F('Cargo', `<input name="role_title" maxlength="100" value="${esc(e.role_title || '')}" placeholder="ex.: Motorista" />`)}
        ${F('Cargo da tabela', `<select name="position_id" data-rh-pos="${e.position_id || ''}"><option value="">—</option></select>`, { chave: 'cargo da tabela' })}
        ${F('Setor', `<select name="department_id">${list(m.departments, e.department_id, '—')}</select>`, { chave: 'setor' })}
        ${F('Empresa empregadora', `<select name="entity_id">${list(m.entities, e.entity_id, '—', (x) => x.fantasia || x.razao)}</select>`)}
        ${F('Unidade', `<select name="unit_id">${m.restricted ? list(m.units, e.unit_id, '').replace('<option value=""></option>', '') : list(m.units, e.unit_id, '—')}</select>`)}
        ${e.id ? `${S('Se o cargo mudou (112)')}
        ${F('Data da troca', '<input type="date" name="role_change_date" />', { dica: 'Vazio = hoje; pode ser futura.' })}
        ${F('Muda o risco ocupacional (PCMSO)?', '<select name="risk_change"><option value="a_definir">A definir</option><option value="sim">Sim (precisa de ASO de mudança)</option><option value="nao">Não</option></select>')}` : ''}
        ${S('Vínculo e contato')}
        ${F('Vínculo', `<select name="bond" required>${opt(m.bonds, e.bond || 'clt')}</select>`, { obrigatorio: true, chave: 'vinculo' })}
        ${F('Admissão / início', `<input type="date" name="admission_date" required value="${esc(e.admission_date || '')}" />`, { obrigatorio: true, chave: 'admissao' })}
        ${F('Término previsto', `<input type="date" name="contract_end_date" value="${esc(e.contract_end_date || '')}" />`, { dica: 'Estágio ou contrato temporário.', chave: 'termino' })}
        ${F('WhatsApp', `<input name="phone" inputmode="tel" maxlength="20" value="${esc(e.phone ? phoneTxt(e.phone) : '')}" placeholder="(65) 99999-0000" />`, { chave: 'whatsapp|telefone|celular' })}
        ${F('E-mail', `<input type="email" name="email" maxlength="160" value="${esc(e.email || '')}" />`, { chave: 'e-mail|email' })}
        ${F('Usuário do sistema', `<select name="user_id">${list(m.users, e.user_id, '— nenhum —', (x) => `${x.name} (${x.username})`)}</select>`, { chave: 'usuario' })}
        <label class="fc-check ds-full"><input type="checkbox" name="notify_tasks" ${e.id && !e.notify_tasks ? '' : 'checked'} /> Aceita aviso de tarefa no WhatsApp</label>
        ${S('Jornada', 'Usada no espelho de ponto (horas extras, atrasos, faltas e banco de horas). Com jornada semanal menor que a soma dos dias (ex.: 44 h com 8 h de segunda a sexta), o sábado fica com o que sobra.')}
        ${F('Jornada diária', `<input name="daily_hours" value="${hm(e.daily_minutes)}" placeholder="08:00" inputmode="numeric" />`, { dica: 'Horas:minutos.', chave: 'jornada diaria' })}
        ${F('Jornada semanal', `<input name="weekly_hours" value="${hm(e.weekly_minutes)}" placeholder="44:00" inputmode="numeric" />`, { dica: 'Horas:minutos.', chave: 'jornada semanal' })}
        <div class="ds-field ds-full" role="group" aria-label="Dias de trabalho"><span>Dias de trabalho</span><div class="fc-opcoes">${WD.map((n, i) => `<label><input type="checkbox" name="wd" value="${i}" ${(e.work_days || '12345').includes(String(i)) ? 'checked' : ''} /> ${n}</label>`).join('')}</div></div>
        ${S('Remuneração', 'CPF, PIS, nascimento, salário, dados bancários e observações só aparecem para quem tem "RH: gerenciar". Não registre aqui dados de saúde (CID, diagnóstico).')}
        ${F('Salário (R$)', `<input name="salary" inputmode="decimal" value="${money2(e.salary_cents)}" placeholder="0,00" />`, { chave: 'salario' })}
        ${F('Dados bancários', `<input name="bank_info" maxlength="500" value="${esc(e.bank_info || '')}" placeholder="Banco, agência, conta ou chave Pix" />`, { dica: 'Guardados cifrados.', chave: 'bancari' })}
        ${F('Observações (reservado ao RH)', `<textarea name="notes" rows="2" maxlength="2000">${esc(e.notes || '')}</textarea>`, { cheio: true })}
        <div class="ds-form-actions"><span data-rh-msg></span><button type="button" class="btn" data-rh="${voltar}">Cancelar</button><button class="btn primary">Salvar</button></div>
      </div>
    </form>`;
    window.rhPessoal?.fillPositions($('#rhEmpForm [data-rh-pos]')); // 089
    dsFormLigar($('#rhEmpForm'), $('#rhEmpForm [data-rh-msg]'));
    $('#rhEmpForm').onsubmit = async (ev) => {
      ev.preventDefault();
      if (!dsFormValidar(ev.target)) return;
      const body = Object.fromEntries(new FormData(ev.target));
      body.notify_tasks = ev.target.notify_tasks.checked ? '1' : '0';
      delete body.wd;
      const wd = $$('input[name="wd"]:checked', ev.target).map((c) => c.value).join('');
      if (e.work_days || wd !== '12345') body.work_days = wd;
      try {
        const x = await api(e.id ? `/api/rh/colaboradores/${e.id}` : '/api/rh/colaboradores', { method: e.id ? 'PUT' : 'POST', body });
        toast(e.id ? 'Cadastro salvo' : 'Colaborador cadastrado'); renderEmployee(x);
      } catch (err) { dsFormErroServidor(ev.target, err, $('[data-rh-msg]', ev.target)); }
    };
  }

  async function openEmployee(id) {
    try { renderEmployee(await api(`/api/rh/colaboradores/${id}`)); } catch (err) { fail(err); }
  }
  // 136: ficha do colaborador em cabeçalho + abas (Dados, Documentos, Férias, Afastamentos, Departamento pessoal, Histórico)
  const initials = (n) => String(n || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
  const field = (l, x) => `<div class="p-info"><span>${l}</span><b>${x ?? '—'}</b></div>`;
  function fichaTab(sec) {
    rh.fichaTab = { id: rh.cur?.id, sec };
    $$('#rhCol [data-rhficha]').forEach((b) => { b.classList.toggle('active', b.dataset.rhficha === sec); b.setAttribute('aria-selected', b.dataset.rhficha === sec ? 'true' : 'false'); });
    $$('#rhCol [data-rhsec]').forEach((p) => p.classList.toggle('hidden', p.dataset.rhsec !== sec));
  }
  function renderEmployee(e) {
    const FC = dsFormCampo; // 147
    rh.cur = e;
    pane('rhCol');
    const m = rh.meta; const full = e.can_manage;
    const activeLeaves = e.leaves.filter((l) => !['cancelada', 'recusada'].includes(l.status));
    const docAlert = full ? e.documents.filter((d) => d.status === 'vencido' || d.status === 'vencendo').length : 0;
    const jornada = e.daily_minutes ? `${hhmm(e.daily_minutes)}/dia${e.weekly_minutes ? ` · ${hhmm(e.weekly_minutes)}/semana` : ''} · ${esc(daysTxt(e.work_days))}` : '—';
    const cnt = (n, danger) => (n ? ` <span class="com-pend${danger ? '' : ' p-pend-muted'}">${n}</span>` : '');
    const tabs = [['dados', '🪪 Dados'], ...(full ? [['docs', `📄 Documentos${cnt(docAlert, true) || cnt(e.documents.length)}`]] : []), ['ferias', `🏖️ ${e.bond === 'estagio' ? 'Recesso' : 'Férias'}`], ['afast', `🩺 Afastamentos${cnt(activeLeaves.length)}`], ['dp', '📋 Admissão, desligamento e itens'], ...(full ? [['hist', '🕑 Histórico']] : [])];
    el('rhCol').innerHTML = `
      <div class="p-ficha-head">
        <div class="p-ficha-id">
          <span class="p-avatar" aria-hidden="true">${esc(initials(e.name))}</span>
          <div class="p-ficha-title">
            <button type="button" class="link p-back" data-rh="lista">← Colaboradores</button>
            <h3 class="ds-h1">${esc(e.name)}</h3>
            <div class="p-ficha-sub">${esc(e.role_title || 'Sem cargo')}${e.department_name ? ` · ${esc(e.department_name)}` : ''} · ${esc(e.bond_label)}${e.admission_date ? ` · desde ${brDate(e.admission_date)}` : ''}
              ${e.status !== 'ativo' ? `<span class="ds-badge danger">Desligado em ${brDate(e.termination_date)}</span>` : '<span class="ds-badge ok">Ativo</span>'}
              ${docAlert ? `<span class="ds-badge warn">${docAlert} documento(s) a vencer/vencido(s)</span>` : ''}</div>
          </div>
        </div>
        ${full ? `<div class="p-ficha-acts"><button type="button" class="btn" data-rh="editar">✏️ Editar</button>
          ${e.status === 'ativo' ? '<button type="button" class="btn danger" data-rh="desligar">🚪 Desligar</button>' : '<button type="button" class="btn" data-rh="reativar">↩️ Reativar (readmissão)</button>'}</div>` : ''}
      </div>
      <nav class="ds-tabs p-ficha-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" class="ds-tab" role="tab" data-rhficha="${k}">${l}</button>`).join('')}</nav>

      <section class="ds-tabpanel" data-rhsec="dados">
        <h4 class="ds-section-title">Vínculo e lotação</h4>
        <div class="p-info-grid">${field('Cargo', esc(e.role_title || '—'))}${field('Setor', esc(e.department_name || '—'))}${field('Empresa empregadora', esc(e.entity_name || '—'))}${field('Unidade', esc(e.unit_name || '—'))}
          ${field('Vínculo', esc(e.bond_label))}${field('Admissão', brDate(e.admission_date))}${field('Matrícula', esc(e.registration || '—'))}${field('Jornada', jornada)}
          ${full && e.status !== 'ativo' ? field('Motivo do desligamento', esc(e.termination_reason || '—')) : ''}</div>
        <h4 class="ds-section-title">Contato e acesso</h4>
        <div class="p-info-grid">${field('WhatsApp', esc(phoneTxt(e.phone)))}${field('E-mail', esc(e.email || '—'))}${field('Usuário do sistema', esc(e.user_name || '—'))}${field('Aviso de tarefa no WhatsApp', e.notify_tasks ? 'aceita' : 'não quer')}</div>
        ${full ? `<h4 class="ds-section-title">Dados pessoais e pagamento <small class="muted">(só quem gerencia o RH vê)</small></h4>
        <div class="p-info-grid">${field('CPF', esc(cpfTxt(e.cpf)))}${field('PIS/NIS', esc(e.pis || '—'))}${field('Nascimento', brDate(e.birth_date))}${field('Salário', brl(e.salary_cents))}${field('Dados bancários', esc(e.bank_info || '—'))}</div>` : ''}
        ${full && e.notes ? `<h4 class="ds-section-title">Observações</h4><p class="p-notes">${esc(e.notes)}</p>` : ''}
        ${full ? '<div id="rhTrocas"></div>' : ''}
      </section>

      ${full ? `<section class="ds-tabpanel hidden" data-rhsec="docs">
      ${e.documents.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Tipo</th><th>Número</th><th>Emissão</th><th>Validade</th><th>Situação</th><th></th></tr>${e.documents.map((d) => `<tr>
        <td>${esc(d.type_label)}${d.aso_kind && m.aso_kinds ? ` <small class="muted">${esc(m.aso_kinds[d.aso_kind] || '')}</small>` : ''}${d.category ? ` <small class="muted">cat. ${esc(d.category)}</small>` : ''}${d.note ? `<br><small class="muted">${esc(d.note)}</small>` : ''}</td><td>${esc(d.number || '—')}</td><td>${brDate(d.issued_at)}</td><td>${brDate(d.expires_at)}</td>
        <td>${tag(d.status, { vencido: 'Vencido', vencendo: 'Vencendo', ok: 'Em dia', sem_validade: 'Sem validade' }[d.status])}</td>
        <td class="ds-actions">${d.has_file ? `<a class="btn small" href="/api/rh/documentos/${d.id}/arquivo?view=1" target="_blank" rel="noopener">👁️ Ver</a>` : ''} <button type="button" class="btn small" data-rh-renovar="${d.id}">🔁 Renovar</button> <button type="button" class="btn small" data-rh-arquivar="${d.id}">🗄️ Arquivar</button></td></tr>`).join('')}</table></div>` : '<div class="ds-empty"><div class="ds-empty-icon" aria-hidden="true">📄</div><div class="ds-empty-title">Nenhum documento</div><div>Inclua CNH, ASO e os demais documentos abaixo; a validade gera o alerta automático.</div></div>'}
      <h4 class="ds-section-title">Incluir documento</h4>
      <form class="fc-form p-card-form" data-rh-form="doc" novalidate><!-- 147: padrão .ds-form/.ds-field (dsForm*) -->
        <div class="ds-form">
        ${FC('Tipo', `<select name="type" required>${opt(m.doc_types, 'cnh')}</select>`, { obrigatorio: true, chave: 'tipo de documento' })}
        ${m.aso_kinds ? FC('Tipo do ASO', `<select name="aso_kind">${opt(m.aso_kinds, '', '—')}</select>`, { chave: 'tipo de aso' }) : ''}
        ${FC('Número', '<input name="number" maxlength="60" />')}
        ${FC('Categoria (CNH)', '<input name="category" maxlength="10" placeholder="ex.: AB" />')}
        ${FC('Emissão', '<input type="date" name="issued_at" />', { chave: 'emissao' })}
        ${FC('Validade', '<input type="date" name="expires_at" />', { dica: 'Obrigatória para CNH e ASO.', chave: 'validade' })}
        ${FC('Arquivo (PDF/imagem)', '<input type="file" name="file" accept="application/pdf,image/*" />', { cheio: true, chave: 'arquivo' })}
        ${FC('Observação', '<input name="note" maxlength="1000" />', { cheio: true })}
        <div class="ds-form-actions"><span data-rh-msg></span><button type="reset" class="btn">Cancelar</button><button class="btn primary">📎 Incluir documento</button></div>
        </div>
      </form>
      <p class="muted small-note">CNH e ASO exigem a validade (é ela que gera o alerta de vencendo, ${m.expiring_days} dias antes). ASO: sem validade digitada, ela sai da emissão + periodicidade do cargo (🏷️ Cargos); demissional não tem validade. Arquivos guardados cifrados. Arquivar tira das listas e dos alertas, mas nada é apagado.</p>
      </section>` : ''}

      <section class="ds-tabpanel hidden" data-rhsec="ferias">
      ${vacationSection(e, full)}
      </section>

      <section class="ds-tabpanel hidden" data-rhsec="afast">
      ${activeLeaves.length || e.leaves.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Tipo</th><th>Período</th><th>Dias</th><th>Situação</th><th></th></tr>${e.leaves.map((l) => leaveRow(l, false)).join('')}</table></div>` : '<div class="ds-empty"><div class="ds-empty-icon" aria-hidden="true">🩺</div><div class="ds-empty-title">Nenhum registro</div><div>Atestados, licenças, faltas e férias deste colaborador aparecem aqui.</div></div>'}
      ${full && e.status === 'ativo' ? `<h4 class="ds-section-title">Registrar afastamento, atestado, licença ou falta</h4><form class="fc-form p-card-form" data-rh-form="afast" novalidate><div class="ds-form"><!-- 147: padrão .ds-form/.ds-field -->
        ${FC('Tipo', `<select name="kind" required>${opt(Object.fromEntries(Object.entries(m.leave_kinds).filter(([k]) => k !== 'ferias')), 'atestado')}</select>`, { obrigatorio: true, chave: 'tipo' })}
        ${FC('Início', '<input type="date" name="start_date" required />', { obrigatorio: true, chave: 'data de inicio' })}
        ${FC('Fim', '<input type="date" name="end_date" />', { dica: 'Vazio = um dia só.', chave: 'o fim|periodo|dias' })}
        ${FC('Anexo', '<input type="file" name="file" accept="application/pdf,image/*" />', { chave: 'arquivo' })}
        ${FC('Observação (sem CID/diagnóstico)', '<input name="note" maxlength="1000" />', { cheio: true })}
        <div class="ds-form-actions"><span data-rh-msg></span><button type="reset" class="btn">Cancelar</button><button class="btn primary">➕ Registrar</button></div></div></form>` : ''}
      </section>

      <section class="ds-tabpanel hidden" data-rhsec="dp"><div id="rhDpEmp"></div></section>
      ${full ? `<section class="ds-tabpanel hidden" data-rhsec="hist">${e.history.length ? `<ul class="p-timeline">${e.history.map((h) => `<li><small class="muted">${brDT(h.at)} · ${esc(h.user_name || '')}</small><br>${esc(h.body)}</li>`).join('')}</ul>` : '<p class="muted">Sem histórico.</p>'}</section>` : ''}`;
    $$('#rhCol [data-rhficha]').forEach((b) => { b.onclick = () => fichaTab(b.dataset.rhficha); });
    const keep = rh.fichaTab && rh.fichaTab.id === e.id && $(`#rhCol [data-rhficha="${rh.fichaTab.sec}"]`) ? rh.fichaTab.sec : 'dados';
    fichaTab(keep);
    $$('#rhCol form[data-rh-form="doc"], #rhCol form[data-rh-form="afast"]').forEach((f) => dsFormLigar(f, $('[data-rh-msg]', f))); // 147
    window.rhPessoal?.employee(e, $('#rhDpEmp')); // 089: checklists e itens entregues
    if (full) trocasCargo(e.id); // 112
  }
  // 112: trocas de cargo com data e decisão do risco ocupacional (ASO de mudança de função — NR-7 7.5.10)
  async function trocasCargo(id) {
    const box = $('#rhTrocas'); if (!box) return;
    try {
      const r = await api(`/api/rh/colaboradores/${id}/trocas-cargo`);
      if (!r.list.length) { box.innerHTML = ''; return; }
      box.innerHTML = `<h4 class="dash-h">🔁 Trocas de cargo</h4><table class="table com-table ds-table"><tr><th>Data</th><th>De → para</th><th>Risco ocupacional</th><th></th></tr>${r.list.map((c) => `<tr>
        <td>${brDate(c.change_date)}</td><td>${esc(c.from_title || '—')} → ${esc(c.to_title || '—')}${c.canceled ? `<br><small class="muted">cancelada: ${esc(c.cancel_reason)}</small>` : ''}</td>
        <td>${esc(c.risk_label)}${c.risk_decided_by_name ? `<br><small class="muted">${esc(c.risk_decided_by_name)}</small>` : ''}</td>
        <td>${c.canceled ? '' : `<button type="button" class="btn small" data-rh-troca="${c.id}" data-v="sim">Muda o risco</button> <button type="button" class="btn small" data-rh-troca="${c.id}" data-v="nao">Não muda</button>
          <button type="button" class="btn small" data-rh-troca-data="${c.id}">Corrigir data</button> <button type="button" class="btn small" data-rh-troca-x="${c.id}">Cancelar</button>`}</td></tr>`).join('')}</table>
        <p class="muted small-note">${esc(r.note)}</p>`;
      box.onclick = async (ev) => {
        const t = ev.target; let call = null;
        const d = t.closest('[data-rh-troca]'); if (d) call = [`/api/rh/trocas-cargo/${d.dataset.rhTroca}/risco`, 'PUT', { risk_change: d.dataset.v, note: await dsPrompt({ titulo: TITULO_DLG, texto: 'Observação (opcional, ex.: conforme PCMSO):', rotulo: 'Observação', obrigatorio: false }) || '' }];
        const dt = t.closest('[data-rh-troca-data]'); if (dt) { const v = await dsPrompt({ titulo: TITULO_DLG, texto: 'Data da troca:', rotulo: 'Data', tipo: 'date' }); if (!v) return; call = [`/api/rh/trocas-cargo/${dt.dataset.rhTrocaData}/data`, 'PUT', { change_date: v }]; }
        const x = t.closest('[data-rh-troca-x]'); if (x) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento do registro:', rotulo: 'Motivo' }); if (!reason) return; call = [`/api/rh/trocas-cargo/${x.dataset.rhTrocaX}/cancelar`, 'POST', { reason }]; }
        if (!call) return;
        try { await api(call[0], { method: call[1], body: call[2] }); toast('Salvo'); trocasCargo(id); } catch (err) { fail(err); }
      };
    } catch (err) { box.textContent = err.message; }
  }
  // ---------- férias conforme a lei (079)
  const WDL = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const ul = (arr, cls = 'small-note') => (arr && arr.length ? `<ul class="${cls}" style="margin:2px 0 6px 18px">${arr.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '');
  function estimateTxt(x) {
    if (!x) return '';
    if (x.sem_salario) return '<br><small class="muted">Estimativa: cadastre o salário/bolsa para ver.</small>';
    return `<br><small><b>ESTIMATIVA</b>: férias ${brl(x.ferias_cents)}${x.terco_cents ? ` + 1/3 ${brl(x.terco_cents)}` : ''}${x.abono_cents ? ` + abono ${brl(x.abono_cents)} + 1/3 do abono ${brl(x.abono_terco_cents)}` : ''} = <b>${brl(x.total_cents)}</b></small><br><small class="muted">${esc(x.note)}</small>`;
  }
  function leaveVacExtra(l) {
    const out = [];
    if (l.pay_by && !['cancelada', 'recusada'].includes(l.status)) out.push(`<br><small>💰 Pagar até <b>${brDate(l.pay_by)}</b> (CLT art. 145)</small>`);
    if (l.notice_date) out.push(`<br><small class="muted">Aviso ao empregado: ${brDate(l.notice_date)}${l.notice_justification ? ` · menos de 30 dias — ${esc(l.notice_justification)}` : ''}</small>`);
    if (l.employee_agreed) out.push('<br><small class="muted">Fracionamento com concordância do empregado</small>');
    if (l.estimate && !['cancelada', 'recusada'].includes(l.status)) out.push(estimateTxt(l.estimate));
    if (l.legal_warnings && l.legal_warnings.length) out.push(`<details><summary class="small-note">Avisos legais (${l.legal_warnings.length})</summary>${ul(l.legal_warnings)}</details>`);
    return out.join('');
  }
  function vacationSection(e, full) {
    const v = e.vacation || {};
    if (!v.applies) return `<p class="muted">${esc(v.text || `Vínculo ${e.bond_label}: sem controle de férias no sistema.`)}</p>`;
    const clt = v.legal === 'clt';
    const refs = `<details><summary class="small-note">📜 Regras aplicadas (${clt ? 'CLT' : 'Lei 11.788/2008'})</summary>${ul(v.refs)}</details>`;
    if (!e.periods.length) return `<p class="muted">Sem período aquisitivo ainda.</p>${refs}`;
    const rows = e.periods.map((p) => `<tr>
        <td>${brDate(p.start)} a ${brDate(p.end)}${p.partial ? ' <small class="muted">(proporcional)</small>' : ''}</td>
        <td>${p.schedulable && p.deadline ? brDate(p.deadline) : '—'}</td>
        <td>${p.entitled} dias${clt ? `<br><small class="muted">${p.absences} falta(s) não justificada(s)${p.absences_informed != null ? ' (informadas)' : ''}</small>` : ''}</td>
        ${clt ? `<td>${p.abono_used}/${p.abono_max}<br><small class="muted">requerer até ${brDate(p.abono_request_deadline)}${p.abono_requested_on ? ` · requerido ${brDate(p.abono_requested_on)}` : ''}</small></td>` : ''}
        <td>${p.used}</td><td>${p.scheduled}</td><td><b>${p.schedulable ? p.balance : '—'}</b>${clt && p.pieces ? `<br><small class="muted">${p.pieces}/3 parte(s)</small>` : ''}</td>
        <td>${tag(p.status, p.status_label)}${full && clt ? ` <button type="button" class="btn small" data-rh-periodo="${p.start}" title="Informar faltas não justificadas e o requerimento do abono">📝</button>` : ''}</td></tr>
        ${p.warnings.length ? `<tr><td colspan="${clt ? 8 : 7}">${ul(p.warnings)}</td></tr>` : ''}`).join('');
    const table = `<table class="table com-table ds-table"><tr><th>Período aquisitivo</th><th>${clt ? 'Limite para gozar (concessivo)' : 'Gozar até'}</th><th>Direito</th>${clt ? '<th>Abono (usado/máx.)</th>' : ''}<th>Gozadas</th><th>Programadas</th><th>Saldo</th><th>Situação</th></tr>${rows}</table>`;
    const open = e.periods.filter((p) => p.schedulable && p.balance > 0);
    const form = full && e.status === 'ativo' && open.length ? `<form class="pt-new" data-rh-form="ferias">
        <div class="rep-filters ds-toolbar">
          <label>Período <select name="period_start">${open.map((p) => `<option value="${p.start}">${brDate(p.start)}–${brDate(p.end)} (saldo ${p.balance})</option>`).join('')}</select></label>
          <label>Início <input type="date" name="start_date" required /></label>
          <label>Dias ${clt ? 'de descanso' : 'de recesso'} <input name="days" inputmode="numeric" style="width:60px" value="${clt ? 30 : Math.min(30, open[0].balance)}" /></label>
          ${clt ? `<label>Abono (dias vendidos) <input name="abono_days" inputmode="numeric" style="width:60px" placeholder="0" /></label>
          <label>Abono requerido em <input type="date" name="abono_requested_on" /></label>
          <label>Aviso ao empregado em <input type="date" name="notice_date" value="${esc(m0().today || '')}" /></label>` : ''}
        </div>
        ${clt ? `<div class="rep-filters ds-toolbar">
          <label class="check"><input type="checkbox" name="employee_agreed" value="1" /> O empregado concordou em dividir as férias (art. 134 §1º)</label>
          <label style="flex:1">Justificativa se o aviso tiver menos de 30 dias (art. 135) <input name="notice_justification" maxlength="500" placeholder="ex.: pedido do próprio empregado" /></label>
        </div>` : ''}
        <div class="rep-filters ds-toolbar"><label style="flex:1">Observação <input name="note" maxlength="1000" /></label>
          <button class="btn" name="acao" value="conferir">🔎 Conferir</button> <button class="btn primary" name="acao" value="programar">🏖️ Programar</button></div>
        <div data-rh-vacchk></div>
        <p class="muted small-note">${clt
          ? 'Até 3 partes (uma com 14 dias ou mais, as outras com 5 ou mais), com a concordância do empregado; não começar nos 2 dias antes de feriado ou do repouso semanal; aviso por escrito com 30 dias; pagamento com 1/3 até 2 dias antes. A programação fica aguardando aprovação de quem tem "Aprova férias" (o Lion nunca aprova).'
          : 'Recesso de 30 dias por ano de estágio (proporcional se durar menos), preferencialmente nas férias escolares, remunerado se houver bolsa; sem 1/3 e sem abono. Fica aguardando aprovação de quem tem "Aprova férias".'}</p>
      </form>` : '';
    return table + form + refs;
  }
  const m0 = () => rh.meta || {};
  function showCheck(f, c) {
    const box = $('[data-rh-vacchk]', f); if (!box) return;
    box.innerHTML = `${c.errors.length ? `<div class="fr-al fr-al-late" style="display:block;padding:6px">${c.errors.map((x) => `❌ ${esc(x.message)}`).join('<br>')}</div>` : '<div class="fr-al fr-al-info" style="display:block;padding:6px">✅ Nenhum impedimento legal encontrado.</div>'}
      ${ul(c.warnings)}${c.pay_by ? `<small>💰 Pagar até <b>${brDate(c.pay_by)}</b>. Fim: ${brDate(c.end_date)}.</small>` : `<small>Fim: ${brDate(c.end_date)}.</small>`}${estimateTxt(c.estimate)}`;
  }
  async function submitVacation(f, e, onlyCheck) {
    const body = Object.fromEntries(new FormData(f)); delete body.acao;
    if (f.employee_agreed) body.employee_agreed = f.employee_agreed.checked ? '1' : '0';
    try {
      if (onlyCheck) { showCheck(f, await api(`/api/rh/colaboradores/${e.id}/ferias/conferir`, { method: 'POST', body })); return; }
      let r;
      try { r = await api(`/api/rh/colaboradores/${e.id}/ferias`, { method: 'POST', body }); } catch (err) {
        if (err.data?.code !== 'AVISO_30_DIAS') throw err;
        const just = await dsPrompt({ titulo: TITULO_DLG, texto: `${err.message}\n\nJustificativa (fica registrada):`, rotulo: 'Justificativa' }); if (!just) return;
        body.notice_justification = just;
        r = await api(`/api/rh/colaboradores/${e.id}/ferias`, { method: 'POST', body });
      }
      toast(e.bond === 'estagio' ? 'Recesso programado: aguardando aprovação' : 'Férias programadas: aguardando aprovação');
      if (r.late_days) note(`Atenção: ${r.late_days} dia(s) depois do fim do período concessivo — pagamento em dobro desses dias (CLT art. 137).`);
      refreshBadge(); reload();
    } catch (err) { fail(err); }
  }
  async function editPeriod(start) {
    const p = rh.cur?.periods.find((x) => x.start === start); if (!p) return;
    const abs = await dsPrompt({ titulo: TITULO_DLG, texto: `Período ${brDate(p.start)} a ${brDate(p.end)}\nFaltas NÃO justificadas no período (CLT art. 130). Lançadas no sistema: ${p.absences_registered}.\nDeixe vazio para usar as lançadas:`, rotulo: 'Faltas não justificadas', valor: p.absences_informed ?? '', tipo: 'number', obrigatorio: false });
    if (abs === null) return;
    const req = await dsPrompt({ titulo: TITULO_DLG, texto: `Data em que o empregado requereu o abono pecuniário (DD/MM/AAAA; prazo: até ${brDate(p.abono_request_deadline)} — art. 143 §1º). Vazio = não requereu:`, rotulo: 'Data', valor: p.abono_requested_on ? brDate(p.abono_requested_on) : '', tipo: 'text', placeholder: 'DD/MM/AAAA', obrigatorio: false });
    if (req === null) return;
    try { await api(`/api/rh/colaboradores/${rh.cur.id}/ferias/periodo`, { method: 'PUT', body: { period_start: start, absences: abs.trim(), abono_requested_on: req.trim() } }); toast('Período atualizado'); reload(); } catch (err) { fail(err); }
  }

  function leaveRow(l, withName) {
    const m = rh.meta;
    const acts = [];
    if (l.kind === 'ferias' && l.status === 'solicitada' && m.can_approve) acts.push(`<button type="button" class="btn small primary" data-rh-aprovar="${l.id}" data-upd="${l.updated_at}">✅ Aprovar</button>`, `<button type="button" class="btn small" data-rh-recusar="${l.id}">❌ Recusar</button>`);
    const canCancel = !['cancelada', 'recusada'].includes(l.status) && (l.kind === 'ferias' && l.status === 'aprovada' ? m.can_approve : m.can_manage);
    if (canCancel) acts.push(`<button type="button" class="btn small" data-rh-cancelar="${l.id}">🚫 Cancelar</button>`);
    if (l.has_file) acts.push(`<a class="btn small" href="/api/rh/afastamentos/${l.id}/arquivo?view=1" target="_blank" rel="noopener">📎 Anexo</a>`);
    return `<tr class="${['cancelada', 'recusada'].includes(l.status) ? 'inactive' : ''}">${withName ? `<td><a href="#" data-rh-emp-link="${l.employee_id}">${esc(l.employee_name)}</a></td>` : ''}
      <td>${esc(l.kind_label)}${l.note ? `<br><small class="muted">${esc(l.note)}</small>` : ''}${l.reject_reason ? `<br><small class="muted">Recusa: ${esc(l.reject_reason)}</small>` : ''}${l.cancel_reason ? `<br><small class="muted">Cancelamento: ${esc(l.cancel_reason)}</small>` : ''}</td>
      <td>${brDate(l.start_date)}${l.end_date !== l.start_date ? ` a ${brDate(l.end_date)}` : ''}${l.kind === 'ferias' ? leaveVacExtra(l) : ''}</td><td>${l.days}${l.abono_days ? ` <small class="muted">+ ${l.abono_days} abono</small>` : ''}</td>
      <td>${tag(l.status, l.status_label)}${l.approved_by_name ? `<br><small class="muted">por ${esc(l.approved_by_name)}</small>` : ''}</td><td>${acts.join(' ')}</td></tr>`;
  }

  // ======================================================== aviso de tarefa por WhatsApp (administrador)
  async function renderNotice() {
    const box = $('#rhNotice'); if (!box) return;
    try {
      const d = await api('/api/rh/avisos-tarefas');
      box.innerHTML = `<h4 style="margin:0 0 6px">📲 Aviso de tarefas por WhatsApp</h4>
        <p class="muted small-note">Quando uma tarefa é atribuída a um usuário ligado a um colaborador ativo com WhatsApp, o sistema manda um aviso curto (título e prazo) pelo WhatsApp conectado. Ritmo: no máximo 1 mensagem a cada ${d.settings.min_interval_s} s e ${d.settings.max_per_hour} por hora. Fica desligado até você ligar.</p>
        <label class="check"><input type="checkbox" id="rhNoticeOn" ${d.settings.enabled ? 'checked' : ''} /> <b>Ligado</b></label>
        <span class="muted">· WhatsApp ${d.whatsapp_ligado ? 'conectado' : 'desconectado (os avisos esperam na fila)'}</span>
        ${d.recent.length ? `<details style="margin-top:6px"><summary>Últimos avisos (${d.recent.length})</summary><table class="table com-table ds-table"><tr><th>Quando</th><th>Colaborador</th><th>Tarefa</th><th>Situação</th></tr>${d.recent.map((n) => `<tr><td>${brDT(n.created_at)}</td><td>${esc(n.employee_name || '—')} <small class="muted">${esc(fmtTel(n.phone))}</small></td><td>${esc(n.task_title || `#${n.task_id}`)}</td><td>${esc(n.status)}${n.error ? ` <small class="muted">${esc(n.error)}</small>` : ''}</td></tr>`).join('')}</table></details>` : ''}`;
      $('#rhNoticeOn').onchange = async (ev) => {
        const on = ev.target.checked;
        if (on && !await sure('Ligar o aviso de tarefas por WhatsApp? As mensagens saem pelo número da empresa conectado ao ZapDesk.')) { ev.target.checked = false; return; }
        try { await api('/api/rh/avisos-tarefas', { method: 'PUT', body: { enabled: on } }); toast(on ? 'Aviso ligado' : 'Aviso desligado'); renderNotice(); } catch (err) { fail(err); ev.target.checked = !on; }
      };
    } catch { box.innerHTML = ''; }
  }

  // ======================================================== documentos a vencer
  async function renderDocs() {
    el('rhDocs').innerHTML = `<div class="rep-filters ds-toolbar"><label>Vencendo em até <select id="rhDocDays">${[15, 30, 60, 90].map((n) => `<option value="${n}"${n === 30 ? ' selected' : ''}>${n} dias</option>`).join('')}</select></label></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="rhDocTable"></table></div>
      <p class="muted small-note">Documentos de colaboradores ativos vencidos ou vencendo. CNH de motorista e ASO vencidos impedem o trabalho: renove e anexe o novo no cadastro.</p>`;
    $('#rhDocDays').onchange = loadDocs;
    loadDocs();
  }
  async function loadDocs() {
    try {
      const { list: rows } = await api(`/api/rh/documentos/vencendo?dias=${$('#rhDocDays').value}`);
      $('#rhDocTable').innerHTML = rows.length ? `<tr><th>Colaborador</th><th>Documento</th><th>Validade</th><th>Situação</th></tr>${rows.map((d) => `<tr class="fr-row" data-rh-emp="${d.employee_id}">
        <td><b>${esc(d.employee_name)}</b> <small class="muted">${esc(d.role_title || '')}</small></td><td>${esc(d.type_label)}${d.number ? ` <small class="muted">${esc(d.number)}</small>` : ''}</td>
        <td>${brDate(d.expires_at)}</td><td>${tag(d.status, d.status === 'vencido' ? 'Vencido' : 'Vencendo')}</td></tr>`).join('')}` : '<tr><td class="muted">Nenhum documento vencido ou vencendo nesse prazo. 👍</td></tr>';
    } catch (err) { $('#rhDocTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  // ======================================================== férias e afastamentos
  function renderLeaves() {
    el('rhFer').innerHTML = `<div id="rhVacAlerts"></div>
      <div class="rep-filters ds-toolbar">
        <label>Situação <select id="rhLvSt"><option value="abertos">Em aberto (aguardando, aprovadas, registrados)</option><option value="solicitada">Aguardando aprovação</option><option value="">Todos</option></select></label>
        <label>Tipo <select id="rhLvKind">${opt(rh.meta.leave_kinds, '', 'Todos')}</select></label>
        <label>De <input type="date" id="rhLvFrom" /></label><label>Até <input type="date" id="rhLvTo" /></label>
      </div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="rhLvTable"></table></div>
      <p class="muted small-note">Férias são programadas no cadastro do colaborador (quem tem "RH: gerenciar") e só valem depois da aprovação de quem tem "Aprova férias". O Lion nunca aprova. Nada é apagado: cancelada e recusada ficam no histórico.</p>`;
    ['#rhLvSt', '#rhLvKind', '#rhLvFrom', '#rhLvTo'].forEach((s) => { $(s).onchange = loadLeaves; });
    loadLeaves();
  }
  async function loadLeaves() {
    const q = new URLSearchParams({ status: $('#rhLvSt').value, kind: $('#rhLvKind').value, from: $('#rhLvFrom').value, to: $('#rhLvTo').value });
    try {
      const d = await api(`/api/rh/ferias?${q}`);
      window.avisoTeto?.('#rhLvTable', d, 'férias e afastamentos', 'Os pedidos aguardando vêm primeiro, depois os de início mais recente. Para ver os demais, escolha a situação, o tipo ou o período.'); // 219 (P-215a)
      $('#rhVacAlerts').innerHTML = d.alerts.length ? `<h4 class="dash-h">⚠️ Férias vencendo ou vencidas</h4><table class="table com-table ds-table"><tr><th>Colaborador</th><th>Período aquisitivo</th><th>Limite</th><th>Saldo</th><th>Situação</th></tr>${d.alerts.map((p) => `<tr class="fr-row" data-rh-emp="${p.employee_id}">
        <td><b>${esc(p.employee_name)}</b></td><td>${brDate(p.start)} a ${brDate(p.end)}</td><td>${brDate(p.deadline)}</td><td>${p.remaining} dia(s)</td><td>${tag(p.status, p.status_label)}</td></tr>`).join('')}</table>` : '';
      $('#rhLvTable').innerHTML = d.list.length ? `<tr><th>Colaborador</th><th>Tipo</th><th>Período</th><th>Dias</th><th>Situação</th><th></th></tr>${d.list.map((l) => leaveRow(l, true)).join('')}` : '<tr><td class="muted">Nada com esse filtro.</td></tr>';
    } catch (err) { $('#rhLvTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  // ======================================================== ponto
  const hm = (m) => (m == null || m === '' ? '' : `${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}:${String(Math.abs(m) % 60).padStart(2, '0')}`);
  const hhmm = (m) => { if (m == null) return '—'; const s = m < 0 ? '−' : ''; const a = Math.abs(Math.round(m)); return `${s}${Math.floor(a / 60)}h${String(a % 60).padStart(2, '0')}`; };
  const hz = (m) => (m ? hhmm(m) : '');
  const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const daysTxt = (w) => (w ? String(w).split('').map((d) => WD[Number(d)]).join(', ') : 'seg a sex');
  const DS = { extra: 'fr-al-info', atraso: 'fr-al-soon', falta: 'fr-al-late', incompleto: 'fr-al-soon', abonado: '', pendente: '' };
  function renderPonto() {
    const mes = rh.meta.today.slice(0, 7);
    // M07: o restrito às suas unidades vê o ponto do mês dos colaboradores dele, mas não importa o arquivo
    // nem vê o histórico das importações (o arquivo traz todos; o servidor recusa com 403) nem muda as regras da empresa
    const imp = !rh.meta.restricted;
    el('rhPonto').innerHTML = `${imp ? `<form class="pt-new" data-rh-form="ponto">
        <h4 style="margin:0 0 6px">📥 Importar arquivo do ponto</h4>
        <p class="muted small-note">CSV ou XLSX com a primeira linha de títulos: <b>CPF</b> (ou <b>Matrícula</b>), <b>Data</b> e as colunas de horário (<b>Entrada 1</b>, <b>Saída 1</b>, <b>Entrada 2</b>, <b>Saída 2</b>… ou uma coluna <b>Marcações</b> com "08:00 12:00 13:00 17:00"). Importar o mesmo arquivo de novo não duplica: as marcações do dia são unidas.</p>
        <div class="rep-filters ds-toolbar"><label>Arquivo <input type="file" name="file" accept=".csv,.xlsx,text/csv" required /></label><button class="btn primary">Importar</button></div>
        <div data-rh-ponto-res></div>
      </form>` : ''}
      <div class="rep-filters ds-toolbar"><label>Mês <input type="month" id="rhMes" value="${mes}" /></label>
        <button type="button" class="btn" data-rh="banco">🏦 Banco de horas</button>
        ${imp ? '<button type="button" class="btn" data-rh="regras">⚙️ Regras de jornada e banco de horas</button>' : ''}</div>
      <div id="rhRegras"></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="rhPontoTable"></table></div>
      <p class="muted small-note">Clique num colaborador para ver o <b>espelho de ponto</b> do mês (imprimível). Extras, atrasos e faltas só são calculados para quem tem a <b>jornada</b> no cadastro.</p>
      <div id="rhPontoDia"></div>
      <div id="rhBanco"></div>
      ${imp ? '<details><summary>Importações anteriores</summary><div id="rhImports"></div></details>' : ''}
      <p class="muted small-note">⚠️ Apuração interna para conferência do RH: <b>não é</b> ponto eletrônico certificado (REP/AFD, Portaria MTP 671/2021) e <b>nada vai para a folha de pagamento</b>. As regras (percentuais, tolerância, banco de horas) começam vazias: preencha conforme a convenção ou o acordo coletivo. Turno que vira a meia-noite não é tratado.</p>`;
    $('#rhMes').onchange = () => { loadPonto(); if (rh.esp) showEspelho(rh.esp.employee.id); };
    rh.esp = null;
    loadPonto();
  }
  async function loadPonto() {
    try {
      const [s, imp] = await Promise.all([api(`/api/rh/ponto/resumo?mes=${$('#rhMes').value}`), rh.meta.restricted ? null : api('/api/rh/ponto/importacoes')]);
      $('#rhPontoTable').innerHTML = s.list.length ? `<tr><th>Colaborador</th><th>Dias com marcação</th><th>Horas</th><th>Extras</th><th>Atrasos</th><th>Faltas</th><th>Noturnas</th><th>Saldo do mês</th><th>Incompletos</th><th>Atestado/afast./licença</th><th>Férias</th></tr>${s.list.map((r) => `<tr class="fr-row" data-rh-esp="${r.employee_id}">
        <td><b>${esc(r.name)}</b>${r.registration ? ` <small class="muted">${esc(r.registration)}</small>` : ''}${r.sem_jornada ? ' <small class="muted">(sem jornada)</small>' : ''}</td><td>${r.dias_com_marcacao}</td><td><b>${r.horas}</b></td>
        <td>${r.sem_jornada ? '—' : hz(r.extras_min)}${r.dias_acima_limite ? ` ${tag('vencido', 'acima do limite')}` : ''}</td><td>${r.sem_jornada ? '—' : hz(r.atrasos_min)}</td>
        <td>${r.faltas}${r.faltas_justificadas ? ` <small class="muted">+${r.faltas_justificadas} just.</small>` : ''}${!r.sem_jornada && r.faltas_ponto > r.faltas ? ` <small class="muted">(${r.faltas_ponto} no ponto)</small>` : ''}</td>
        <td>${hz(r.noturnas_min)}</td><td>${r.sem_jornada ? '—' : `<b>${hhmm(r.saldo_min)}</b>`}</td><td>${r.dias_incompletos ? tag('vencendo', String(r.dias_incompletos)) : '0'}</td><td>${r.atestado + r.afastamento + r.licenca}</td><td>${r.ferias}</td></tr>`).join('')}` : '<tr><td class="muted">Nenhum colaborador ativo no mês.</td></tr>';
      if (imp) $('#rhImports').innerHTML = imp.list.length ? `<table class="table com-table ds-table"><tr><th>Quando</th><th>Arquivo</th><th>Linhas</th><th>Novos</th><th>Alterados</th><th>Sem mudança</th><th>Avisos</th></tr>${imp.list.map((i) => `<tr><td>${brDT(i.created_at)} <small class="muted">${esc(i.user_name || '')}</small></td><td>${esc(i.file_name || '')}</td><td>${i.rows}</td><td>${i.created}</td><td>${i.updated}</td><td>${i.unchanged}</td><td>${i.errors.length ? `<small class="muted">${i.errors.slice(0, 5).map(esc).join('<br>')}</small>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma importação.</p>';
    } catch (err) { $('#rhPontoTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }

  // ---------- espelho de ponto do mês
  function espelhoTable(t) {
    return `<table class="table com-table esp"><tr><th>Dia</th><th>Marcações</th><th>Previsto</th><th>Trabalhado</th><th>Extras</th><th>Atraso / falta</th><th>Noturnas</th><th>Situação</th></tr>${t.dias.map((x) => `<tr class="${['fora', 'folga', 'pendente'].includes(x.status) ? 'inactive' : ''}">
      <td>${brDate(x.date).slice(0, 5)} ${WD[x.weekday]}</td><td>${x.marks.map(esc).join(' · ') || '—'}</td><td>${hz(x.previsto)}</td><td>${hz(x.trabalhado)}</td>
      <td>${x.extras ? `${hhmm(x.extras)}${x.extras_tipo === 'domingo_feriado' ? ' <small>(dom./fer.)</small>' : ''}${x.acima_limite ? ' ⚠️' : ''}` : ''}</td>
      <td>${x.falta ? `falta ${hhmm(x.falta)}` : hz(x.atraso)}</td><td>${x.noturnas ? `${hhmm(x.noturnas)}${x.noturnas_reduzidas ? ` <small>(${hhmm(x.noturnas_reduzidas)} red.)</small>` : ''}` : ''}</td>
      <td><span class="fr-al ${DS[x.status] || ''}">${esc(t.day_status[x.status] || x.status)}</span>${x.holiday ? ` <small>${esc(x.holiday)}</small>` : ''}${x.nota ? ` <small>${esc(x.nota)}</small>` : ''}${x.tolerancia ? ` <small>(tolerância ${x.tolerancia > 0 ? '+' : ''}${x.tolerancia} min)</small>` : ''}</td></tr>`).join('')}</table>`;
  }
  function espelhoTotals(t) {
    const T = t.totais; const r = t.rules;
    const pct = (p) => (p == null ? 'não configurado' : `${String(p).replace('.', ',')}%`);
    return `<table class="table com-table ds-table"><tr><th>Previsto</th><th>Trabalhado</th><th>Extras dia útil</th><th>Extras dom./feriado</th><th>Atrasos</th><th>Faltas</th><th>Noturnas</th><th>Saldo do mês</th></tr>
      <tr><td>${hhmm(T.previsto)}</td><td>${hhmm(T.trabalhado)}</td><td>${hhmm(T.extras_util)} <small>(${pct(r.overtime_pct_weekday)})</small></td><td>${hhmm(T.extras_domingo_feriado)} <small>(${pct(r.overtime_pct_sunday)})</small></td>
      <td>${hhmm(T.atrasos)}</td><td>${T.faltas_dias} dia(s) · ${hhmm(T.faltas_min)}</td><td>${hhmm(T.noturnas)}${r.night_reduced ? ` <small>(${hhmm(T.noturnas_reduzidas)} reduzida)</small>` : ''}</td><td><b>${hhmm(T.saldo)}</b></td></tr></table>
      <p class="small-note">${T.extras_equivalentes != null && T.extras ? `Extras com o percentual da empresa: <b>${hhmm(T.extras_equivalentes)}</b> (referência). ` : ''}${T.dias_acima_limite ? `⚠️ ${T.dias_acima_limite} dia(s) acima do limite diário de horas extras. ` : ''}${T.incompletos ? `${T.incompletos} dia(s) com marcação incompleta (conferir). ` : ''}${T.pendentes ? `${T.pendentes} dia(s) ainda sem importação. ` : ''}${T.abonados ? `${T.abonados} dia(s) abonado(s) (atestado, férias, licença...). ` : ''}
      Tolerância: ${r.tolerance_mark_minutes == null && r.tolerance_day_minutes == null ? 'não configurada' : `${r.tolerance_mark_minutes ?? '—'} min por marcação, ${r.tolerance_day_minutes ?? '—'} min por dia`}.</p>`;
  }
  async function showEspelho(empId) {
    try {
      const t = await api(`/api/rh/ponto/espelho/${empId}?mes=${$('#rhMes').value}`);
      rh.esp = t;
      const e = t.employee;
      $('#rhPontoDia').innerHTML = `<div class="pt-new" style="margin-top:10px"><h4 class="dash-h" style="margin-top:0">🗓️ Espelho de ponto · ${esc(e.name)} · ${esc(t.mes.split('-').reverse().join('/'))}</h4>
        <p class="small-note">Jornada: ${e.daily_minutes ? `<b>${hhmm(e.daily_minutes)}</b> por dia${e.weekly_minutes ? ` · ${hhmm(e.weekly_minutes)} por semana` : ''} · ${esc(daysTxt(e.work_days))}` : '<b>sem jornada no cadastro</b> (só horas e noturnas; cadastre em Colaboradores › Editar)'}${t.ultimo_dia_importado ? ` · último dia importado: ${brDate(t.ultimo_dia_importado)}` : ''}</p>
        <p class="pt-new-actions"><button type="button" class="btn" data-rh="esp-print">🖨️ Imprimir</button>
          ${t.rules.bank_enabled && e.daily_minutes ? '<button type="button" class="btn" data-rh="esp-lancar">🏦 Lançar este mês no banco de horas</button>' : ''}
          ${t.bank ? `<button type="button" class="btn" data-rh-bk="${e.id}">🏦 Banco: saldo ${hhmm(t.bank.saldo)}</button>` : ''}
          <button type="button" class="link" data-rh="esp-fechar">fechar</button></p>
        ${espelhoTotals(t)}<div class="table-wrap ds-table-wrap">${espelhoTable(t)}</div><p class="muted small-note">${esc(t.aviso)}</p></div>`;
      $('#rhPontoDia').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { fail(err); }
  }
  function printEspelho() {
    const t = rh.esp; if (!t) return;
    const e = t.employee;
    const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Espelho de ponto · ${esc(e.name)} · ${esc(t.mes)}</title><style>
      body{font:11px/1.35 Arial,sans-serif;color:#000;margin:16px} h1{font-size:15px;margin:0 0 4px} table{border-collapse:collapse;width:100%;margin:6px 0} th,td{border:1px solid #999;padding:2px 4px;text-align:left;vertical-align:top}
      th{background:#eee} .inactive{color:#777} small{color:#444} .fr-al{font-weight:bold} .sig{display:flex;gap:40px;margin-top:36px} .sig div{flex:1;border-top:1px solid #000;padding-top:3px;text-align:center} p{margin:4px 0}
      @page{size:A4 portrait;margin:10mm}</style></head><body>
      <h1>Espelho de ponto — ${esc(t.mes.split('-').reverse().join('/'))}</h1>
      <p><b>${esc(e.name)}</b>${e.registration ? ` · matrícula ${esc(e.registration)}` : ''}${e.role_title ? ` · ${esc(e.role_title)}` : ''}${e.entity_name ? ` · ${esc(e.entity_name)}` : ''}${e.unit_name ? ` · ${esc(e.unit_name)}` : ''}</p>
      <p>Jornada: ${e.daily_minutes ? `${hhmm(e.daily_minutes)} por dia${e.weekly_minutes ? ` · ${hhmm(e.weekly_minutes)} por semana` : ''} · ${esc(daysTxt(e.work_days))}` : 'sem jornada no cadastro'} · admissão ${brDate(e.admission_date)}</p>
      ${espelhoTotals(t)}${espelhoTable(t)}
      <p><small>${esc(t.aviso)}</small></p>
      <div class="sig"><div>Colaborador(a)</div><div>Responsável pelo RH</div></div></body></html>`;
    printHtml(html); // 144: quadro oculto de app.js (sem document.write em janela nova)
  }

  // ---------- regras da empresa
  async function renderRegras() {
    const box = $('#rhRegras');
    if (box.innerHTML) { box.innerHTML = ''; return; }
    try {
      const { rules: r, refs } = await api('/api/rh/ponto/regras');
      const ref = (k) => `<br><small class="muted">${esc(refs[k])}</small>`;
      const num = (v) => (v == null ? '' : String(v).replace('.', ','));
      box.innerHTML = `<form class="pt-new" data-rh-form="regras">
        <h4 style="margin:0 0 6px">⚙️ Regras de jornada e banco de horas da empresa</h4>
        <p class="muted small-note">Começam vazias e desligadas. Preencha conforme a <b>convenção ou o acordo coletivo</b> da categoria: o sistema mostra a referência legal, mas não impõe nenhum número. Campo vazio = não aplicado.</p>
        <div class="rep-filters ds-toolbar">
          <label>Hora extra em dia útil (%) <input name="overtime_pct_weekday" inputmode="decimal" style="width:80px" value="${num(r.overtime_pct_weekday)}" />${ref('overtime_pct_weekday')}</label>
          <label>Hora extra em domingo/feriado (%) <input name="overtime_pct_sunday" inputmode="decimal" style="width:80px" value="${num(r.overtime_pct_sunday)}" />${ref('overtime_pct_sunday')}</label>
          <label>Limite de horas extras por dia <input name="max_overtime_hours" style="width:80px" placeholder="02:00" value="${hm(r.max_overtime_daily_minutes)}" />${ref('max_overtime')}</label>
        </div>
        <div class="rep-filters ds-toolbar">
          <label>Tolerância por marcação (min) <input name="tolerance_mark_minutes" inputmode="numeric" style="width:60px" value="${num(r.tolerance_mark_minutes)}" /></label>
          <label>Tolerância por dia (min) <input name="tolerance_day_minutes" inputmode="numeric" style="width:60px" value="${num(r.tolerance_day_minutes)}" />${ref('tolerance')}</label>
          <label>Adicional noturno (%) <input name="night_pct" inputmode="decimal" style="width:70px" value="${num(r.night_pct)}" />${ref('night_pct')}</label>
          <label class="check"><input type="checkbox" name="night_reduced" ${r.night_reduced ? 'checked' : ''} /> Hora noturna reduzida${ref('night_reduced')}</label>
        </div>
        <div class="rep-filters ds-toolbar">
          <label class="check"><input type="checkbox" name="bank_enabled" ${r.bank_enabled ? 'checked' : ''} /> <b>Usar banco de horas</b></label>
          <label>Prazo de compensação (meses) <input name="bank_months" inputmode="numeric" style="width:60px" value="${num(r.bank_months)}" />${ref('bank')}</label>
          <label class="check"><input type="checkbox" name="bank_sunday" ${r.bank_sunday ? 'checked' : ''} /> Extras de domingo/feriado também vão para o banco</label>
        </div>
        <label>Dia do repouso semanal remunerado (férias não começam nos 2 dias antes — CLT art. 134 §3º) <select name="dsr_weekday">${WDL.map((n, i) => `<option value="${i}"${Number(r.dsr_weekday ?? 0) === i ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Feriados estaduais e municipais (um por linha: DD/MM/AAAA nome). Valem também para o início das férias. Os nacionais já são considerados; Carnaval e Corpus Christi só se a empresa cadastrar.
          <textarea name="holidays" rows="3">${esc((r.holidays || []).map((h) => `${brDate(h.date)} ${h.name}`).join('\n'))}</textarea></label>
        <p class="pt-new-actions"><button class="btn primary">Salvar regras</button> <span class="muted" data-rh-msg></span>${r.updated_at ? ` <small class="muted">alteradas em ${brDT(r.updated_at)}</small>` : ''}</p>
      </form>`;
    } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; }
  }

  // ---------- banco de horas
  async function renderBancoGeral() {
    const box = $('#rhBanco');
    try {
      const d = await api('/api/rh/banco-horas');
      box.innerHTML = `<div class="pt-new" style="margin-top:10px"><h4 class="dash-h" style="margin-top:0">🏦 Banco de horas <button type="button" class="link" data-rh="banco-fechar">fechar</button></h4>
        ${d.bank_enabled ? `<p class="small-note">Prazo de compensação: <b>${d.bank_months ? `${d.bank_months} mes(es)` : 'sem prazo configurado'}</b>. Alerta de saldo a vencer: ${d.warn_days} dias antes.</p>` : '<p class="small-note">⚠️ O banco de horas está <b>desligado</b> nas regras da empresa. Os lançamentos antigos continuam aqui para consulta.</p>'}
        ${d.list.length ? `<table class="table com-table ds-table"><tr><th>Colaborador</th><th>Saldo</th><th>A vencer (${d.warn_days} dias)</th><th>Próximo vencimento</th><th>Vencido</th></tr>${d.list.map((x) => `<tr class="fr-row" data-rh-bk="${x.employee_id}">
          <td><b>${esc(x.name)}</b></td><td><b>${hhmm(x.saldo)}</b>${x.devedor ? ' <small class="muted">(devedor)</small>' : ''}</td><td>${x.a_vencer_min ? tag('vencendo', hhmm(x.a_vencer_min)) : '—'}</td><td>${brDate(x.proximo_vencimento)}</td><td>${x.vencido ? tag('vencido', hhmm(x.vencido)) : '—'}</td></tr>`).join('')}</table>`
          : '<p class="muted">Nenhum lançamento ainda. Abra o espelho de um colaborador e use "Lançar este mês no banco de horas".</p>'}</div>`;
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  async function showBanco(empId) {
    const box = $('#rhBanco');
    try {
      const d = await api(`/api/rh/banco-horas/${empId}`);
      rh.bk = d.employee.id;
      box.innerHTML = `<div class="pt-new" style="margin-top:10px"><h4 class="dash-h" style="margin-top:0">🏦 Banco de horas · ${esc(d.employee.name)} <button type="button" class="link" data-rh="banco">← todos</button></h4>
        <div class="pt-cards ds-kpis"><div class="pt-card ds-kpi"><b>${hhmm(d.saldo)}</b><span>Saldo${d.devedor ? ' (devedor)' : ''}</span></div>
          <div class="pt-card ds-kpi ${d.a_vencer_min ? 'pt-card-late' : ''}"><b>${hhmm(d.a_vencer_min)}</b><span>A vencer em ${d.warn_days} dias${d.proximo_vencimento ? ` (${brDate(d.proximo_vencimento)})` : ''}</span></div>
          <div class="pt-card ds-kpi ${d.vencido ? 'pt-card-late' : ''}"><b>${hhmm(d.vencido)}</b><span>Vencido sem compensar</span></div></div>
        ${d.vencido ? '<p class="small-note">⚠️ Crédito vencido sai do saldo: confira o acordo (em regra, pagar como hora extra). <b>Nada vai para a folha automaticamente.</b></p>' : ''}
        ${d.lotes.length ? `<p class="small-note">Créditos em aberto: ${d.lotes.map((l) => `${hhmm(l.minutes)} até ${l.expires_on ? brDate(l.expires_on) : 'sem prazo'}`).join(' · ')}</p>` : ''}
        ${d.entries.length ? `<table class="table com-table ds-table"><tr><th>Data</th><th>Tipo</th><th>Horas</th><th>Vence em</th><th>Motivo</th><th>Por</th><th></th></tr>${d.entries.map((x) => `<tr class="${x.canceled_at ? 'inactive' : ''}">
          <td>${brDate(x.date)}${x.ref_month ? ` <small class="muted">(${esc(x.ref_month.split('-').reverse().join('/'))})</small>` : ''}</td><td>${esc(x.kind_label)}</td><td><b>${x.minutes > 0 ? '+' : ''}${hhmm(x.minutes)}</b></td><td>${x.expires_on ? brDate(x.expires_on) : ''}</td>
          <td>${esc(x.reason || '')}${x.canceled_at ? `<br><small class="muted">Cancelado: ${esc(x.cancel_reason || '')}${x.canceled_by_name ? ` (${esc(x.canceled_by_name)})` : ''}</small>` : ''}</td><td><small>${esc(x.user_name || '')}</small></td>
          <td>${x.canceled_at ? '' : `<button type="button" class="btn small" data-rh-bkcancel="${x.id}">🚫 Cancelar</button>`}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum lançamento.</p>'}
        ${d.bank_enabled ? `<form class="rep-filters ds-toolbar" data-rh-form="bank-entry">
          <label>Lançamento <select name="kind"><option value="folga">Folga compensada (débito)</option><option value="ajuste">Ajuste manual</option></select></label>
          <label>Ajuste é <select name="direction"><option value="credito">crédito (+)</option><option value="debito">débito (−)</option></select></label>
          <label>Data <input type="date" name="date" value="${rh.meta.today}" max="${rh.meta.today}" /></label>
          <label>Horas <input name="hours" placeholder="02:00" style="width:70px" required /></label>
          <label style="flex:1">Motivo (obrigatório no ajuste) <input name="reason" maxlength="300" /></label>
          <button class="btn">➕ Lançar</button></form>` : '<p class="muted small-note">Banco de horas desligado nas regras: sem novos lançamentos.</p>'}
        <p class="muted small-note">O crédito que vence antes é compensado primeiro. Nada é apagado: lançamento errado é cancelado com motivo.</p></div>`;
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { fail(err); }
  }

  // ======================================================== ações
  const reload = () => (rh.cur ? openEmployee(rh.cur.id) : null);
  const act = async (fn, msg, after) => { try { await fn(); if (msg) toast(msg); refreshBadge(); if (after) after(); else if (!$('#rhFer').classList.contains('hidden')) loadLeaves(); else reload(); } catch (err) { fail(err); } };

  $('#rhDlg').addEventListener('click', async (ev) => {
    const t = ev.target;
    const g = t.closest('[data-rh-go]'); if (g) return go(g.dataset.rhGo);
    const em = t.closest('[data-rh-emp]'); if (em) return openEmployee(Number(em.dataset.rhEmp));
    const eml = t.closest('[data-rh-emp-link]'); if (eml) { ev.preventDefault(); return openEmployee(Number(eml.dataset.rhEmpLink)); }
    const esp = t.closest('[data-rh-esp]'); if (esp) return showEspelho(Number(esp.dataset.rhEsp));
    const bk = t.closest('[data-rh-bk]'); if (bk) return showBanco(Number(bk.dataset.rhBk));
    const bkc = t.closest('[data-rh-bkcancel]');
    if (bkc) {
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Cancelar este lançamento do banco de horas? Diga o motivo (nada é apagado):', rotulo: 'Motivo' }); if (!reason) return;
      return (async () => { try { await api(`/api/rh/banco-horas/lancamentos/${bkc.dataset.rhBkcancel}/cancelar`, { method: 'POST', body: { reason } }); toast('Lançamento cancelado'); showBanco(rh.bk); } catch (err) { fail(err); } })();
    }
    const pe = t.closest('[data-rh-periodo]'); if (pe) return editPeriod(pe.dataset.rhPeriodo);
    const ap = t.closest('[data-rh-aprovar]');
    if (ap) { if (!await sure('Aprovar estas férias? Fica registrado que você aprovou.')) return; return act(() => api(`/api/rh/afastamentos/${ap.dataset.rhAprovar}/aprovar`, { method: 'POST', body: { updated_at: ap.dataset.upd } }), 'Férias aprovadas'); }
    const rc = t.closest('[data-rh-recusar]');
    if (rc) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo da recusa:', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/rh/afastamentos/${rc.dataset.rhRecusar}/recusar`, { method: 'POST', body: { reason } }), 'Férias recusadas'); }
    const cc = t.closest('[data-rh-cancelar]');
    if (cc) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Cancelar este registro? Diga o motivo (nada é apagado):', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/rh/afastamentos/${cc.dataset.rhCancelar}/cancelar`, { method: 'POST', body: { reason } }), 'Cancelado'); }
    const ar = t.closest('[data-rh-arquivar]');
    if (ar) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Arquivar este documento? Ele sai das listas e dos alertas, mas continua guardado. Motivo (opcional):', rotulo: 'Motivo', obrigatorio: false }); if (reason === null) return; return act(() => api(`/api/rh/documentos/${ar.dataset.rhArquivar}/arquivar`, { method: 'POST', body: { reason } }), 'Documento arquivado', reload); }
    const rn = t.closest('[data-rh-renovar]');
    if (rn) {
      const v = await dsPrompt({ titulo: TITULO_DLG, texto: 'Nova validade (DD/MM/AAAA). Para trocar o arquivo, arquive este e inclua o novo:', rotulo: 'Data', tipo: 'text', placeholder: 'DD/MM/AAAA' }); if (!v) return;
      return act(() => api(`/api/rh/documentos/${rn.dataset.rhRenovar}`, { method: 'PUT', body: { expires_at: v } }), 'Validade atualizada', reload);
    }
    const b = t.closest('[data-rh]'); if (!b) return;
    const a = b.dataset.rh; const e = rh.cur;
    if (a === 'lista') { rh.cur = null; return renderList(); }
    if (a === 'regras') return renderRegras();
    if (a === 'banco') return renderBancoGeral();
    if (a === 'banco-fechar') { $('#rhBanco').innerHTML = ''; return null; }
    if (a === 'esp-fechar') { rh.esp = null; $('#rhPontoDia').innerHTML = ''; return null; }
    if (a === 'esp-print') return printEspelho();
    if (a === 'esp-lancar') {
      const t2 = rh.esp; if (!t2) return null;
      if (!await sure(`Lançar no banco de horas a apuração de ${t2.mes.split('-').reverse().join('/')} de ${t2.employee.name}? Se este mês já foi lançado, o lançamento anterior é cancelado e refeito.`)) return null;
      return (async () => {
        try {
          const r = await api(`/api/rh/banco-horas/${t2.employee.id}/apurar`, { method: 'POST', body: { mes: t2.mes } });
          toast(`Banco: +${hhmm(r.lancado.credito)} / −${hhmm(r.lancado.debito)}`);
          if (r.lancado.pendentes || r.lancado.incompletos) note(`Atenção: ${r.lancado.pendentes} dia(s) ainda sem importação e ${r.lancado.incompletos} dia(s) com marcação incompleta ficaram fora da apuração. Depois de corrigir, lance de novo.`);
          showBanco(t2.employee.id);
        } catch (err) { fail(err); }
      })();
    }
    if (a === 'novo') return form({});
    if (a === 'editar') return form(e);
    if (a === 'voltar-detalhe') return renderEmployee(e);
    if (a === 'desligar') {
      const date = await dsPrompt({ titulo: TITULO_DLG, texto: 'Data do desligamento (DD/MM/AAAA):', rotulo: 'Data', valor: new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }), tipo: 'text', placeholder: 'DD/MM/AAAA' }); if (!date) return;
      const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do desligamento (ex.: pedido de demissão, dispensa sem justa causa, fim de contrato):', rotulo: 'Motivo' }); if (!reason) return;
      return act(() => api(`/api/rh/colaboradores/${e.id}/desligar`, { method: 'POST', body: { date, reason } }), 'Desligamento registrado (o cadastro fica guardado)', reload);
    }
    if (a === 'reativar') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo da reativação (ex.: readmissão, desligamento lançado por engano):', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/rh/colaboradores/${e.id}/reativar`, { method: 'POST', body: { reason } }), 'Reativado', reload); }
  });

  $('#rhDlg').addEventListener('submit', (ev) => {
    const f = ev.target.closest('[data-rh-form]'); if (!f) return;
    ev.preventDefault();
    const k = f.dataset.rhForm; const e = rh.cur;
    if (k === 'doc' || k === 'afast') { // 147: erro embaixo do campo (dsForm*), inclusive o que vem do servidor
      if (!dsFormValidar(f)) return;
      const url = `/api/rh/colaboradores/${e.id}/${k === 'doc' ? 'documentos' : 'afastamentos'}`;
      return (async () => {
        try { await api(url, { method: 'POST', body: new FormData(f) }); toast(k === 'doc' ? 'Documento incluído' : 'Registrado'); refreshBadge(); reload(); } catch (err) { dsFormErroServidor(f, err, $('[data-rh-msg]', f)); }
      })();
    }
    if (k === 'ferias') return submitVacation(f, e, ev.submitter?.value === 'conferir');
    if (k === 'regras') {
      const body = Object.fromEntries(new FormData(f));
      for (const c of ['night_reduced', 'bank_enabled', 'bank_sunday']) body[c] = f[c].checked ? '1' : '0';
      return (async () => {
        try { await api('/api/rh/ponto/regras', { method: 'PUT', body }); toast('Regras salvas'); $('#rhRegras').innerHTML = ''; rh.meta = await api('/api/rh/meta'); loadPonto(); if (rh.esp) showEspelho(rh.esp.employee.id); } catch (err) { $('[data-rh-msg]', f).textContent = err.message; }
      })();
    }
    if (k === 'bank-entry') {
      const body = Object.fromEntries(new FormData(f));
      if (body.kind === 'folga') delete body.direction;
      return (async () => { try { await api(`/api/rh/banco-horas/${rh.bk}/lancamentos`, { method: 'POST', body }); toast('Lançado no banco de horas'); showBanco(rh.bk); } catch (err) { fail(err); } })();
    }
    if (k === 'ponto') {
      const box = $('[data-rh-ponto-res]', f);
      return (async () => {
        try {
          const r = await api('/api/rh/ponto/importar', { method: 'POST', body: new FormData(f) });
          box.innerHTML = `<p>✅ ${r.rows} linha(s) lidas · <b>${r.created}</b> dia(s) novos · <b>${r.updated}</b> alterados · ${r.unchanged} sem mudança${r.already_imported_at ? ` <span class="fr-al fr-al-soon">este arquivo já tinha sido importado em ${brDT(r.already_imported_at)} (nada foi duplicado)</span>` : ''}</p>
            ${r.errors.length ? `<p class="muted small-note">${r.errors.map(esc).join('<br>')}</p>` : ''}`;
          f.reset(); loadPonto();
        } catch (err) { box.textContent = err.message; }
      })();
    }
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      if (!rh.meta) rh.meta = await api('/api/rh/meta');
      const s = await api('/api/rh/resumo');
      $('#btnRh').classList.remove('hidden');
      setCounts(s);
    } catch { $('#btnRh').classList.toggle('hidden', !(window.rhPessoal && await window.rhPessoal.hasSelf())); } // sem permissão: esconde o botão (089: aparece para quem tem cadastro ligado — Minha área)
  }
  $('#btnRh').onclick = () => open();
  $('#rhTabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-rhpane]'); if (b) go(b.dataset.rhpane); });
  setTimeout(refreshBadge, 4700);
  setInterval(refreshBadge, 600000);
  window.openRh = open;
})();
