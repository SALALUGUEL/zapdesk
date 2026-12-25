// ⚖️ Jurídico (Missão M14): processos e casos (número CNJ conferido), partes ligadas ao CRM/RH, andamentos,
// audiências, prazos (com tarefa opcional para o responsável), custos e honorários (lançamento opcional e em
// aberto no Financeiro), documentos cifrados e modelos com campos {{...}} para gerar documentos para imprimir.
// Sem integração com tribunais: tudo é lançado à mão. Nada é enviado automaticamente.
// Botão "⚖️ Jurídico" na barra lateral (só para quem tem permissão do Jurídico).
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/JURIDICO.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '⚖️ Jurídico'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  // 136: estado vazio/erro do padrão (dsEmpty/dsError) logo abaixo da tabela, que some quando não há linhas
  const emptySlot = (table) => { const wrap = table.closest('.table-wrap') || table; let s = wrap.nextElementSibling; if (!s || !s.classList.contains('p-empty-slot')) { s = document.createElement('div'); s.className = 'p-empty-slot'; wrap.after(s); } return { wrap, s }; };
  const showEmpty = (table, o) => { const { wrap, s } = emptySlot(table); wrap.classList.toggle('hidden', !!o); if (o) dsEmpty(s, o); else s.innerHTML = ''; };
  const showError = (table, err, retry) => { const { wrap, s } = emptySlot(table); wrap.classList.add('hidden'); dsError(s, err, retry); };
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const jr = { meta: null, cur: null, tpl: null };
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '—');
  const brDT = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const money2 = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const list = (arr, cur, empty, label = (x) => x.name) => `<option value="">${esc(empty)}</option>${arr.map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(label(x))}</option>`).join('')}`;
  const info = (l, x) => `<div><small class="muted">${l}</small><br>${x ?? '—'}</div>`;
  const ST = { vencido: 'fr-al-late', vencendo: 'fr-al-soon', ativo: 'fr-al-info', suspenso: 'fr-al-soon', arquivado: '', encerrado: '', agendada: 'fr-al-info', cumprido: '', cancelado: '', cancelada: '', realizada: '' };
  const tag = (k, label) => `<span class="fr-al ${ST[k] || ''}">${esc(label)}</span>`;
  const fail = (err) => dsToast(err.message, 'danger');
  const el = (id) => $(`#${id}`);
  const EXEMPLO = `# NOTIFICAÇÃO EXTRAJUDICIAL (EXEMPLO — revise e adapte antes de usar)

**Notificante:** {{empresa.razao}}, CNPJ {{empresa.cnpj}}, {{empresa.endereco}}.

**Notificado(a):** {{parte_contraria.nome}}, {{parte_contraria.documento}}.

Referência: {{processo.codigo}} — {{processo.objeto}}.

[Escreva aqui o texto da notificação.]

{{empresa.cidade}}, {{data.extenso}}.

{{advogado.nome}} — OAB {{advogado.oab}}`;

  function pane(id) {
    $$('#jurTabs button').forEach((b) => b.classList.toggle('active', b.dataset.jurpane === id));
    $$('#jurDlg .jur-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#jurDlg').scrollTop = 0;
  }
  async function loadMeta() { jr.meta = await api('/api/juridico/meta'); return jr.meta; }
  async function open(tab) {
    try { await loadMeta(); } catch (err) { return err?.data?.code === 'SO_GESTOR' ? dsAlert({ titulo: 'Jurídico: só para quem não é restrito a unidades', texto: err.message, tipo: 'warn' }) : dsToast(err.message, 'danger'); } // 225 (P-224b): a recusa por unidade é explicada
    if (!$('#jurDlg').open) $('#jurDlg').showModal();
    go(tab || 'jurProc');
  }
  function go(tab) {
    pane(tab);
    if (tab === 'jurProc') renderList();
    if (tab === 'jurAgenda') renderAgenda();
    if (tab === 'jurCustos') renderCosts();
    if (tab === 'jurModelos') renderTemplates();
  }

  // ======================================================== resumo
  function setCounts(s) {
    const n = s.prazos_vencidos + s.prazos_7_dias + s.audiencias_7_dias + s.audiencias_sem_resultado;
    const c = $('#jurAgCount'); c.textContent = n; c.classList.toggle('hidden', !n);
    $('#jurBadge').textContent = n;
    $('#jurBadge').classList.toggle('hidden', !n);
  }
  async function cards(target) {
    const s = await api('/api/juridico/resumo');
    const c = (n, label, tab, alertOn) => `<button type="button" class="pt-card ds-kpi ${alertOn && n ? 'pt-card-late' : ''}" data-jur-go="${tab}"><b>${n}</b><span>${label}</span></button>`;
    target.innerHTML = c(s.processos_ativos, 'Processos ativos', 'jurProc') + c(s.processos_suspensos, 'Suspensos', 'jurProc')
      + c(s.prazos_vencidos, 'Prazos vencidos', 'jurAgenda', true) + c(s.prazos_7_dias, `Prazos em ${jr.meta.alert_days} dias`, 'jurAgenda', true)
      + c(s.audiencias_7_dias, `Audiências em ${jr.meta.alert_days} dias`, 'jurAgenda', true) + c(s.audiencias_sem_resultado, 'Audiências sem resultado', 'jurAgenda', true);
    setCounts(s);
  }

  // ======================================================== processos
  function renderList() {
    const m = jr.meta; jr.cur = null;
    el('jurProc').innerHTML = `
      <div class="pt-cards ds-kpis" id="jurCards"></div>
      <div class="rep-filters ds-toolbar">
        <label>Procurar <input type="search" id="jurQ" placeholder="Número, JUR-00001, parte, objeto, comarca" /></label>
        <label>Situação <select id="jurSt"><option value="abertos">Ativos e suspensos</option>${opt(m.status, '')}<option value="todos">Todos</option></select></label>
        <label>Tipo <select id="jurKind">${opt(m.kinds, '', 'Todos')}</select></label>
        ${m.can_manage ? '<button type="button" class="btn primary" data-jur="novo">➕ Novo processo</button>' : ''}
      </div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="jurTable"></table></div>
      <p class="muted small-note">Sem integração com PJe ou tribunais: andamentos, audiências e prazos são lançados à mão por quem acompanha o processo.</p>`;
    let tmr; $('#jurQ').oninput = () => { clearTimeout(tmr); tmr = setTimeout(loadList, 300); };
    ['#jurSt', '#jurKind'].forEach((s) => { $(s).onchange = loadList; });
    loadList();
  }
  async function loadList() {
    const q = new URLSearchParams({ q: $('#jurQ').value, status: $('#jurSt').value, kind: $('#jurKind').value });
    try {
      const [resp219] = await Promise.all([api(`/api/juridico/processos?${q}`), cards($('#jurCards'))]); const { list: rows } = resp219;
      window.avisoTeto?.('#jurTable', resp219, 'processos', 'Os ativos vêm primeiro, depois os de número mais alto. Para achar os demais, escolha a situação ou o tipo, ou procure pelo objeto, parte, número ou comarca — a procura olha todos.'); // 219 (P-215a)
      showEmpty($('#jurTable'), rows.length ? null : { icone: '⚖️', titulo: 'Nenhum processo', texto: $('#jurQ').value || $('#jurKind').value ? 'Nada encontrado com essa busca ou filtro.' : (jr.meta.can_manage ? 'Cadastre o primeiro processo para acompanhar prazos, audiências e custos.' : 'Ainda não há processos cadastrados.'), acao: jr.meta.can_manage ? { rotulo: '➕ Novo processo', onClick: () => $('#jurDlg [data-jur="novo"]')?.click() } : null });
      $('#jurTable').innerHTML = rows.length ? `<tr><th>Processo</th><th>Tipo / polo</th><th>Objeto</th><th>Partes</th><th>Comarca / vara</th><th>Próximo prazo</th><th>Situação</th></tr>${rows.map((c) => `
        <tr class="fr-row" data-jur-case="${c.id}"><td><b>${esc(c.code)}</b><br><small>${esc(c.display_number || '—')}</small></td>
        <td>${esc(c.kind_label)}<br><small class="muted">${esc(c.side_label.split(' (')[0])}</small></td><td>${esc(c.subject)}</td>
        <td><small>${c.parties.map((p) => `${esc(p.name)} <span class="muted">(${esc(p.role_label.split(' /')[0])})</span>`).join('<br>') || '—'}</small></td>
        <td><small>${esc([c.district, c.court_division].filter(Boolean).join(' · ') || '—')}</small></td>
        <td>${c.next_deadline ? `${brDate(c.next_deadline.due_date)} <small>${esc(c.next_deadline.title)}</small> ${c.next_deadline.alert ? tag(c.next_deadline.alert, c.next_deadline.alert === 'vencido' ? 'vencido' : 'vencendo') : ''}` : '—'}</td>
        <td>${tag(c.status, c.status_label)}${c.outcome_label ? `<br><small>${esc(c.outcome_label)}</small>` : ''}</td></tr>`).join('')}`
        : `<tr><td class="muted">Nenhum processo${jr.meta.can_manage ? '. Cadastre em ➕ Novo processo.' : '.'}</td></tr>`;
    } catch (err) { showError($('#jurTable'), err, loadList); }
  }

  /** Campo de busca + lista para ligar a um registro de outro módulo (sem copiar dados). */
  // 144: campo de vínculo (contrato, sinistro, multa) no padrão .ds-field: busca + escolha
  const linkField = (tipo, name, label, cur, curLabel) => `<div class="ds-field jur-link" data-tipo="${tipo}" data-fc-chave="${tipo}"><span>${label}</span>
      <div class="fc-inline"><input type="search" placeholder="buscar…" aria-label="Buscar ${label.toLowerCase()}" style="max-width:120px" data-jur-busca />
      <select name="${name}" aria-label="${label}"><option value="">— nenhum —</option>${cur ? `<option value="${cur}" selected>${esc(curLabel || `#${cur}`)}</option>` : ''}</select></div><span class="ds-field-error"></span></div>`;
  function wireLinks(root) {
    $$('.jur-link', root).forEach((box) => {
      let tmr;
      $('[data-jur-busca]', box).oninput = (ev) => {
        clearTimeout(tmr);
        tmr = setTimeout(async () => {
          const sel = $('select', box); const keep = sel.value ? sel.selectedOptions[0].outerHTML : '';
          try {
            const { list: rows } = await api(`/api/juridico/buscar?tipo=${box.dataset.tipo}&q=${encodeURIComponent(ev.target.value)}`);
            sel.innerHTML = `<option value="">— nenhum —</option>${keep}${rows.filter((r) => String(r.id) !== sel.value).map((r) => `<option value="${r.id}">${esc(r.label)}</option>`).join('')}`;
            if (!keep && rows.length) sel.value = String(rows[0].id);
          } catch (err) { fail(err); }
        }, 300);
      };
    });
  }

  function form(c = {}) {
    const m = jr.meta;
    const F = dsFormCampo; const S = dsFormSecao; // 144: padrão .ds-form/.ds-field (public/form-campos.js)
    const voltar = c.id ? 'voltar-detalhe' : 'lista';
    el('jurProc').innerHTML = `<form class="pt-new fc-form" id="jurCaseForm" novalidate>
      <div class="fc-topo"><button type="button" class="link" data-jur="${voltar}">← Voltar</button>
      <h3 class="ds-h2">${c.id ? `✏️ ${esc(c.code)}` : '➕ Novo processo ou caso'}</h3><p class="ds-hint">Os campos com * são obrigatórios.</p></div>
      <div class="ds-form">
        ${S('O caso')}
        ${F('Tipo', `<select name="kind" required>${opt(m.kinds, c.kind || 'civel')}</select>`, { obrigatorio: true, chave: 'tipo' })}
        ${F('Polo da empresa', `<select name="side" required>${opt(m.sides, c.side || 'reu')}</select>`, { obrigatorio: true, chave: 'polo' })}
        ${F('Objeto / resumo', `<input name="subject" maxlength="300" required value="${esc(c.subject || '')}" placeholder="ex.: Cobrança de avarias do veículo" />`, { obrigatorio: true, cheio: true, chave: 'objeto|resumo' })}
        ${S('Número e órgão')}
        ${F('Número CNJ', `<div class="fc-inline"><input name="cnj_number" id="jurCnj" maxlength="25" value="${esc(c.cnj_formatted || '')}" placeholder="NNNNNNN-DD.AAAA.J.TR.OOOO" /></div><small id="jurCnjMsg" class="ds-hint" aria-live="polite"></small>`, { chave: 'cnj' })}
        ${F('Outro número', `<input name="other_number" maxlength="80" value="${esc(c.other_number || '')}" placeholder="administrativo, AIT, notificação" />`)}
        ${F('Distribuição', `<input type="date" name="filed_date" value="${esc(c.filed_date || '')}" />`, { chave: 'distribui' })}
        ${F('Empresa do grupo', `<select name="entity_id">${list(m.entities, c.entity_id, '— padrão —', (x) => x.fantasia || x.razao)}</select>`)}
        ${F('Tribunal / órgão', `<input name="court" maxlength="120" value="${esc(c.court || '')}" placeholder="ex.: TJMT, TRT-23, JARI" />`, { chave: 'tribunal' })}
        ${F('Vara', `<input name="court_division" maxlength="120" value="${esc(c.court_division || '')}" />`)}
        ${F('Comarca', `<input name="district" maxlength="120" value="${esc(c.district || '')}" />`, { chave: 'comarca' })}
        ${S('Advogado')}
        ${F('Advogado', `<select name="lawyer_kind" id="jurLk"><option value="interno"${c.lawyer_kind !== 'externo' ? ' selected' : ''}>Interno (usuário)</option><option value="externo"${c.lawyer_kind === 'externo' ? ' selected' : ''}>Escritório externo</option></select>`)}
        ${F('Usuário', `<select name="lawyer_user_id">${list(m.users, c.lawyer_user_id, '—')}</select>`, { classe: 'jur-int' })}
        ${F('Nome do advogado', `<input name="lawyer_name" maxlength="160" value="${esc(c.lawyer_name || '')}" />`, { classe: 'jur-ext', chave: 'nome do advogado' })}
        ${F('Escritório', `<input name="lawyer_office" maxlength="160" value="${esc(c.lawyer_office || '')}" />`, { classe: 'jur-ext', chave: 'escritorio' })}
        ${F('OAB', `<input name="lawyer_oab" maxlength="30" value="${esc(c.lawyer_oab || '')}" placeholder="MT 12345" />`, { chave: 'oab' })}
        ${S('Valores e risco', 'O risco e a estimativa servem só de informação para a provisão contábil; o sistema não decide nada.')}
        ${F('Valor da causa (R$)', `<input name="claim_value" inputmode="decimal" value="${money2(c.claim_cents)}" placeholder="0,00" />`, { chave: 'valor da causa' })}
        ${F('Risco (informativo)', `<select name="risk">${opt(m.risks, c.risk, '—')}</select>`, { chave: 'risco' })}
        ${F('Estimativa de perda (R$)', `<input name="risk_value" inputmode="decimal" value="${money2(c.risk_cents)}" placeholder="0,00" />`, { chave: 'estimativa' })}
        ${F('Fundamento da classificação', '<input name="risk_note" maxlength="1000" placeholder="ex.: jurisprudência do TJMT desfavorável; perícia contrária" />', { dica: 'Entra no histórico da classificação, com seu nome e a data.', chave: 'fundamento' })}
        ${S('Vínculos')}
        ${linkField('contrato', 'contract_id', 'Contrato', c.contract_id, c.contract_number)}
        ${linkField('sinistro', 'claim_id', 'Sinistro', c.claim_id, c.claim_code)}
        ${linkField('multa', 'fine_id', 'Multa', c.fine_id, c.fine_ait ? `${c.fine_ait} · ${c.fine_plate}` : c.fine_plate)}
        ${F('Observações', `<textarea name="notes" rows="2" maxlength="3000">${esc(c.notes || '')}</textarea>`, { cheio: true })}
        ${c.id ? '' : `${S('Parte contrária', 'Opcional; inclua mais partes depois, na ficha do processo.')}
        ${F('Nome da parte contrária', '<input name="p_name" maxlength="160" />', { chave: 'parte' })}
        ${F('CPF/CNPJ da parte', '<input name="p_doc" maxlength="18" inputmode="numeric" />', { chave: 'cpf|cnpj' })}`}
        <div class="ds-form-actions"><span data-jur-msg></span><button type="button" class="btn" data-jur="${voltar}">Cancelar</button><button class="btn primary">Salvar</button></div>
      </div>
    </form>`;
    const f = $('#jurCaseForm');
    const lk = () => { const ext = $('#jurLk').value === 'externo'; $$('.jur-ext', f).forEach((x) => x.classList.toggle('hidden', !ext)); $$('.jur-int', f).forEach((x) => x.classList.toggle('hidden', ext)); };
    $('#jurLk').onchange = lk; lk();
    $('#jurCnj').onblur = async (ev) => {
      const v = ev.target.value.trim(); const msg = $('#jurCnjMsg');
      if (!v) { msg.textContent = ''; return; }
      try { const r = await api(`/api/juridico/cnj?numero=${encodeURIComponent(v)}`); msg.textContent = r.ok ? '✅ número conferido' : `⚠️ ${r.error}`; if (r.ok) ev.target.value = r.formatted; } catch { msg.textContent = ''; }
    };
    wireLinks(f);
    dsFormLigar(f, $('[data-jur-msg]', f));
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      if (!dsFormValidar(f)) return;
      const body = Object.fromEntries(new FormData(f));
      delete body.p_name; delete body.p_doc;
      if (!c.id && f.p_name?.value.trim()) body.parties = [{ role: body.side === 'autor' ? 'reu' : 'autor', name: f.p_name.value, doc: f.p_doc.value }];
      try {
        const x = await api(c.id ? `/api/juridico/processos/${c.id}` : '/api/juridico/processos', { method: c.id ? 'PUT' : 'POST', body });
        toast(c.id ? 'Processo salvo' : `Processo ${x.code} cadastrado`); renderCase(x); refreshBadge();
      } catch (err) { dsFormErroServidor(f, err, $('[data-jur-msg]', f)); }
    };
  }

  async function openCase(id) {
    try { renderCase(await api(`/api/juridico/processos/${id}`)); } catch (err) { fail(err); }
  }
  function renderCase(c) {
    const FC = dsFormCampo; // 147
    jr.cur = c;
    pane('jurProc');
    const m = jr.meta; const full = c.can_manage;
    el('jurProc').innerHTML = `
      <p><button type="button" class="link" data-jur="lista">← Voltar aos processos</button></p>
      <h3 style="margin:4px 0">⚖️ ${esc(c.code)} ${c.display_number ? `· ${esc(c.display_number)}` : ''} ${tag(c.status, c.status_label)}</h3>
      <p style="margin:2px 0 8px">${esc(c.subject)}</p>
      <div class="ce-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px">
        ${info('Tipo', esc(c.kind_label))}${info('Polo da empresa', esc(c.side_label))}${info('Empresa do grupo', esc(c.entity_name || '—'))}
        ${info('Tribunal / órgão', esc(c.court || '—'))}${info('Vara', esc(c.court_division || '—'))}${info('Comarca', esc(c.district || '—'))}${info('Distribuição', brDate(c.filed_date))}
        ${info('Advogado', `${esc(c.lawyer_label || '—')}${c.lawyer_oab ? ` <small>OAB ${esc(c.lawyer_oab)}</small>` : ''}`)}
        ${info('Valor da causa', brl(c.claim_cents))}${info('Risco (informativo)', c.risk_label ? `${esc(c.risk_label)}${c.risk_cents != null ? ` · ${brl(c.risk_cents)}` : ''}${c.risk_by_name ? `<br><small class="muted">por ${esc(c.risk_by_name)} em ${brDT(c.risk_at)}</small>` : ''}` : '—')}
        ${info('Contrato', esc(c.contract_number || '—'))}${info('Sinistro', esc(c.claim_code || '—'))}${info('Multa', esc(c.fine_ait || c.fine_plate || '—'))}
        ${c.outcome_label ? info('Resultado', `${esc(c.outcome_label)}${c.outcome_note ? `<br><small>${esc(c.outcome_note)}</small>` : ''}`) : ''}
        ${c.status_reason ? info('Motivo da situação', esc(c.status_reason)) : ''}
      </div>
      ${c.notes ? `<p><small class="muted">Observações</small><br>${esc(c.notes)}</p>` : ''}
      ${(c.risk_history || []).length ? `<details><summary>🎯 Histórico da classificação de risco (${c.risk_history.length})</summary><table class="table com-table ds-table"><tr><th>Quando</th><th>Quem</th><th>Risco</th><th>Estimativa</th><th>Fundamento</th></tr>${c.risk_history.map((h) => `<tr><td>${brDT(h.created_at)}</td><td>${esc(h.user_name || '—')}</td><td>${esc(h.risk_label)}</td><td>${h.risk_cents != null ? brl(h.risk_cents) : '—'}</td><td><small>${esc(h.note || '—')}</small></td></tr>`).join('')}</table></details>` : ''}
      ${full ? `<p class="pt-new-actions"><button type="button" class="btn" data-jur="editar">✏️ Editar</button>
        ${c.status === 'ativo' ? '<button type="button" class="btn" data-jur-st="suspenso">⏸️ Suspender</button> <button type="button" class="btn" data-jur-st="arquivado">🗄️ Arquivar</button> <button type="button" class="btn" data-jur-st="encerrado">⏹️ Encerrar</button>' : '<button type="button" class="btn" data-jur-st="ativo">▶️ Reativar</button>'}
        ${c.status === 'suspenso' ? '<button type="button" class="btn" data-jur-st="encerrado">⏹️ Encerrar</button>' : ''}</p>` : ''}

      <h4 class="dash-h">👥 Partes</h4>
      ${c.parties.length ? `<table class="table com-table ds-table"><tr><th>Nome</th><th>Papel</th><th>CPF/CNPJ</th><th>Ligado a</th><th></th></tr>${c.parties.map((p) => `<tr><td>${esc(p.name)}${p.note ? `<br><small class="muted">${esc(p.note)}</small>` : ''}</td><td>${esc(p.role_label)}</td><td>${esc(p.doc_fmt || '—')}</td>
        <td>${p.customer_id ? '📇 Cliente (CRM)' : p.employee_id ? '👥 Colaborador (RH)' : '—'}</td><td>${full ? `<button type="button" class="btn small" data-jur-rmparte="${p.id}">Retirar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma parte.</p>'}
      ${full ? `<form class="fc-form" data-jur-form="parte" novalidate><div class="ds-form"><!-- 147: padrão .ds-form/.ds-field -->
        ${FC('Papel', `<select name="role" required>${opt(m.roles, c.side === 'autor' ? 'reu' : 'autor')}</select>`, { obrigatorio: true, chave: 'papel' })}
        ${FC('Ligar a', '<select name="link" data-jur-plink><option value="">texto livre</option><option value="cliente">cliente do CRM</option><option value="colaborador">colaborador do RH</option></select>', { dica: 'Cliente do CRM ou colaborador do RH preenchem o nome sozinhos.' })}
        <div data-jur-pbox class="ds-full hidden"></div>
        ${FC('Nome', '<input name="name" maxlength="160" />', { obrigatorio: true, chave: 'nome da parte', dica: 'Obrigatório no texto livre.' })}
        ${FC('CPF/CNPJ', '<input name="doc" maxlength="18" inputmode="numeric" />', { chave: 'cpf/cnpj|cpf|cnpj' })}
        <div class="ds-form-actions"><span data-jur-msg></span><button type="reset" class="btn">Cancelar</button><button class="btn primary">➕ Incluir parte</button></div></div></form>` : ''}

      <h4 class="dash-h">⏳ Prazos</h4>
      ${c.deadlines.length ? `<table class="table com-table ds-table"><tr><th>Prazo</th><th>Vencimento</th><th>Responsável</th><th>Situação</th><th></th></tr>${c.deadlines.map((d) => `<tr><td>${esc(d.title)}${d.note ? `<br><small class="muted">${esc(d.note)}</small>` : ''}${d.task_id ? ' <small class="muted">📋 tarefa</small>' : ''}${d.suggested_due ? `<br><small class="muted">${d.business_days} dias úteis${d.doubled ? ' em dobro' : ''} da intimação de ${brDate(d.intimation_date)} · sugestão ${brDate(d.suggested_due)}${d.suggested_due !== d.due_date ? ' (data alterada)' : ''}</small>` : ''}</td><td>${brDate(d.due_date)}</td><td>${esc(d.responsible_name || '—')}</td>
        <td>${d.alert ? tag(d.alert, d.alert === 'vencido' ? 'Vencido' : 'Vencendo') : tag(d.status, d.status_label)}${d.cancel_reason ? `<br><small>${esc(d.cancel_reason)}</small>` : ''}</td>
        <td>${full ? (d.status === 'aberto' ? `<button type="button" class="btn small" data-jur-cumprir="${d.id}">✅ Cumprido</button> <button type="button" class="btn small" data-jur-cancprazo="${d.id}">Cancelar</button>` : `<button type="button" class="btn small" data-jur-reabrir="${d.id}">↩️ Reabrir</button>`) : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum prazo.</p>'}
      ${full ? `<form class="fc-form" data-jur-form="prazo" novalidate><div class="ds-form"><!-- 147: padrão .ds-form/.ds-field -->
        ${FC('Prazo', '<input name="title" maxlength="200" required placeholder="ex.: Contestação" />', { obrigatorio: true, cheio: true, chave: 'descreva o prazo' })}
        ${FC('Intimação em', '<input type="date" name="intimation_date" data-jur-calc />', { dica: 'Data da intimação ou da publicação (não a da disponibilização no DJe).', chave: 'intimacao' })}
        ${FC('Dias úteis', `<input type="number" name="business_days" min="1" max="${m.max_prazo_dias || 365}" placeholder="ex.: 15" data-jur-calc />`, { chave: 'prazo longo' })}
        <label class="fc-check"><input type="checkbox" name="doubled" value="1" data-jur-calc /> contar em dobro</label>
        ${FC('Vencimento', '<input type="date" name="due_date" required />', { obrigatorio: true, chave: 'vencimento' })}
        ${FC('Responsável', `<select name="responsible_id">${list(m.users, '', '—')}</select>`, { chave: 'responsavel' })}
        <label class="fc-check"><input type="checkbox" name="criar_tarefa" value="1" checked /> criar tarefa para o responsável</label>
        <div class="ds-form-actions"><span data-jur-msg></span><button type="reset" class="btn">Cancelar</button><button class="btn primary">➕ Prazo</button></div></div></form>
        <div data-jur-calcout class="small-note"></div>
        <p class="muted small-note">Informando a intimação e os dias úteis, o sistema <b>sugere</b> o vencimento (CPC arts. 219 e 224: exclui o dia do começo e inclui o do vencimento; sem sábados, domingos, feriados nacionais, recesso de 20/12 a 20/01 e os feriados/suspensões locais cadastrados na aba ⏳ Prazos e audiências). A data continua editável: <b>confira no tribunal</b>. A tarefa leva só o título do prazo e o código ${esc(c.code)}.</p>` : ''}

      <h4 class="dash-h">📅 Audiências</h4>
      ${c.hearings.length ? `<table class="table com-table ds-table"><tr><th>Data</th><th>Tipo</th><th>Local / link</th><th>Situação</th><th></th></tr>${c.hearings.map((h) => `<tr><td>${brDate(h.date)} ${esc(h.time || '')}</td><td>${esc(h.kind_label)}</td>
        <td><small>${esc(h.place || '')}${h.link ? ` <a href="${esc(h.link)}" target="_blank" rel="noopener noreferrer">link</a>` : ''}</small></td>
        <td>${tag(h.status, h.status_label)}${h.result_note ? `<br><small>${esc(h.result_note)}</small>` : ''}</td>
        <td>${full && h.status === 'agendada' ? `<button type="button" class="btn small" data-jur-aud="${h.id}" data-st="realizada">Realizada</button> <button type="button" class="btn small" data-jur-aud="${h.id}" data-st="redesignada">Redesignar</button> <button type="button" class="btn small" data-jur-aud="${h.id}" data-st="cancelada">Cancelar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma audiência.</p>'}
      ${full ? `<form class="fc-form" data-jur-form="audiencia" novalidate><div class="ds-form"><!-- 147: padrão .ds-form/.ds-field -->
        ${FC('Tipo', `<select name="kind" required>${opt(m.hearing_kinds, 'conciliacao')}</select>`, { obrigatorio: true, chave: 'tipo' })}
        ${FC('Data', '<input type="date" name="date" required />', { obrigatorio: true, chave: 'data' })}
        ${FC('Hora', '<input type="time" name="time" />', { chave: 'hora|horario' })}
        ${FC('Local', '<input name="place" maxlength="200" />', { chave: 'local' })}
        ${FC('Link', '<input name="link" maxlength="500" placeholder="https://" data-fc-formato="^https://" data-fc-msg="O link precisa começar com https://" />', { cheio: true, chave: 'link' })}
        <div class="ds-form-actions"><span data-jur-msg></span><button type="reset" class="btn">Cancelar</button><button class="btn primary">➕ Audiência</button></div></div></form>` : ''}

      <h4 class="dash-h">📜 Andamentos</h4>
      ${full ? `<form class="rep-filters ds-toolbar" data-jur-form="andamento">
        <label>Data <input type="date" name="date" value="${m.today}" /></label>
        <label style="flex:1">Andamento <input name="body" maxlength="5000" required placeholder="ex.: Juntada de contestação; despacho saneador..." /></label>
        <button class="btn">➕ Andamento</button></form>` : ''}
      <ul class="jur-timeline" style="list-style:none;padding-left:0">${c.events.map((e) => `<li style="margin:4px 0${e.canceled_at ? ';text-decoration:line-through;opacity:.6' : ''}">
        <small class="muted">${brDate(e.date)} · ${esc(e.user_name || '')}${e.kind === 'sistema' ? ' · registro' : ''}</small><br>${esc(e.body)}${e.canceled_at ? ` <small>(riscado: ${esc(e.cancel_reason)})</small>` : ''}
        ${full && e.kind === 'andamento' && !e.canceled_at ? ` <button type="button" class="link" data-jur-riscar="${e.id}">riscar</button>` : ''}</li>`).join('') || '<li class="muted">Nada ainda.</li>'}</ul>

      <h4 class="dash-h">💲 Custos e honorários</h4>
      <p><small>A pagar: <b>${brl(c.totals.pagar_cents)}</b> · a receber: <b>${brl(c.totals.receber_cents)}</b></small></p>
      ${c.costs.length ? `<table class="table com-table ds-table"><tr><th>Data</th><th>Tipo</th><th>Direção</th><th>Valor</th><th>Financeiro</th><th></th></tr>${c.costs.map((x) => `<tr${x.status === 'cancelado' ? ' class="inactive"' : ''}><td>${brDate(x.date)}</td><td>${esc(x.kind_label)}${x.description ? `<br><small class="muted">${esc(x.description)}</small>` : ''}${x.status === 'cancelado' ? `<br><small>cancelado: ${esc(x.cancel_reason)}</small>` : ''}</td>
        <td>${esc(x.direction === 'pagar' ? 'a pagar' : 'a receber')}</td><td>${brl(x.amount_cents)}</td><td>${x.fin_entry_id ? `lançamento nº ${x.fin_entry_id}` : '—'}</td>
        <td>${full && x.status !== 'cancelado' ? `<button type="button" class="btn small" data-jur-canccusto="${x.id}">Cancelar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum custo.</p>'}
      ${full ? `<form class="pt-new" data-jur-form="custo"><div class="rep-filters ds-toolbar">
        <label>Tipo <select name="kind">${opt(m.cost_kinds, 'custas')}</select></label>
        <label>Direção <select name="direction">${opt(m.directions, 'pagar')}</select></label>
        <label>Valor (R$) <input name="amount" inputmode="decimal" required style="width:110px" /></label>
        <label>Data <input type="date" name="date" value="${m.today}" /></label>
        <label style="flex:1">Descrição <input name="description" maxlength="200" /></label></div>
        <div class="rep-filters ds-toolbar">
        ${m.can_fin ? '<label class="check"><input type="checkbox" name="lancar_financeiro" value="1" data-jur-fin /> lançar no 💰 Financeiro (fica em aberto)</label>' : '<span class="muted small-note">Para lançar no Financeiro é preciso a permissão "Financeiro".</span>'}
        <span data-jur-finbox class="hidden"><label>CPF/CNPJ de quem ${'recebe/paga'} <input name="doc" maxlength="18" style="width:150px" /></label> <label>Nome <input name="name" maxlength="160" /></label> <label>Vencimento <input type="date" name="due_date" /></label></span>
        <button class="btn">➕ Registrar</button></div>
        <p class="muted small-note">Acordo e condenação pedem a sua confirmação: a decisão é sempre de uma pessoa autorizada; o sistema só registra. O lançamento no Financeiro nunca é pago sozinho: a baixa é feita lá, depois do pagamento.</p></form>` : ''}

      <h4 class="dash-h">📎 Documentos e peças</h4>
      ${c.files.length ? `<table class="table com-table ds-table"><tr><th>Tipo</th><th>Título / arquivo</th><th>Incluído</th><th></th></tr>${c.files.map((f) => `<tr${f.archived_at ? ' class="inactive"' : ''}><td>${esc(f.kind_label)}</td><td>${esc(f.title || '')} <small class="muted">${esc(f.file_name || '')}</small>${f.archived_at ? ' <small>(arquivado)</small>' : ''}</td><td><small>${brDT(f.created_at)} ${esc(f.user_name || '')}</small></td>
        <td><a class="btn small" href="/api/juridico/documentos/${f.id}/arquivo?view=1" target="_blank" rel="noopener">👁️ Ver</a> ${full && !f.archived_at ? `<button type="button" class="btn small" data-jur-arqdoc="${f.id}">🗄️ Arquivar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum documento.</p>'}
      ${full ? `<form class="fc-form" data-jur-form="documento" novalidate><div class="ds-form"><!-- 147: padrão .ds-form/.ds-field -->
        ${FC('Tipo', `<select name="kind" required>${opt(m.file_kinds, 'peticao')}</select>`, { obrigatorio: true, chave: 'tipo' })}
        ${FC('Título', '<input name="title" maxlength="160" />', { chave: 'titulo' })}
        ${FC('Arquivo (PDF/imagem)', '<input type="file" name="file" accept="application/pdf,image/*" required />', { obrigatorio: true, cheio: true, chave: 'arquivo|pdf|imagem' })}
        <div class="ds-form-actions"><span data-jur-msg></span><button type="reset" class="btn">Cancelar</button><button class="btn primary">📎 Incluir</button></div></div></form>
        <p class="muted small-note">Arquivos guardados cifrados. Arquivar tira da lista principal, mas nada é apagado.</p>` : ''}

      <h4 class="dash-h">📝 Gerar documento a partir de modelo</h4>
      ${full ? `<div class="rep-filters ds-toolbar"><label>Modelo <select id="jurGenTpl"><option value="">carregando…</option></select></label>
        <button type="button" class="btn" data-jur="previa">👁️ Prévia</button> <button type="button" class="btn primary" data-jur="gerar">📝 Gerar e abrir para imprimir</button></div>
        <div id="jurPrev" class="pt-new hidden" style="max-height:320px;overflow:auto;background:#fff;color:#111"></div>` : ''}
      ${c.generated.length ? `<table class="table com-table ds-table"><tr><th>Modelo</th><th>Gerado</th><th></th></tr>${c.generated.map((g) => `<tr${g.archived_at ? ' class="inactive"' : ''}><td>${esc(g.template_name || '')}</td><td><small>${brDT(g.created_at)} ${esc(g.user_name || '')}</small></td>
        <td><a class="btn small" href="/api/juridico/gerados/${g.id}" target="_blank" rel="noopener">🖨️ Abrir</a> ${full && !g.archived_at ? `<button type="button" class="btn small" data-jur-arqgen="${g.id}">🗄️ Arquivar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum documento gerado.</p>'}
      <p class="muted small-note">O documento gerado fica congelado (com código SHA-256) para imprimir ou salvar em PDF. O sistema não envia nada: revise e envie você mesmo.</p>`;
    if (full) {
      const f = $('[data-jur-form="parte"]');
      const nome = f.elements.name.closest('.ds-field');
      $('[data-jur-plink]', f).onchange = (ev) => {
        const box = $('[data-jur-pbox]', f); const t = ev.target.value;
        box.classList.toggle('hidden', !t);
        box.innerHTML = t ? linkField(t, t === 'cliente' ? 'customer_id' : 'employee_id', t === 'cliente' ? 'Cliente' : 'Colaborador') : '';
        wireLinks(box);
        $(':scope > span:first-child', nome).classList.toggle('ds-req', !t); // 147: nome obrigatório só no texto livre
      };
      f.addEventListener('reset', () => setTimeout(() => $('[data-jur-plink]', f).dispatchEvent(new Event('change')), 0));
      $$('form[data-jur-form="parte"], form[data-jur-form="prazo"], form[data-jur-form="audiencia"], form[data-jur-form="documento"]', $('#jurDlg')).forEach((x) => dsFormLigar(x, $('[data-jur-msg]', x))); // 147
      const fin = $('[data-jur-fin]'); if (fin) fin.onchange = () => $('[data-jur-finbox]').classList.toggle('hidden', !fin.checked);
      api('/api/juridico/modelos').then(({ list: tpls }) => { const s = $('#jurGenTpl'); if (s) s.innerHTML = tpls.length ? tpls.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('') : '<option value="">— cadastre um modelo na aba 📝 Modelos —</option>'; }).catch(() => {});
    }
  }

  // ======================================================== prazos e audiências
  async function renderAgenda() {
    el('jurAgenda').innerHTML = '<p class="muted">Carregando…</p>';
    try {
      const a = await api('/api/juridico/agenda');
      el('jurAgenda').innerHTML = `
        <h4 class="dash-h">⏳ Prazos em aberto</h4>
        ${a.deadlines.length ? `<table class="table com-table ds-table"><tr><th>Vencimento</th><th>Prazo</th><th>Processo</th><th>Responsável</th><th>Alerta</th></tr>${a.deadlines.map((d) => `<tr class="fr-row" data-jur-case="${d.case_id}">
          <td>${brDate(d.due_date)}</td><td>${esc(d.title)}</td><td><b>${esc(d.case_code)}</b> <small>${esc(d.case_display || '')}</small><br><small class="muted">${esc(d.subject)}</small></td><td>${esc(d.responsible_name || '—')}</td>
          <td>${d.due_date < a.today ? tag('vencido', 'Vencido') : d.due_date <= addDaysIso(a.today, a.alert_days) ? tag('vencendo', `Em até ${a.alert_days} dias`) : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum prazo em aberto.</p>'}
        <h4 class="dash-h">📅 Audiências agendadas</h4>
        ${a.hearings.length ? `<table class="table com-table ds-table"><tr><th>Data</th><th>Tipo</th><th>Processo</th><th>Local / link</th><th>Alerta</th></tr>${a.hearings.map((h) => `<tr class="fr-row" data-jur-case="${h.case_id}">
          <td>${brDate(h.date)} ${esc(h.time || '')}</td><td>${esc(h.kind_label)}</td><td><b>${esc(h.case_code)}</b> <small>${esc(h.case_display || '')}</small></td><td><small>${esc(h.place || '')}${h.link ? ' · tem link' : ''}</small></td>
          <td>${h.past ? tag('vencido', 'Passou: registre o resultado') : h.date <= addDaysIso(a.today, a.alert_days) ? tag('vencendo', `Em até ${a.alert_days} dias`) : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma audiência agendada.</p>'}
        <div id="jurFeriados"></div>`;
      renderHolidays();
    } catch (err) { el('jurAgenda').innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  async function renderHolidays() {
    const box = el('jurFeriados'); if (!box) return;
    const m = jr.meta;
    try {
      const rHs = await api('/api/juridico/feriados'); const hs = rHs.list; // 222 (P-221a): a resposta leva total/limite/cortada
      box.innerHTML = `<h4 class="dash-h">🗓️ Feriados e suspensões locais (para o cálculo de prazos)</h4>
        <p class="muted small-note">Os feriados nacionais (inclusive Carnaval, Sexta-feira Santa e Corpus Christi), sábados, domingos e o recesso de 20/12 a 20/01 já entram sozinhos no cálculo. Aqui se cadastram só os dias do <b>tribunal/comarca</b> (feriado estadual ou municipal, portaria de suspensão, indisponibilidade do sistema), conforme o ato do tribunal. Com comarca preenchida, vale só para os processos daquela comarca/tribunal; vazia, vale para todos.</p>
        ${window.avisoTetoHtml?.(rHs, 'feriados e suspensões', 'Aparecem pela data, os mais antigos primeiro. Arquive os que não valem mais para os demais aparecerem.') || ''}
        ${hs.length ? `<table class="table com-table ds-table"><tr><th>Data</th><th>Tipo</th><th>Descrição</th><th>Comarca / tribunal</th><th>Ato</th><th></th></tr>${hs.map((h) => `<tr><td>${brDate(h.date)}${h.end_date ? ` a ${brDate(h.end_date)}` : ''}</td><td>${esc(h.kind_label)}</td><td>${esc(h.description)}</td><td>${esc(h.comarca || 'todas')}</td><td><small>${esc(h.source || '')}</small></td>
          <td>${m.can_manage ? `<button type="button" class="btn small" data-jur-arqferiado="${h.id}">🗄️ Arquivar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum feriado local cadastrado.</p>'}
        ${m.can_manage ? `<form class="rep-filters ds-toolbar" data-jur-form="feriado">
          <label>Data <input type="date" name="date" required /></label>
          <label>Até (opcional) <input type="date" name="end_date" /></label>
          <label>Tipo <select name="kind">${opt(m.holiday_kinds || { feriado: 'Feriado local', suspensao: 'Suspensão' }, 'feriado')}</select></label>
          <label style="flex:1">Descrição <input name="description" maxlength="160" required placeholder="ex.: feriado municipal, portaria de suspensão" /></label>
          <label>Comarca / tribunal <input name="comarca" maxlength="120" placeholder="vazio = todas" /></label>
          <label>Ato / portaria <input name="source" maxlength="200" /></label>
          <button class="btn">➕ Cadastrar</button></form>` : ''}`;
    } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  const addDaysIso = (iso, n) => { const dt = new Date(`${iso}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };

  // ======================================================== custos
  async function renderCosts() {
    el('jurCustos').innerHTML = `<div class="rep-filters ds-toolbar"><label>Situação <select id="jurCSt"><option value="registrado">Registrados</option><option value="cancelado">Cancelados</option><option value="todos">Todos</option></select></label></div><div id="jurCBox"><p class="muted">Carregando…</p></div>`;
    const load = async () => {
      try {
        const r = await api(`/api/juridico/custos?status=${$('#jurCSt').value}`);
        $('#jurCBox').innerHTML = `<p>A pagar: <b>${brl(r.totals.pagar_cents)}</b> · a receber: <b>${brl(r.totals.receber_cents)}</b></p>
          ${window.avisoTetoHtml?.(r, 'custos', 'Aparecem os de data mais recente; os totais acima somam todos os custos do filtro, não só os que aparecem.') || ''}
          ${r.list.length ? `<table class="table com-table ds-table"><tr><th>Data</th><th>Processo</th><th>Tipo</th><th>Direção</th><th>Valor</th><th>Financeiro</th></tr>${r.list.map((x) => `<tr class="fr-row${x.status === 'cancelado' ? ' inactive' : ''}" data-jur-case="${x.case_id}">
            <td>${brDate(x.date)}</td><td><b>${esc(x.case_code)}</b><br><small class="muted">${esc(x.subject)}</small></td><td>${esc(x.kind_label)}${x.description ? `<br><small class="muted">${esc(x.description)}</small>` : ''}</td>
            <td>${x.direction === 'pagar' ? 'a pagar' : 'a receber'}</td><td>${brl(x.amount_cents)}</td><td>${x.fin_entry_id ? `nº ${x.fin_entry_id} (${esc(x.fin_status || '')})` : '—'}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum custo.</p>'}`;
      } catch (err) { $('#jurCBox').textContent = err.message; }
    };
    $('#jurCSt').onchange = load; load();
  }

  // ======================================================== modelos
  async function renderTemplates() {
    const m = jr.meta;
    el('jurModelos').innerHTML = '<p class="muted">Carregando…</p>';
    try {
      const { list: tpls } = await api('/api/juridico/modelos');
      el('jurModelos').innerHTML = `
        ${m.can_manage ? '<p><button type="button" class="btn primary" data-jur="novo-modelo">➕ Novo modelo</button></p>' : ''}
        ${tpls.length ? `<table class="table com-table ds-table"><tr><th>Modelo</th><th>Categoria</th><th>Atualizado</th><th></th></tr>${tpls.map((t) => `<tr><td><b>${esc(t.name)}</b></td><td>${esc(t.category || '—')}</td><td><small>${brDT(t.updated_at)}</small></td>
          <td>${m.can_manage ? `<button type="button" class="btn small" data-jur-edtpl="${t.id}">✏️ Editar</button> <button type="button" class="btn small" data-jur-arqtpl="${t.id}">🗄️ Arquivar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum modelo cadastrado.</p>'}
        <div id="jurTplForm"></div>`;
      jr.tpls = tpls;
    } catch (err) { el('jurModelos').innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  function tplForm(t = {}) {
    const m = jr.meta;
    $('#jurTplForm').innerHTML = `<form class="pt-new" id="jurTplF" novalidate>
      <h3 style="margin:4px 0">${t.id ? '✏️ Editar modelo' : '➕ Novo modelo'}</h3>
      <div class="rep-filters ds-toolbar"><label style="flex:1">Nome * <input name="name" maxlength="120" required value="${esc(t.name || '')}" /></label>
        <label>Categoria <input name="category" maxlength="60" value="${esc(t.category || '')}" placeholder="ex.: notificação, procuração" /></label></div>
      <label>Texto * <small class="muted">("# " título, "## " subtítulo, **negrito**; linha em branco separa parágrafos)</small>
        <textarea name="body" rows="14" maxlength="60000" style="width:100%;font-family:monospace">${esc(t.body || '')}</textarea></label>
      <p class="pt-new-actions"><button class="btn primary">Salvar</button> ${t.id ? '' : '<button type="button" class="btn" data-jur="exemplo">Inserir exemplo neutro</button>'} <span class="muted" data-jur-msg></span></p>
      <details><summary>Campos disponíveis (clique para inserir)</summary><p>${Object.entries(m.template_fields).map(([k, v]) => `<button type="button" class="btn small" data-jur-campo="${esc(k)}" title="${esc(v)}">{{${esc(k)}}}</button>`).join(' ')}</p></details>
      <p class="muted small-note">Os valores vêm do processo na hora de gerar e são sempre escapados (texto puro). Campo sem valor sai como "—". O modelo de exemplo é só um ponto de partida: revise o texto com o advogado.</p>
    </form>`;
    const f = $('#jurTplF');
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api(t.id ? `/api/juridico/modelos/${t.id}` : '/api/juridico/modelos', { method: t.id ? 'PUT' : 'POST', body: Object.fromEntries(new FormData(f)) }); toast('Modelo salvo'); renderTemplates(); } catch (err) { $('[data-jur-msg]', f).textContent = err.message; }
    };
    f.scrollIntoView({ block: 'start' });
  }

  // ======================================================== ações
  const reload = () => (jr.cur ? openCase(jr.cur.id) : null);
  const act = async (fn, msg, after) => { try { const r = await fn(); if (msg) toast(msg); refreshBadge(); if (after) after(r); else reload(); } catch (err) { fail(err); } };

  $('#jurDlg').addEventListener('click', async (ev) => {
    const t = ev.target;
    const g = t.closest('[data-jur-go]'); if (g) return go(g.dataset.jurGo);
    const cs = t.closest('[data-jur-case]'); if (cs && !t.closest('a,button')) return openCase(Number(cs.dataset.jurCase));
    const campo = t.closest('[data-jur-campo]');
    if (campo) { const ta = $('#jurTplF textarea'); const pos = ta.selectionStart ?? ta.value.length; const ins = `{{${campo.dataset.jurCampo}}}`; ta.value = ta.value.slice(0, pos) + ins + ta.value.slice(pos); ta.focus(); return; }
    const st = t.closest('[data-jur-st]');
    if (st) {
      const s = st.dataset.jurSt; const body = { status: s };
      if (s === 'encerrado') {
        const outs = Object.entries(jr.meta.outcomes);
        const pick = await dsEscolher({ titulo: TITULO_DLG, texto: 'Resultado do processo:', opcoes: outs.map(([k, v]) => ({ valor: k, rotulo: v })) }); if (pick == null) return;
        const o = outs.find(([k]) => k === pick); if (!o) return;
        body.outcome = o[0]; body.outcome_note = await dsPrompt({ titulo: TITULO_DLG, texto: 'Observação do resultado (opcional):', rotulo: 'Observação', obrigatorio: false }) || '';
      } else { const r = await dsPrompt({ titulo: TITULO_DLG, texto: s === 'ativo' ? 'Motivo da reativação:' : 'Motivo:', rotulo: 'Motivo' }); if (!r) return; body.reason = r; }
      return act(() => api(`/api/juridico/processos/${jr.cur.id}/situacao`, { method: 'POST', body }), 'Situação alterada', (r) => { if (r.open_deadlines_warning) dsToast(`Atenção: este processo ainda tem ${r.open_deadlines_warning} prazo(s) em aberto. Cumpra ou cancele.`, 'warn'); renderCase(r); });
    }
    const rm = t.closest('[data-jur-rmparte]');
    if (rm) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Retirar esta parte? Ela continua guardada no histórico. Motivo (opcional):', rotulo: 'Motivo', obrigatorio: false }); if (reason === null) return; return act(() => api(`/api/juridico/partes/${rm.dataset.jurRmparte}/retirar`, { method: 'POST', body: { reason } }), 'Parte retirada'); }
    const cu = t.closest('[data-jur-cumprir]'); if (cu) return act(() => api(`/api/juridico/prazos/${cu.dataset.jurCumprir}/cumprir`, { method: 'POST', body: {} }), 'Prazo cumprido');
    const ro = t.closest('[data-jur-reabrir]'); if (ro) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo de reabrir o prazo:', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/juridico/prazos/${ro.dataset.jurReabrir}/reabrir`, { method: 'POST', body: { reason } }), 'Prazo reaberto'); }
    const cp = t.closest('[data-jur-cancprazo]'); if (cp) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Cancelar este prazo? Motivo:', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/juridico/prazos/${cp.dataset.jurCancprazo}/cancelar`, { method: 'POST', body: { reason } }), 'Prazo cancelado'); }
    const au = t.closest('[data-jur-aud]');
    if (au) {
      const s = au.dataset.st; const body = { status: s };
      if (s === 'redesignada') { const d = await dsPrompt({ titulo: TITULO_DLG, texto: 'Nova data (DD/MM/AAAA):', rotulo: 'Data', tipo: 'text', placeholder: 'DD/MM/AAAA' }); if (!d) return; body.date = d; const h = await dsPrompt({ titulo: TITULO_DLG, texto: 'Nova hora (HH:MM, opcional):', rotulo: 'Hora', tipo: 'text', placeholder: 'HH:MM', obrigatorio: false }); if (h) body.time = h; }
      const note = await dsPrompt({ titulo: TITULO_DLG, texto: s === 'realizada' ? 'Resultado / resumo da audiência:' : s === 'cancelada' ? 'Motivo do cancelamento:' : 'Observação (opcional):', rotulo: 'Motivo', obrigatorio: false });
      if (note === null) return; if (note) body.result_note = note;
      return act(() => api(`/api/juridico/audiencias/${au.dataset.jurAud}`, { method: 'PUT', body }), 'Audiência atualizada');
    }
    const ri = t.closest('[data-jur-riscar]'); if (ri) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Riscar este andamento (lançado por engano)? Ele continua visível, riscado. Motivo:', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/juridico/andamentos/${ri.dataset.jurRiscar}/riscar`, { method: 'POST', body: { reason } }), 'Andamento riscado'); }
    const cc = t.closest('[data-jur-canccusto]'); if (cc) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Cancelar este custo? Ele fica guardado. Se foi lançado no Financeiro, trate o lançamento lá. Motivo:', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/juridico/custos/${cc.dataset.jurCanccusto}/cancelar`, { method: 'POST', body: { reason } }), 'Custo cancelado'); }
    const ad = t.closest('[data-jur-arqdoc]'); if (ad) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Arquivar este documento? Ele continua guardado. Motivo (opcional):', rotulo: 'Motivo', obrigatorio: false }); if (reason === null) return; return act(() => api(`/api/juridico/documentos/${ad.dataset.jurArqdoc}/arquivar`, { method: 'POST', body: { reason } }), 'Documento arquivado'); }
    const af = t.closest('[data-jur-arqferiado]'); if (af) { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Arquivar este feriado/suspensão? Ele deixa de valer nos próximos cálculos (fica guardado). Motivo:', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/juridico/feriados/${af.dataset.jurArqferiado}/arquivar`, { method: 'POST', body: { reason } }), 'Arquivado', renderHolidays); }
    const ag = t.closest('[data-jur-arqgen]'); if (ag) { if (!await sure('Arquivar este documento gerado? Ele continua guardado.')) return; return act(() => api(`/api/juridico/gerados/${ag.dataset.jurArqgen}/arquivar`, { method: 'POST', body: {} }), 'Arquivado'); }
    const et = t.closest('[data-jur-edtpl]'); if (et) return tplForm(jr.tpls.find((x) => x.id === Number(et.dataset.jurEdtpl)));
    const at = t.closest('[data-jur-arqtpl]'); if (at) { if (!await sure('Arquivar este modelo? Os documentos já gerados continuam guardados.')) return; return act(() => api(`/api/juridico/modelos/${at.dataset.jurArqtpl}/arquivar`, { method: 'POST', body: {} }), 'Modelo arquivado', renderTemplates); }
    const b = t.closest('[data-jur]'); if (!b) return;
    const a = b.dataset.jur; const c = jr.cur;
    if (a === 'lista') return renderList();
    if (a === 'novo') return form({});
    if (a === 'editar') return form(c);
    if (a === 'voltar-detalhe') return renderCase(c);
    if (a === 'novo-modelo') return tplForm({});
    if (a === 'exemplo') { const ta = $('#jurTplF textarea'); if (!ta.value.trim() || await sure('Trocar o texto pelo exemplo?')) { ta.value = EXEMPLO; const n = $('#jurTplF [name=name]'); if (!n.value) n.value = 'Notificação extrajudicial (exemplo)'; } return; }
    if (a === 'previa' || a === 'gerar') {
      const tid = $('#jurGenTpl').value; if (!tid) return dsToast('Escolha um modelo (cadastre na aba 📝 Modelos)', 'warn');
      if (a === 'previa') return api(`/api/juridico/processos/${c.id}/previa`, { method: 'POST', body: { template_id: tid } }).then((r) => { const p = $('#jurPrev'); p.innerHTML = r.html; p.classList.remove('hidden'); }).catch(fail);
      const w = window.open('about:blank', '_blank');
      return act(() => api(`/api/juridico/processos/${c.id}/gerar`, { method: 'POST', body: { template_id: tid } }), 'Documento gerado', (r) => { if (w) w.location = `/api/juridico/gerados/${r.id}`; reload(); });
    }
  });

  // sugestão de vencimento: intimação + dias úteis (+ em dobro) → preenche o vencimento (continua editável)
  let calcSeq = 0;
  $('#jurDlg').addEventListener('change', async (ev) => {
    const inp = ev.target.closest('[data-jur-calc]'); if (!inp) return;
    const f = inp.form; const out = f.parentElement.querySelector('[data-jur-calcout]');
    const dias = f.business_days.value; const ini = f.intimation_date.value;
    if (!ini || !dias) { if (out) out.innerHTML = ''; return; }
    const seq = ++calcSeq;
    try {
      const q = new URLSearchParams({ intimacao: ini, dias, dobro: f.doubled.checked ? '1' : '', case_id: jr.cur?.id || '' });
      const r = await api(`/api/juridico/prazos/calcular?${q}`);
      if (seq !== calcSeq) return;
      f.due_date.value = r.due_date;
      if (out) out.innerHTML = `📅 Sugestão: <b>${brDate(r.due_date)}</b> — ${r.days} dias úteis${r.doubled ? ` (${r.base_days} em dobro)` : ''}, contando a partir de ${brDate(r.first_day)}.
        ${r.skipped.length ? `<details><summary>${r.skipped.length} dia(s) não contado(s)</summary>${r.skipped.map((x) => `${brDate(x.date)}: ${esc(x.reason)}`).join('<br>')}</details>` : ''}
        <b class="error">⚠️ Conferir no tribunal</b> <span class="muted">${esc(r.warning)}</span>`;
    } catch (err) { if (out) out.innerHTML = `<span class="error">${esc(err.message)}</span>`; }
  });

  $('#jurDlg').addEventListener('submit', async (ev) => {
    const f = ev.target.closest('[data-jur-form]'); if (!f) return;
    ev.preventDefault();
    const k = f.dataset.jurForm; const c = jr.cur;
    const body = Object.fromEntries(new FormData(f));
    // 147: formulários no padrão .ds-form — confere antes e liga o erro do servidor ao campo
    const actForm = async (fn, msg) => {
      if (!dsFormValidar(f)) return;
      try { await fn(); if (msg) toast(msg); refreshBadge(); reload(); } catch (err) { dsFormErroServidor(f, err, $('[data-jur-msg]', f)); }
    };
    if (k === 'parte') {
      delete body.link;
      if (!f.elements.link.value && !String(body.name || '').trim()) { dsFormErroServidor(f, new Error('Informe o nome da parte (ou escolha o cliente/colaborador)'), $('[data-jur-msg]', f)); return; }
      return actForm(() => api(`/api/juridico/processos/${c.id}/partes`, { method: 'POST', body }), 'Parte incluída');
    }
    if (k === 'feriado') return act(() => api('/api/juridico/feriados', { method: 'POST', body }), 'Feriado/suspensão cadastrado', renderAgenda);
    if (k === 'prazo') { body.criar_tarefa = f.criar_tarefa.checked ? '1' : ''; body.doubled = f.doubled.checked ? '1' : ''; return actForm(() => api(`/api/juridico/processos/${c.id}/prazos`, { method: 'POST', body }), body.criar_tarefa ? 'Prazo incluído e tarefa criada' : 'Prazo incluído'); }
    if (k === 'audiencia') return actForm(() => api(`/api/juridico/processos/${c.id}/audiencias`, { method: 'POST', body }), 'Audiência incluída');
    if (k === 'andamento') return act(() => api(`/api/juridico/processos/${c.id}/andamentos`, { method: 'POST', body }), 'Andamento incluído');
    if (k === 'documento') return actForm(() => api(`/api/juridico/processos/${c.id}/documentos`, { method: 'POST', body: new FormData(f) }), 'Documento incluído');
    if (k === 'custo') {
      if (jr.meta.decision_kinds.includes(body.kind)) {
        if (!await sure(`${jr.meta.cost_kinds[body.kind]}: confirma que esta decisão foi tomada por uma pessoa autorizada? O sistema só registra.`)) return;
        body.confirmo = '1';
      }
      return act(() => api(`/api/juridico/processos/${c.id}/custos`, { method: 'POST', body }), body.lancar_financeiro ? 'Registrado e lançado no Financeiro (em aberto)' : 'Registrado');
    }
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      if (!jr.meta) jr.meta = await api('/api/juridico/meta');
      const s = await api('/api/juridico/resumo');
      $('#btnJur').classList.remove('hidden');
      setCounts(s);
    } catch (err) { $('#btnJur').classList.toggle('hidden', !(err?.data?.code === 'SO_GESTOR' && err.data.tem_permissao)); } // sem permissão: esconde o botão. 225 (P-224b): quem TEM a permissão e é barrado por ser restrito a unidades vê o botão e, ao abrir, o motivo
  }
  $('#btnJur').onclick = () => open();
  $('#jurTabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-jurpane]'); if (b) go(b.dataset.jurpane); });
  setTimeout(refreshBadge, 4900);
  setInterval(refreshBadge, 600000);
  window.openJuridico = open;
})();
