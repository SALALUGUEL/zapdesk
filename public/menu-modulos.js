// Painel por MÓDULOS no centro da tela (computador, a partir de 801px).
//  - Sem conversa aberta, o centro mostra os módulos em cartões (Atendimento, Comercial, Operação, Financeiro,
//    Pessoas, Gestão), cada um com as suas opções. O chat fica na lateral esquerda, com os filtros
//    (Fila, Minhas, Todas…) em cima da lista. A barra de ícones da esquerda some no computador.
//  - Os botões ORIGINAIS (#btnFrota, #btnFin…) continuam no HTML, com os mesmos cliques, permissões e contadores:
//    aqui só criamos atalhos que clicam neles e copiam se estão visíveis e o número do contador.
//  - Barra de cima: 🏠 Módulos (fecha a conversa e volta para os módulos) e ⚙️ Ajustes.
//  - No celular (até 800px) nada muda: a barra de baixo continua igual.
(() => {
  const MODULOS = [
    { id: 'atendimento', icone: '💬', nome: 'Atendimento', desc: 'Conversas, solicitações do site e e-mail', itens: ['#btnTeam', '#btnNew', '#btnPortal', '#btnEmail'] },
    { id: 'comercial', icone: '🦁', nome: 'Comercial', desc: 'Cotações, reservas, contratos e clientes', itens: ['#btnCom', '#btnCrm', '#btnMkt', '#btnBroadcast', '#btnLic', '#btnFleet'] },
    { id: 'operacao', icone: '🚗', nome: 'Operação', desc: 'Frota, estoque e patrimônio', itens: ['#btnFrota', '#btnCompras', '#btnPat', '#btnPat170', '#btnLv186'] },
    { id: 'financeiro', icone: '💰', nome: 'Financeiro', desc: 'Contas, faturas, contabilidade e fiscal', itens: ['#btnFin', '#btnFat', '#btnDesp', '#btnCtb', '#btnFis', '#btnOrc'] },
    { id: 'pessoas', icone: '👥', nome: 'Pessoas', desc: 'RH, treinamento e tarefas', itens: ['#btnRh', '#btnQual', '#btnTask'] },
    { id: 'gestao', icone: '🏛️', nome: 'Gestão', desc: 'Diretoria, aprovações, jurídico e controles', itens: ['#btnDir', '#btnAlc', '#btnGov', '#btnJur', '#btnCmp', '#btnInt', '#btnLicenciados', '#btnGed', '#btnMig'] },
    { id: 'ajuda', icone: '📘', nome: 'Ajuda', desc: 'Manual da plataforma: como usar cada tela', itens: ['#btnManual'] }, // 185
  ];
  window.MODULOS_SAL = MODULOS; // 166: grupos dos módulos para a busca global (public/busca-global.js)
  const $ = (s, r = document) => r.querySelector(s);
  const rail = $('#rail');
  const host = $('#emptyState');
  if (!rail || !host) return;
  document.body.classList.add('modulos-centro');

  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const textoDe = (el, sel) => (el.querySelector(sel)?.textContent || '').trim();
  // "Frota: veículos, manutenções…" → "veículos, manutenções…"
  const descricao = (el) => { const t = el.getAttribute('title') || ''; const i = t.indexOf(':'); return i > 0 ? t.slice(i + 1).trim() : (t.trim() !== textoDe(el, '.rl') ? t.trim() : ''); };
  const visivel = (el) => !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none';
  const contador = (el) => { const c = el.querySelector('.rc'); const n = c && !c.classList.contains('hidden') ? c.textContent.trim() : ''; return n && n !== '0' ? n : ''; };

  // ------------------------------------------------------------ cartões dos módulos (centro no computador; tela cheia no celular)
  // No celular os botões do rail têm .desk-only (escondidos pelo CSS), então ali só contam .hidden e .admin-only.
  const visivelMob = (el) => !el.classList.contains('hidden') && !(el.classList.contains('admin-only') && !document.body.classList.contains('is-admin'));
  const atalhos = []; // { orig, tile, card, mob }
  // 127: licenciado com a opção global "bloquear módulos" ligada — os cartões dos módulos fora do plano somem (o servidor já
  // recusa com MODULO_FORA_DO_PLANO). Botão do rail → módulo do plano (mesmas chaves de ROTAS_MODULO, src/licenciamento-regras.js).
  // Opção desligada, empresa principal ou equipe da matriz: GET /api/licenciamento/meu-plano diz esconder_modulos=false e nada muda.
  const PLANO_BTN = { btnCom: 'comercial', btnCrm: 'crm', btnPortal: 'solicitacoes', btnFrota: 'frota', btnLic: 'licitacoes', btnFin: 'financeiro', btnFat: 'faturamento', btnCompras: 'compras', btnRh: 'rh', btnJur: 'juridico', btnCtb: 'contabilidade', btnFis: 'fiscal', btnOrc: 'orcamento', btnCmp: 'compliance', btnInt: 'integracoes', btnQual: 'qualidade', btnTask: 'tarefas' };
  let foraDoPlano = new Set();
  // 128: abas internas que usam rota de OUTRO módulo do plano (prefixo em ROTAS_MODULO) — somem com o mesmo meu-plano já lido.
  // [abas, data-atributo, valor, módulo, rota]; a rota fica só para o teste conferir com moduloDaRota (test/lic-abas-plano.test.js).
  const ABAS_PLANO = [
    ['#comTabs', 'cpane', 'comContracts', 'contratos', '/api/contracts'], ['#comTabs', 'cpane', 'comPricing', 'precificacao', '/api/precificacao'],
    ['#frotaTabs', 'fpane', 'frOS', 'manutencao', '/api/manutencao'], ['#frotaTabs', 'fpane', 'frSin', 'sinistros', '/api/sinistros'],
    ['#frotaTabs', 'fpane', 'frComb', 'logistica', '/api/combustivel'], ['#frotaTabs', 'fpane', 'frLog', 'logistica', '/api/logistica'],
    ['#finTabs', 'fpane', 'cxContas', 'caixa', '/api/caixa'], ['#finTabs', 'fpane', 'cxConc', 'caixa', '/api/caixa'], ['#finTabs', 'fpane', 'cxFluxo', 'caixa', '/api/caixa'], ['#finTabs', 'fpane', 'cxCats', 'caixa', '/api/caixa'],
    ['#finTabs', 'fpane', 'fgCen', 'caixa', '/api/financas'], ['#finTabs', 'fpane', 'fgReg', 'caixa', '/api/financas'], ['#finTabs', 'fpane', 'fgRat', 'caixa', '/api/financas'], ['#finTabs', 'fpane', 'fgCart', 'caixa', '/api/financas'],
  ];
  let modsFora = new Set();
  let esconde = false; // meu-plano.esconder_modulos (opção ligada e pessoa da equipe do licenciado)
  function esconderAbas() { // display:none !important resiste aos .hidden que cada módulo liga e desliga nas suas abas
    if (!modsFora.size) return;
    for (const [nav, attr, val, mod] of ABAS_PLANO) {
      const b = modsFora.has(mod) && document.querySelector(`${nav} [data-${attr}="${val}"]`);
      if (b && !b.dataset.foraDoPlano) { b.dataset.foraDoPlano = mod; b.style.setProperty('display', 'none', 'important'); }
    }
  }
  let planoPedido = false;
  async function carregarPlano() {
    if (planoPedido) return;
    planoPedido = true;
    try {
      const r = await fetch('/api/licenciamento/meu-plano', { credentials: 'same-origin' });
      if (r.status === 401) { planoPedido = false; return; } // ainda sem login: tenta de novo quando o app abrir
      const p = r.ok ? await r.json() : null;
      if (p?.esconder_modulos && Array.isArray(p.modulos)) {
        esconde = true;
        foraDoPlano = new Set(Object.keys(PLANO_BTN).filter((id) => !p.modulos.includes(PLANO_BTN[id])));
        modsFora = new Set(ABAS_PLANO.map((a) => a[3]).filter((m) => !p.modulos.includes(m))); // 128
      }
      if (esconde) agendar();
    } catch { planoPedido = false; }
  }
  const cards = [];
  function montarGrade(grade, mob, aoAbrir) {
    for (const m of MODULOS) {
      const card = document.createElement('section');
      card.className = 'mod-card';
      card.dataset.mod = m.id;
      card.innerHTML = `<header><span class="mod-ic">${m.icone}</span><div><h2>${esc(m.nome)}</h2><small>${esc(m.desc)}</small></div></header><div class="mod-itens"></div>`;
      const lista = $('.mod-itens', card);
      for (const sel of m.itens) {
        const orig = $(sel, rail);
        if (!orig) continue;
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'mod-item';
        tile.dataset.btn = sel; // 166: a busca global (public/busca-global.js) acha o módulo pelo botão original
        tile.innerHTML = `<span class="mi-ic">${esc(textoDe(orig, '.ri'))}</span><span class="mi-tx"><b>${esc(textoDe(orig, '.rl'))}</b><small>${esc(descricao(orig))}</small></span><span class="mi-n hidden"></span>`;
        tile.addEventListener('click', () => { aoAbrir?.(); orig.click(); });
        lista.appendChild(tile);
        atalhos.push({ orig, tile, card, mob });
      }
      if (m.id === 'atendimento') { // e-mails não lidos (contador .rc do #btnEmail) também no cabeçalho do cartão
        const em = document.createElement('button');
        em.type = 'button';
        em.className = 'mod-email hidden';
        em.style.cssText = 'margin-left:auto;border:0;border-radius:999px;padding:3px 10px;font-size:12.5px;font-weight:600;cursor:pointer;background:#e8f0fe;color:#1a56db';
        em.addEventListener('click', () => { aoAbrir?.(); $('#btnEmail', rail)?.click(); });
        $('header', card).appendChild(em);
      }
      grade.appendChild(card);
      cards.push(card);
    }
  }

  host.textContent = '';
  // 130: .pe-slot (computador e diálogo do celular) recebe o painel principal — saudação, indicadores, pendências e atalhos (public/painel-exec.js)
  host.classList.add('mod-host');
  const painel = document.createElement('div');
  painel.className = 'mod-painel';
  painel.innerHTML = '<div class="pe-slot" data-pe="desk"></div><div class="mod-topo"><h1>Módulos</h1><p class="muted">Escolha o que quer abrir. As conversas ficam na lista à esquerda.</p></div><div class="mod-grade"></div>';
  host.appendChild(painel);
  const grade = $('.mod-grade', painel);
  montarGrade(grade, false);

  // Celular: o botão "Mais" da barra de baixo abre os módulos em tela cheia, com as opções antigas no fim.
  const modDlg = document.createElement('dialog');
  modDlg.id = 'modDlg';
  modDlg.className = 'dlg mod-dlg';
  modDlg.innerHTML = '<header class="dlg-head"><strong>☰ Módulos</strong><button class="icon" type="button" data-close>✕</button></header><div class="mod-dlg-body"><div class="pe-slot" data-pe="mob"></div><div class="mod-grade"></div><section class="mod-card mod-opcoes"><header><span class="mod-ic">⚙️</span><div><h2>Opções</h2><small>conversas fechadas, notificações, aparência, ajustes e sair</small></div></header><div class="mod-itens"></div></section></div>';
  document.body.appendChild(modDlg);
  const fecharMod = () => { if (modDlg.open) modDlg.close(); };
  modDlg.querySelector('[data-close]').addEventListener('click', fecharMod);
  montarGrade($('.mod-grade', modDlg), true, fecharMod);
  const opcoes = $('.mod-opcoes .mod-itens', modDlg);
  const moreDlg = $('#moreDlg');
  const opcaoAtalhos = [];
  if (moreDlg) {
    for (const orig of moreDlg.querySelectorAll('[data-more]')) {
      if (['crm', 'portal', 'frota', 'diretoria', 'broadcast'].includes(orig.dataset.more)) continue; // já estão nos cartões
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mod-item';
      b.innerHTML = `<span class="mi-tx"><b>${esc(orig.textContent.trim())}</b></span>`;
      b.addEventListener('click', () => { fecharMod(); orig.click(); }); // o clique sobe até o #moreDlg, que executa a ação
      opcoes.appendChild(b);
      opcaoAtalhos.push({ orig, b });
    }
  }
  const btnMore = $('#btnMore');
  if (btnMore) {
    btnMore.querySelector('.rl') && (btnMore.querySelector('.rl').textContent = 'Módulos');
    btnMore.title = 'Módulos e opções';
    btnMore.onclick = () => { atualizar(); modDlg.showModal(); modDlg.scrollTop = 0; };
  }

  // ------------------------------------------------------------ lateral: filtros do chat em cima da lista
  const tabs = $('#tabs', rail);
  const side = $('.sidebar .side-head');
  const filtros = document.createElement('div');
  filtros.className = 'chat-filtros';
  filtros.setAttribute('role', 'tablist');
  const filtroAtalhos = [];
  if (tabs && side) {
    for (const orig of tabs.querySelectorAll('.rail-btn')) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chat-filtro';
      b.title = orig.getAttribute('title') || '';
      b.innerHTML = `${esc(textoDe(orig, '.rl'))}<span class="cf-n hidden"></span>`;
      b.addEventListener('click', () => orig.click());
      filtros.appendChild(b);
      filtroAtalhos.push({ orig, b });
    }
    side.after(filtros);
  }

  // ------------------------------------------------------------ barra de cima: 🏠 Módulos e ⚙️ Ajustes
  const tbRight = $('#topbar .tb-right');
  if (tbRight) {
    const home = document.createElement('button');
    home.type = 'button';
    home.className = 'tb-pill desk-only';
    home.id = 'tbModulos';
    home.title = 'Voltar para os módulos (fecha a conversa aberta, sem finalizar)';
    home.innerHTML = '🏠 <span class="tb-txt">Módulos</span>';
    home.addEventListener('click', () => {
      document.querySelectorAll('dialog[open]').forEach((d) => d.close());
      $('#btnBack')?.click();
      $('#convView')?.classList.add('hidden');
      host.classList.remove('hidden');
    });
    tbRight.prepend(home);
    const adm = $('#btnAdmin', rail);
    if (adm) {
      const cfg = document.createElement('button');
      cfg.type = 'button';
      cfg.className = 'tb-icon desk-only';
      cfg.title = 'Ajustes (configurações)';
      cfg.textContent = '⚙️';
      cfg.addEventListener('click', () => adm.click());
      $('#tbMe')?.before(cfg);
    }
  }

  // ------------------------------------------------------------ espelha visibilidade, contadores e filtro ativo
  // 128: Equipe e Nova conversa são do atendimento, que o servidor recusa fora da empresa principal (111). No computador o
  // empresa-ativa.js já os esconde (display:none); no celular o cartão só olhava .hidden e os mostrava. Vale sempre que /api/me traz atendimento === false.
  // Disparos (/api/broadcasts) e, nas opções do celular, conversas fechadas, web, nova conversa e robô (/api/chats, /api/flow) idem.
  const SO_ATD = new Set(['btnTeam', 'btnNew', 'btnBroadcast']);
  const SO_ATD_MAIS = new Set(['fechadas', 'web', 'new', 'flow']);
  let agendado = false;
  function atualizar() {
    agendado = false;
    esconderAbas(); // 128
    const semAtd = typeof state === 'object' && state?.me?.atendimento === false; // 128: /api/me já lido pelo app.js; vale sempre que a empresa ativa está sem atendimento (111)
    for (const a of atalhos) {
      a.tile.classList.toggle('hidden', foraDoPlano.has(a.orig.id) || (semAtd && SO_ATD.has(a.orig.id)) || !(a.mob ? visivelMob(a.orig) : visivel(a.orig))); // 127: fora do plano; 128: sem atendimento
      const n = contador(a.orig);
      const el = $('.mi-n', a.tile);
      el.textContent = n;
      el.classList.toggle('hidden', !n);
    }
    const emBtn = $('#btnEmail', rail);
    for (const emTag of document.querySelectorAll('.mod-email')) {
      if (!emBtn) break;
      const n = visivelMob(emBtn) ? contador(emBtn) : '';
      emTag.textContent = n ? `📧 ${n} e-mail${n === '1' ? '' : 's'} não lido${n === '1' ? '' : 's'}` : '';
      emTag.classList.toggle('hidden', !n);
    }
    for (const o of opcaoAtalhos) o.b.classList.toggle('hidden', (semAtd && SO_ATD_MAIS.has(o.orig.dataset.more)) || o.orig.classList.contains('hidden') || (o.orig.classList.contains('admin-only') && !document.body.classList.contains('is-admin')));
    for (const c of cards) c.classList.toggle('hidden', ![...c.querySelectorAll('.mod-item')].some((t) => !t.classList.contains('hidden')));
    for (const f of filtroAtalhos) {
      f.b.classList.toggle('hidden', !visivel(f.orig));
      f.b.classList.toggle('active', f.orig.classList.contains('active'));
      f.b.setAttribute('aria-selected', f.orig.classList.contains('active') ? 'true' : 'false');
      const n = contador(f.orig);
      const el = $('.cf-n', f.b);
      el.textContent = n;
      el.classList.toggle('hidden', !n);
    }
  }
  const agendar = () => { if (!agendado) { agendado = true; requestAnimationFrame(atualizar); } };
  new MutationObserver(agendar).observe(rail, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true, characterData: true });
  new MutationObserver(agendar).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  atualizar();
  const appEl = $('#app'); // 127: o plano é lido depois do login (o #app aparece)
  if (appEl) new MutationObserver(() => { if (!appEl.classList.contains('hidden')) carregarPlano(); }).observe(appEl, { attributes: true, attributeFilter: ['class'] });
  if (!appEl || !appEl.classList.contains('hidden')) carregarPlano();
})();
