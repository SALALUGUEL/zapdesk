// SAL — funções globais do padrão visual (docs/UX-PADRAO.md). Dona: frente de design (129).
// Guia vivo com todos os componentes: /ds-guia.html
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  window.dsEsc = esc;
  let seq = 0;
  const uid = (p) => `${p}-${Date.now().toString(36)}-${++seq}`;

  // ---------- avisos discretos ----------
  const ICONES = { ok: '✅', warn: '⚠️', danger: '⛔', info: 'ℹ️' };
  function toasts() {
    let h = document.querySelector('.ds-toasts');
    if (!h) { h = document.createElement('div'); h.className = 'ds-toasts'; h.setAttribute('role', 'status'); h.setAttribute('aria-live', 'polite'); h.setAttribute('aria-relevant', 'additions'); if (h.showPopover) h.setAttribute('popover', 'manual'); document.body.appendChild(h); }
    // 146: com um diálogo modal aberto, o resto da página fica inerte (não clica): o contêiner dos avisos vai para dentro do
    // diálogo modal do topo, para o ✕ e a ação (ex.: Desfazer) funcionarem; sem diálogo, volta para o <body>. Visual igual.
    let alvo = document.body;
    try { alvo = [...document.querySelectorAll('dialog[open]')].filter((d) => d.matches(':modal')).at(-1) || document.body; } catch { /* navegador sem :modal */ }
    if (h.parentElement !== alvo) { if (h.showPopover && h.matches(':popover-open')) { try { h.hidePopover(); } catch {} } alvo.appendChild(h); }
    // popover: o aviso fica por cima até de um diálogo aberto (camada superior); reabrir traz para a frente
    if (h.showPopover) { try { if (h.matches(':popover-open')) h.hidePopover(); h.showPopover(); } catch {} }
    return h;
  }
  /** dsToast(msg, tipo='ok'|'warn'|'danger'|'info', { duracao, acao: { texto, fn } }) — aviso no canto; erro fica mais tempo e é anunciado na hora; acao (146) põe um botão (ex.: Desfazer). */
  window.dsToast = (msg, tipo = 'ok', opts = {}) => {
    if (!ICONES[tipo]) tipo = 'info';
    const h = toasts();
    while (h.children.length >= 4) h.firstElementChild.remove();
    const t = document.createElement('div');
    t.className = `ds-toast ${tipo}`;
    if (tipo === 'danger') t.setAttribute('role', 'alert');
    t.innerHTML = `<span class="ds-toast-ic" aria-hidden="true">${ICONES[tipo]}</span><span class="ds-toast-tx"></span><button type="button" class="ds-toast-x" aria-label="Fechar aviso">✕</button>`;
    t.querySelector('.ds-toast-tx').textContent = msg;
    let timer;
    const fechar = () => { clearTimeout(timer); t.classList.add('saindo'); setTimeout(() => t.remove(), 180); };
    // 146: ação opcional no aviso ({ acao: { texto: 'Desfazer', fn } }) — clicar fecha o aviso e chama fn; sem acao, nada muda
    if (opts.acao && opts.acao.texto && typeof opts.acao.fn === 'function') {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn small ds-toast-acao'; b.textContent = opts.acao.texto;
      b.onclick = () => { fechar(); try { opts.acao.fn(); } catch (err) { console.error(err); } };
      t.querySelector('.ds-toast-x').before(b);
    }
    const agendar = () => { timer = setTimeout(fechar, opts.duracao || (tipo === 'danger' ? 7000 : 4000)); };
    t.querySelector('.ds-toast-x').onclick = fechar;
    t.addEventListener('mouseenter', () => clearTimeout(timer)); // passar o mouse segura o aviso para ler
    t.addEventListener('mouseleave', agendar);
    h.appendChild(t); agendar();
    return fechar;
  };

  // ---------- diálogo padrão ----------
  function dialogo({ titulo = 'Confirmar', texto, corpo = '', confirmar = 'Confirmar', cancelar = 'Cancelar', perigo = false, icone }) {
    const anterior = document.activeElement;
    const tid = uid('dsdlg-t'), did = uid('dsdlg-d');
    const d = document.createElement('dialog');
    d.className = 'dlg small ds-dlg';
    d.setAttribute('aria-labelledby', tid);
    if (texto) d.setAttribute('aria-describedby', did);
    const ic = icone || (perigo ? '⚠️' : '');
    d.innerHTML = `<form method="dialog" novalidate>
      <header class="dlg-head">${ic ? `<span class="ds-dlg-ic" aria-hidden="true">${esc(ic)}</span>` : ''}<strong id="${tid}" style="flex:1">${esc(titulo)}</strong><button type="button" class="icon" data-close data-n aria-label="Fechar">✕</button></header>
      <div class="ds-dlg-body">${texto ? `<p id="${did}">${esc(texto)}</p>` : ''}${corpo}<div class="error" data-err role="alert"></div></div>
      <footer class="ds-dlg-foot"><button type="button" class="btn" data-n>${esc(cancelar)}</button><button type="submit" class="btn ${perigo ? 'danger solid' : 'primary'}" data-s>${esc(confirmar)}</button></footer>
    </form>`;
    document.body.appendChild(d);
    d.showModal();
    d._restaurarFoco = () => { try { anterior?.focus?.(); } catch {} };
    return d;
  }
  function ligar(d, aoConfirmar, valorCancelar, res) {
    const fim = (v) => { if (!d.open) return; d.close(); d.remove(); d._restaurarFoco(); res(v); };
    d.querySelectorAll('[data-n]').forEach((b) => { b.onclick = () => fim(valorCancelar); });
    d.addEventListener('cancel', (e) => { e.preventDefault(); fim(valorCancelar); });
    d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); const v = aoConfirmar(); if (v !== undefined) fim(v); });
    return fim;
  }
  /** await dsConfirm({ titulo, texto, confirmar, cancelar, perigo }) → true/false (substitui confirm()). */
  window.dsConfirm = (o = {}) => new Promise((res) => {
    if (typeof o === 'string') o = { texto: o };
    const d = dialogo(o);
    ligar(d, () => true, false, res);
    // ação perigosa: o foco começa no "Cancelar" (Enter sem querer não apaga nada)
    (o.perigo ? d.querySelector('.ds-dlg-foot [data-n]') : d.querySelector('[data-s]')).focus();
  });
  // tipos de campo aceitos pelo dsPrompt (o resto vira texto); password/tel/email desde a 145
  const TIPOS_PROMPT = { number: 'number', date: 'date', password: 'password', tel: 'tel', email: 'email', text: 'text' };
  const AUTOCOMPLETAR = { password: 'current-password', tel: 'tel', email: 'email' };
  // 201 (P-200e): tipo 'datahora' (ou 'datetime-local') — data e hora com o seletor/teclado nativo do aparelho. O valor entra e
  // sai como "AAAA-MM-DDTHH:MM" (hora local, o formato do próprio campo); a pessoa vê dd/mm/aaaa hh:mm. Os outros tipos não mudam.
  TIPOS_PROMPT.datahora = 'datetime-local'; TIPOS_PROMPT['datetime-local'] = 'datetime-local';
  /** await dsPrompt({ titulo, texto, rotulo, valor, placeholder, dica, tipo='textarea'|'text'|'date'|'number'|'password'|'tel'|'email',
   *  obrigatorio=true, min=0, selecionar=false, confirmar, cancelar, perigo }) → string|null (null = cancelou).
   *  tipo 'datahora' (201): campo de data e hora nativo; devolve "AAAA-MM-DDTHH:MM" e mostra "dd/mm/aaaa hh:mm" no texto de apoio.
   *  selecionar: true deixa o valor já selecionado (ex.: "copie esta chave" quando a área de transferência falhou). */
  window.dsPrompt = (o = {}) => new Promise((res) => {
    const { rotulo = 'Motivo', obrigatorio = true, min = 0, valor = '', placeholder = '', tipo = 'textarea' } = o;
    const fid = uid('dsdlg-f');
    const tipoInput = TIPOS_PROMPT[tipo] || 'text';
    const dica = o.dica ?? (tipoInput === 'datetime-local' ? 'dd/mm/aaaa hh:mm' : '');
    const campo = tipo === 'textarea'
      ? `<textarea id="${fid}" rows="3" data-v placeholder="${esc(placeholder)}">${esc(valor)}</textarea>`
      : `<input id="${fid}" type="${tipoInput}" data-v value="${esc(valor)}" placeholder="${esc(placeholder)}"${AUTOCOMPLETAR[tipoInput] ? ` autocomplete="${AUTOCOMPLETAR[tipoInput]}"` : ''}${tipoInput === 'tel' ? ' inputmode="tel"' : ''}>`;
    const d = dialogo({ ...o, corpo: `<label class="ds-field" for="${fid}"><span class="${obrigatorio ? 'ds-req' : ''}">${esc(rotulo)}</span>${campo}${dica ? `<span class="ds-hint">${esc(dica)}</span>` : ''}</label>` });
    const v = d.querySelector('[data-v]');
    const err = d.querySelector('[data-err]');
    ligar(d, () => {
      const s = v.value.trim();
      if ((obrigatorio && !s) || s.length < min) {
        err.textContent = min ? `Escreva pelo menos ${min} caracteres.` : 'Preencha este campo para continuar.';
        v.setAttribute('aria-invalid', 'true'); v.focus();
        return undefined;
      }
      return s;
    }, null, res);
    // no campo de várias linhas, Ctrl+Enter (ou ⌘+Enter) confirma; Enter sozinho quebra a linha
    if (tipo === 'textarea') v.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); d.querySelector('form').requestSubmit(); } });
    v.addEventListener('input', () => { err.textContent = ''; v.removeAttribute('aria-invalid'); });
    v.focus();
    if (o.selecionar) v.select();
  });

  /** await dsAlert({ titulo, texto, botao='Entendi', tipo='info'|'warn'|'danger'|'ok' }) — aviso que precisa ser lido (substitui alert()). */
  window.dsAlert = (o = {}) => new Promise((res) => {
    if (typeof o === 'string') o = { texto: o };
    const { titulo = 'Aviso', texto = '', botao = 'Entendi', tipo = 'info' } = o;
    const icone = { info: 'ℹ️', warn: '⚠️', danger: '⛔', ok: '✅' }[tipo] || 'ℹ️';
    const d = dialogo({ titulo, texto, icone, confirmar: botao });
    d.setAttribute('role', 'alertdialog');
    d.querySelector('.ds-dlg-foot [data-n]').remove(); // só um botão
    ligar(d, () => true, true, res);
    d.querySelector('[data-s]').focus();
  });

  /** await dsEscolher({ titulo, texto, opcoes: [{ valor, rotulo, dica }], valor, confirmar='Escolher' }) → valor|null.
   *  Lista de escolha (substitui "digite o número da opção"). Duplo clique numa opção já confirma. */
  window.dsEscolher = (o = {}) => new Promise((res) => {
    const opcoes = Array.isArray(o.opcoes) ? o.opcoes : [];
    const nome = uid('dsesc');
    const lista = `<div class="ds-escolha" role="radiogroup">${opcoes.map((op, i) => `<label class="ds-escolha-op"><input type="radio" name="${nome}" value="${i}"${String(op.valor) === String(o.valor) ? ' checked' : ''}><span><b>${esc(op.rotulo ?? op.valor)}</b>${op.dica ? `<small>${esc(op.dica)}</small>` : ''}</span></label>`).join('')}</div>`;
    const d = dialogo({ ...o, confirmar: o.confirmar || 'Escolher', corpo: lista });
    const err = d.querySelector('[data-err]');
    const form = d.querySelector('form');
    ligar(d, () => {
      const r = d.querySelector(`input[name="${nome}"]:checked`);
      if (!r) { err.textContent = 'Escolha uma das opções.'; return undefined; }
      return opcoes[Number(r.value)].valor;
    }, null, res);
    d.querySelectorAll('.ds-escolha-op').forEach((l) => l.addEventListener('dblclick', () => { l.querySelector('input').checked = true; form.requestSubmit(); }));
    d.addEventListener('change', () => { err.textContent = ''; });
    (d.querySelector(`input[name="${nome}"]:checked`) || d.querySelector(`input[name="${nome}"]`) || d.querySelector('[data-s]')).focus();
  });

  // ---------- estados vazio / erro / carregando ----------
  window.dsEmpty = (el, { icone = '📭', titulo = 'Nada por aqui', texto = '', acao } = {}) => {
    el.innerHTML = `<div class="ds-empty"><div class="ds-empty-icon" aria-hidden="true">${esc(icone)}</div><div class="ds-empty-title">${esc(titulo)}</div>${texto ? `<div>${esc(texto)}</div>` : ''}${acao ? '<button type="button" class="btn primary" data-a></button>' : ''}</div>`;
    if (acao) { const b = el.querySelector('[data-a]'); b.textContent = acao.rotulo; b.onclick = acao.onClick; }
  };
  window.dsError = (el, err, tentar) => {
    el.innerHTML = `<div class="ds-error" role="alert"><div class="ds-empty-icon" aria-hidden="true">⚠️</div><div class="ds-empty-title">Não foi possível carregar</div><div>${esc(err?.message || err || 'Verifique a conexão e tente de novo.')}</div>${tentar ? '<button type="button" class="btn" data-t>Tentar de novo</button>' : ''}</div>`;
    if (tentar) el.querySelector('[data-t]').onclick = tentar;
  };
  /** dsLoading(el, linhas=4) — esqueleto enquanto carrega (aria-busy para leitores de tela). */
  window.dsLoading = (el, linhas = 4) => {
    el.setAttribute('aria-busy', 'true');
    el.innerHTML = `<div class="ds-loading" role="status" aria-label="Carregando">${'<div class="ds-skeleton"></div>'.repeat(Math.max(1, linhas))}</div>`;
    const obs = new MutationObserver(() => { if (!el.querySelector('.ds-loading')) { el.removeAttribute('aria-busy'); obs.disconnect(); } });
    obs.observe(el, { childList: true });
  };
  /** dsBadge(texto, tipo='ok'|'warn'|'danger'|'info'|'muted'|'brand') → HTML pronto (texto escapado). */
  window.dsBadge = (texto, tipo = 'muted') => `<span class="ds-badge ${esc(tipo)}">${esc(texto)}</span>`;
  /** await dsBusy(botao, promessa) — mostra o giro no botão e impede clique duplo até terminar. */
  window.dsBusy = async (btn, p) => {
    if (!btn) return p;
    btn.classList.add('busy'); btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    try { return await (typeof p === 'function' ? p() : p); } finally { btn.classList.remove('busy'); btn.disabled = false; btn.removeAttribute('aria-busy'); }
  };

  // ---------- faixa de KPIs que rola na horizontal (.ds-kpis.rolar) ----------
  // 145: no celular a faixa rola de lado e nada avisava que havia mais cartões. Marca o elemento com .mais-esq / .mais-dir
  // conforme ainda dá para rolar para cada lado; o ds.css desenha o degradê na borda. A faixa costuma ser criada depois
  // (comercial-ux.js etc.), então um observador barato (coleção viva por classe, uma vez por quadro) liga as novas.
  const faixas = document.getElementsByClassName('rolar');
  const ligadas = new WeakSet();
  function marcarRolagem(el) {
    const max = el.scrollWidth - el.clientWidth;
    el.classList.toggle('mais-esq', max > 2 && el.scrollLeft > 2);
    el.classList.toggle('mais-dir', max > 2 && el.scrollLeft < max - 2);
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver((es) => es.forEach((e) => marcarRolagem(e.target))) : null;
  function ligarFaixas() {
    for (const el of faixas) {
      if (ligadas.has(el) || !el.classList.contains('ds-kpis')) continue;
      ligadas.add(el);
      el.addEventListener('scroll', () => marcarRolagem(el), { passive: true });
      ro?.observe(el);
      new MutationObserver(() => marcarRolagem(el)).observe(el, { childList: true });
      marcarRolagem(el);
    }
  }
  window.dsRolarIndicador = ligarFaixas;
  let faixaPend = false;
  const agendarFaixas = () => { if (faixaPend) return; faixaPend = true; requestAnimationFrame(() => { faixaPend = false; ligarFaixas(); }); };
  const iniciarFaixas = () => { ligarFaixas(); new MutationObserver(agendarFaixas).observe(document.body, { childList: true, subtree: true }); };
  if (document.body) iniciarFaixas(); else document.addEventListener('DOMContentLoaded', iniciarFaixas);

  // ---------- formulários longos (.ds-form / .ds-field) ----------
  // Veio de public/form-campos.js (frente 144) para cá na 145. Monta campos com rótulo, obrigatório marcado (span.ds-req),
  // dica e lugar do erro, e confere o formulário antes de enviar: o erro aparece EMBAIXO do campo (.ds-field.invalid +
  // .ds-field-error), não só no rodapé. O erro do servidor também é ligado ao campo quando a mensagem cita o rótulo dele
  // (ou uma chave data-fc-chave). As regras continuam no servidor; aqui é só a apresentação.
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const rotuloDe = (f) => (f.querySelector(':scope > span:first-child')?.textContent || '').replace(/\*/g, '').trim();
  const controleDe = (f) => f.querySelector('input:not([type=hidden]), select, textarea');
  const visivel = (el) => !el.closest('.hidden, [hidden]');
  const erroEl = (f) => {
    let e = f.querySelector(':scope > .ds-field-error');
    if (!e) { e = document.createElement('span'); e.className = 'ds-field-error'; f.appendChild(e); }
    if (!e.id) e.id = uid('fc-erro');
    return e;
  };
  function marcarCampo(f, msg) {
    const c = controleDe(f); const e = erroEl(f);
    f.classList.add('invalid'); e.textContent = msg;
    if (c) { c.setAttribute('aria-invalid', 'true'); c.setAttribute('aria-describedby', e.id); }
  }
  function desmarcarCampo(f) {
    f.classList.remove('invalid');
    const e = f.querySelector(':scope > .ds-field-error'); if (e) e.textContent = '';
    const c = controleDe(f); if (c) c.removeAttribute('aria-invalid');
  }
  function motivoCampo(c) {
    const v = c.type === 'checkbox' ? (c.checked ? '1' : '') : String(c.value || '').trim();
    if (c.required && !v) return c.tagName === 'SELECT' ? 'Escolha uma opção.' : 'Preencha este campo.';
    if (!v) return '';
    if (c.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'E-mail inválido (ex.: nome@empresa.com.br).';
    if (c.dataset.fcFormato && !new RegExp(c.dataset.fcFormato).test(v)) return c.dataset.fcMsg || 'Formato inválido.';
    return '';
  }
  /** dsFormCampo('Placa', '<input name="plate" required>', { obrigatorio, dica, cheio, classe, chave, attrs }) → HTML do .ds-field.
   *  rotulo, controle e dica entram como HTML (quem chama escapa o que vier do usuário). */
  window.dsFormCampo = (rotulo, controle, o = {}) =>
    `<label class="ds-field${o.cheio ? ' ds-full' : ''}${o.classe ? ` ${o.classe}` : ''}"${o.chave ? ` data-fc-chave="${o.chave}"` : ''}${o.attrs ? ` ${o.attrs}` : ''}><span${o.obrigatorio ? ' class="ds-req"' : ''}>${rotulo}</span>${controle}${o.dica ? `<span class="ds-hint">${o.dica}</span>` : ''}<span class="ds-field-error"></span></label>`;
  /** dsFormSecao(titulo, dica) — título de seção dentro do .ds-form (ocupa a linha toda). */
  window.dsFormSecao = (titulo, dica = '') =>
    `<div class="ds-full fc-secao"><h4 class="ds-section-title">${titulo}</h4>${dica ? `<p class="ds-hint">${dica}</p>` : ''}</div>`;
  /** dsFormValidar(form) — confere os campos visíveis, marca cada um com problema e foca o primeiro. true = tudo certo. */
  window.dsFormValidar = (form) => {
    let primeiro = null;
    form.querySelectorAll('.ds-field').forEach((f) => {
      const c = controleDe(f); if (!c || !visivel(f) || c.disabled) return;
      const m = motivoCampo(c);
      if (m) { marcarCampo(f, m); primeiro ||= c; } else desmarcarCampo(f);
    });
    if (primeiro) { primeiro.focus(); primeiro.scrollIntoView?.({ block: 'center' }); }
    return !primeiro;
  };
  /** dsFormErroServidor(form, err, msgEl) — erro do servidor no rodapé (msgEl) e, se a mensagem cita um campo, embaixo dele. */
  window.dsFormErroServidor = (form, err, msgEl) => {
    const msg = String(err?.message || err || '');
    if (msgEl) { msgEl.textContent = msg; msgEl.classList.add('ds-field-error'); msgEl.setAttribute('role', 'alert'); }
    const n = norm(msg);
    const campos = [...form.querySelectorAll('.ds-field')].filter((f) => visivel(f) && controleDe(f));
    const chaves = (f) => (f.dataset.fcChave ? f.dataset.fcChave.split('|') : []).map(norm).filter(Boolean);
    const achado = campos.find((f) => chaves(f).some((k) => n.includes(k)))
      || campos.find((f) => { const r = norm(rotuloDe(f)); return r.length >= 3 && n.includes(r); })
      || campos.find((f) => { const w = norm(rotuloDe(f)).split(/[^a-z0-9]+/).find((x) => x.length >= 4); return w && new RegExp(`\\b${w}\\b`).test(n); });
    if (achado) { marcarCampo(achado, msg); const c = controleDe(achado); c.focus(); c.scrollIntoView?.({ block: 'center' }); }
    return !!achado;
  };
  /** dsFormLigar(form, msgEl) — limpa o erro do campo quando a pessoa corrige e limpa a mensagem do rodapé. */
  window.dsFormLigar = (form, msgEl) => {
    const limpa = (e) => { const f = e.target.closest('.ds-field'); if (f?.classList.contains('invalid')) desmarcarCampo(f); if (msgEl) msgEl.textContent = ''; };
    form.addEventListener('input', limpa); form.addEventListener('change', limpa);
    // 147: "Cancelar" (type=reset) dos formulários embutidos também limpa os erros
    form.addEventListener('reset', () => { form.querySelectorAll('.ds-field.invalid').forEach(desmarcarCampo); if (msgEl) msgEl.textContent = ''; });
    return form;
  };
  // nome antigo (144), usado por rh.js, juridico.js, compras.js, app.js…: só repassa para as dsForm*
  window.fc = {
    campo: (...a) => window.dsFormCampo(...a),
    secao: (...a) => window.dsFormSecao(...a),
    validar: (form) => window.dsFormValidar(form),
    erroServidor: (form, err, msgEl) => window.dsFormErroServidor(form, err, msgEl),
    ligar: (form, msgEl) => window.dsFormLigar(form, msgEl),
  };

  // ---------- formatação pt-BR ----------
  const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  window.dsMoney = (c) => brl.format((Number(c) || 0) / 100);
  window.dsNum = (n) => new Intl.NumberFormat('pt-BR').format(Number(n) || 0);
  // 199 (P-198a): o servidor guarda muita data como número (segundos; às vezes milissegundos). Antes, dsDate(1798214400)
  // devolvia o próprio número na tela. Número (ou texto só de dígitos) vira data no fuso da operação (America/Cuiaba).
  const TZ = 'America/Cuiaba';
  const numero = (v) => (typeof v === 'number' || /^\d{9,13}$/.test(String(v)) ? Number(v) : null);
  const deNumero = (n) => { const d = new Date(n < 1e11 ? n * 1000 : n); return isNaN(d) ? null : d; };
  const data = (iso) => { if (!iso) return null; const d = new Date(String(iso).length === 10 ? iso + 'T12:00:00' : iso); return isNaN(d) ? null : d; };
  window.dsDate = (iso) => {
    if (!iso) return '—';
    const n = numero(iso); if (n != null) { const dn = deNumero(n); return dn ? dn.toLocaleDateString('pt-BR', { timeZone: TZ }) : '—'; }
    const d = data(iso); return d ? d.toLocaleDateString('pt-BR') : String(iso);
  };
  window.dsDateTime = (iso) => {
    if (!iso) return '—';
    const n = numero(iso); if (n != null) { const dn = deNumero(n); return dn ? dn.toLocaleString('pt-BR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }) : '—'; }
    const d = data(iso); return d ? d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : String(iso);
  };
})();
