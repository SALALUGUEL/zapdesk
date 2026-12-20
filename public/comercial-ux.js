// Frente 135 — UX dos módulos 🦁 Comercial, 📇 Clientes, 📥 Solicitações, 🏛️ Licitações, 📣 Marketing, Disparos e 🤝 Licenciados.
// Só apresentação e atalhos de uso; nenhuma regra comercial muda. Estilos em public/css/comercial.css.
//  • Tabelas dos diálogos desses módulos ganham rótulo por célula (data-label) para virarem cartões no celular.
//  • cxPrompt / cxEscolher: nomes antigos que repassam para dsPrompt / dsEscolher (public/ds.js) — 143.
//  • Cotar: busca no CADASTRO CENTRAL de clientes (CRM) para preencher o cliente — evita cadastro repetido
//    (o pedido continua sendo ligado ao cliente pelo telefone/CPF em src/crm/customers.js › linkReservation).
//  • Pedidos: faixa de indicadores (.ds-kpis) da lista carregada, com clique para filtrar a situação.
//  • Ficha do cliente: abas (Dados, Comercial, Financeiro, Atendimento, Relacionamento) — window.cxFichaAbas,
//    chamada no fim de openCrmDetail (app.js); os blocos que chegam depois (360º, e-mails, relacionamento) vão
//    para a aba certa sozinhos.
//  • 143: funil do CRM com arrastar e soltar (cxFunil), indicadores de Clientes e Licitações, selo de situação da
//    licitação (cxLcBadge) e o órgão ligado a um cliente PJ do CRM (cxOrgaoPicker).
// Usa os utilitários globais de app.js: $, $$, api, esc, money, fmtDocJs, fmtPhoneJs, com.
(() => {
  const DLGS = ['#comDlg', '#crmDlg', '#lcDlg', '#portalDlg', '#mktDlg', '#licenDlg', '#bcDlg'];
  const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ======================================================================= tabelas → cartões no celular
  // Tabelas de edição (várias caixas de texto por linha, como a Tabela de preços) ficam como estão (rolam de lado).
  function rotular(table) {
    if (table.dataset.cxNoStack != null) return;
    const rows = [...table.rows];
    if (!rows.length) return;
    let headRow = table.tHead?.rows[0] || null;
    if (!headRow && rows[0].cells.length && [...rows[0].cells].every((c) => c.tagName === 'TH')) { headRow = rows[0]; headRow.classList.add('cx-head'); }
    if (!headRow) return;
    const labels = [];
    for (const th of headRow.cells) { const n = th.colSpan || 1; for (let i = 0; i < n; i++) labels.push(th.textContent.trim().replace(/\s+/g, ' ')); }
    const body = rows.filter((r) => r !== headRow && !r.closest('thead'));
    const editavel = body.some((r) => r.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea').length > 2);
    if (editavel) { table.classList.remove('cx-stack'); return; }
    for (const r of body) {
      let col = 0;
      for (const td of r.cells) {
        if (td.tagName === 'TD' && td.dataset.label == null && !(td.colSpan > 1)) td.dataset.label = labels[col] || '';
        col += td.colSpan || 1;
      }
    }
    table.classList.add('cx-stack');
  }
  let pend = false;
  function varrer() {
    pend = false;
    for (const sel of DLGS) {
      const d = document.querySelector(sel);
      if (!d || !d.open) continue;
      d.querySelectorAll('table.table, table.ds-table').forEach(rotular);
    }
  }
  const agendar = () => { if (!pend) { pend = true; requestAnimationFrame(varrer); } };
  const obs = new MutationObserver(agendar);
  for (const sel of DLGS) { const d = document.querySelector(sel); if (d) obs.observe(d, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] }); }

  // ======================================================================= diálogos (143: agora são os do padrão)
  // cxPrompt / cxEscolher ficaram só como NOMES ANTIGOS, para os módulos que já os chamam (rent.js, contratos-extra.js,
  // licitacoes-tender.js…): repassam direto para dsPrompt (com valor sugerido) e dsEscolher (lista de opções) de public/ds.js.
  // Código novo deve chamar dsPrompt / dsEscolher.
  window.cxPrompt = (o = {}) => window.dsPrompt({ obrigatorio: false, ...o, valor: o.valor == null ? '' : String(o.valor) });
  // opções no formato antigo { value, label } ou no do padrão { valor, rotulo }; o "rotulo" da pergunta vira texto do diálogo
  window.cxEscolher = (o = {}) => window.dsEscolher({
    ...o,
    texto: [o.texto, o.rotulo].filter(Boolean).join('\n'),
    opcoes: (o.opcoes || []).map((x) => ({ valor: x.valor ?? x.value, rotulo: x.rotulo ?? x.label, dica: x.dica })),
  });

  // ======================================================================= 🦁 Cotar: buscar no cadastro central
  function buscaCliente() {
    const f = document.getElementById('comQuote');
    const nome = f?.elements.customer_name;
    if (!nome || f.querySelector('.cx-busca')) return;
    const box = document.createElement('div');
    box.className = 'cx-busca';
    box.innerHTML = `<label class="ds-field"><span>🔎 Cliente já cadastrado?</span>
      <input type="search" data-cx-q placeholder="Procure por nome, CPF/CNPJ, telefone ou e-mail" autocomplete="off" aria-autocomplete="list" />
      <span class="ds-hint">Escolher um cliente do cadastro preenche os campos abaixo e evita cadastro repetido.</span></label>
      <div class="cx-busca-lista hidden" role="listbox"></div>`;
    nome.closest('.com-grid2')?.before(box);
    const q = box.querySelector('[data-cx-q]');
    const lista = box.querySelector('.cx-busca-lista');
    let t; let ult = [];
    const fechar = () => lista.classList.add('hidden');
    q.addEventListener('input', () => {
      clearTimeout(t);
      const termo = q.value.trim();
      if (termo.length < 2) { fechar(); return; }
      t = setTimeout(async () => {
        let r;
        try { r = await api(`/api/crm/customers?q=${encodeURIComponent(termo)}&limit=8`); } catch (err) {
          if (/permiss|acesso/i.test(err.message)) { box.remove(); return; }
          lista.innerHTML = `<div class="ds-error" style="padding:10px">${escH(err.message)}</div>`; lista.classList.remove('hidden'); return;
        }
        ult = (r.list || []).filter((c) => !c.anonymized_at);
        lista.innerHTML = ult.length ? ult.map((c, i) => `<button type="button" role="option" data-cx-i="${i}"><b>${escH(c.name)}</b>${c.type === 'pj' ? ' <small>PJ</small>' : ''}<br>
          <small>${escH([fmtDocJs(c.doc), fmtPhoneJs(c.phone), c.email, [c.city, c.state].filter(Boolean).join('/')].filter(Boolean).join(' · '))}</small></button>`).join('')
          : '<div class="muted" style="padding:10px 12px">Nenhum cliente encontrado. Preencha os campos abaixo: o cadastro é criado quando o pedido for gerado.</div>';
        lista.classList.remove('hidden');
      }, 250);
    });
    lista.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cx-i]'); if (!b) return;
      const c = ult[Number(b.dataset.cxI)];
      f.elements.customer_name.value = c.name || '';
      if (c.phone) f.elements.customer_phone.value = fmtPhoneJs(c.phone);
      if (c.doc) f.elements.customer_doc.value = fmtDocJs(c.doc);
      if (c.email) f.elements.customer_email.value = c.email;
      q.value = ''; fechar();
      window.dsToast?.(`Cliente do cadastro: ${c.name}`, 'info');
    });
    q.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
    document.addEventListener('click', (e) => { if (!box.contains(e.target)) fechar(); });
  }

  // ======================================================================= 🦁 Pedidos: indicadores da lista
  const AGUARDANDO = ['solicitada', 'em_analise', 'docs_pendentes', 'correcao'];
  const APROVADOS = ['aprovada', 'aguardando_pagamento', 'confirmada'];
  function kpisPedidos() {
    const pane = document.getElementById('comList');
    const tbl = document.getElementById('clTable');
    if (!pane || !tbl || typeof com === 'undefined' || !Array.isArray(com.list)) return;
    let k = pane.querySelector('.cx-kpis');
    if (!k) { k = document.createElement('div'); k.className = 'ds-kpis cx-kpis'; pane.querySelector('.rep-filters')?.after(k); }
    const st = document.getElementById('clStatus')?.value || '';
    const l = com.list;
    const n = (arr) => l.filter((x) => arr.includes(x.status)).length;
    const total = l.reduce((a, x) => a + (APROVADOS.includes(x.status) ? Number(x.total_cents) || 0 : 0), 0);
    const kpi = (rot, val, filtro, title) => `<button type="button" class="ds-kpi${filtro != null && st === filtro ? ' on' : ''}" ${filtro != null ? `data-cx-st="${filtro}"` : ''} title="${escH(title)}"><span class="ds-kpi-label">${rot}</span><strong class="ds-kpi-value ds-num">${val}</strong></button>`;
    k.innerHTML = kpi('Pedidos na lista', l.length, '', 'Mostrar todas as situações')
      + kpi('Aguardando decisão', n(AGUARDANDO), st && AGUARDANDO.includes(st) ? st : 'solicitada', 'Aguardando análise, em análise, documentos pendentes ou correção')
      + kpi('Aprovados ou confirmados', n(APROVADOS), st && APROVADOS.includes(st) ? st : 'aprovada', 'Aprovados, aguardando pagamento ou confirmados')
      + kpi('Valor aprovado na lista', money(total), null, 'Soma dos pedidos aprovados, aguardando pagamento ou confirmados da lista');
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#comList [data-cx-st]'); if (!b) return;
    const s = document.getElementById('clStatus'); if (!s) return;
    s.value = b.dataset.cxSt; s.dispatchEvent(new Event('change'));
  });
  const tbl = document.getElementById('clTable');
  if (tbl) new MutationObserver(() => kpisPedidos()).observe(tbl, { childList: true });

  // ======================================================================= 📇 Ficha do cliente em abas
  const ABAS = [
    ['dados', '📋 Dados'],
    ['comercial', '🚗 Comercial'],
    ['financeiro', '💰 Financeiro'],
    ['atendimento', '💬 Atendimento'],
    ['relacionamento', '🤝 Relacionamento'],
  ];
  // em que aba fica cada bloco: pelo id, ou pelo título (primeiro <b>) do cartão
  const POR_ID = { cdcDocs: 'dados', cdcPortais: 'dados', cdcEmail: 'atendimento', cdcRel: 'relacionamento', cdc360: 'relacionamento' };
  const POR_TITULO = [
    [/^(Contatos|Condutores)/i, 'dados'],
    [/^(Reservas|Oportunidades|📄 Contratos|🚗 Reservas)/i, 'comercial'],
    [/(Faturas|Multas|Financeiro)/i, 'financeiro'],
    [/^(Lembretes|Histórico|💬 Conversas|🌐 Solicitações|📋 Tarefas|⭐ Avaliações|🕒 Linha do tempo)/i, 'atendimento'],
    [/^(🎯 Origem)/i, 'relacionamento'],
  ];
  function abaDe(card) {
    if (card.dataset.cxAba) return card.dataset.cxAba;
    if (POR_ID[card.id]) return POR_ID[card.id];
    const t = (card.querySelector(':scope > b, :scope > .row b, :scope > div > b')?.textContent || '').trim();
    for (const [re, aba] of POR_TITULO) if (re.test(t)) return aba;
    return 'dados';
  }
  function contar(root) {
    for (const [k] of ABAS) {
      const tab = root.querySelector(`.cx-ficha-tabs [data-cx-aba="${k}"]`);
      const p = root.querySelector(`.cx-panel[data-cx-panel="${k}"]`);
      if (tab && p) tab.classList.toggle('hidden', !p.children.length);
    }
  }
  function arrumar(root) {
    const panels = Object.fromEntries([...root.querySelectorAll('.cx-panel')].map((p) => [p.dataset.cxPanel, p]));
    if (!panels.dados) return;
    // cartões soltos (fora dos painéis) vão para a aba certa
    root.querySelectorAll(':scope > .com-card, :scope > .com-d-grid > div > .com-card, :scope > .com-d-grid > .com-card').forEach((c) => {
      (panels[abaDe(c)] || panels.dados).appendChild(c);
    });
    root.querySelector(':scope > .com-d-grid:empty')?.remove();
    contar(root);
  }
  window.cxFichaAbas = (d) => {
    const root = document.getElementById('crmDetail');
    if (!root || root.querySelector('.cx-ficha-tabs')) return;
    const nav = document.createElement('nav');
    nav.className = 'ds-tabs cx-ficha-tabs';
    nav.setAttribute('role', 'tablist');
    nav.innerHTML = ABAS.map(([k, l], i) => `<button type="button" class="ds-tab${i === 0 ? ' active' : ''}" role="tab" data-cx-aba="${k}">${l}</button>`).join('');
    const wrap = document.createElement('div');
    wrap.className = 'cx-panels';
    wrap.innerHTML = ABAS.map(([k], i) => `<section class="cx-panel${i === 0 ? '' : ' hidden'}" role="tabpanel" data-cx-panel="${k}"></section>`).join('');
    const kp = root.querySelector('.cx-kpis');
    (kp || root.querySelector('.cx-ficha-head') || root.firstElementChild)?.after(nav);
    nav.after(wrap);
    // reaproveita a aba aberta antes (mesmo cliente recarregado depois de salvar algo)
    const keep = root.dataset.cxAbaCli === String(d?.id) ? root.dataset.cxAbaAtual : null;
    root.dataset.cxAbaCli = String(d?.id ?? '');
    nav.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cx-aba]'); if (!b) return;
      nav.querySelectorAll('.ds-tab').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', x === b ? 'true' : 'false'); });
      wrap.querySelectorAll('.cx-panel').forEach((p) => p.classList.toggle('hidden', p.dataset.cxPanel !== b.dataset.cxAba));
      root.dataset.cxAbaAtual = b.dataset.cxAba;
    });
    arrumar(root);
    root._cxObs?.disconnect(); // um observador só por ficha (a ficha é redesenhada a cada abertura)
    root._cxObs = new MutationObserver(() => arrumar(root));
    root._cxObs.observe(root, { childList: true });
    const alvo = keep && nav.querySelector(`[data-cx-aba="${keep}"]`);
    if (alvo) alvo.click(); else root.dataset.cxAbaAtual = 'dados';
    if (d?.type === 'pj') orgaoPublico(d); // 143
  };
  // 143: cliente PJ que é órgão público — licitações e contratos públicos ligados a ele (quem não vê Licitações não recebe o bloco)
  async function orgaoPublico(d) {
    let r;
    try { r = await api(`/api/licitacoes/por-cliente/${d.id}`); } catch { return; }
    if (!r.bids.length && !r.contracts.length) return;
    const root = document.getElementById('crmDetail');
    if (!root || root.dataset.cxAbaCli !== String(d.id) || root.querySelector('#cdcGov')) return;
    const card = document.createElement('div');
    card.className = 'com-card'; card.id = 'cdcGov'; card.dataset.cxAba = 'comercial';
    const dt = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
    card.innerHTML = `<b>🏛️ Licitações e contratos públicos</b>
      ${r.bids.length ? `<ul class="com-hist">${r.bids.map((x) => `<li><button type="button" class="link" data-cx-gbid="${x.id}">📑 ${escH([x.modality, x.number].filter(Boolean).join(' ') || x.organ)}</button> ${window.cxLcBadge ? window.cxLcBadge(x) : escH(x.status_label)}${x.session_at ? ` <small class="muted">sessão ${dt(x.session_at)}</small>` : ''}</li>`).join('')}</ul>` : ''}
      ${r.contracts.length ? `<ul class="com-hist">${r.contracts.map((c) => `<li><button type="button" class="link" data-cx-gcon="${c.id}">📄 Contrato ${escH(c.number || 's/ nº')}</button> ${window.dsBadge ? window.dsBadge(c.status_label, c.status === 'vigente' ? 'ok' : 'muted') : escH(c.status_label)} <small class="muted">${dt(c.start_date)} → ${dt(c.end_date)}${c.monthly_cents != null ? ` · ${money(c.monthly_cents)}/mês` : ''}</small></li>`).join('')}</ul>` : ''}`;
    card.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cx-gbid]'); const c = e.target.closest('[data-cx-gcon]');
      if (b && typeof openLcBid === 'function') openLcBid(Number(b.dataset.cxGbid));
      if (c && typeof openLcCon === 'function') openLcCon(Number(c.dataset.cxGcon));
    });
    (window.cxFichaPainel('comercial') || root).appendChild(card);
    window.cxFichaContar();
  }
  // painel onde um módulo deve pôr o seu bloco (crm360.js usa para repartir a visão 360º)
  window.cxFichaPainel = (aba) => document.querySelector(`#crmDetail .cx-panel[data-cx-panel="${aba}"]`);
  window.cxFichaContar = () => { const r = document.getElementById('crmDetail'); if (r) contar(r); };

  // ======================================================================= 📇 Funil do CRM: arrastar e soltar (143)
  // Mover o cartão só troca o valor do <select> de etapa que já existe no cartão e dispara o "change": a gravação continua
  // sendo a de bindOppSelects (app.js) → PUT /api/crm/opportunities/:id (auditada: crm.oportunidade_etapa), inclusive o
  // motivo obrigatório da perda. Alternativas ao mouse: a caixa de etapa (teclado), botão "Mover para…" (celular) e Ctrl+← / Ctrl+→ no cartão.
  window.cxFunil = (kanban, stages) => {
    if (!kanban) return;
    const ordem = Object.keys(stages || {});
    let ajuda = document.getElementById('cxFunilAjuda');
    if (!ajuda) {
      ajuda = document.createElement('p'); ajuda.id = 'cxFunilAjuda'; ajuda.className = 'ds-sr';
      ajuda.textContent = 'Para mudar a etapa: arraste o cartão para outra coluna, escolha na caixa de etapa do cartão (no celular, botão Mover para) ou, com o cartão em foco, Ctrl + seta para a esquerda ou para a direita.';
      kanban.before(ajuda);
    }
    let vivo = document.getElementById('cxFunilVivo');
    if (!vivo) { vivo = document.createElement('div'); vivo.id = 'cxFunilVivo'; vivo.className = 'ds-sr'; vivo.setAttribute('aria-live', 'polite'); kanban.before(vivo); }
    const mover = (card, etapa) => {
      const sel = card?.querySelector('select[data-opp]');
      if (!sel || !etapa || sel.value === etapa || !stages[etapa]) return;
      sel.value = etapa;
      vivo.textContent = `Movendo para ${stages[etapa]}…`;
      sel.dispatchEvent(new Event('change'));
    };
    kanban.querySelectorAll('[data-opp-card]').forEach((card) => {
      const sel = card.querySelector('select[data-opp]');
      if (!sel) { card.removeAttribute('draggable'); return; }
      sel.classList.add('cx-funil-sel');
      sel.setAttribute('aria-label', 'Etapa da oportunidade');
      if (!card.querySelector('[data-cx-mover]')) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn small cx-funil-mover'; b.dataset.cxMover = ''; b.textContent = '↔️ Mover para…';
        sel.after(b);
      }
      card.addEventListener('dragstart', (e) => {
        if (e.target.closest('a, select, button')) { e.preventDefault(); return; }
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', card.dataset.oppCard);
        card.classList.add('cx-arrastando');
      });
      card.addEventListener('dragend', () => { card.classList.remove('cx-arrastando'); kanban.querySelectorAll('.cx-drop-alvo').forEach((c) => c.classList.remove('cx-drop-alvo')); });
      card.addEventListener('keydown', (e) => {
        if (e.target !== card || !(e.ctrlKey || e.metaKey) || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        const i = ordem.indexOf(sel.value) + (e.key === 'ArrowRight' ? 1 : -1);
        if (i >= 0 && i < ordem.length) mover(card, ordem[i]);
      });
    });
    kanban.querySelectorAll('.crm-col[data-stage]').forEach((col) => {
      col.addEventListener('dragover', (e) => { if (![...e.dataTransfer.types].includes('text/plain')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('cx-drop-alvo'); });
      col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('cx-drop-alvo'); });
      col.addEventListener('drop', (e) => {
        e.preventDefault(); col.classList.remove('cx-drop-alvo');
        const id = e.dataTransfer.getData('text/plain');
        const card = kanban.querySelector(`[data-opp-card="${CSS.escape(id)}"]`);
        if (card && card.closest('.crm-col') !== col) mover(card, col.dataset.stage);
      });
    });
    if (!kanban.dataset.cxFunil) {
      kanban.dataset.cxFunil = '1';
      kanban.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-cx-mover]'); if (!b) return;
        const card = b.closest('[data-opp-card]'); const sel = card?.querySelector('select[data-opp]'); if (!sel) return;
        const titulo = card.querySelector('[data-cust] b')?.textContent || 'Oportunidade';
        const etapa = await window.dsEscolher({ titulo: 'Mover para…', texto: `${titulo}: escolha a nova etapa do funil.`, confirmar: 'Mover',
          opcoes: [...sel.options].map((o) => ({ valor: o.value, rotulo: o.textContent, dica: o.value === sel.value ? 'etapa atual' : '' })), valor: sel.value });
        if (etapa != null) mover(card, etapa);
      });
    }
  };

  // 146: depois de mover a etapa no funil, o aviso traz "Desfazer" por ~8 s: volta a etapa anterior pela mesma rota
  // PUT /api/crm/opportunities/:id (auditada: crm.oportunidade_etapa). Chamado por bindOppSelects (app.js) só depois de gravar;
  // devolve true quando mostrou o aviso (fora do funil, devolve false e fica o aviso de sempre). Voltar para "Perdido" usa o
  // motivo já gravado; desfazer "Ganho" não volta a situação do cliente (lead → cliente), que é só informativa.
  const DESFAZER_MS = 8000;
  window.cxFunilDesfazer = (sel, antes, depois) => {
    const kanban = sel?.closest?.('#crmKanban');
    if (!kanban || !antes || antes === sel.value) return false;
    const nome = (v) => [...sel.options].find((o) => o.value === v)?.textContent || v;
    const id = sel.dataset.opp; const agora = sel.value;
    const titulo = sel.closest('[data-opp-card]')?.querySelector('[data-cust] b')?.textContent || 'Oportunidade';
    const vivo = document.getElementById('cxFunilVivo');
    if (vivo) vivo.textContent = `${titulo}: ${nome(antes)} → ${nome(agora)}. Use Desfazer no aviso para voltar.`;
    window.dsToast(`${titulo}: ${nome(antes)} → ${nome(agora)}`, 'ok', { duracao: DESFAZER_MS, acao: { texto: '↩️ Desfazer', fn: async () => {
      try {
        await api(`/api/crm/opportunities/${id}`, { method: 'PUT', body: { stage: antes } });
        window.dsToast(`${titulo} voltou para ${nome(antes)}`, 'info');
        if (vivo) vivo.textContent = `${titulo} voltou para ${nome(antes)}.`;
      } catch (err) { window.dsToast(err.message, 'danger'); }
      if (typeof depois === 'function') depois();
    } } });
    return true;
  };

  // ======================================================================= 📇 Clientes e 🏛️ Licitações: faixa de indicadores (143)
  const kpiBtn = (rot, val, attrs = '', on = false, title = '') => `<button type="button" class="ds-kpi" ${attrs} aria-pressed="${on ? 'true' : 'false'}" title="${escH(title)}"><span class="ds-kpi-label">${rot}</span><strong class="ds-kpi-value ds-num">${val}</strong></button>`;
  const kpiDiv = (rot, val, cls = '', title = '') => `<div class="ds-kpi ${cls}" title="${escH(title)}"><span class="ds-kpi-label">${rot}</span><strong class="ds-kpi-value ds-num">${val}</strong></div>`;
  function faixa(antesDe, cls) {
    if (!antesDe) return null;
    const host = antesDe.closest('.table-wrap, .ds-table-wrap') || antesDe;
    let k = host.parentElement.querySelector(`:scope > .${cls}`);
    if (!k) { k = document.createElement('div'); k.className = `ds-kpis rolar cx-kpis ${cls}`; host.before(k); }
    return k;
  }
  /** Lista de clientes: contagem da lista carregada por situação; clicar filtra a situação (o mesmo filtro da tela). */
  window.cxKpisClientes = (list, stages = {}) => {
    const k = faixa(document.getElementById('crmTable'), 'cx-kpis-cli'); if (!k) return;
    const st = document.getElementById('crmStage')?.value || '';
    const n = (s) => list.filter((c) => c.stage === s).length;
    k.innerHTML = kpiBtn('Clientes na lista', list.length, 'data-cx-cli=""', !st, 'Mostrar todas as situações')
      + Object.entries(stages).map(([s, l]) => kpiBtn(escH(l), n(s), `data-cx-cli="${escH(s)}"`, st === s, `Filtrar: ${l}`)).join('')
      + kpiDiv('Empresas (PJ)', list.filter((c) => c.type === 'pj').length, 'info')
      + kpiDiv('Com negócio aberto', list.filter((c) => c.open_opps).length, 'ok', 'Clientes com oportunidade aberta no funil');
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.cx-kpis-cli [data-cx-cli]'); if (!b) return;
    const s = document.getElementById('crmStage'); if (!s) return;
    s.value = b.dataset.cxCli; s.dispatchEvent(new Event('change'));
  });
  /** Lista de licitações: indicadores da lista carregada (só leitura). */
  window.cxKpisLicitacoes = (list) => {
    const k = faixa(document.getElementById('lcBidTable'), 'cx-kpis-lc'); if (!k) return;
    const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cuiaba' });
    const em7 = new Date(Date.now() + 7 * 86400000).toLocaleDateString('sv-SE', { timeZone: 'America/Cuiaba' });
    const sessoes = list.filter((x) => x.session_at && x.session_at.slice(0, 10) >= hoje && x.session_at.slice(0, 10) <= em7).length;
    const urgentes = list.filter((x) => (x.alerts || []).some((a) => a.level === 'vencido')).length;
    const soma = (f) => list.reduce((a, x) => a + (Number(x[f]) || 0), 0);
    const brl = (c) => (window.dsMoney ? window.dsMoney(c) : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
    k.innerHTML = kpiDiv('Licitações na lista', list.length)
      + kpiDiv('Sessões em 7 dias', sessoes, sessoes ? 'warn' : '')
      + kpiDiv('Com prazo vencendo', urgentes, urgentes ? 'danger' : 'ok', 'Prazo de hoje/amanhã ou já passado')
      + kpiDiv('Ganhas na lista', list.filter((x) => x.status === 'ganha').length, 'ok')
      + kpiDiv('Valor estimado (soma)', brl(soma('estimated_cents')), 'info')
      + kpiDiv('Nosso valor (soma)', brl(soma('our_cents')), 'info');
  };
  /** Situação da licitação como selo do padrão. */
  const LC_TIPO = { prospeccao: 'muted', analise: 'info', proposta: 'info', disputa: 'warn', habilitacao: 'warn', recurso: 'orange', ganha: 'ok', perdida: 'danger', desistida: 'muted', cancelada: 'muted' };
  window.cxLcBadge = (x) => (window.dsBadge ? window.dsBadge(x.status_label || x.status, LC_TIPO[x.status] || 'muted') : escH(x.status_label || x.status));

  // ======================================================================= 🏛️ Órgão = cliente PJ do CRM (143)
  // Junto do campo "Órgão" (texto livre, que continua valendo), uma busca no cadastro central: só clientes PJ ativos da
  // empresa (GET /api/licitacoes/orgaos). Escolher grava customer_id e preenche o texto; "Desligar" volta ao texto livre.
  window.cxOrgaoPicker = (form, x = {}) => {
    const organ = form?.elements?.organ; if (!organ || form.querySelector('.cx-orgao')) return;
    const box = document.createElement('div');
    box.className = 'cx-orgao lc-wide';
    box.innerHTML = `<input type="hidden" name="customer_id" value="${escH(x.customer_id || '')}">
      <div class="cx-orgao-lig"></div>
      <label class="ds-field"><span>🔗 Órgão já cadastrado no CRM (cliente PJ)?</span>
        <input type="search" data-cx-oq placeholder="Procure por nome ou CNPJ" autocomplete="off" aria-autocomplete="list">
        <span class="ds-hint">Ligar ao cadastro junta a licitação e o contrato na ficha do órgão. Sem cadastro, vale o texto do campo “Órgão”.</span></label>
      <div class="cx-busca-lista hidden" role="listbox" aria-label="Órgãos encontrados"></div>`;
    organ.closest('label').before(box);
    const hid = box.querySelector('[name=customer_id]'); const lig = box.querySelector('.cx-orgao-lig');
    const q = box.querySelector('[data-cx-oq]'); const lista = box.querySelector('.cx-busca-lista');
    const pinta = (c) => {
      lig.innerHTML = c ? `<span class="ds-badge info">🔗 Ligado ao CRM</span> <b>${escH(c.name)}</b>${c.doc ? ` <small class="muted">${escH(typeof fmtDocJs === 'function' ? fmtDocJs(c.doc) : c.doc)}</small>` : ''} <button type="button" class="btn small ghost" data-cx-odesl>Desligar</button>` : '';
      lig.classList.toggle('hidden', !c);
    };
    pinta(x.customer || null);
    let t; let ult = [];
    const fechar = () => lista.classList.add('hidden');
    q.addEventListener('input', () => {
      clearTimeout(t); const termo = q.value.trim();
      if (termo.length < 2) { fechar(); return; }
      t = setTimeout(async () => {
        try { ult = (await api(`/api/licitacoes/orgaos?q=${encodeURIComponent(termo)}`)).list || []; } catch (err) { lista.innerHTML = `<div class="ds-error" style="padding:10px">${escH(err.message)}</div>`; lista.classList.remove('hidden'); return; }
        lista.innerHTML = ult.length ? ult.map((c, i) => `<button type="button" role="option" data-cx-oi="${i}"><b>${escH(c.name)}</b>${c.trade_name ? ` <small>${escH(c.trade_name)}</small>` : ''}<br><small>${escH([typeof fmtDocJs === 'function' ? fmtDocJs(c.doc) : c.doc, [c.city, c.state].filter(Boolean).join('/')].filter(Boolean).join(' · '))}</small></button>`).join('')
          : '<div class="muted" style="padding:10px 12px">Nenhum cliente PJ com esse nome ou CNPJ. Escreva o órgão no campo abaixo (ou cadastre-o no 📇 CRM como empresa).</div>';
        lista.classList.remove('hidden');
      }, 250);
    });
    lista.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cx-oi]'); if (!b) return;
      const c = ult[Number(b.dataset.cxOi)];
      hid.value = c.id; organ.value = c.name; pinta(c); q.value = ''; fechar();
    });
    lig.addEventListener('click', (e) => { if (e.target.closest('[data-cx-odesl]')) { hid.value = ''; pinta(null); q.focus(); } });
    q.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
    form.addEventListener('click', (e) => { if (!box.contains(e.target)) fechar(); });
  };

  // ======================================================================= ligar
  const iniciar = () => { buscaCliente(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
