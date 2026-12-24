// 🏅 Qualidade e treinamento (Missão M21): minhas trilhas (cada pessoa vê e conclui as próprias, com "li e entendi"
// e questionário opcional), materiais (texto, link, PDF ou vídeo curto, com versão e data de revisão), trilhas por
// setor/cargo com prazo, registros de capacitação (conclusões e treinamentos externos/presenciais com certificado e
// validade), POPs versionados com aceite obrigatório de cada versão nova, não conformidades (com tarefa e verificação
// de eficácia), indicadores, aviso ativo (ajustes em Indicadores, "Meus avisos" em Minhas trilhas) e certificado dos
// treinamentos internos (página imprimível + verificação do código em Registros). Nada vem pré-cadastrado.
// Todo usuário logado vê o botão; as abas da equipe exigem "Qualidade: ver"; cadastrar exige "Qualidade: gerenciar".
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/QUALIDADE.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const TITULO_DLG = '🏅 Qualidade'; // título dos diálogos deste módulo (dsPrompt/dsConfirm direto, 148)
  const sure = (texto, perigo = false) => dsConfirm({ titulo: TITULO_DLG, texto: String(texto), perigo });
  const qx = { meta: null, open: null, matFilter: { q: '', status: 'ativo' }, extFilter: { validity: '', q: '' }, regFilter: { user_id: '', material_id: '' }, ncFilter: { status: 'abertas', origin: '', severity: '' } };
  const el = (id) => $(`#${id}`);
  const fail = (err) => dsToast(err.message, 'danger');
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const listOpt = (list, cur, empty, label = (x) => x.name) => `<option value="">${esc(empty)}</option>${list.map((x) => `<option value="${x.id}"${Number(cur) === x.id ? ' selected' : ''}>${esc(label(x))}</option>`).join('')}`;
  const deps = (cur, empty = 'Todos os setores') => listOpt(qx.meta.departments, cur, empty);
  const users = (cur, empty = '— ninguém —') => listOpt(qx.meta.users, cur, empty);
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const paras = (s) => esc(s || '').replace(/\n/g, '<br>');
  const COLORS = { ok: ['#2e7d32', '#e8f5e9'], warn: ['#b8860b', '#fff8e1'], bad: ['#b42318', '#fdecea'], info: ['#3b5bdb', '#edf2ff'], off: ['#6b7280', '#f3f4f6'] };
  const tag = (kind, label) => `<span class="ds-badge ${({ ok: 'ok', warn: 'warn', bad: 'danger', info: 'info' })[kind] || 'muted'}">${esc(label)}</span>`; // 136: cores do padrão
  const TRACK_KIND = { concluida: 'ok', atrasada: 'bad', em_andamento: 'info', nao_iniciada: 'warn', sem_materiais: 'off' };
  const VALIDITY = { valido: ['ok', 'Válido'], vencendo: ['warn', 'Vencendo'], vencido: ['bad', 'Vencido'], sem_validade: ['off', 'Sem validade'] };
  const SEV_KIND = { baixa: 'off', media: 'warn', alta: 'bad', critica: 'bad' };
  const bar = (pct) => `<span style="display:inline-block;width:110px;height:8px;background:#eee;border-radius:4px;vertical-align:middle"><span style="display:block;width:${Math.max(0, Math.min(100, pct))}%;height:8px;background:#2e7d32;border-radius:4px"></span></span> <small>${pct}%</small>`;
  const act = async (fn, msg, after) => { try { const r = await fn(); if (msg) toast(msg); refreshBadge(); if (after) await after(r); return r; } catch (err) { fail(err); return null; } };
  const form = (f) => Object.fromEntries(new FormData(f).entries());
  // Certificado (página imprimível; o navegador salva em PDF). Só a própria pessoa ou quem gerencia emite.
  const certLink = (kind, id, userId) => `<a class="btn small" href="/api/qualidade/certificados/${kind}/${id}${userId ? `?user_id=${userId}` : ''}" target="_blank" rel="noopener" title="Certificado (imprimir ou salvar em PDF)">🎓 Certificado</a>`;
  const hoursTxt = (h) => (h != null ? `${String(h).replace('.', ',')} h` : '');

  function pane(id) {
    $$('#qualTabs button').forEach((b) => b.classList.toggle('active', b.dataset.qualpane === id));
    $$('#qualDlg .qual-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
    $('#qualDlg').scrollTop = 0;
  }
  async function open(tab) {
    try { qx.meta = await api('/api/qualidade/meta'); } catch (err) { return dsToast(err.message, 'danger'); }
    $$('#qualTabs [data-team]').forEach((b) => b.classList.toggle('hidden', !qx.meta.can_view));
    if (!$('#qualDlg').open) $('#qualDlg').showModal();
    go(tab || 'qualMine');
  }
  function go(tab) { qx.open = null; pane(tab); ({ qualMine: renderMine, qualMat: renderMaterials, qualTrl: renderTracks, qualReg: renderRecords, qualPop: renderPops, qualNc: renderNcs, qualInd: renderIndicators })[tab]?.(); }

  // ======================================================== VISUALIZAR E CONCLUIR UM MATERIAL
  async function showMaterial(id, trackId, box) {
    let m;
    try { m = await api(`/api/qualidade/materiais/${id}`); } catch (err) { return fail(err); }
    const file = m.has_file ? (m.is_video
      ? `<video controls preload="metadata" style="max-width:100%;max-height:420px" src="/api/qualidade/materiais/${m.id}/arquivo?view=1"></video>`
      : `<p><a class="btn small" href="/api/qualidade/materiais/${m.id}/arquivo?view=1" target="_blank" rel="noopener">📄 Abrir ${esc(m.file_name || 'PDF')}</a></p>`) : '';
    const quiz = m.quiz ? `<h4 style="margin:10px 0 4px">📝 Questionário <small class="muted">(nota mínima ${m.min_score}%)</small></h4>${m.quiz.map((x, i) => `<fieldset style="border:1px solid var(--line,#ddd);border-radius:8px;margin:6px 0;padding:6px 10px"><legend><b>${i + 1}.</b> ${esc(x.q)}</legend>
      ${x.options.map((o, j) => `<label style="display:block"><input type="radio" name="q${i}" value="${j}" /> ${esc(o)}</label>`).join('')}</fieldset>`).join('')}` : '';
    box.innerHTML = `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0">
      <div class="row" style="justify-content:space-between"><b>${esc(m.title)}</b><button type="button" class="link" data-qa="fechar">✕ fechar</button></div>
      <p class="muted small-note">${esc(m.kind_label)} · versão ${m.version} · revisado em ${brDate(m.revised_at)}${m.department_name ? ` · ${esc(m.department_name)}` : ''}${m.role_title ? ` · cargo ${esc(m.role_title)}` : ''}
        ${m.done_current ? ` · ${tag('ok', '✅ você já concluiu esta versão')}` : m.my_completion?.passed ? ` · ${tag('warn', `concluído na versão ${m.my_completion.material_version}: reveja a versão nova`)}` : ''}</p>
      ${m.body ? `<div style="white-space:normal;line-height:1.5">${paras(m.body)}</div>` : ''}
      ${m.url ? `<p><a class="btn small" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">🔗 Abrir o link</a> <small class="muted">${esc(m.url)}</small></p>` : ''}
      ${file}
      <form id="qualDoneF" data-id="${m.id}" data-track="${trackId || ''}" data-n="${m.quiz ? m.quiz.length : 0}">
        ${quiz}
        <label style="display:block;margin:10px 0"><input type="checkbox" name="ack" /> <b>Li e entendi</b> este material (versão ${m.version})</label>
        <button class="btn primary">✅ Concluir</button> <span id="qualDoneMsg"></span>
      </form></div>`;
    box.scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== MINHAS TRILHAS
  async function renderMine() {
    el('qualMine').innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/qualidade/minhas'); } catch (err) { el('qualMine').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const p = r.profile;
    const tracks = r.tracks.length ? r.tracks.map((t) => `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:10px;margin:8px 0">
        <div class="row wrap" style="justify-content:space-between;gap:6px"><span><b>${esc(t.name)}</b> ${t.mandatory ? tag('info', 'Obrigatória') : tag('off', 'Opcional')} ${tag(TRACK_KIND[t.progress.status], t.progress.status_label)}</span>
          <span>${bar(t.progress.pct)} <small class="muted">${t.progress.done} de ${t.progress.total}${t.progress.due ? ` · prazo ${brDate(t.progress.due)}` : ''}${t.hours != null ? ` · ${hoursTxt(t.hours)}` : ''}</small>${t.progress.status === 'concluida' ? ` ${certLink('trilha', t.id)}` : ''}</span></div>
        ${t.description ? `<p class="muted small-note">${paras(t.description)}</p>` : ''}
        <ol style="margin:6px 0 0 18px;padding:0">${t.progress.materials.map((m) => `<li style="margin:3px 0">${m.done ? '✅' : m.outdated ? '🔄' : '⬜'} ${esc(m.title)} <small class="muted">v${m.version}${m.questions ? ' · questionário' : ''}${m.outdated ? ' · versão nova para rever' : ''}</small> <button type="button" class="btn small" data-qa="abrir-mat" data-id="${m.id}" data-track="${t.id}">${m.done ? 'Rever' : 'Abrir'}</button></li>`).join('')}</ol>
      </div>`).join('') : '<p class="muted">Nenhuma trilha para você ainda. Quando a equipe cadastrar trilhas para o seu setor ou cargo, elas aparecem aqui.</p>';
    const pops = r.pops_pending.length ? `<h4 class="pane-title">📘 POPs para ler e aceitar <span class="com-pend">${r.pops_pending.length}</span></h4>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>POP</th><th>Versão</th><th>Vigência</th><th></th></tr>${r.pops_pending.map((x) => `<tr><td><b>${esc(x.code)}</b> ${esc(x.title)}</td><td>v${x.current_version}</td><td>${brDate(x.version?.effective_at)}</td><td><button type="button" class="btn small primary" data-qa="abrir-pop" data-id="${x.id}">Ler e aceitar</button></td></tr>`).join('')}</table></div>` : '';
    const ext = r.external.length ? `<h4 class="pane-title">🎓 Meus treinamentos externos e presenciais</h4>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Treinamento</th><th>Realizado</th><th>Validade</th><th></th></tr>${r.external.map((x) => `<tr><td>${esc(x.title)}${x.provider ? `<br><small class="muted">${esc(x.provider)}</small>` : ''}</td><td>${brDate(x.done_at)}</td><td>${x.expires_at ? brDate(x.expires_at) : '—'} ${tag(...VALIDITY[x.validity])}</td><td>${x.has_file ? `<a class="btn small" href="/api/qualidade/externos/${x.id}/certificado?view=1" target="_blank" rel="noopener">📎 Certificado</a>` : ''}</td></tr>`).join('')}</table></div>` : '';
    const certSeen = new Set();
    const hist = r.history.length ? `<h4 class="pane-title">🕘 Meu histórico</h4><div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Quando</th><th>Material</th><th>Versão</th><th>Resultado</th><th></th></tr>${r.history.slice(0, 30).map((h) => {
      const cert = h.passed && !certSeen.has(h.material_id) ? (certSeen.add(h.material_id), certLink('material', h.material_id)) : '';
      return `<tr><td><small>${dt(h.completed_at)}</small></td><td>${esc(h.title)}</td><td>v${h.material_version}</td><td>${h.passed ? tag('ok', h.score != null ? `Concluído · nota ${h.score}%` : 'Concluído') : tag('bad', `Reprovado · nota ${h.score}%`)}</td><td>${cert}</td></tr>`;
    }).join('')}</table></div>` : '';
    let notices = [];
    try { notices = (await api('/api/qualidade/avisos/meus')).list; } catch { /* sem avisos */ }
    const avisos = notices.length ? `<details><summary>🔔 Meus avisos (${notices.length})</summary><ul style="margin:6px 0 0 18px;padding:0">${notices.slice(0, 15).map((n) => `<li><small class="muted">${dt(n.created_at)}</small> — ${esc(n.body)}</li>`).join('')}</ul></details>` : '';
    el('qualMine').innerHTML = `<p class="muted small-note">${p.linked ? `Seu cadastro no RH: ${esc(p.department_names.join(', ') || 'sem setor')}${p.role_title ? ` · cargo ${esc(p.role_title)}` : ''}${p.admission_date ? ` · admissão ${brDate(p.admission_date)} (os prazos contam dela)` : ''}.` : `Setores: ${esc(p.department_names.join(', ') || 'nenhum')}. Seu usuário não está ligado a um colaborador do RH: os prazos contam da criação de cada trilha.`}
      ${r.late ? ` ${tag('bad', `${r.late} trilha(s) obrigatória(s) atrasada(s)`)}` : ''}</p>
      ${avisos}<div id="qualMineView"></div>${pops}
      <h4 class="pane-title">🧭 Minhas trilhas</h4>${tracks}${ext}${hist}`;
  }

  // ======================================================== MATERIAIS
  const quizToText = (quiz) => (quiz || []).map((x) => [x.q, ...x.options.map((o, j) => `${j === x.answer ? '*' : '-'} ${o}`)].join('\n')).join('\n\n');
  function textToQuiz(text) {
    const blocks = String(text || '').split(/\n\s*\n/).map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean)).filter((b) => b.length);
    return blocks.map((b, i) => {
      const q = b[0].replace(/^\d+[.)]\s*/, '');
      const opts = b.slice(1);
      if (opts.some((o) => !/^[-*]/.test(o))) throw new Error(`Pergunta ${i + 1}: comece cada alternativa com "-" (ou "*" para a correta)`);
      const answer = opts.findIndex((o) => o.startsWith('*'));
      if (answer < 0) throw new Error(`Pergunta ${i + 1}: marque a correta com "*"`);
      return { q, options: opts.map((o) => o.replace(/^[-*]\s*/, '')), answer };
    });
  }
  async function renderMaterials() {
    const f = qx.matFilter; const man = qx.meta.can_manage;
    el('qualMat').innerHTML = `<div class="rep-filters ds-toolbar">
        <label>Buscar <input id="qualMfQ" value="${esc(f.q)}" placeholder="título, cargo…" /></label>
        ${man ? `<label>Mostrar <select id="qualMfS">${opt({ ativo: 'Ativos', arquivado: 'Arquivados' }, f.status)}</select></label><button type="button" class="btn small primary" data-qa="novo-mat">➕ Novo material</button>` : ''}
      </div><div id="qualMatForm"></div><div id="qualMatView"></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="qualMatT"><tr><td class="muted">Carregando…</td></tr></table></div>
      <p class="muted small-note">Mudar o conteúdo (texto, link, arquivo ou questionário) gera uma versão nova com data de revisão: quem já tinha concluído precisa rever. Material não se apaga: arquive.</p>`;
    $('#qualMfQ').onchange = () => { f.q = $('#qualMfQ').value.trim(); loadMaterials(); };
    if ($('#qualMfS')) $('#qualMfS').onchange = () => { f.status = $('#qualMfS').value; loadMaterials(); };
    loadMaterials();
  }
  async function loadMaterials() {
    try {
      const { list } = await api(`/api/qualidade/materiais?${qs(qx.matFilter)}`);
      qx.materials = list;
      const man = qx.meta.can_manage;
      $('#qualMatT').innerHTML = list.length ? `<tr><th>Material</th><th>Tipo</th><th>Setor / cargo</th><th>Versão</th><th>Revisão</th><th></th></tr>${list.map((m) => `<tr>
        <td><b>${esc(m.title)}</b>${m.questions ? ` <small class="muted">· questionário (${m.questions}, mín. ${m.min_score}%)</small>` : ''}${m.hours != null ? ` <small class="muted">· ${hoursTxt(m.hours)}</small>` : ''}</td><td><small>${esc(m.kind_label)}</small></td>
        <td><small>${esc(m.department_name || 'Todos')}${m.role_title ? ` · ${esc(m.role_title)}` : ''}</small></td><td>v${m.version}</td><td><small>${brDate(m.revised_at)}</small></td>
        <td class="row wrap" style="gap:4px">${m.status === 'ativo' ? `<button type="button" class="btn small" data-qa="abrir-mat" data-id="${m.id}">Abrir</button>` : ''}${man ? (m.status === 'ativo' ? `<button type="button" class="btn small" data-qa="editar-mat" data-id="${m.id}">✏️ Editar</button><button type="button" class="btn small" data-qa="arquivar-mat" data-id="${m.id}">🗄️ Arquivar</button>` : `<button type="button" class="btn small" data-qa="reativar-mat" data-id="${m.id}">Reativar</button>`) : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum material cadastrado. A equipe cadastra os materiais (nada vem pronto).</td></tr>';
    } catch (err) { $('#qualMatT').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function materialForm(id) {
    let m = null;
    if (id) { try { m = await api(`/api/qualidade/materiais/${id}`); } catch (err) { return fail(err); } }
    const roles = `<datalist id="qualRoles">${qx.meta.role_titles.map((r) => `<option value="${esc(r)}">`).join('')}</datalist>`;
    $('#qualMatForm').innerHTML = `<form class="pt-new" id="qualMatF" data-id="${m?.id || ''}" novalidate><h3 style="margin:4px 0">${m ? `✏️ ${esc(m.title)} <small class="muted">(versão ${m.version})</small>` : '➕ Novo material'}</h3>
      <div class="rep-filters ds-toolbar">
        <label style="flex:1 1 300px">Título * <input name="title" maxlength="200" value="${esc(m?.title || '')}" style="width:100%" /></label>
        ${m ? `<label>Tipo <input value="${esc(m.kind_label)}" disabled /></label>` : `<label>Tipo * <select name="kind" id="qualMatKind">${opt(qx.meta.kinds, 'texto')}</select></label>`}
        <label>Setor <select name="department_id">${deps(m?.department_id)}</select></label>
        <label>Cargo <input name="role_title" list="qualRoles" maxlength="120" value="${esc(m?.role_title || '')}" placeholder="todos" />${roles}</label>
        <label>Data de revisão <input type="date" name="revised_at" value="${esc(m?.revised_at || qx.meta.today)}" /></label>
        <label>Carga horária (h) <input name="hours" inputmode="decimal" value="${m?.hours != null ? String(m.hours).replace('.', ',') : ''}" placeholder="opcional" style="width:90px" title="Vai no certificado. Vazio = não informada" /></label>
      </div>
      <label>Conteúdo (texto) ou descrição <textarea name="body" rows="5" style="width:100%">${esc(m?.body || '')}</textarea></label>
      <div class="rep-filters ds-toolbar">
        <label style="flex:1 1 300px">Link (para o tipo link) <input name="url" value="${esc(m?.url || '')}" placeholder="https://" style="width:100%" /></label>
        <label>Arquivo (PDF ou vídeo MP4/WebM até ${qx.meta.max_video_mb} MB) <input type="file" name="file" accept="application/pdf,video/mp4,video/webm" /></label>
        ${m?.has_file ? `<small class="muted">Atual: ${esc(m.file_name)}</small>` : ''}
      </div>
      <details ${m?.quiz ? 'open' : ''}><summary>📝 Questionário (opcional)</summary>
        <p class="muted small-note">Uma pergunta por bloco, separados por uma linha em branco. Primeira linha = pergunta; cada alternativa começa com "-", e a correta com "*".</p>
        <textarea id="qualQuizTxt" rows="6" style="width:100%" placeholder="Pergunta?&#10;- alternativa&#10;* alternativa correta">${esc(quizToText(m?.quiz))}</textarea>
        <label>Nota mínima (%) <input type="number" name="min_score" min="1" max="100" value="${m?.min_score ?? ''}" style="width:90px" /></label>
      </details>
      ${m ? '<label>O que mudou (vai para o histórico da versão) <input name="change_note" maxlength="500" style="width:100%" /></label>' : ''}
      <p><button class="btn primary">💾 Salvar</button> <button type="button" class="btn" data-qa="fechar-form">Cancelar</button></p>
      ${m?.versions?.length ? `<p class="muted small-note">Versões: ${m.versions.map((v) => `v${v.version} (${brDate(v.revised_at)}${v.change_note ? `: ${esc(v.change_note)}` : ''})`).join(' · ')}</p>` : ''}
    </form>`;
    $('#qualMatForm').scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== TRILHAS
  async function renderTracks() {
    const man = qx.meta.can_manage;
    el('qualTrl').innerHTML = `${man ? '<p><button type="button" class="btn small primary" data-qa="nova-trl">➕ Nova trilha</button></p>' : ''}<div id="qualTrlForm"></div>
      <div id="qualTrlList"><p class="muted">Carregando…</p></div>
      <p class="muted small-note">O prazo conta da admissão no RH (quando o usuário está ligado a um colaborador) ou da criação da trilha, o que for mais recente. O cargo só é reconhecido para quem tem vínculo com o RH. Materiais arquivados deixam de contar.</p>`;
    try {
      const { list } = await api('/api/qualidade/trilhas');
      qx.tracks = list;
      el('qualTrlList').innerHTML = list.length ? list.map((t) => `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:10px;margin:8px 0">
        <div class="row wrap" style="justify-content:space-between;gap:6px"><span><b>${esc(t.name)}</b> ${t.mandatory ? tag('info', 'Obrigatória') : tag('off', 'Opcional')} <small class="muted">${esc(t.department_name || 'Todos os setores')}${t.role_title ? ` · cargo ${esc(t.role_title)}` : ''}${t.deadline_days ? ` · prazo ${t.deadline_days} dia(s)` : ' · sem prazo'}</small></span>
          <span><small>${t.people_done} de ${t.people_total} concluíram${t.people_late ? ` · ${tag('bad', `${t.people_late} atrasado(s)`)}` : ''}</small> ${man ? `<button type="button" class="btn small" data-qa="editar-trl" data-id="${t.id}">✏️</button> <button type="button" class="btn small" data-qa="arquivar-trl" data-id="${t.id}">🗄️</button>` : ''}</span></div>
        <small class="muted">${t.materials.length ? t.materials.map((m, i) => `${i + 1}. ${esc(m.title)}${m.status !== 'ativo' ? ' (arquivado)' : ''}`).join(' → ') : 'Nenhum material'}</small>
        ${t.people.length ? `<details><summary>Pessoas (${t.people.length})</summary><div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Pessoa</th><th>Progresso</th><th>Prazo</th><th>Situação</th></tr>${t.people.map((p) => `<tr><td>${esc(p.name)}</td><td>${bar(p.pct)}</td><td>${p.due ? brDate(p.due) : '—'}</td><td>${tag(TRACK_KIND[p.status], p.status_label)}${p.status === 'concluida' && man ? ` ${certLink('trilha', t.id, p.user_id)}` : ''}</td></tr>`).join('')}</table></div></details>` : ''}
      </div>`).join('') : '<p class="muted">Nenhuma trilha cadastrada.</p>';
    } catch (err) { el('qualTrlList').innerHTML = `<p>${esc(err.message)}</p>`; }
  }
  async function trackForm(id) {
    const t = id ? qx.tracks.find((x) => x.id === Number(id)) : null;
    let mats = [];
    try { mats = (await api('/api/qualidade/materiais')).list; } catch (err) { return fail(err); }
    const order = new Map((t?.items || []).map((m, i) => [m, i + 1]));
    $('#qualTrlForm').innerHTML = `<form class="pt-new" id="qualTrlF" data-id="${t?.id || ''}" novalidate><h3 style="margin:4px 0">${t ? `✏️ ${esc(t.name)}` : '➕ Nova trilha'}</h3>
      <div class="rep-filters ds-toolbar">
        <label style="flex:1 1 260px">Nome * <input name="name" maxlength="200" value="${esc(t?.name || '')}" style="width:100%" /></label>
        <label>Setor <select name="department_id">${deps(t?.department_id)}</select></label>
        <label>Cargo <input name="role_title" list="qualRoles2" maxlength="120" value="${esc(t?.role_title || '')}" placeholder="todos" /><datalist id="qualRoles2">${qx.meta.role_titles.map((r) => `<option value="${esc(r)}">`).join('')}</datalist></label>
        <label><input type="checkbox" name="mandatory" ${!t || t.mandatory ? 'checked' : ''} /> Obrigatória</label>
        <label>Prazo (dias) <input type="number" name="deadline_days" min="1" max="730" value="${t?.deadline_days ?? ''}" style="width:90px" /></label>
        <label>Carga horária (h) <input name="hours" inputmode="decimal" value="${t?.hours != null ? String(t.hours).replace('.', ',') : ''}" placeholder="opcional" style="width:90px" title="Vai no certificado da trilha. Vazio = não informada" /></label>
      </div>
      <label>Descrição <textarea name="description" rows="2" style="width:100%">${esc(t?.description || '')}</textarea></label>
      <p class="muted small-note">Marque os materiais e informe a ordem (1, 2, 3…).</p>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th></th><th>Ordem</th><th>Material</th></tr>${mats.map((m) => `<tr><td><input type="checkbox" class="qual-it" value="${m.id}" ${order.has(m.id) ? 'checked' : ''} /></td><td><input type="number" class="qual-ord" data-id="${m.id}" min="1" value="${order.get(m.id) || ''}" style="width:60px" /></td><td>${esc(m.title)} <small class="muted">v${m.version}</small></td></tr>`).join('') || '<tr><td class="muted">Cadastre materiais primeiro.</td></tr>'}</table></div>
      <p><button class="btn primary">💾 Salvar</button> <button type="button" class="btn" data-qa="fechar-form">Cancelar</button></p></form>`;
  }

  // ======================================================== REGISTROS
  async function renderRecords() {
    const man = qx.meta.can_manage; const f = qx.extFilter; const g = qx.regFilter;
    let mats = [];
    try { mats = (await api('/api/qualidade/materiais')).list; } catch { /* lista vazia */ }
    el('qualReg').innerHTML = `<h4 class="pane-title">🎓 Treinamentos externos e presenciais</h4>
      <div class="rep-filters ds-toolbar">
        <label>Validade <select id="qualEfV">${opt({ vencendo: 'Vencendo em 30 dias', vencido: 'Vencidos', valido: 'Válidos', sem_validade: 'Sem validade' }, f.validity, 'Todas')}</select></label>
        <label>Buscar <input id="qualEfQ" value="${esc(f.q)}" placeholder="pessoa, curso…" /></label>
        ${man ? '<button type="button" class="btn small primary" data-qa="novo-ext">➕ Registrar treinamento</button>' : ''}
      </div><div id="qualExtForm"></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="qualExtT"><tr><td class="muted">Carregando…</td></tr></table></div>
      <h4 class="pane-title" style="margin-top:16px">✅ Conclusões no sistema</h4>
      <div class="rep-filters ds-toolbar">
        <label>Pessoa <select id="qualRfU">${users(g.user_id, 'Todas')}</select></label>
        <label>Material <select id="qualRfM">${listOpt(mats, g.material_id, 'Todos', (m) => m.title)}</select></label>
      </div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="qualRegT"><tr><td class="muted">Carregando…</td></tr></table></div>
      <h4 class="pane-title" style="margin-top:16px">🎓 Verificar certificado</h4>
      <form id="qualVerF" class="rep-filters ds-toolbar" novalidate><label>Código de verificação <input name="code" maxlength="24" placeholder="1A2B-3C4D-5E6F-7A8B" style="font-family:monospace" /></label><button class="btn small">Verificar</button></form>
      <div id="qualVerOut"></div>
      <p class="muted small-note">Cada pessoa conclui por si mesma ("li e entendi" e, se houver, o questionário). Tentativas reprovadas também ficam registradas. Nada é apagado.</p>`;
    $('#qualEfV').onchange = () => { f.validity = $('#qualEfV').value; loadExternal(); };
    $('#qualEfQ').onchange = () => { f.q = $('#qualEfQ').value.trim(); loadExternal(); };
    $('#qualRfU').onchange = () => { g.user_id = $('#qualRfU').value; loadCompletions(); };
    $('#qualRfM').onchange = () => { g.material_id = $('#qualRfM').value; loadCompletions(); };
    loadExternal(); loadCompletions();
  }
  async function loadExternal() {
    try {
      const resp219 = await api(`/api/qualidade/externos?${qs(qx.extFilter)}`); const { list } = resp219;
      window.avisoTeto?.('#qualExtT', resp219, 'treinamentos externos', 'Aparecem os realizados mais recentemente. Para achar os demais, use os filtros e a procura acima — a procura olha todos.'); // 219 (P-215a)
      qx.external = list;
      const man = qx.meta.can_manage;
      $('#qualExtT').innerHTML = list.length ? `<tr><th>Pessoa</th><th>Treinamento</th><th>Realizado</th><th>Carga</th><th>Validade</th><th></th></tr>${list.map((x) => `<tr>
        <td>${esc(x.person_name)}</td><td>${esc(x.title)}${x.provider ? `<br><small class="muted">${esc(x.provider)} · ${esc(x.modality_label)}</small>` : `<br><small class="muted">${esc(x.modality_label)}</small>`}</td>
        <td>${brDate(x.done_at)}</td><td>${x.hours != null ? `${String(x.hours).replace('.', ',')} h` : '—'}</td><td>${x.expires_at ? brDate(x.expires_at) : '—'} ${tag(...VALIDITY[x.validity])}</td>
        <td class="row wrap" style="gap:4px">${x.has_file ? `<a class="btn small" href="/api/qualidade/externos/${x.id}/certificado?view=1" target="_blank" rel="noopener">📎</a>` : ''}${man ? `<button type="button" class="btn small" data-qa="editar-ext" data-id="${x.id}">✏️</button><button type="button" class="btn small" data-qa="arquivar-ext" data-id="${x.id}">🗄️</button>` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum registro neste filtro.</td></tr>';
    } catch (err) { $('#qualExtT').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function loadCompletions() {
    try {
      const resp219 = await api(`/api/qualidade/registros?${qs(qx.regFilter)}`); const { list } = resp219;
      // 219 (P-215a): a tela mostra as 300 conclusões mais recentes (antes: cortava em 300 sem avisar)
      window.avisoTeto?.('#qualRegT', { cortada: resp219.cortada || list.length > 300, total: resp219.total ?? list.length, list: list.slice(0, 300) }, 'conclusões', 'Aparecem as mais recentes. Para ver as demais, escolha a pessoa, o material ou o período.'); // 219 (P-215a)
      $('#qualRegT').innerHTML = list.length ? `<tr><th>Quando</th><th>Pessoa</th><th>Material</th><th>Versão</th><th>Resultado</th></tr>${list.slice(0, 300).map((c) => `<tr><td><small>${dt(c.completed_at)}</small></td><td>${esc(c.user_name || '?')}</td><td>${esc(c.material_title)}</td><td>v${c.material_version}${c.outdated ? ` <small class="muted">(atual v${c.material_current_version})</small>` : ''}</td>
        <td>${c.passed ? tag('ok', c.score != null ? `Concluído · ${c.score}%` : 'Li e entendi') : tag('bad', `Reprovado · ${c.score}%`)}${c.passed && qx.meta.can_manage ? ` ${certLink('material', c.material_id, c.user_id)}` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhuma conclusão neste filtro.</td></tr>';
    } catch (err) { $('#qualRegT').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  function externalForm(id) {
    const x = id ? qx.external.find((e) => e.id === Number(id)) : null;
    const m = qx.meta;
    $('#qualExtForm').innerHTML = `<form class="pt-new" id="qualExtF" data-id="${x?.id || ''}" novalidate><h3 style="margin:4px 0">${x ? `✏️ ${esc(x.title)}` : '➕ Registrar treinamento externo/presencial'}</h3>
      <div class="rep-filters ds-toolbar">
        ${m.employees.length ? `<label>Colaborador (RH) <select name="employee_id">${listOpt(m.employees, x?.employee_id, '—', (e) => `${e.name}${e.role_title ? ` · ${e.role_title}` : ''}`)}</select></label>` : ''}
        <label>ou usuário do sistema <select name="user_id">${users(x?.user_id, '—')}</select></label>
        <label style="flex:1 1 260px">Treinamento * <input name="title" maxlength="200" value="${esc(x?.title || '')}" style="width:100%" placeholder="nome do curso, como está no certificado" /></label>
        <label>Instituição/instrutor <input name="provider" maxlength="200" value="${esc(x?.provider || '')}" /></label>
        <label>Modalidade <select name="modality">${opt(m.modalities, x?.modality || 'presencial')}</select></label>
        <label>Carga (h) <input name="hours" value="${x?.hours ?? ''}" style="width:70px" /></label>
        <label>Realizado em * <input type="date" name="done_at" value="${esc(x?.done_at || '')}" /></label>
        <label>Validade <input type="date" name="expires_at" value="${esc(x?.expires_at || '')}" /></label>
        <label>Certificado (PDF ou imagem) <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" /></label>
      </div>
      <label>Observação <input name="note" maxlength="1000" value="${esc(x?.note || '')}" style="width:100%" /></label>
      <p><button class="btn primary">💾 Salvar</button> <button type="button" class="btn" data-qa="fechar-form">Cancelar</button></p></form>`;
  }

  // ======================================================== POPs
  async function renderPops() {
    const man = qx.meta.can_manage;
    el('qualPop').innerHTML = `${man ? '<p><button type="button" class="btn small primary" data-qa="novo-pop">➕ Novo POP</button></p>' : ''}<div id="qualPopForm"></div><div id="qualPopView"></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="qualPopT"><tr><td class="muted">Carregando…</td></tr></table></div>
      <p class="muted small-note">Cada versão nova de um POP precisa ser lida e aceita de novo pelas pessoas do setor (ou por todos, se o POP não tiver setor). As versões antigas e os aceites ficam guardados.</p>`;
    try {
      const { list } = await api('/api/qualidade/pops');
      el('qualPopT').innerHTML = list.length ? `<tr><th>POP</th><th>Setor</th><th>Versão</th><th>Vigência</th><th>Aceite</th><th></th></tr>${list.map((p) => `<tr>
        <td><b>${esc(p.code)}</b> ${esc(p.title)}</td><td><small>${esc(p.department_name || 'Todos')}</small></td><td>v${p.current_version}</td><td><small>${brDate(p.version?.effective_at)}</small></td>
        <td>${p.my_ack ? tag('ok', '✅ você aceitou') : tag('warn', 'falta o seu aceite')}${p.audience_total != null ? `<br><small class="muted">${p.accepted} de ${p.audience_total} aceitaram</small>` : ''}</td>
        <td><button type="button" class="btn small" data-qa="abrir-pop" data-id="${p.id}">Abrir</button></td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhum POP cadastrado. A equipe escreve os procedimentos (nada vem pronto).</td></tr>';
    } catch (err) { el('qualPopT').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  async function showPop(id, box) {
    let p;
    try { p = await api(`/api/qualidade/pops/${id}`); } catch (err) { return fail(err); }
    const v = p.version || {};
    const man = qx.meta.can_manage;
    box.innerHTML = `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0">
      <div class="row" style="justify-content:space-between"><b>${esc(p.code)} · ${esc(p.title)}</b><button type="button" class="link" data-qa="fechar">✕ fechar</button></div>
      <p class="muted small-note">Versão ${p.current_version} · vigência ${brDate(v.effective_at)} · publicada em ${dt(v.published_at)}${v.published_by_name ? ` por ${esc(v.published_by_name)}` : ''}${v.change_note ? ` · ${esc(v.change_note)}` : ''}${p.department_name ? ` · ${esc(p.department_name)}` : ' · todos os setores'}</p>
      ${v.body ? `<div style="line-height:1.5">${paras(v.body)}</div>` : ''}
      ${v.has_file ? `<p><a class="btn small" href="/api/qualidade/pops/${p.id}/arquivo?view=1" target="_blank" rel="noopener">📄 Abrir PDF da versão ${p.current_version}</a></p>` : ''}
      ${p.status === 'ativo' ? (p.my_ack ? `<p>${tag('ok', `✅ Você aceitou a versão ${p.current_version} em ${dt(p.my_ack)}`)}</p>` : `<form id="qualPopAckF" data-id="${p.id}" data-version="${p.current_version}"><label style="display:block;margin:8px 0"><input type="checkbox" name="ack" /> <b>Li e entendi</b> a versão ${p.current_version} deste POP</label><button class="btn primary">✅ Aceitar</button></form>`) : tag('off', 'Arquivado')}
      ${p.audience ? `<details><summary>Aceites da versão ${p.current_version}: ${p.accepted} de ${p.audience_total}</summary><div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Pessoa</th><th>Aceite</th></tr>${p.audience.map((a) => `<tr><td>${esc(a.name)}</td><td>${a.accepted_at ? dt(a.accepted_at) : tag('warn', 'pendente')}</td></tr>`).join('')}</table></div></details>` : ''}
      <details><summary>Versões (${p.versions.length})</summary><ul>${p.versions.map((x) => `<li>v${x.version} · vigência ${brDate(x.effective_at)} · ${x.acks} aceite(s)${x.change_note ? ` · ${esc(x.change_note)}` : ''}${x.version !== p.current_version ? ` <a href="/api/qualidade/pops/${p.id}/arquivo?view=1&versao=${x.version}" target="_blank" rel="noopener">PDF</a>` : ''}</li>`).join('')}</ul></details>
      ${man && p.status === 'ativo' ? `<p class="row wrap" style="gap:6px"><button type="button" class="btn small" data-qa="versao-pop" data-id="${p.id}">🆕 Publicar versão nova</button><button type="button" class="btn small" data-qa="editar-pop" data-id="${p.id}" data-title="${esc(p.title)}" data-code="${esc(p.code)}" data-dep="${p.department_id || ''}">✏️ Título, código e setor</button><button type="button" class="btn small" data-qa="arquivar-pop" data-id="${p.id}">🗄️ Arquivar</button></p>` : ''}
      <div id="qualPopSub"></div></div>`;
    box.scrollIntoView({ block: 'nearest' });
  }
  function popForm(target, { id = '', version = false, title = '', code = '', dep = '' } = {}) {
    const meta = id && !version;
    target.innerHTML = `<form class="pt-new" id="qualPopF" data-id="${id}" data-mode="${version ? 'versao' : meta ? 'meta' : 'novo'}" novalidate><h3 style="margin:4px 0">${version ? '🆕 Versão nova (todos aceitam de novo)' : meta ? '✏️ Título, código e setor' : '➕ Novo POP'}</h3>
      ${!version ? `<div class="rep-filters ds-toolbar"><label style="flex:1 1 260px">Título * <input name="title" maxlength="200" value="${esc(title)}" style="width:100%" /></label>
        <label>Código <input name="code" maxlength="40" value="${esc(code)}" placeholder="automático" /></label>
        <label>Setor <select name="department_id">${deps(dep, 'Todos (todos aceitam)')}</select></label></div>` : ''}
      ${!meta ? `<label>Procedimento <textarea name="body" rows="7" style="width:100%" placeholder="Passo a passo escrito pela equipe"></textarea></label>
        <div class="rep-filters ds-toolbar"><label>PDF (opcional) <input type="file" name="file" accept="application/pdf" /></label>
        <label>Vigência <input type="date" name="effective_at" value="${esc(qx.meta.today)}" /></label>
        <label style="flex:1 1 260px">O que mudou <input name="change_note" maxlength="500" style="width:100%" /></label></div>` : ''}
      <p><button class="btn primary">💾 ${version ? 'Publicar versão' : 'Salvar'}</button> <button type="button" class="btn" data-qa="fechar-form">Cancelar</button></p></form>`;
    target.scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== NÃO CONFORMIDADES
  async function renderNcs() {
    const man = qx.meta.can_manage; const f = qx.ncFilter; const m = qx.meta;
    el('qualNc').innerHTML = `<div class="rep-filters ds-toolbar">
        <label>Mostrar <select id="qualNfS">${opt({ abertas: 'Abertas', atrasadas: 'Atrasadas', encerrada: 'Encerradas', cancelada: 'Canceladas', todas: 'Todas' }, f.status)}</select></label>
        <label>Origem <select id="qualNfO">${opt(m.origins, f.origin, 'Todas')}</select></label>
        <label>Gravidade <select id="qualNfG">${opt(m.severities, f.severity, 'Todas')}</select></label>
        ${man ? '<button type="button" class="btn small primary" data-qa="nova-nc">➕ Registrar não conformidade</button>' : ''}
      </div><div id="qualNcForm"></div><div id="qualNcView"></div>
      <div class="table-wrap ds-table-wrap"><table class="table com-table ds-table" id="qualNcT"><tr><td class="muted">Carregando…</td></tr></table></div>
      <p class="muted small-note">Encerrar só pela verificação de eficácia (com evidência). Ineficaz volta para tratamento. Nada é apagado: registro duplicado ou indevido é cancelado com motivo.</p>`;
    $('#qualNfS').onchange = () => { f.status = $('#qualNfS').value; loadNcs(); };
    $('#qualNfO').onchange = () => { f.origin = $('#qualNfO').value; loadNcs(); };
    $('#qualNfG').onchange = () => { f.severity = $('#qualNfG').value; loadNcs(); };
    loadNcs();
  }
  async function loadNcs() {
    try {
      const resp219 = await api(`/api/qualidade/ncs?${qs(qx.ncFilter)}`); const { list } = resp219;
      window.avisoTeto?.('#qualNcT', resp219, 'não conformidades', 'Aparecem as de prazo mais próximo. Para ver as demais, escolha a situação, a origem, a gravidade ou o setor.'); // 219 (P-215a)
      $('#qualNcT').innerHTML = list.length ? `<tr><th>Código</th><th>Não conformidade</th><th>Origem</th><th>Gravidade</th><th>Responsável</th><th>Prazo</th><th>Situação</th></tr>${list.map((n) => `<tr class="fr-row" data-qa-nc="${n.id}" style="cursor:pointer">
        <td><b>${esc(n.code)}</b></td><td>${esc(n.title)}<br><small class="muted">${esc(n.department_name || 'sem setor')}</small></td><td><small>${esc(n.origin_label)}</small></td><td>${tag(SEV_KIND[n.severity], n.severity_label)}</td>
        <td><small>${esc(n.responsible_name || '—')}</small></td><td>${n.due_date ? brDate(n.due_date) : '—'}${n.late ? ` ${tag('bad', 'atrasada')}` : ''}</td><td><small>${esc(n.status_label)}</small>${n.task ? `<br><small class="muted">📋 tarefa ${n.task.id}</small>` : ''}</td></tr>`).join('')}`
        : '<tr><td class="muted">Nenhuma não conformidade neste filtro.</td></tr>';
    } catch (err) { $('#qualNcT').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
  }
  function ncFields(n) {
    const m = qx.meta;
    return `<div class="rep-filters ds-toolbar">
        <label style="flex:1 1 260px">Título * <input name="title" maxlength="200" value="${esc(n?.title || '')}" style="width:100%" /></label>
        <label>Origem * <select name="origin">${opt(m.origins, n?.origin, 'Escolha')}</select></label>
        <label>Gravidade * <select name="severity">${opt(m.severities, n?.severity, 'Escolha')}</select></label>
        <label>Setor <select name="department_id">${deps(n?.department_id, '—')}</select></label>
        <label>Responsável <select name="responsible_id">${users(n?.responsible_id)}</select></label>
        <label>Prazo <input type="date" name="due_date" value="${esc(n?.due_date || '')}" /></label>
        ${n ? `<label>Situação <select name="status">${opt({ aberta: m.nc_status.aberta, em_tratamento: m.nc_status.em_tratamento, aguardando_eficacia: m.nc_status.aguardando_eficacia }, n.status)}</select></label>` : ''}
      </div>
      <label>Descrição * <textarea name="description" rows="3" style="width:100%">${esc(n?.description || '')}</textarea></label>
      <label>Ação corretiva <textarea name="corrective_action" rows="2" style="width:100%">${esc(n?.corrective_action || '')}</textarea></label>`;
  }
  function ncNewForm() {
    $('#qualNcForm').innerHTML = `<form class="pt-new" id="qualNcF" novalidate><h3 style="margin:4px 0">➕ Registrar não conformidade</h3>${ncFields(null)}
      <label><input type="checkbox" name="abrir_tarefa" /> Abrir tarefa da ação corretiva em 📋 Tarefas para o responsável</label>
      <p><button class="btn primary">💾 Registrar</button> <button type="button" class="btn" data-qa="fechar-form">Cancelar</button></p></form>`;
  }
  async function showNc(id) {
    let n;
    try { n = await api(`/api/qualidade/ncs/${id}`); } catch (err) { return fail(err); }
    const man = qx.meta.can_manage;
    $('#qualNcView').innerHTML = `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0">
      <div class="row" style="justify-content:space-between"><b>${esc(n.code)} · ${esc(n.title)}</b><button type="button" class="link" data-qa="fechar">✕ fechar</button></div>
      <p>${tag(SEV_KIND[n.severity], n.severity_label)} <small class="muted">${esc(n.origin_label)} · ${esc(n.status_label)}${n.late ? ' · ⚠️ atrasada' : ''}${n.task ? ` · 📋 tarefa ${n.task.id} (${esc(n.task.status)})` : ''}${n.effectiveness ? ` · eficácia: ${esc(n.effectiveness)}` : ''}</small></p>
      ${man && n.open ? `<form class="pt-new" id="qualNcEditF" data-id="${n.id}" novalidate>${ncFields(n)}<label>Anotação no histórico <input name="note" maxlength="1000" style="width:100%" /></label><p><button class="btn primary">💾 Salvar</button></p></form>
        <p class="row wrap" style="gap:6px"><button type="button" class="btn small" data-qa="tarefa-nc" data-id="${n.id}">📋 Abrir tarefa</button><button type="button" class="btn small" data-qa="eficacia-nc" data-id="${n.id}">🔎 Verificar eficácia</button><button type="button" class="btn small" data-qa="cancelar-nc" data-id="${n.id}">Cancelar</button></p><div id="qualNcSub"></div>`
        : `<p>${paras(n.description)}</p>${n.corrective_action ? `<p><b>Ação corretiva:</b> ${paras(n.corrective_action)}</p>` : ''}${n.effectiveness_note ? `<p><b>Verificação de eficácia:</b> ${paras(n.effectiveness_note)}</p>` : ''}`}
      <h4 style="margin:10px 0 4px">Histórico</h4><ul>${n.history.map((h) => `<li><small>${dt(h.at)} · ${esc(h.user_name || '')}</small> — ${esc(h.body)}</li>`).join('')}</ul></div>`;
    $('#qualNcView').scrollIntoView({ block: 'nearest' });
  }

  // ======================================================== INDICADORES
  async function renderIndicators() {
    el('qualInd').innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/qualidade/indicadores'); } catch (err) { el('qualInd').innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const kpi = (t, v, sub, alert) => `<div class="kpi${alert ? ' alert' : ''}"><b>${v}</b><span>${esc(t)}</span>${sub ? `<small class="kpi-sub">${esc(sub)}</small>` : ''}</div>`;
    el('qualInd').innerHTML = `<div class="kpis">
        ${kpi('Trilhas obrigatórias concluídas', r.trilhas_pct_concluidas == null ? '—' : `${r.trilhas_pct_concluidas}%`, `${r.trilhas_atrasadas} atrasada(s)`, r.trilhas_atrasadas)}
        ${kpi('Treinamentos vencendo em 30 dias', r.treinamentos_vencendo_30, `${r.treinamentos_vencidos} vencido(s)`, r.treinamentos_vencidos || r.treinamentos_vencendo_30)}
        ${kpi('Não conformidades abertas', r.nc_abertas, `${r.nc_atrasadas} atrasada(s)`, r.nc_atrasadas)}
        ${kpi('Materiais ativos', r.materiais_ativos, `${r.pops_ativos} POP(s) ativo(s)`)}
      </div>
      <h4 class="pane-title">% de trilhas obrigatórias concluídas por setor</h4>
      ${r.por_setor.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Setor</th><th>Pessoas</th><th>Trilhas (pessoa × trilha)</th><th>Concluídas</th><th>Atrasadas</th><th>%</th></tr>${r.por_setor.map((g) => `<tr><td>${esc(g.department_name)}</td><td>${g.pessoas}</td><td>${g.pares}</td><td>${g.concluidas}</td><td>${g.atrasadas ? tag('bad', g.atrasadas) : 0}</td><td>${bar(g.pct)}</td></tr>`).join('')}</table></div>` : '<p class="muted">Sem trilhas obrigatórias com materiais ainda.</p>'}
      <h4 class="pane-title">Treinamentos vencidos ou vencendo em 30 dias</h4>
      ${r.vencendo.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Pessoa</th><th>Treinamento</th><th>Validade</th></tr>${r.vencendo.map((x) => `<tr><td>${esc(x.person_name)}</td><td>${esc(x.title)}</td><td>${brDate(x.expires_at)} ${tag(...VALIDITY[x.validity])}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhum.</p>'}
      <h4 class="pane-title">Não conformidades atrasadas</h4>
      ${r.nc_atrasadas_lista.length ? `<div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Código</th><th>Título</th><th>Responsável</th><th>Prazo</th></tr>${r.nc_atrasadas_lista.map((n) => `<tr><td>${esc(n.code)}</td><td>${esc(n.title)}</td><td>${esc(n.responsible_name || '—')}</td><td>${brDate(n.due_date)}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma.</p>'}
      ${qx.meta.can_manage ? '<div id="qualAvisos"></div>' : ''}`;
    if (qx.meta.can_manage) renderNotices();
  }

  // ======================================================== AVISO ATIVO (quem gerencia)
  const NSTATUS = { registrado: ['ok', 'Registrado'], enviado: ['ok', 'Enviado'], enviando: ['info', 'Enviando'], falhou: ['bad', 'Falhou'], pulado: ['off', 'Pulado'] };
  const CHANNEL = { app: 'Interno', whatsapp: 'WhatsApp', email: 'E-mail' };
  async function renderNotices() {
    const box = $('#qualAvisos'); if (!box) return;
    let r;
    try { r = await api('/api/qualidade/avisos'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const s = r.settings; const h = r.business_hours;
    box.innerHTML = `<h4 class="pane-title">🔔 Avisos ativos</h4>
      <form id="qualAvF" class="pt-new" novalidate>
        <label style="display:block"><input type="checkbox" name="enabled" ${s.enabled ? 'checked' : ''} /> <b>Ligar o aviso ativo</b> (desligado por padrão)</label>
        <p class="muted small-note">Avisa cada pessoa: treinamento vencendo (30 e 7 dias e no dia), treinamento vencido, trilha obrigatória atrasada, POP com versão nova para aceitar e não conformidade atrasada (para o responsável). Vai como notificação interna (em "Minhas trilhas") e no celular/computador de quem ativou as notificações. Cada caso é avisado uma vez. Só de ${h.start}h às ${h.end}h, de segunda a sexta (Cuiabá). A mensagem leva só o nome do treinamento e a data.</p>
        <label style="display:block"><input type="checkbox" name="resumo" ${s.resumo ? 'checked' : ''} /> Resumo diário para quem tem "Qualidade: gerenciar"</label>
        <label style="display:block"><input type="checkbox" name="whatsapp" ${s.whatsapp ? 'checked' : ''} /> Também por WhatsApp ${r.whatsapp_conectado ? tag('ok', 'WhatsApp conectado') : tag('bad', 'WhatsApp desconectado: não envia')}</label>
        <p class="muted small-note">Para o WhatsApp cadastrado no RH (colaborador ligado ao usuário, que aceita avisos). Sem número ou sem WhatsApp conectado, nada é enviado.</p>
        <label style="display:block"><input type="checkbox" name="email" ${s.email ? 'checked' : ''} /> Também por e-mail ${r.email_configurado ? tag('ok', 'E-mail configurado') : tag('bad', 'E-mail não configurado (Ajustes › Portal do site): não envia')}</label>
        <p class="muted small-note">Para o e-mail cadastrado no RH.</p>
        <p><button class="btn primary">💾 Salvar avisos</button> <button type="button" class="btn" data-qa="rodar-avisos">▶️ Verificar agora</button> ${r.em_horario ? '' : '<small class="muted">(fora do horário comercial: a verificação espera)</small>'}</p>
      </form>
      ${r.recent.length ? `<details><summary>Registro dos avisos (${r.recent.length})</summary><div class="table-wrap ds-table-wrap"><table class="table com-table ds-table"><tr><th>Quando</th><th>Pessoa</th><th>Aviso</th><th>Canal</th><th>Situação</th></tr>${r.recent.map((n) => `<tr><td><small>${dt(n.created_at)}</small></td><td>${esc(n.user_name || '?')}</td><td>${esc(n.kind_label)}</td><td>${CHANNEL[n.channel] || esc(n.channel)}${n.channel === 'app' && n.pushed ? ' <small class="muted">+ push</small>' : ''}</td><td>${tag(...(NSTATUS[n.status] || ['off', n.status]))}${n.error ? ` <small class="muted">${esc(n.error)}</small>` : ''}</td></tr>`).join('')}</table></div></details>` : '<p class="muted small-note">Nenhum aviso enviado ainda.</p>'}`;
  }

  // ======================================================== EVENTOS
  $$('#qualTabs button').forEach((b) => { b.onclick = () => go(b.dataset.qualpane); });
  const viewBox = () => {
    const visible = $('#qualDlg .qual-pane:not(.hidden)');
    return visible?.querySelector('[id$="View"]') || visible;
  };
  $('#qualDlg').addEventListener('click', async (ev) => {
    const ncRow = ev.target.closest('[data-qa-nc]');
    if (ncRow) return showNc(ncRow.dataset.qaNc);
    const b = ev.target.closest('[data-qa]'); if (!b) return;
    const a = b.dataset.qa; const id = b.dataset.id;
    if (a === 'fechar') { b.closest('.int-card').remove(); return; }
    if (a === 'fechar-form') { b.closest('form').remove(); return; }
    if (a === 'abrir-mat') return showMaterial(id, b.dataset.track, viewBox());
    if (a === 'novo-mat') return materialForm();
    if (a === 'editar-mat') return materialForm(id);
    if (a === 'arquivar-mat') { if (!await sure('Arquivar este material? Ele sai das trilhas e das listas (os registros ficam guardados).')) return; return act(() => api(`/api/qualidade/materiais/${id}/arquivar`, { method: 'POST', body: {} }), 'Material arquivado', loadMaterials); }
    if (a === 'reativar-mat') return act(() => api(`/api/qualidade/materiais/${id}/reativar`, { method: 'POST', body: {} }), 'Material reativado', loadMaterials);
    if (a === 'nova-trl') return trackForm();
    if (a === 'editar-trl') return trackForm(id);
    if (a === 'arquivar-trl') { if (!await sure('Arquivar esta trilha?')) return; return act(() => api(`/api/qualidade/trilhas/${id}/arquivar`, { method: 'POST', body: {} }), 'Trilha arquivada', renderTracks); }
    if (a === 'novo-ext') return externalForm();
    if (a === 'editar-ext') return externalForm(id);
    if (a === 'arquivar-ext') { if (!await sure('Arquivar este registro? Ele sai das listas e dos avisos de vencimento (fica guardado).')) return; return act(() => api(`/api/qualidade/externos/${id}/arquivar`, { method: 'POST', body: {} }), 'Registro arquivado', loadExternal); }
    if (a === 'abrir-pop') return showPop(id, viewBox());
    if (a === 'novo-pop') return popForm($('#qualPopForm'));
    if (a === 'versao-pop') return popForm($('#qualPopSub'), { id, version: true });
    if (a === 'editar-pop') return popForm($('#qualPopSub'), { id, title: b.dataset.title, code: b.dataset.code, dep: b.dataset.dep });
    if (a === 'arquivar-pop') { if (!await sure('Arquivar este POP? Ele deixa de pedir aceite (versões e aceites ficam guardados).')) return; return act(() => api(`/api/qualidade/pops/${id}/arquivar`, { method: 'POST', body: {} }), 'POP arquivado', renderPops); }
    if (a === 'rodar-avisos') {
      return act(() => api('/api/qualidade/avisos/rodar', { method: 'POST', body: {} }), null, (r) => {
        toast(r.skipped === 'horario' ? 'Fora do horário comercial: os avisos esperam' : r.skipped === 'desligado' ? 'O aviso ativo está desligado' : r.skipped ? 'Verificação já em andamento' : `Avisos: ${r.app} interno(s), ${r.whatsapp} WhatsApp, ${r.email} e-mail`);
        return renderNotices();
      });
    }
    if (a === 'nova-nc') return ncNewForm();
    if (a === 'tarefa-nc') return act(() => api(`/api/qualidade/ncs/${id}/tarefa`, { method: 'POST', body: {} }), 'Tarefa criada em 📋 Tarefas', () => { loadNcs(); return showNc(id); });
    if (a === 'cancelar-nc') { const reason = await dsPrompt({ titulo: TITULO_DLG, texto: 'Motivo do cancelamento (o registro fica guardado):', rotulo: 'Motivo' }); if (!reason) return; return act(() => api(`/api/qualidade/ncs/${id}/cancelar`, { method: 'POST', body: { reason } }), 'Não conformidade cancelada', () => { loadNcs(); return showNc(id); }); }
    if (a === 'eficacia-nc') {
      $('#qualNcSub').innerHTML = `<form class="pt-new" id="qualEfF" data-id="${id}" novalidate><b>🔎 Verificação de eficácia</b>
        <div class="rep-filters ds-toolbar"><label>Resultado <select name="effectiveness"><option value="">Escolha</option><option value="eficaz">Eficaz (encerra)</option><option value="ineficaz">Ineficaz (volta para tratamento)</option></select></label>
        <label>Novo prazo (se ineficaz) <input type="date" name="new_due_date" /></label></div>
        <label>Evidência * <textarea name="note" rows="2" style="width:100%" placeholder="Como foi verificado"></textarea></label>
        <p><button class="btn primary">Registrar</button> <button type="button" class="btn" data-qa="fechar-form">Cancelar</button></p></form>`;
    }
  });
  $('#qualDlg').addEventListener('submit', async (ev) => {
    const f = ev.target; ev.preventDefault();
    const id = f.dataset.id;
    if (f.id === 'qualAvF') {
      const body = Object.fromEntries(['enabled', 'resumo', 'whatsapp', 'email'].map((k) => [k, f.elements[k].checked]));
      return act(() => api('/api/qualidade/avisos', { method: 'PUT', body }), 'Avisos salvos', renderNotices);
    }
    if (f.id === 'qualVerF') {
      const out = $('#qualVerOut');
      try {
        const r = await api(`/api/qualidade/verificar-certificado/${encodeURIComponent(f.elements.code.value.trim())}`);
        const c = r.certificate;
        out.innerHTML = r.valid ? `<p>${tag('ok', '✅ Certificado válido')} <b>${esc(c.person_name)}</b> · ${esc(c.kind_label)} "${esc(c.title)}" · concluído em ${brDate(c.completed_date)}${c.hours != null ? ` · ${hoursTxt(c.hours)}` : ''} · ${esc(c.version_label || '')}${c.entity_razao ? ` · ${esc(c.entity_razao)}${c.entity_cnpj ? ` (CNPJ ${esc(c.entity_cnpj)})` : ''}` : ''}</p>`
          : `<p>${tag('bad', '❌ Não confere')} ${esc(r.message)}</p>`;
      } catch (err) { out.innerHTML = `<p>${tag('bad', err.message)}</p>`; }
      return;
    }
    if (f.id === 'qualDoneF') {
      const n = Number(f.dataset.n);
      const answers = [];
      for (let i = 0; i < n; i++) { const c = f.querySelector(`input[name="q${i}"]:checked`); answers.push(c ? Number(c.value) : null); }
      const r = await act(() => api(`/api/qualidade/materiais/${id}/concluir`, { method: 'POST', body: { ack: f.elements.ack.checked, answers, track_id: f.dataset.track || null } }));
      if (!r) return;
      $('#qualDoneMsg').innerHTML = r.passed ? tag('ok', `✅ Concluído${r.score != null ? ` · nota ${r.score}%` : ''}`) : tag('bad', r.message);
      if (r.passed) { toast('Treinamento concluído'); if (!$('#qualMine').classList.contains('hidden')) setTimeout(renderMine, 900); }
      return;
    }
    if (f.id === 'qualMatF') {
      const fd = new FormData(f);
      try { const quiz = textToQuiz($('#qualQuizTxt').value); fd.set('quiz', quiz.length ? JSON.stringify(quiz) : ''); } catch (err) { return dsToast(err.message, 'danger'); }
      if (!fd.get('file')?.size) fd.delete('file');
      return act(() => api(id ? `/api/qualidade/materiais/${id}` : '/api/qualidade/materiais', { method: id ? 'PUT' : 'POST', body: fd }), 'Material salvo', () => { $('#qualMatForm').innerHTML = ''; return loadMaterials(); });
    }
    if (f.id === 'qualTrlF') {
      const items = $$('#qualTrlF .qual-it').filter((c) => c.checked).map((c) => ({ id: Number(c.value), ord: Number($(`#qualTrlF .qual-ord[data-id="${c.value}"]`).value) || 999 }))
        .sort((x, y) => x.ord - y.ord).map((x) => x.id);
      const body = { ...form(f), mandatory: f.elements.mandatory.checked, items };
      return act(() => api(id ? `/api/qualidade/trilhas/${id}` : '/api/qualidade/trilhas', { method: id ? 'PUT' : 'POST', body }), 'Trilha salva', renderTracks);
    }
    if (f.id === 'qualExtF') {
      const fd = new FormData(f);
      if (!fd.get('file')?.size) fd.delete('file');
      return act(() => api(id ? `/api/qualidade/externos/${id}` : '/api/qualidade/externos', { method: id ? 'PUT' : 'POST', body: fd }), 'Treinamento registrado', () => { $('#qualExtForm').innerHTML = ''; return loadExternal(); });
    }
    if (f.id === 'qualPopF') {
      const mode = f.dataset.mode;
      if (mode === 'meta') return act(() => api(`/api/qualidade/pops/${id}`, { method: 'PUT', body: form(f) }), 'POP alterado', () => { renderPops(); });
      const fd = new FormData(f);
      if (!fd.get('file')?.size) fd.delete('file');
      if (mode === 'versao' && !await sure('Publicar a versão nova? Todas as pessoas do setor vão precisar ler e aceitar de novo.')) return;
      return act(() => api(mode === 'versao' ? `/api/qualidade/pops/${id}/versoes` : '/api/qualidade/pops', { method: 'POST', body: fd }), mode === 'versao' ? 'Versão publicada' : 'POP criado', () => { renderPops(); });
    }
    if (f.id === 'qualPopAckF') {
      return act(() => api(`/api/qualidade/pops/${id}/aceitar`, { method: 'POST', body: { ack: f.elements.ack.checked, version: Number(f.dataset.version) } }), 'POP aceito', () => (!$('#qualMine').classList.contains('hidden') ? renderMine() : renderPops()));
    }
    if (f.id === 'qualNcF') {
      const body = { ...form(f), abrir_tarefa: f.elements.abrir_tarefa.checked };
      return act(() => api('/api/qualidade/ncs', { method: 'POST', body }), 'Não conformidade registrada', () => { $('#qualNcForm').innerHTML = ''; return loadNcs(); });
    }
    if (f.id === 'qualNcEditF') return act(() => api(`/api/qualidade/ncs/${id}`, { method: 'PUT', body: form(f) }), 'Salvo', () => { loadNcs(); return showNc(id); });
    if (f.id === 'qualEfF') return act(() => api(`/api/qualidade/ncs/${id}/eficacia`, { method: 'POST', body: form(f) }), 'Verificação registrada', () => { loadNcs(); return showNc(id); });
  });

  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/qualidade/selo');
      $('#btnQual').classList.remove('hidden');
      const n = (s.minhas_pendencias || 0) + (s.nc_atrasadas || 0) + (s.treinamentos_vencidos || 0);
      const c = $('#qualBadge'); c.textContent = n; c.classList.toggle('hidden', !n);
      c.title = `${s.minhas_pendencias} pendência(s) suas (trilhas obrigatórias e POPs)${s.nc_atrasadas != null ? ` · ${s.nc_atrasadas} não conformidade(s) atrasada(s) · ${s.treinamentos_vencidos} treinamento(s) vencido(s)` : ''}`;
    } catch { /* sem sessão: o botão continua como está */ }
  }
  $('#btnQual').onclick = () => open();
  setTimeout(refreshBadge, 4300); // 211 (P-206c): era 6500 ms — espera só para escalonar as consultas da abertura; encurtada
  setInterval(refreshBadge, 600000);
  window.openQualidade = open;
})();
