// Frente 214 (P-211c) — exemplos de tela (o texto cinza dentro dos campos e as dicas) com os dados da EMPRESA:
// o site e o domínio de e-mail vêm do cadastro (Comercial › Contratos › Dados da empresa), entregues em /api/me
// (empresa_tela). Sem cadastro, ficam os exemplos de sempre. Só troca EXEMPLO: nenhum valor de campo é alterado.
/* global state */
(function () {
  const PARTIDA = { nome: 'SAL Aluguel de Carros', site: 'www.aluguenasal.com.br', dominio_email: 'aluguenasal.com.br' };
  /** Dados da empresa para os exemplos da tela (com o valor de partida no que faltar). */
  window.empresaTela214 = function empresaTela214() {
    let e = null;
    try { e = (typeof state !== 'undefined' && state.me && state.me.empresa_tela) || null; } catch { e = null; }
    return { nome: (e && e.nome) || PARTIDA.nome, site: (e && e.site) || PARTIDA.site, dominio_email: (e && e.dominio_email) || PARTIDA.dominio_email, telefone: (e && e.telefone) || '' };
  };
  /** Troca o domínio e o nome de partida pelos da empresa num texto de exemplo. */
  window.exemploDaEmpresa214 = function exemploDaEmpresa214(texto) {
    const e = window.empresaTela214();
    let t = String(texto == null ? '' : texto);
    if (e.site !== PARTIDA.site) t = t.split(PARTIDA.site).join(e.site);
    if (e.dominio_email !== PARTIDA.dominio_email) t = t.split(PARTIDA.dominio_email).join(e.dominio_email);
    if (e.nome !== PARTIDA.nome) t = t.split(PARTIDA.nome).join(e.nome);
    return t;
  };
  // campos fixos do index.html cujo exemplo cita o site ou o nome: acertados uma vez, quando o painel já sabe a empresa
  const CAMPOS = ['textarea[name="origins"]', 'input[name="track_url"]', 'input[name="smtp_user"]', 'input[name="smtp_from"]', 'input[name="smtp_from_name"]'];
  let feito = false;
  function acertar() {
    if (feito) return;
    let pronto = false;
    try { pronto = typeof state !== 'undefined' && !!state.me; } catch { pronto = false; }
    if (!pronto) return;
    feito = true;
    for (const sel of CAMPOS) {
      for (const el of document.querySelectorAll(sel)) {
        const antes = el.getAttribute('placeholder') || '';
        const depois = window.exemploDaEmpresa214(antes);
        if (depois !== antes) el.setAttribute('placeholder', depois);
      }
    }
  }
  document.addEventListener('click', acertar, true);
  document.addEventListener('focusin', acertar, true);
})();

// Frente 214 (P-211a) — ficha da multa (Frota › Multas): multa já cobrada do cliente sem a conta a pagar ao órgão.
// Mostra a situação e, para quem prepara faturas, o botão que gera o RASCUNHO. Quem lança no Financeiro é a pessoa
// do financeiro, em Faturamento › Rascunhos e medições (o Lion não gera nem confirma). Falha na consulta não quebra a ficha.
/* global api, dsToast */
(function () {
  const E = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const anterior = window.fmFichaAfter;
  window.fmFichaAfter = async (x, root) => {
    anterior?.(x, root);
    if (!root || !x?.id || !['cobrada', 'recebida'].includes(x.charge)) return;
    let r;
    try { r = await api(`/api/faturamento/multas-sem-conta-pagar?multa=${encodeURIComponent(x.id)}`); } catch { return; } // sem acesso ao Faturamento: nada aparece
    const m = (r.list || []).find((i) => Number(i.id) === Number(x.id));
    if (!m || !root.isConnected || root.querySelector('[data-f214-conta]')) return;
    const box = document.createElement('div');
    box.className = 'ds-section'; box.dataset.f214Conta = String(x.id);
    const onde = 'Faturamento › Rascunhos e medições › Contas a pagar de multas (rascunho)';
    box.innerHTML = `<h4 class="ds-section-title">💳 Conta a pagar ao órgão</h4>${m.rascunho_id
      ? `<p><span class="ds-badge warn">Rascunho aguardando confirmação</span> A conta a pagar desta multa está em rascunho. Para lançar no Financeiro: <b>${E(onde)}</b> › <b>Confirmar no Financeiro</b> (pede o CNPJ do órgão).</p>`
      : `<p><span class="ds-badge warn">Sem conta a pagar</span> Esta multa já foi cobrada do cliente, mas a conta a pagar ao órgão${m.organ ? ` (${E(m.organ)})` : ''} ainda não foi gerada.</p>
         ${r.can_draft ? '<p><button type="button" class="btn" data-f214-gerar>📄 Gerar rascunho da conta a pagar ao órgão</button></p><p class="muted small-note">Gera só o rascunho. A conta entra no Financeiro quando uma pessoa do financeiro confirma e informa o CNPJ do órgão.</p>' : '<p class="muted small-note">Peça a quem prepara faturas para gerar o rascunho (Faturamento › Rascunhos e medições).</p>'}`}`;
    const lig = root.querySelector('#fmLig');
    if (lig) lig.before(box); else root.appendChild(box);
    const b = box.querySelector('[data-f214-gerar]');
    if (b) b.onclick = async () => {
      b.disabled = true;
      try {
        await api(`/api/faturamento/multas/${x.id}/conta-pagar`, { method: 'POST', body: {} });
        dsToast(`Rascunho criado. Para lançar no Financeiro: ${onde}.`);
        box.remove(); window.fmFichaAfter(x, root);
      } catch (err) { b.disabled = false; dsToast(err.message, 'danger'); }
    };
  };
})();
