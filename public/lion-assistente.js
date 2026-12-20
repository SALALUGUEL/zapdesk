// 🦁 Lion — assistente interno da equipe (132). Abre pela barra de cima (🦁 Lion) ou pelo botão 🦁 no cabeçalho de
// cada módulo; neste caso manda o módulo e a aba abertos. Mostra a empresa ativa e a pessoa, sugestões rápidas por
// módulo, estado "pensando", erros claros com "Tentar de novo", avisos operacionais (só leitura, conforme a permissão)
// e o histórico (a própria pessoa; o administrador vê toda a atividade do Lion na empresa).
// O Lion só orienta e consulta: nunca aprova nem executa operações (o servidor recusa e registra).
// API: /api/lion/assistente/* (src/lion/assistente.js). Componentes: .ds-* e ds.js (docs/UX-PADRAO.md); estilo em /css/lion.css.
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, t = 'ok') => (window.dsToast ? window.dsToast(m, t) : null);
  async function api(url, opts = {}) {
    const r = await fetch(url, { credentials: 'same-origin', ...opts, headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || 'Não foi possível falar com o servidor. Confira a internet e tente de novo.'), { code: data.code, status: r.status });
    return data;
  }

  // diálogo do módulo → chave do módulo no servidor (MODULOS em src/lion/assistente.js); algumas abas mudam o módulo
  const DLG = { comDlg: 'comercial', crmDlg: 'crm', portalDlg: 'solicitacoes', frotaDlg: 'frota', finDlg: 'financeiro', ftDlg: 'faturamento', ceDlg: 'compras', rhDlg: 'rh', jurDlg: 'juridico', ctbDlg: 'contabilidade', fisDlg: 'fiscal', orcDlg: 'orcamento', lcDlg: 'licitacoes', cmpDlg: 'compliance', patDlg: 'patrimonio', qualDlg: 'qualidade', mktDlg: 'marketing', tkDlg: 'tarefas', alcDlg: 'governanca' };
  const ABA = { comContracts: 'contratos', frOS: 'manutencao', frSin: 'sinistros' };
  const ICONE = { danger: '⛔', warn: '⚠️', info: 'ℹ️' };

  const st = { modulo: 'geral', aba: null, ctx: null, conversas: {}, enviando: false, ultimo: null, todos: false, avisos: [] };
  let dlg = null;

  function montar() {
    dlg = document.createElement('dialog');
    dlg.id = 'lionDlg';
    dlg.className = 'dlg lion-dlg';
    dlg.setAttribute('aria-labelledby', 'lionTitle');
    dlg.innerHTML = `
      <header class="dlg-head lion-head">
        <div class="lion-id"><span class="lion-av" aria-hidden="true">🦁</span><div><strong id="lionTitle">Lion</strong><small>assistente da equipe</small></div></div>
        <button class="icon lion-x" type="button" data-lion-close aria-label="Fechar o Lion">✕</button>
      </header>
      <div class="lion-ctx" id="lionCtx"><span class="ds-skeleton" style="width:60%"></span></div>
      <nav class="ds-tabs lion-tabs" role="tablist">
        <button class="ds-tab active" type="button" role="tab" data-lpane="chat">💬 Conversa</button>
        <button class="ds-tab" type="button" role="tab" data-lpane="avisos">🔔 Avisos <span class="ds-badge danger hidden" id="lionAvisosN"></span></button>
        <button class="ds-tab" type="button" role="tab" data-lpane="hist">🕘 Histórico</button>
      </nav>
      <section class="lion-pane" data-pane="chat">
        <div class="lion-banner hidden" id="lionBanner" role="status"></div>
        <div class="lion-msgs" id="lionMsgs" aria-live="polite"></div>
        <div class="lion-sug" id="lionSug" aria-label="Sugestões de pergunta"></div>
        <form class="lion-form" id="lionForm" autocomplete="off">
          <label class="sr-only" for="lionQ">Pergunta para o Lion</label>
          <textarea id="lionQ" rows="2" maxlength="1000" placeholder="Pergunte ao Lion sobre esta tela, um processo ou um número…"></textarea>
          <button class="btn primary" type="submit" id="lionSend">Enviar</button>
        </form>
        <p class="lion-regra">🔒 O Lion só orienta e consulta o que você pode ver. Aprovações e operações financeiras, contratuais, fiscais, contábeis e jurídicas são sempre feitas por uma pessoa, no próprio módulo.</p>
      </section>
      <section class="lion-pane hidden" data-pane="avisos"><div id="lionAvisos"></div></section>
      <section class="lion-pane hidden" data-pane="hist">
        <div class="ds-toolbar lion-hist-bar hidden" id="lionHistBar">
          <label class="lion-check"><input type="checkbox" id="lionTodos"> Toda a atividade do Lion na empresa</label>
          <label class="lion-check hidden" id="lionCfgWrap"><input type="checkbox" id="lionLigado"> Assistente ligado nesta empresa</label>
        </div>
        <div id="lionHist"></div>
      </section>`;
    document.body.appendChild(dlg);
    dlg.querySelector('[data-lion-close]').onclick = () => dlg.close();
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // clique fora fecha
    dlg.querySelectorAll('[data-lpane]').forEach((b) => { b.onclick = () => aba(b.dataset.lpane); });
    const q = dlg.querySelector('#lionQ');
    dlg.querySelector('#lionForm').onsubmit = (e) => { e.preventDefault(); enviar(q.value); };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(q.value); } });
    dlg.querySelector('#lionTodos').onchange = (e) => { st.todos = e.target.checked; historico(); };
    dlg.querySelector('#lionLigado').onchange = async (e) => {
      try { await api('/api/lion/assistente/config', { method: 'PUT', body: { ligado: e.target.checked } }); toast(e.target.checked ? 'Assistente ligado.' : 'Assistente desligado.'); await carregarContexto(); } catch (err) { e.target.checked = !e.target.checked; toast(err.message, 'danger'); }
    };
  }

  function aba(id) {
    dlg.querySelectorAll('[data-lpane]').forEach((b) => { const on = b.dataset.lpane === id; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    dlg.querySelectorAll('.lion-pane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== id));
    if (id === 'avisos') avisos();
    if (id === 'hist') historico();
    if (id === 'chat') dlg.querySelector('#lionQ').focus();
  }

  // ---------------------------------------------------------------- abrir
  function moduloDe(dialog) {
    if (!dialog) return { modulo: document.querySelector('#convView:not(.hidden)') ? 'atendimento' : 'geral', aba: null };
    const ativo = dialog.querySelector('nav.tabs button.active, nav.tabs [aria-selected="true"]');
    const chaveAba = ativo && Object.values(ativo.dataset).find((v) => ABA[v]);
    const nomeAba = ativo ? ativo.textContent.replace(/\s+\d+\s*$/, '').replace(/\s+/g, ' ').trim().slice(0, 80) : null;
    return { modulo: ABA[chaveAba] || DLG[dialog.id] || 'geral', aba: nomeAba, titulo: dialog.querySelector('.dlg-head strong')?.textContent.trim() };
  }
  async function abrir(origem) {
    if (!dlg) montar();
    const m = moduloDe(origem);
    st.modulo = m.modulo; st.aba = m.aba;
    if (!dlg.open) dlg.showModal();
    aba('chat');
    await carregarContexto();
    renderConversa();
    avisos(true);
  }
  window.abrirLion = abrir;

  async function carregarContexto() {
    const ctxEl = dlg.querySelector('#lionCtx');
    try {
      st.ctx = await api(`/api/lion/assistente/contexto?modulo=${encodeURIComponent(st.modulo)}${st.aba ? `&aba=${encodeURIComponent(st.aba)}` : ''}`);
    } catch (err) {
      st.ctx = null;
      ctxEl.innerHTML = `<span class="ds-badge danger">${esc(err.message)}</span>`;
      return;
    }
    const c = st.ctx;
    const selo = !c.modulo.permitido ? '<span class="ds-badge danger" title="Você não tem permissão para ver este módulo: o Lion não mostra dados dele">sem permissão</span>'
      : c.modulo.so_humano ? '<span class="ds-badge warn" title="Módulo só de pessoas: o Lion explica a tela, mas não lê os dados">só pessoas</span>' : '';
    ctxEl.innerHTML = `<span class="lion-chip" title="Empresa ativa">🏢 ${esc(c.empresa.nome)}</span><span class="lion-chip" title="Você">👤 ${esc(c.usuario.nome)} · ${esc(c.usuario.papel)}</span><span class="lion-chip lion-chip-mod" title="Onde o Lion foi aberto">📍 ${esc(c.modulo.nome)}${c.modulo.aba ? ` › ${esc(c.modulo.aba)}` : ''}</span>${selo}`;
    const banner = dlg.querySelector('#lionBanner');
    const msg = !c.ligado ? 'O assistente do Lion está desligado nesta empresa.' + (c.pode_configurar ? ' Ligue em 🕘 Histórico.' : ' Fale com o administrador.')
      : c.ia === false ? 'A IA não está configurada (Ajustes › IA e geral). Os avisos continuam funcionando.' : '';
    banner.textContent = msg;
    banner.classList.toggle('hidden', !msg);
    dlg.querySelector('#lionSend').disabled = !!msg;
    dlg.querySelector('#lionQ').disabled = !!msg;
    dlg.querySelector('#lionHistBar').classList.toggle('hidden', !c.pode_ver_atividade && !c.pode_configurar);
    dlg.querySelector('#lionTodos').closest('label').classList.toggle('hidden', !c.pode_ver_atividade);
    dlg.querySelector('#lionCfgWrap').classList.toggle('hidden', !c.pode_configurar);
    dlg.querySelector('#lionLigado').checked = !!c.ligado;
    const sug = dlg.querySelector('#lionSug');
    sug.innerHTML = (c.sugestoes || []).map((s) => `<button type="button" class="lion-sug-btn">${esc(s)}</button>`).join('');
    sug.querySelectorAll('button').forEach((b) => { b.onclick = () => enviar(b.textContent); b.disabled = !!msg; });
  }

  // ---------------------------------------------------------------- conversa
  const conversa = () => (st.conversas[st.modulo] ||= []);
  // texto do Lion: escapado; **negrito**/*negrito*, quebras de linha e listas "• " / "- "
  const formatar = (t) => esc(t).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/^\s*[-•]\s+/gm, '• ').replace(/\n/g, '<br>');
  function renderConversa() {
    const box = dlg.querySelector('#lionMsgs');
    const lista = conversa();
    const c = st.ctx;
    const boasVindas = c ? `Olá, ${esc(c.usuario.nome.split(' ')[0])}! Estou com você em <b>${esc(c.modulo.nome)}</b>.${!c.modulo.permitido ? ' Você não tem permissão para ver os dados deste módulo, então só posso explicar como ele funciona.' : c.modulo.so_humano ? ' Este módulo é só de pessoas: explico a tela e os processos, mas não leio os dados.' : ' Posso explicar telas e processos e mostrar números que você pode ver.'} Não aprovo nem executo operações.` : 'Olá! Sou o Lion.';
    box.innerHTML = `<div class="lion-msg lion"><div class="lion-bolha">${boasVindas}</div></div>` + lista.map((m, i) => {
      if (m.papel === 'usuario') return `<div class="lion-msg eu"><div class="lion-bolha">${esc(m.texto)}</div></div>`;
      if (m.papel === 'erro') return `<div class="lion-msg lion"><div class="lion-bolha lion-erro" role="alert">⚠️ ${esc(m.texto)}${m.repetir ? `<br><button type="button" class="btn small" data-retry="${i}">Tentar de novo</button>` : ''}</div></div>`;
      // 140: 👍/👎 nas respostas (só as respondidas pela IA; recusas não são avaliadas)
      const voto = m.id && !m.bloqueado ? `<div class="lion-voto" role="group" aria-label="Esta resposta ajudou?"><button type="button" class="lion-voto-btn${m.voto === 1 ? ' on' : ''}" data-voto="bom" data-vi="${i}" aria-pressed="${m.voto === 1}" title="Resposta útil">👍</button><button type="button" class="lion-voto-btn${m.voto === -1 ? ' on' : ''}" data-voto="ruim" data-vi="${i}" aria-pressed="${m.voto === -1}" title="Resposta não ajudou">👎</button></div>` : '';
      return `<div class="lion-msg lion"><div class="lion-bolha${m.bloqueado ? ' lion-recusa' : ''}">${m.bloqueado ? '🔒 ' : ''}${formatar(m.texto)}</div>${voto}</div>`;
    }).join('') + (st.enviando ? '<div class="lion-msg lion"><div class="lion-bolha lion-pensando" aria-label="O Lion está pensando"><span class="lion-dots"><i></i><i></i><i></i></span> O Lion está pensando…</div></div>' : '');
    box.querySelectorAll('[data-voto]').forEach((b) => { b.onclick = () => votar(conversa()[Number(b.dataset.vi)], b.dataset.voto); });
    box.querySelectorAll('[data-retry]').forEach((b) => { b.onclick = () => { const m = conversa()[Number(b.dataset.retry)]; conversa().splice(Number(b.dataset.retry), 1); enviar(m.repetir, true); }; });
    dlg.querySelector('#lionSug').classList.toggle('hidden', lista.length > 0); // sugestões só com a conversa vazia: mais espaço para as respostas
    box.scrollTop = box.scrollHeight;
  }

  async function enviar(texto, repetindo = false) {
    const pergunta = String(texto || '').trim();
    if (!pergunta || st.enviando) return;
    const q = dlg.querySelector('#lionQ');
    q.value = '';
    const lista = conversa();
    const historico = lista.filter((m) => m.papel === 'usuario' || m.papel === 'lion').slice(-10).map((m) => ({ papel: m.papel, texto: m.texto }));
    if (!repetindo || lista.at(-1)?.texto !== pergunta) lista.push({ papel: 'usuario', texto: pergunta });
    st.enviando = true; renderConversa();
    dlg.querySelector('#lionSend').disabled = true;
    try {
      const r = await api('/api/lion/assistente/perguntar', { method: 'POST', body: { pergunta, modulo: st.modulo, aba: st.aba, historico } });
      lista.push({ papel: 'lion', texto: r.resposta, bloqueado: r.status === 'bloqueado', id: r.status === 'ok' ? r.id : null });
    } catch (err) {
      const repetir = ['IA_FALHOU', 'ERRO_INTERNO', undefined].includes(err.code) && err.status !== 401 ? pergunta : null;
      lista.push({ papel: 'erro', texto: err.status === 401 ? 'Sua sessão terminou. Entre de novo para falar com o Lion.' : err.message, repetir });
    } finally {
      st.enviando = false;
      dlg.querySelector('#lionSend').disabled = false;
      renderConversa();
      q.focus();
    }
  }

  // 140: feedback gravado no registro do Lion (lion_assist_log.feedback); clicar de novo no mesmo voto tira a avaliação
  async function votar(m, voto) {
    if (!m?.id) return;
    const novo = (voto === 'bom' ? 1 : -1) === m.voto ? null : voto;
    try {
      const r = await api(`/api/lion/gestao/feedback/${m.id}`, { method: 'POST', body: { voto: novo } });
      m.voto = r.feedback; renderConversa();
      if (r.feedback) toast(r.feedback === 1 ? 'Obrigado! Resposta marcada como útil.' : 'Obrigado! Vamos usar isso para melhorar o Lion.');
    } catch (err) { toast(err.message, 'danger'); }
  }

  // ---------------------------------------------------------------- avisos (só leitura)
  async function avisos(soContar = false) {
    const box = dlg.querySelector('#lionAvisos');
    const badge = dlg.querySelector('#lionAvisosN');
    if (!soContar) box.innerHTML = '<div class="lion-lista"><div class="ds-skeleton" style="height:56px"></div><div class="ds-skeleton" style="height:56px"></div></div>';
    try {
      st.avisos = (await api('/api/lion/assistente/alertas')).alertas || [];
    } catch (err) {
      if (!soContar) (window.dsError ? window.dsError(box, err, () => avisos()) : (box.textContent = err.message));
      return;
    }
    const urgentes = st.avisos.filter((a) => a.nivel === 'danger').length;
    badge.textContent = urgentes || st.avisos.length;
    badge.classList.toggle('hidden', !st.avisos.length);
    badge.classList.toggle('danger', !!urgentes); badge.classList.toggle('warn', !urgentes);
    atualizarBotaoTopo();
    if (soContar) return;
    if (!st.avisos.length) { if (window.dsEmpty) window.dsEmpty(box, { icone: '✅', titulo: 'Nada pedindo atenção agora', texto: 'Os avisos dependem das suas permissões e unidades.' }); return; }
    box.innerHTML = `<p class="lion-nota">Contas feitas pelo sistema a partir dos dados que você pode ver. Nada é alterado; quem resolve é uma pessoa, no módulo.</p><div class="lion-lista">${st.avisos.map((a, i) => `
      <div class="ds-card lion-aviso ${a.nivel}">
        <span class="lion-aviso-ic" aria-hidden="true">${ICONE[a.nivel] || 'ℹ️'}</span>
        <div class="lion-aviso-tx"><b>${esc(a.texto)}</b>${a.so_humano ? '<small>Só pessoas: o Lion não lê estes dados.</small>' : ''}</div>
        ${a.botao && document.querySelector(a.botao) ? `<button type="button" class="btn small" data-abrir="${i}">Abrir</button>` : ''}
      </div>`).join('')}</div>`;
    box.querySelectorAll('[data-abrir]').forEach((b) => { b.onclick = () => { const a = st.avisos[Number(b.dataset.abrir)]; dlg.close(); document.querySelectorAll('dialog[open]').forEach((d) => d.close()); document.querySelector(a.botao)?.click(); }; });
  }

  // ---------------------------------------------------------------- histórico / atividade
  const quando = (ts) => new Date(ts * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const SIT = { ok: ['ok', 'respondida'], bloqueado: ['warn', 'recusada'], erro: ['danger', 'erro'], sem_ia: ['muted', 'sem IA'] };
  const CANAL = { painel: 'Painel', whatsapp: 'WhatsApp', site: 'Chat do site' };
  async function historico() {
    const box = dlg.querySelector('#lionHist');
    box.innerHTML = '<div class="lion-lista"><div class="ds-skeleton" style="height:48px"></div><div class="ds-skeleton" style="height:48px"></div></div>';
    let d;
    try { d = await api(`/api/lion/assistente/historico${st.todos ? '?todos=1' : ''}`); } catch (err) { if (window.dsError) window.dsError(box, err, historico); return; }
    if (!d.itens.length) { if (window.dsEmpty) window.dsEmpty(box, { icone: '🕘', titulo: st.todos ? 'Sem atividade do Lion ainda' : 'Você ainda não perguntou nada ao Lion' }); return; }
    box.innerHTML = `<div class="ds-table-wrap"><table class="ds-table lion-hist"><thead><tr><th>Quando</th>${st.todos ? '<th>Quem / canal</th>' : ''}<th>Pedido</th><th>Situação</th><th title="Avaliação da resposta">👍/👎</th></tr></thead><tbody>${d.itens.map((i) => {
      const [cls, rot] = i.kind === 'encaminhamento' ? ['info', 'encaminhada'] : i.kind === 'faq' ? ['info', 'FAQ da empresa'] : i.kind === 'cotacao' ? ['info', 'cotação enviada'] : (SIT[i.status] || ['muted', i.status]); // faq/cotacao: 140
      return `<tr><td class="ds-num">${quando(i.created_at)}</td>${st.todos ? `<td>${esc(i.usuario || (['encaminhamento', 'faq', 'cotacao'].includes(i.kind) ? 'Cliente' : '—'))}<br><small class="muted">${esc(CANAL[i.channel] || i.channel)}</small></td>` : ''}<td><small class="muted">${esc(i.modulo_nome || i.module || '')}${i.tab ? ` › ${esc(i.tab)}` : ''}</small><br>${esc(i.question || '—')}${i.kind === 'encaminhamento' ? `<br><small>${esc(i.answer || '')}</small>` : ''}</td><td><span class="ds-badge ${cls}">${rot}</span></td><td class="lion-hist-voto">${i.feedback === 1 ? '<span title="Útil">👍</span>' : i.feedback === -1 ? '<span title="Não ajudou">👎</span>' : '<span class="muted">—</span>'}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  }

  // ---------------------------------------------------------------- botões: barra de cima e cabeçalho dos módulos
  let btnTopo = null;
  function atualizarBotaoTopo() {
    if (!btnTopo) return;
    const n = st.avisos.filter((a) => a.nivel === 'danger').length;
    const b = btnTopo.querySelector('.tb-badge');
    b.textContent = n; b.classList.toggle('hidden', !n);
  }
  function botaoTopo() {
    const tb = document.querySelector('#topbar .tb-right');
    if (!tb || document.getElementById('tbLion')) return;
    btnTopo = document.createElement('button');
    btnTopo.type = 'button';
    btnTopo.className = 'tb-pill lion-tb';
    btnTopo.id = 'tbLion';
    btnTopo.title = 'Lion: assistente da equipe (perguntas, avisos e histórico)';
    btnTopo.innerHTML = '🦁 <span class="tb-txt">Lion</span><span class="tb-badge hidden"></span>';
    btnTopo.onclick = () => abrir(null);
    const chat = document.getElementById('tbChat');
    if (chat) chat.before(btnTopo); else tb.prepend(btnTopo);
  }
  function botaoNoModulo(d) {
    if (!d || d.id === 'lionDlg' || d.querySelector(':scope > .dlg-head .lion-ask')) return;
    if (!(DLG[d.id] || d.classList.contains('com-dlg'))) return;
    const head = d.querySelector(':scope > .dlg-head');
    const fechar = head?.querySelector('[data-close]');
    if (!head || !fechar) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lion-ask';
    b.title = 'Perguntar ao Lion sobre esta tela';
    b.setAttribute('aria-label', 'Perguntar ao Lion sobre esta tela');
    b.innerHTML = '🦁 <span>Lion</span>';
    b.onclick = () => abrir(d);
    fechar.before(b);
  }
  new MutationObserver((muts) => { for (const m of muts) if (m.target.tagName === 'DIALOG' && m.target.open) botaoNoModulo(m.target); })
    .observe(document.body, { attributes: true, attributeFilter: ['open'], subtree: true });
  document.querySelectorAll('dialog.com-dlg').forEach(botaoNoModulo);
  botaoTopo();
  // número de avisos urgentes no botão de cima, sem abrir o painel (silencioso antes do login; a cada 10 minutos)
  async function contarAvisos() {
    if (document.hidden || dlg?.open) return;
    try { st.avisos = (await api('/api/lion/assistente/alertas')).alertas || []; atualizarBotaoTopo(); } catch { /* sem login ou sem rede: tenta depois */ }
  }
  setTimeout(contarAvisos, 6000);
  setInterval(contarAvisos, 10 * 60 * 1000);
})();
