// Frente 176 — telas do que faltava no "Sistema" (Manual 20 do LOCAVIA) e três acabamentos.
// • 🛡️ Compliance › aba ⚙️ Sistema: 🔑 regras de senha (administrador), 🗺️ regionais (cidades e unidades) e 🖼️ logo por
//   empresa/CNPJ (só para quem não é a marca SAL). API /api/sistema-176 (src/sistema-176.js).
// • Menu do seu nome › 📄 Itens por página: preferência usada nas listas que paginam (Auditoria e E-mail).
// • Senha: aviso de que vai expirar e troca obrigatória quando expirou (só com a expiração ligada pelo administrador);
//   as exigências da senha aparecem em Ajustes › Senha.
// • 💰 Financeiro: selo "parece parcela da apólice" na lista, com o botão de ligar (rota da 156).
// • 🦁 Comercial › pedido: 📲 Enviar o PDF da reserva pelo WhatsApp (só a pessoa, clicando).
// Usa os utilitários globais de app.js e ds.js ($, $$, api, esc, state, dsToast, dsConfirm, dsPrompt, dsEscolher, dsBusy, dsBadge).
(() => {
  const E = (s) => esc(s ?? '');
  // 218 (P-217c): "uma letra, um número" parecia frase cortada — a última exigência entra com "e" (igual ao aviso do servidor)
  const juntarE = (l) => l.join(', ').replace(/, ([^,]*)$/, ' e $1');
  const fail = (err) => dsToast(err.message || String(err), 'danger');
  const brDT = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const pode = (p) => state.me?.role === 'admin' || (state.me?.permissions || []).includes(p);
  const ehAdmin = () => state.me?.role === 'admin';
  if (typeof ACTION_LABEL === 'object') Object.assign(ACTION_LABEL, { whatsapp_pdf_enviado: '📲 PDF da reserva enviado pelo WhatsApp' });

  function dialogo({ titulo, corpo, salvar = 'Salvar', aoSalvar, semFechar = false, extra = '' }) {
    const d = document.createElement('dialog');
    d.className = 'dlg ds-dlg f176-dlg';
    d.innerHTML = `<form novalidate><header class="dlg-head"><strong style="flex:1">${titulo}</strong>${semFechar ? '' : '<button type="button" class="icon" data-x aria-label="Fechar">✕</button>'}</header>
      <div class="ds-dlg-body">${corpo}<div class="error" data-err role="alert"></div></div>
      <footer class="ds-dlg-foot">${extra}${semFechar ? '' : '<button type="button" class="btn" data-x>Fechar</button>'}<button class="btn primary">${E(salvar)}</button></footer></form>`;
    document.body.appendChild(d);
    const fim = () => { d.close(); d.remove(); };
    d.querySelectorAll('[data-x]').forEach((b) => { b.onclick = fim; });
    d.addEventListener('cancel', (e) => { e.preventDefault(); if (!semFechar) fim(); });
    const f = d.querySelector('form');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      f.querySelector('[data-err]').textContent = '';
      try { const ok = await dsBusy(f.querySelector('footer .btn.primary'), aoSalvar(new FormData(f), f)); if (ok !== false) fim(); } catch (err) { f.querySelector('[data-err]').textContent = err.message; }
    });
    d.showModal();
    return { d, f, fim };
  }

  // =================================================================== ITENS POR PÁGINA (preferência da pessoa)
  let prefs = { itens_por_pagina: null, opcoes: [10, 25, 50, 100] };
  /** Itens por página escolhidos pela pessoa, ou `padrao` (o de cada lista) quando ela não escolheu. */
  window.sisItensPorPagina = (padrao = null) => prefs.itens_por_pagina || padrao;
  async function carregarPrefs() { try { prefs = await api('/api/sistema-176/preferencias'); } catch { /* fica o padrão de cada lista */ } }
  function botaoPrefs() {
    const ref = $('#meSessoes');
    if (!ref || $('#meItens176')) return;
    ref.insertAdjacentHTML('afterend', '<button type="button" id="meItens176">📄 Itens por página nas listas</button>');
    $('#meItens176').onclick = async () => {
      const v = await dsEscolher({ titulo: '📄 Itens por página', texto: 'Quantas linhas por página nas listas que têm páginas (Auditoria e E-mail). Vale só para você, em qualquer aparelho.',
        opcoes: [{ valor: '', rotulo: 'Padrão de cada lista', dica: 'Como sempre foi' }, ...prefs.opcoes.map((n) => ({ valor: String(n), rotulo: `${n} por página` }))], valor: String(prefs.itens_por_pagina || ''), confirmar: 'Salvar' });
      if (v == null) return;
      try { prefs = await api('/api/sistema-176/preferencias', { method: 'PUT', body: { itens_por_pagina: v === '' ? null : Number(v) } }); dsToast('Preferência salva. Vale na próxima vez que a lista carregar.'); } catch (err) { fail(err); }
    };
  }

  // =================================================================== SENHA: aviso, expirada e exigências
  let avisouSenha = false;
  function trocaObrigatoria(s) {
    if ($('.f176-expirada')) return;
    const { d } = dialogo({ titulo: '🔑 A sua senha expirou', salvar: 'Trocar a senha', semFechar: true,
      extra: '<button type="button" class="btn" data-sair176>Sair</button>',
      corpo: `<p>A empresa pede a troca da senha a cada <b>${Number(s.expira_dias)} dias</b>. Troque agora para continuar.</p>
        ${s.exigencias?.length ? `<p class="ds-hint">A nova senha precisa ter ${E(juntarE(s.exigencias))}.${s.historico ? ` Não pode repetir as últimas ${Number(s.historico)}.` : ''}</p>` : s.historico ? `<p class="ds-hint">Não pode repetir as últimas ${Number(s.historico)} senhas.</p>` : ''}
        <div class="ds-form"><label class="ds-field ds-full"><span>Senha atual <span class="ds-req">*</span></span><input type="password" name="current_password" autocomplete="current-password" required></label>
        <label class="ds-field ds-full"><span>Nova senha <span class="ds-req">*</span></span><input type="password" name="password" autocomplete="new-password" required></label>
        <label class="ds-field ds-full"><span>Repita a nova senha <span class="ds-req">*</span></span><input type="password" name="password2" autocomplete="new-password" required></label></div>`,
      aoSalvar: async (fd) => {
        if (!fd.get('current_password') || !fd.get('password')) throw new Error('Preencha a senha atual e a nova');
        if (fd.get('password') !== fd.get('password2')) throw new Error('As duas senhas novas não são iguais');
        await api(`/api/users/${state.me.id}`, { method: 'PATCH', body: { password: fd.get('password'), current_password: fd.get('current_password') } });
        dsToast('Senha trocada');
        setTimeout(() => location.reload(), 600);
      } });
    d.classList.add('f176-expirada');
    d.querySelector('[data-sair176]').onclick = async () => { try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }); } finally { location.reload(); } };
  }
  async function conferirSenha() {
    let s;
    try { s = await api('/api/sistema-176/minha-senha'); } catch { return; }
    const dica = $('#passForm');
    if (dica && !$('#pass176')) {
      const partes = [];
      if (s.exigencias?.length) partes.push(`A nova senha precisa ter ${juntarE(s.exigencias)}.`);
      if (s.historico) partes.push(s.historico === 1 ? 'Não pode ser igual à atual.' : `Não pode repetir as últimas ${s.historico}.`);
      if (s.expira_dias) partes.push(`A empresa pede a troca a cada ${s.expira_dias} dias.`);
      if (partes.length) dica.insertAdjacentHTML('beforeend', `<p id="pass176" class="ds-hint">${E(partes.join(' '))}</p>`);
    }
    if (s.expirada) return trocaObrigatoria(s);
    if (s.avisar && !avisouSenha) {
      avisouSenha = true;
      dsToast(`A sua senha expira em ${s.dias_restantes} dia${s.dias_restantes === 1 ? '' : 's'}. Troque em Ajustes › Senha.`, 'warn', { duracao: 12000 });
    }
  }

  // =================================================================== COMPLIANCE › ⚙️ SISTEMA
  function montarAba() {
    const tabs = $('#cmpTabs'); const dlg = $('#cmpDlg');
    if (!tabs || !dlg || $('#cmp176')) return;
    tabs.insertAdjacentHTML('beforeend', '<button data-cmppane="cmp176" id="cmp176Tab" class="hidden">⚙️ Sistema</button>');
    dlg.insertAdjacentHTML('beforeend', '<div id="cmp176" class="cmp-pane com-pane hidden"></div>');
    $('#cmp176Tab').addEventListener('click', () => renderSistema());
    $('#btnCmp')?.addEventListener('click', mostrarAba);
    mostrarAba();
  }
  function mostrarAba() { $('#cmp176Tab')?.classList.toggle('hidden', !(ehAdmin() || pode('empresas.gerenciar'))); }

  async function renderSistema() {
    const el = $('#cmp176');
    if (!el) return;
    el.innerHTML = `<div class="ds-page f176">
      ${ehAdmin() ? '<section class="ds-section" id="s176Senha"><h3 class="ds-section-title">🔑 Regras de senha</h3><div data-corpo></div></section>' : ''}
      ${pode('empresas.gerenciar') ? `<section class="ds-section" id="s176Reg"><h3 class="ds-section-title">🗺️ Regionais</h3><div data-corpo></div></section>
      <section class="ds-section" id="s176Logo"><h3 class="ds-section-title">🖼️ Logo por empresa / CNPJ nos documentos</h3><div data-corpo></div></section>` : ''}</div>`;
    if (ehAdmin()) renderSenha();
    if (pode('empresas.gerenciar')) { renderRegionais(); renderLogos(); }
  }

  // ------------------------------------------------------------------ regras de senha
  async function renderSenha() {
    const box = $('#s176Senha [data-corpo]');
    if (!box) return;
    dsLoading(box, 3);
    let r;
    try { r = await api('/api/sistema-176/senha'); } catch (err) { return dsError(box, err, renderSenha); }
    const g = r.regras;
    const chk = (nome, rotulo) => `<label class="f176-check"><input type="checkbox" name="${nome}" ${g[nome] ? 'checked' : ''}> ${rotulo}</label>`;
    box.innerHTML = `<form id="f176Senha" class="ds-form" novalidate>
        <fieldset class="ds-field ds-full"><legend>A senha nova precisa ter</legend>
          ${chk('letra', 'Pelo menos uma letra')}${chk('numero', 'Pelo menos um número')}${chk('maiuscula', 'Pelo menos uma letra maiúscula')}${chk('minuscula', 'Pelo menos uma letra minúscula')}${chk('especial', 'Pelo menos um caractere especial (! @ # $ %)')}
        </fieldset>
        <label class="ds-field"><span>Não repetir as últimas senhas</span><input type="number" name="historico" min="0" max="${Number(r.historico_max)}" value="${Number(g.historico)}" inputmode="numeric"><span class="ds-hint">0 = pode repetir. Até ${Number(r.historico_max)}.</span></label>
        <label class="ds-field"><span>Senha expira a cada (dias)</span><input type="number" name="expira_dias" min="0" max="730" value="${Number(g.expira_dias)}" inputmode="numeric"><span class="ds-hint">0 = não expira (padrão).</span></label>
        <label class="ds-field"><span>Avisar quantos dias antes de expirar</span><input type="number" name="aviso_dias" min="0" max="30" value="${Number(g.aviso_dias)}" inputmode="numeric"><span class="ds-hint">Só vale com a expiração ligada.</span></label>
        <div class="ds-form-actions ds-full"><button class="btn primary">Salvar regras de senha</button></div>
      </form>
      <div class="ds-alert"><strong>Como funciona</strong> Estas regras valem quando a senha é criada ou trocada: ninguém é trancado por causa da senha que já tem, e ninguém precisa trocar agora. O tamanho mínimo, o bloqueio por tentativas e a sessão parada ficam na aba 🖥️ Sessões e senhas. As senhas antigas nunca são guardadas em texto: o sistema guarda só o código embaralhado que já usava para conferir o login. Com a expiração ligada, o prazo começa a contar do dia em que você ligar; depois de expirar, a pessoa entra e a primeira tela pede a troca.</div>`;
    const f = $('#f176Senha');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const body = { historico: Number(f.historico.value), expira_dias: Number(f.expira_dias.value), aviso_dias: Number(f.aviso_dias.value) };
      for (const k of ['letra', 'numero', 'maiuscula', 'minuscula', 'especial']) body[k] = f[k].checked;
      if (body.expira_dias > 0 && Number(g.expira_dias) === 0 && !(await dsConfirm({ titulo: 'Ligar a expiração de senha?', texto: `Daqui a ${body.expira_dias} dias, quem não tiver trocado a senha vai precisar trocar para continuar usando a plataforma.`, confirmar: 'Ligar' }))) return;
      try { await dsBusy(f.querySelector('.btn.primary'), api('/api/sistema-176/senha', { method: 'PUT', body })); dsToast('Regras de senha salvas'); renderSenha(); } catch (err) { fail(err); }
    };
  }

  // ------------------------------------------------------------------ regionais
  async function renderRegionais() {
    const box = $('#s176Reg [data-corpo]');
    if (!box) return;
    dsLoading(box, 3);
    let r;
    try { r = await api('/api/sistema-176/regionais'); } catch (err) { return dsError(box, err, renderRegionais); }
    const cartao = (x) => `<article class="ds-card f176-reg${x.ativo ? '' : ' inativa'}"><div class="ds-card-head"><strong>${E(x.nome)}</strong> ${x.ativo ? dsBadge('ativa', 'ok') : dsBadge('inativa', 'muted')}</div>
      ${x.descricao ? `<p class="muted">${E(x.descricao)}</p>` : ''}
      <p><b>Cidades (${x.cidades.length}):</b> ${x.cidades.map((c) => `${E(c.cidade)}/${E(c.uf)}`).join(', ') || '<span class="muted">nenhuma</span>'}</p>
      <p><b>Unidades (${x.unidades.length}):</b> ${x.unidades.map((u) => E(u.name)).join(', ') || '<span class="muted">nenhuma</span>'}</p>
      <div class="ds-toolbar"><button type="button" class="btn small" data-reg-ed="${x.id}">✏️ Editar</button><button type="button" class="btn small" data-reg-at="${x.id}">${x.ativo ? 'Desativar' : 'Reativar'}</button></div></article>`;
    box.innerHTML = `<p class="ds-hint">Regional é uma área de atendimento: junta cidades e unidades da empresa. Uma cidade e uma unidade ficam em só uma regional ativa. É um cadastro: não muda o que cada pessoa vê nem os preços.</p>
      <div class="ds-toolbar"><button type="button" class="btn primary" data-reg-nova>➕ Nova regional</button></div>
      <div class="ds-grid" id="f176RegLista"></div>
      ${r.unidades_sem_regional.length ? `<p class="ds-hint">Unidades ainda sem regional: ${r.unidades_sem_regional.map((u) => E(u.name)).join(', ')}.</p>` : ''}`;
    const lista = $('#f176RegLista');
    if (r.list.length) lista.innerHTML = r.list.map(cartao).join('');
    else dsEmpty(lista, { icone: '🗺️', titulo: 'Nenhuma regional cadastrada', texto: 'Crie a primeira para agrupar cidades e unidades.' });
    const form = (x) => {
      const ligadas = new Set((x?.unidades || []).map((u) => u.id));
      dialogo({ titulo: x ? `✏️ Regional ${E(x.nome)}` : '➕ Nova regional', corpo: `<div class="ds-form">
          <label class="ds-field ds-full"><span>Nome <span class="ds-req">*</span></span><input name="nome" maxlength="80" value="${E(x?.nome || '')}" required></label>
          <label class="ds-field ds-full"><span>Descrição</span><input name="descricao" maxlength="300" value="${E(x?.descricao || '')}"></label>
          <label class="ds-field ds-full"><span>Cidades</span><textarea name="cidades" rows="5" placeholder="Uma por linha, com a sigla do estado. Ex.:&#10;Cuiabá/MT&#10;Várzea Grande/MT">${E((x?.cidades || []).map((c) => `${c.cidade}/${c.uf}`).join('\n'))}</textarea><span class="ds-hint">Uma cidade por linha, no formato Cidade/UF.</span></label>
          <fieldset class="ds-field ds-full"><legend>Unidades desta regional</legend>${r.unidades.map((u) => `<label class="f176-check"><input type="checkbox" name="unidade" value="${u.id}" ${ligadas.has(u.id) ? 'checked' : ''}> ${E(u.name)}${u.cidade ? ` <small class="muted">${E(u.cidade)}${u.uf ? `/${E(u.uf)}` : ''}</small>` : ''}${u.active ? '' : ' <small class="muted">(inativa)</small>'}</label>`).join('') || '<span class="muted">Nenhuma unidade cadastrada (Empresas › Unidades).</span>'}</fieldset></div>`,
        aoSalvar: async (fd) => {
          const cidades = String(fd.get('cidades') || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
            const m = /^(.+?)\s*[/\-–,]\s*([A-Za-z]{2})$/.exec(l);
            if (!m) throw new Error(`Escreva "${l}" no formato Cidade/UF (ex.: Cuiabá/MT)`);
            return { cidade: m[1].trim(), uf: m[2].toUpperCase() };
          });
          const body = { nome: fd.get('nome'), descricao: fd.get('descricao'), cidades, unidade_ids: fd.getAll('unidade').map(Number) };
          await api(x ? `/api/sistema-176/regionais/${x.id}` : '/api/sistema-176/regionais', { method: x ? 'PUT' : 'POST', body });
          dsToast(x ? 'Regional alterada' : 'Regional criada'); renderRegionais();
        } });
    };
    box.onclick = async (e) => {
      if (e.target.closest('[data-reg-nova]')) return form(null);
      const ed = e.target.closest('[data-reg-ed]'); const at = e.target.closest('[data-reg-at]');
      if (ed) return form(r.list.find((x) => x.id === Number(ed.dataset.regEd)));
      if (at) {
        const x = r.list.find((y) => y.id === Number(at.dataset.regAt));
        if (x.ativo && !(await dsConfirm({ titulo: 'Desativar a regional?', texto: `"${x.nome}" sai das listas; as cidades e unidades dela ficam livres para outra regional. Dá para reativar depois.`, confirmar: 'Desativar' }))) return;
        try { await api(`/api/sistema-176/regionais/${x.id}`, { method: 'PUT', body: { ativo: !x.ativo } }); dsToast(x.ativo ? 'Regional desativada' : 'Regional reativada'); renderRegionais(); } catch (err) { fail(err); }
      }
    };
  }

  // ------------------------------------------------------------------ logo por empresa / CNPJ
  async function renderLogos() {
    const box = $('#s176Logo [data-corpo]');
    if (!box) return;
    dsLoading(box, 3);
    let r;
    try { r = await api('/api/sistema-176/logos'); } catch (err) { return dsError(box, err, renderLogos); }
    const kb = Math.round(r.max_bytes / 1024);
    const linha = (rotulo, sub, id, x) => `<tr><td><b>${E(rotulo)}</b>${sub ? `<br><small class="muted">${E(sub)}</small>` : ''}</td>
      <td>${x.marca_sal ? `${dsBadge('marca SAL oficial', 'brand')}<br><small class="muted">Não pode ser alterada</small>` : x.logo ? `<img class="f176-logo" alt="Logo próprio" src="/api/sistema-176/logos/arquivo?entity_id=${id ?? ''}&v=${x.logo.id}"><br><small class="muted">${x.logo.width}×${x.logo.height} px · ${brDT(x.logo.created_at)}</small>` : '<span class="muted">Sem logo: o documento sai sem logo</span>'}</td>
      <td class="ds-actions">${x.marca_sal ? '' : `<label class="btn small f176-up">📤 ${x.logo ? 'Trocar' : 'Enviar'} logo<input type="file" accept="image/png,image/jpeg" data-logo-up="${id ?? ''}" class="ds-sr"></label>${x.logo ? ` <button type="button" class="btn small danger" data-logo-del="${id ?? ''}">Retirar</button>` : ''}`}</td></tr>`;
    box.innerHTML = `<p class="ds-hint">Os documentos da SAL (fatura, contrato, reserva, pedido de compra, notificação, relatórios em PDF) levam o logo oficial da SAL, que não pode ser trocado. Empresa de outra marca pode ter o logo dela no mesmo lugar. PNG ou JPG, até ${kb} KB.</p>
      <div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Empresa / CNPJ</th><th>Logo nos documentos</th><th><span class="ds-sr">Ações</span></th></tr></thead><tbody>
      ${r.empresa.marca_sal ? '' : linha('Esta empresa (todos os CNPJs sem logo próprio)', '', null, r.empresa)}
      ${r.cnpjs.map((c) => linha(c.fantasia || c.razao, [c.fantasia ? c.razao : '', c.cnpj].filter(Boolean).join(' · '), c.id, c)).join('')}</tbody></table></div>`;
    box.onchange = async (e) => {
      const inp = e.target.closest('[data-logo-up]');
      if (!inp || !inp.files?.[0]) return;
      const fd = new FormData();
      fd.append('file', inp.files[0]);
      if (inp.dataset.logoUp) fd.append('entity_id', inp.dataset.logoUp);
      try { await api('/api/sistema-176/logos', { method: 'POST', body: fd }); dsToast('Logo guardado. Os próximos documentos já saem com ele.'); } catch (err) { fail(err); }
      renderLogos();
    };
    box.onclick = async (e) => {
      const del = e.target.closest('[data-logo-del]');
      if (!del) return;
      if (!(await dsConfirm({ titulo: 'Retirar o logo?', texto: 'Os próximos documentos deste emissor saem sem logo. Os já emitidos não mudam.', confirmar: 'Retirar', perigo: true }))) return;
      try { await api(`/api/sistema-176/logos?entity_id=${del.dataset.logoDel}`, { method: 'DELETE' }); dsToast('Logo retirado'); renderLogos(); } catch (err) { fail(err); }
    };
  }

  // =================================================================== FINANCEIRO: "parece parcela da apólice" na lista
  let sugFin = null; let sugFinEm = 0; let marcando = false;
  async function marcarFinanceiro() {
    const tab = $('#finTable');
    if (!tab || marcando || !tab.querySelector('tr[data-fin]')) return;
    marcando = true;
    try {
      if (!sugFin || Date.now() - sugFinEm > 20000) { sugFin = await api('/api/frente-176/financeiro/sugestoes-apolice'); sugFinEm = Date.now(); }
      for (const tr of tab.querySelectorAll('tr[data-fin]')) {
        const s = sugFin.sugestoes[tr.dataset.fin];
        if (!s || tr.querySelector('.f176-sug')) continue;
        const td = tr.children[1];
        if (!td) continue;
        td.insertAdjacentHTML('beforeend', `<div class="f176-sug" title="${E(s.texto)}">${dsBadge(s.policy_number ? `🛡️ parece parcela da apólice ${s.policy_number}` : '🛡️ parece parcela de apólice', 'warn')}
          ${sugFin.pode_ligar && s.policy_id ? `<button type="button" class="btn small" data-f176-ligar="${tr.dataset.fin}">Ligar à apólice</button>` : ''}<small class="muted">${E(s.motivo ? `${s.motivo}. ` : '')}Ligar evita contar o seguro em dobro no custo do carro.</small></div>`);
      }
    } catch { /* sem permissão ou sem Frota: a lista fica como sempre foi */ } finally { marcando = false; }
  }
  function ligarFinanceiro() {
    const tab = $('#finTable');
    if (!tab) return;
    new MutationObserver(() => { marcarFinanceiro(); }).observe(tab, { childList: true });
    tab.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-f176-ligar]');
      if (!b) return;
      e.stopPropagation();
      const s = sugFin?.sugestoes[b.dataset.f176Ligar];
      if (!s) return;
      if (!(await dsConfirm({ titulo: 'Ligar à apólice?', texto: `${s.texto}.\n\nO lançamento passa a ser pagamento da apólice ${s.policy_number}${s.insurer_name ? ` (${s.insurer_name})` : ''} e deixa de contar como pagamento a fornecedor do carro ${s.plate}. O valor não muda. Dá para desligar depois, na apólice.`, confirmar: 'Ligar' }))) return;
      try {
        await dsBusy(b, api(`/api/frota/lancamentos/${b.dataset.f176Ligar}/apolice`, { method: 'POST', body: { policy_id: s.policy_id } }));
        dsToast('Lançamento ligado à apólice'); sugFin = null;
        $('#finSearch')?.dispatchEvent(new Event('input', { bubbles: true })); // recarrega a lista
      } catch (err) { fail(err); }
    });
  }

  // =================================================================== RESERVA: PDF pelo WhatsApp
  function ligarReserva() {
    const orig = window.resvDocs175;
    if (typeof orig !== 'function' || orig.f176) return;
    const novo = async (d, reload) => {
      await orig(d, reload);
      const box = $('#cdDocs175'); const barra = box?.querySelector('.ds-toolbar');
      if (!barra || box.querySelector('[data-w176]')) return;
      let w;
      try { w = await api(`/api/frente-176/reservas/${d.id}/whatsapp`); } catch { return; }
      if (!$('#cdDocs175') || box.querySelector('[data-w176]')) return;
      if (w.pode_enviar && w.whatsapp_da_empresa) {
        barra.insertAdjacentHTML('beforeend', `<button type="button" class="btn small" data-w176${w.conectado ? '' : ' title="O WhatsApp não está conectado"'}>📲 Enviar PDF pelo WhatsApp</button>`);
        barra.querySelector('[data-w176]').onclick = () => enviarWhatsapp(d, w, reload);
      }
      if (w.envios.length) {
        box.insertAdjacentHTML('beforeend', `<details><summary>PDF enviado pelo WhatsApp (${w.envios.length})</summary><ul class="com-hist">${w.envios.map((s) => `<li><small class="muted">${brDT(s.created_at)} · ${E(s.user_name || '')}</small> → ${s.via === 'conversa' ? 'conversa do cliente' : E(fmtTel(s.phone) || 'número informado')} ${s.ok ? dsBadge('enviado', 'ok') : `${dsBadge('falhou', 'danger')} <small class="muted">${E(s.error || '')}</small>`}</li>`).join('')}</ul></details>`);
      }
    };
    novo.f176 = true;
    window.resvDocs175 = novo;
  }
  function enviarWhatsapp(d, w, reload) {
    if (!w.conectado) return dsToast('O WhatsApp não está conectado. Conecte em Ajustes (leia o QR Code) e tente de novo. Nada foi enviado.', 'warn');
    dialogo({ titulo: `📲 Enviar o PDF da reserva ${E(d.code)} pelo WhatsApp`, salvar: 'Enviar pelo WhatsApp', corpo: `<div class="ds-form">
        ${w.tem_conversa ? '<label class="f176-check ds-full"><input type="radio" name="destino" value="conversa" checked> Na conversa do WhatsApp ligada a este pedido</label><label class="f176-check ds-full"><input type="radio" name="destino" value="numero"> Em outro número</label>' : '<input type="hidden" name="destino" value="numero">'}
        <label class="ds-field ds-full"><span>WhatsApp do cliente (com DDD)</span><input type="tel" name="phone" inputmode="tel" autocomplete="off" value="${E(w.tem_conversa ? '' : w.telefone || '')}" placeholder="65 99999-0000"><span class="ds-hint">${w.tem_conversa ? 'Só preencha se escolher "outro número".' : 'Confira o número antes de enviar.'}</span></label>
        <p class="ds-hint ds-full">Vai o mesmo PDF do botão Imprimir, como documento. O envio fica no histórico do pedido com o seu nome.</p></div>`,
      aoSalvar: async (fd) => {
        const numero = fd.get('destino') === 'numero';
        const phone = String(fd.get('phone') || '').trim();
        if (numero && !phone) throw new Error('Informe o WhatsApp do cliente com DDD');
        if (!(await dsConfirm({ titulo: 'Enviar ao cliente?', texto: `O PDF da reserva ${d.code} vai ${numero ? `para o número ${phone}` : 'na conversa do cliente'} pelo WhatsApp.`, confirmar: 'Enviar' }))) return false;
        await api(`/api/frente-176/reservas/${d.id}/whatsapp`, { method: 'POST', body: { confirmo: true, ...(numero ? { phone } : {}) } });
        dsToast('PDF da reserva enviado pelo WhatsApp'); reload?.();
      } });
  }

  // =================================================================== início
  let pronto = false;
  function iniciar() {
    if (pronto || !state.me) return;
    pronto = true;
    botaoPrefs(); montarAba(); ligarFinanceiro(); ligarReserva();
    carregarPrefs(); conferirSenha();
  }
  ligarReserva();
  const espera = setInterval(() => { if (typeof state === 'object' && state.me) { clearInterval(espera); iniciar(); } }, 400);
})();
