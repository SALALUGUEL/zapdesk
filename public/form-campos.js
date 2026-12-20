// Formulários longos no padrão .ds-form / .ds-field (docs/UX-PADRAO.md) — frente 144.
// window.fc monta campos com rótulo, obrigatório marcado (span.ds-req), dica e lugar do erro, e confere o formulário
// antes de enviar: o erro aparece EMBAIXO do campo (.ds-field.invalid + .ds-field-error), não só no rodapé.
// O erro que vem do servidor também é ligado ao campo quando a mensagem cita o rótulo dele (ou uma chave data-fc-chave).
// As regras continuam no servidor; aqui é só a apresentação (o servidor confere tudo de novo).
(() => {
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const rotuloDe = (f) => (f.querySelector(':scope > span:first-child')?.textContent || '').replace(/\*/g, '').trim();
  const controleDe = (f) => f.querySelector('input:not([type=hidden]), select, textarea');
  const visivel = (el) => !el.closest('.hidden, [hidden]');
  const erroEl = (f) => {
    let e = f.querySelector(':scope > .ds-field-error');
    if (!e) { e = document.createElement('span'); e.className = 'ds-field-error'; f.appendChild(e); }
    if (!e.id) e.id = `fc-erro-${Math.random().toString(36).slice(2, 9)}`;
    return e;
  };
  function marcar(f, msg) {
    const c = controleDe(f); const e = erroEl(f);
    f.classList.add('invalid'); e.textContent = msg;
    if (c) { c.setAttribute('aria-invalid', 'true'); c.setAttribute('aria-describedby', e.id); }
  }
  function desmarcar(f) {
    f.classList.remove('invalid');
    const e = f.querySelector(':scope > .ds-field-error'); if (e) e.textContent = '';
    const c = controleDe(f); if (c) c.removeAttribute('aria-invalid');
  }
  function motivo(c) {
    const v = c.type === 'checkbox' ? (c.checked ? '1' : '') : String(c.value || '').trim();
    if (c.required && !v) return c.tagName === 'SELECT' ? 'Escolha uma opção.' : 'Preencha este campo.';
    if (!v) return '';
    if (c.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'E-mail inválido (ex.: nome@empresa.com.br).';
    if (c.dataset.fcFormato && !new RegExp(c.dataset.fcFormato).test(v)) return c.dataset.fcMsg || 'Formato inválido.';
    return '';
  }
  const fc = {
    /** Campo: fc.campo('Placa', '<input name="plate" required>', { obrigatorio: true, dica: 'ex.: ABC1D23', cheio: true }) */
    campo(rotulo, controle, o = {}) {
      return `<label class="ds-field${o.cheio ? ' ds-full' : ''}${o.classe ? ` ${o.classe}` : ''}"${o.chave ? ` data-fc-chave="${o.chave}"` : ''}${o.attrs ? ` ${o.attrs}` : ''}><span${o.obrigatorio ? ' class="ds-req"' : ''}>${rotulo}</span>${controle}${o.dica ? `<span class="ds-hint">${o.dica}</span>` : ''}<span class="ds-field-error"></span></label>`;
    },
    /** Título de seção dentro do .ds-form (ocupa a linha toda). */
    secao(titulo, dica = '') {
      return `<div class="ds-full fc-secao"><h4 class="ds-section-title">${titulo}</h4>${dica ? `<p class="ds-hint">${dica}</p>` : ''}</div>`;
    },
    /** Confere os campos visíveis; marca cada um com problema e foca o primeiro. Devolve true quando está tudo certo. */
    validar(form) {
      let primeiro = null;
      form.querySelectorAll('.ds-field').forEach((f) => {
        const c = controleDe(f); if (!c || !visivel(f) || c.disabled) return;
        const m = motivo(c);
        if (m) { marcar(f, m); primeiro ||= c; } else desmarcar(f);
      });
      if (primeiro) { primeiro.focus(); primeiro.scrollIntoView?.({ block: 'center' }); }
      return !primeiro;
    },
    /** Mostra o erro do servidor no rodapé (msgEl) e, se a mensagem cita um campo, embaixo dele. */
    erroServidor(form, err, msgEl) {
      const msg = String(err?.message || err || '');
      if (msgEl) { msgEl.textContent = msg; msgEl.classList.add('ds-field-error'); msgEl.setAttribute('role', 'alert'); }
      const n = norm(msg);
      const campos = [...form.querySelectorAll('.ds-field')].filter((f) => visivel(f) && controleDe(f));
      const chaves = (f) => (f.dataset.fcChave ? f.dataset.fcChave.split('|') : []).map(norm).filter(Boolean);
      const achado = campos.find((f) => chaves(f).some((k) => n.includes(k)))
        || campos.find((f) => { const r = norm(rotuloDe(f)); return r.length >= 3 && n.includes(r); })
        || campos.find((f) => { const w = norm(rotuloDe(f)).split(/[^a-z0-9]+/).find((x) => x.length >= 4); return w && new RegExp(`\\b${w}\\b`).test(n); });
      if (achado) { marcar(achado, msg); const c = controleDe(achado); c.focus(); c.scrollIntoView?.({ block: 'center' }); }
      return !!achado;
    },
    /** Liga a limpeza do erro quando a pessoa corrige o campo e limpa a mensagem do rodapé. */
    ligar(form, msgEl) {
      const limpa = (e) => { const f = e.target.closest('.ds-field'); if (f?.classList.contains('invalid')) desmarcar(f); if (msgEl) msgEl.textContent = ''; };
      form.addEventListener('input', limpa); form.addEventListener('change', limpa);
      // 147: "Cancelar" (type=reset) dos formulários embutidos também limpa os erros
      form.addEventListener('reset', () => { form.querySelectorAll('.ds-field.invalid').forEach(desmarcar); if (msgEl) msgEl.textContent = ''; });
      return form;
    },
  };
  window.fc = fc;
})();
