// Frente 135 — UX dos módulos 🦁 Comercial, 📇 Clientes, 📥 Solicitações, 🏛️ Licitações, 📣 Marketing, Disparos e 🤝 Licenciados.
// Só apresentação e atalhos de uso; nenhuma regra comercial muda. Estilos em public/css/comercial.css.
//  • Tabelas dos diálogos desses módulos ganham rótulo por célula (data-label) para virarem cartões no celular.
//  • cxPrompt / cxEscolher: dsPrompt (public/ds.js) com valor sugerido ou com uma lista de opções, no lugar de prompt().
//  • Cotar: busca no CADASTRO CENTRAL de clientes (CRM) para preencher o cliente — evita cadastro repetido
//    (o pedido continua sendo ligado ao cliente pelo telefone/CPF em src/crm/customers.js › linkReservation).
//  • Pedidos: faixa de indicadores (.ds-kpis) da lista carregada, com clique para filtrar a situação.
//  • Ficha do cliente: abas (Dados, Comercial, Financeiro, Atendimento, Relacionamento) — window.cxFichaAbas,
//    chamada no fim de openCrmDetail (app.js); os blocos que chegam depois (360º, e-mails, relacionamento) vão
//    para a aba certa sozinhos.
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

  // ======================================================================= diálogos (sobre o dsPrompt do padrão)
  const ultimoCampo = () => [...document.querySelectorAll('dialog[open] textarea[data-v]')].pop();
  // valor sugerido já escrito no campo (substitui prompt('texto', 'padrão'))
  window.cxPrompt = (o = {}) => {
    const p = window.dsPrompt({ obrigatorio: false, ...o });
    const v = ultimoCampo();
    if (v) { if (o.valor != null) { v.value = String(o.valor); v.select(); } if (o.linhas) v.rows = o.linhas; if (o.inputmode) v.setAttribute('inputmode', o.inputmode); }
    return p;
  };
  // escolher de uma lista (substitui os prompt('1 — …\n2 — …') de digitar número). Devolve o value escolhido ou null.
  window.cxEscolher = (o = {}) => {
    const opcoes = o.opcoes || [];
    const p = window.dsPrompt({ rotulo: o.rotulo || 'Escolha', obrigatorio: true, ...o });
    const v = ultimoCampo();
    if (v) {
      const s = document.createElement('select');
      s.innerHTML = opcoes.map((x) => `<option value="${escH(x.value)}">${escH(x.label)}</option>`).join('');
      if (o.valor != null) s.value = String(o.valor);
      v.value = s.value; v.hidden = true;
      s.onchange = () => { v.value = s.value; };
      v.after(s); s.focus();
    }
    return p.then((r) => (r == null ? null : r));
  };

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
  };
  // painel onde um módulo deve pôr o seu bloco (crm360.js usa para repartir a visão 360º)
  window.cxFichaPainel = (aba) => document.querySelector(`#crmDetail .cx-panel[data-cx-panel="${aba}"]`);
  window.cxFichaContar = () => { const r = document.getElementById('crmDetail'); if (r) contar(r); };

  // ======================================================================= ligar
  const iniciar = () => { buscaCliente(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
