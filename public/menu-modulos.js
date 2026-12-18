// Menu lateral organizado por MÓDULOS (computador).
// Os botões de sempre (#btnFrota, #btnFin…) continuam os mesmos, com os mesmos cliques, permissões e contadores:
// este arquivo só os coloca dentro de grupos que abrem e fecham (um aberto por vez; o último aberto é lembrado).
// Um módulo sem nenhum botão visível para a pessoa some. Com o grupo fechado, um ponto amarelo avisa que há
// pendência lá dentro. No celular (até 800px) nada muda: a barra de baixo continua igual (CSS em style.css).
(() => {
  const MODULOS = [
    { id: 'atendimento', icone: '💬', nome: 'Atendimento', itens: ['#tabs', '#btnTeam', '#btnNew', '#btnPortal', '#btnEmail'] },
    { id: 'comercial', icone: '🦁', nome: 'Comercial', itens: ['#btnCom', '#btnCrm', '#btnMkt', '#btnBroadcast', '#btnLic'] },
    { id: 'operacao', icone: '🚗', nome: 'Operação', itens: ['#btnFrota', '#btnCompras', '#btnPat'] },
    { id: 'financeiro', icone: '💰', nome: 'Financeiro', itens: ['#btnFin', '#btnFat', '#btnCtb', '#btnFis', '#btnOrc'] },
    { id: 'pessoas', icone: '👥', nome: 'Pessoas', itens: ['#btnRh', '#btnQual', '#btnTask'] },
    { id: 'gestao', icone: '🏛️', nome: 'Gestão', itens: ['#btnDir', '#btnAlc', '#btnJur', '#btnCmp', '#btnInt', '#btnLicenciados'] },
  ];
  const CHAVE = 'zd_menu_modulo';
  const rail = document.getElementById('rail');
  if (!rail) return;
  const brand = rail.querySelector('.rail-brand');
  let anchor = brand;
  const grupos = [];

  for (const m of MODULOS) {
    const itens = m.itens.map((s) => rail.querySelector(s)).filter(Boolean);
    if (!itens.length) continue;
    const wrap = document.createElement('div');
    wrap.className = 'rail-mod';
    wrap.dataset.mod = m.id;
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'rail-btn rail-mod-btn';
    head.title = `${m.nome}: mostrar ou esconder as opções deste módulo`;
    head.setAttribute('aria-expanded', 'false');
    head.innerHTML = `<span class="ri">${m.icone}</span><span class="rl">${m.nome} <span class="rail-caret" aria-hidden="true">▸</span></span><span class="rail-dot hidden" aria-label="há pendências"></span>`;
    const box = document.createElement('div');
    box.className = 'rail-mod-items';
    box.id = `railMod-${m.id}`;
    head.setAttribute('aria-controls', box.id);
    for (const it of itens) box.appendChild(it);
    wrap.append(head, box);
    if (anchor) anchor.after(wrap); else rail.prepend(wrap);
    anchor = wrap;
    grupos.push({ m, wrap, head, box, itens });
    head.addEventListener('click', () => abrir(wrap.classList.contains('open') ? null : m.id));
  }

  function abrir(id) {
    for (const g of grupos) {
      const on = g.m.id === id;
      g.wrap.classList.toggle('open', on);
      g.head.setAttribute('aria-expanded', on ? 'true' : 'false');
    }
    try { localStorage.setItem(CHAVE, id || ''); } catch { /* navegador sem armazenamento */ }
    atualizar();
  }

  const visivel = (el) => !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none';
  const temPendencia = (el) => [...el.querySelectorAll('.rc')].some((c) => !c.classList.contains('hidden') && c.textContent.trim() !== '' && c.textContent.trim() !== '0');

  let agendado = false;
  function atualizar() {
    agendado = false;
    for (const g of grupos) {
      const algum = g.itens.some((it) => (it.id === 'tabs' ? [...it.children].some(visivel) : visivel(it)));
      g.wrap.classList.toggle('hidden', !algum);
      g.head.querySelector('.rail-dot').classList.toggle('hidden', g.wrap.classList.contains('open') || !g.itens.some(temPendencia));
    }
  }
  const agendar = () => { if (!agendado) { agendado = true; requestAnimationFrame(atualizar); } };

  // Permissões e contadores mudam depois do carregamento (classe hidden, texto do contador): acompanha.
  new MutationObserver(agendar).observe(rail, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true, characterData: true });
  new MutationObserver(agendar).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // Clique num botão de dentro: o módulo dele fica aberto.
  rail.addEventListener('click', (ev) => {
    const b = ev.target.closest('.rail-mod-items .rail-btn');
    if (!b) return;
    const w = b.closest('.rail-mod');
    if (w && !w.classList.contains('open')) abrir(w.dataset.mod);
  });

  let inicial = 'atendimento';
  try { const s = localStorage.getItem(CHAVE); if (s !== null) inicial = s; } catch { /* idem */ }
  abrir(grupos.some((g) => g.m.id === inicial) ? inicial : (inicial === '' ? null : 'atendimento'));
})();
