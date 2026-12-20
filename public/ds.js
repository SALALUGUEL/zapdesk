// SAL — funções globais do padrão visual (docs/UX-PADRAO.md). Dona: frente de design (129).
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function toasts() { let h = document.querySelector('.ds-toasts'); if (!h) { h = document.createElement('div'); h.className = 'ds-toasts'; h.setAttribute('role', 'status'); h.setAttribute('aria-live', 'polite'); document.body.appendChild(h); } return h; }
  window.dsToast = (msg, tipo = 'ok') => { const t = document.createElement('div'); t.className = `ds-toast ${tipo}`; t.textContent = msg; toasts().appendChild(t); setTimeout(() => t.remove(), tipo === 'danger' ? 7000 : 4000); };
  function dialogo({ titulo, texto, corpo = '', confirmar = 'Confirmar', perigo = false }) {
    const d = document.createElement('dialog'); d.className = 'dlg small';
    d.innerHTML = `<div class="dlg-head"><strong>${esc(titulo)}</strong></div><div style="padding:16px;display:grid;gap:10px">${texto ? `<p style="margin:0">${esc(texto)}</p>` : ''}${corpo}<div class="error" data-err></div><div class="ds-form-actions"><button class="btn" data-n>Cancelar</button><button class="btn ${perigo ? 'danger' : 'primary'}" data-s>${esc(confirmar)}</button></div></div>`;
    document.body.appendChild(d); d.showModal(); return d;
  }
  window.dsConfirm = (o = {}) => new Promise((res) => { const d = dialogo(o); const fim = (v) => { d.close(); d.remove(); res(v); }; d.querySelector('[data-n]').onclick = () => fim(false); d.querySelector('[data-s]').onclick = () => fim(true); d.addEventListener('cancel', (e) => { e.preventDefault(); fim(false); }); });
  window.dsPrompt = (o = {}) => new Promise((res) => {
    const { rotulo = 'Motivo', obrigatorio = true, min = 0 } = o;
    const d = dialogo({ ...o, corpo: `<label class="ds-field"><span>${esc(rotulo)}</span><textarea rows="3" data-v></textarea></label>` });
    const v = d.querySelector('[data-v]'); v.focus();
    const fim = (x) => { d.close(); d.remove(); res(x); };
    d.querySelector('[data-n]').onclick = () => fim(null);
    d.addEventListener('cancel', (e) => { e.preventDefault(); fim(null); });
    d.querySelector('[data-s]').onclick = () => { const s = v.value.trim(); if ((obrigatorio && !s) || s.length < min) { d.querySelector('[data-err]').textContent = min ? `Escreva pelo menos ${min} caracteres.` : 'Campo obrigatório.'; return; } fim(s); };
  });
  window.dsEmpty = (el, { icone = '📭', titulo = 'Nada por aqui', texto = '', acao } = {}) => {
    el.innerHTML = `<div class="ds-empty"><div class="ds-empty-icon" aria-hidden="true">${esc(icone)}</div><div class="ds-empty-title">${esc(titulo)}</div>${texto ? `<div>${esc(texto)}</div>` : ''}${acao ? '<button class="btn primary" data-a></button>' : ''}</div>`;
    if (acao) { const b = el.querySelector('[data-a]'); b.textContent = acao.rotulo; b.onclick = acao.onClick; }
  };
  window.dsError = (el, err, tentar) => {
    el.innerHTML = `<div class="ds-error" role="alert"><div class="ds-empty-icon" aria-hidden="true">⚠️</div><div>${esc(err?.message || err || 'Não foi possível carregar.')}</div>${tentar ? '<button class="btn" data-t>Tentar de novo</button>' : ''}</div>`;
    if (tentar) el.querySelector('[data-t]').onclick = tentar;
  };
  const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  window.dsMoney = (c) => brl.format((Number(c) || 0) / 100);
  window.dsNum = (n) => new Intl.NumberFormat('pt-BR').format(Number(n) || 0);
  window.dsDate = (iso) => { if (!iso) return '—'; const d = new Date(String(iso).length === 10 ? iso + 'T12:00:00' : iso); return isNaN(d) ? String(iso) : d.toLocaleDateString('pt-BR'); };
})();
