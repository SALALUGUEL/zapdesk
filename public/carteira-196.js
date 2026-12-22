// Frente 196 — restrição por carteira de vendedor (API /api/crm-196, src/crm/carteira-196.js; docs/CARTEIRA-RESTRICAO.md).
// • 📇 Clientes › 🗂️ Tabelas e regras › "Regras da empresa" e 💼 Carteira de vendedores: botão "🔒 Restrição por
//   carteira" — o administrador liga/desliga a regra da empresa; o administrador ou quem transfere carteira marca
//   quem é "restrito à própria carteira".
// • Ficha do cliente: selo "🔒 Carteira de Fulano — só leitura para você" quando a pessoa não pode alterar por carteira.
// A regra nasce DESLIGADA. Usa os utilitários globais de app.js e ds.js ($, api, esc, dsToast, dsConfirm, dsBadge, dsBusy).
(() => {
  const E = (s) => esc(s ?? '');
  const fail = (err) => dsToast(err.message || String(err), 'danger');
  const dia = (ts) => (ts ? new Date(ts * 1000).toLocaleDateString('pt-BR') : '');

  async function abrir() {
    let s;
    try { s = await api('/api/crm-196/carteira/restricao'); } catch (err) { return fail(err); }
    const d = document.createElement('dialog');
    d.className = 'dlg ds-dlg f174-dlg f174-largo';
    d.id = 'c196Dlg';
    const linhas = s.usuarios.map((u) => `<tr><td>${E(u.name)}${u.active ? '' : ` ${dsBadge('inativo', 'warn')}`}</td><td class="ds-num">${u.clientes}</td>
      <td>${u.isento ? `<span class="muted">fora da regra: ${E(u.isento_motivo)}</span>` : `<label class="f174-check"><input type="checkbox" data-c196-user="${u.id}"${u.marcado ? ' checked' : ''} aria-label="Restringir ${E(u.name)} à própria carteira"> só a própria carteira</label>`}</td>
      <td class="muted">${u.marcado && !u.isento ? `marcado por ${E(u.marcado_por || '—')} em ${dia(u.marcado_em)}` : ''}</td></tr>`).join('');
    d.innerHTML = `<form novalidate><header class="dlg-head"><strong style="flex:1">🔒 Restrição por carteira</strong><button type="button" class="icon" data-x aria-label="Fechar">✕</button></header>
      <div class="ds-dlg-body">
        <div class="ds-alert ${s.ligada ? 'warn' : ''}"><div><strong>A regra está ${s.ligada ? 'LIGADA' : 'DESLIGADA'} nesta empresa.</strong>
          Com a regra ligada, quem estiver marcado abaixo só <b>altera</b> clientes da própria carteira (o campo "Responsável" do cadastro): ficha do cliente, Tarifa Acordo e taxa administrativa do cliente.
          Todos continuam <b>vendo</b> todos os clientes. Cliente sem responsável, administrador, quem transfere carteira e quem não está marcado seguem como hoje.</div></div>
        ${s.pode_configurar ? `<p><button type="button" class="btn ${s.ligada ? '' : 'primary'}" id="c196Liga">${s.ligada ? 'Desligar a regra' : 'Ligar a regra'}</button> <span class="muted small-note">Só o administrador liga ou desliga. Fica registrado na auditoria.</span></p>`
          : '<p class="muted small-note">Só o administrador liga ou desliga a regra.</p>'}
        ${s.pode_marcar ? `<h4 class="ds-section-title">Quem é restrito à própria carteira</h4>
          ${s.ligada ? '' : '<p class="muted small-note">As marcas ficam guardadas, mas só passam a valer quando a regra for ligada.</p>'}
          <div class="ds-table-wrap"><table class="ds-table"><tr><th>Pessoa</th><th class="ds-num">Clientes na carteira</th><th>Restrição</th><th></th></tr>
          ${linhas || '<tr><td colspan="4" class="muted">Nenhum usuário.</td></tr>'}</table></div>`
          : `<p>${s.eu.restrito ? '🔒 Você está <b>restrito(a) à própria carteira</b>: só altera os clientes em que você é o responsável.' : 'Você não está restrito(a) à própria carteira.'}</p>`}
      </div>
      <footer class="ds-dlg-foot"><button type="button" class="btn" data-x>Fechar</button></footer></form>`;
    document.body.appendChild(d);
    const fim = () => { d.close(); d.remove(); };
    d.querySelectorAll('[data-x]').forEach((b) => { b.onclick = fim; });
    d.addEventListener('cancel', (e) => { e.preventDefault(); fim(); });
    d.querySelector('form').addEventListener('submit', (e) => e.preventDefault());
    const liga = d.querySelector('#c196Liga');
    if (liga) liga.onclick = async () => {
      const ligar = !s.ligada;
      const ok = await dsConfirm({ titulo: ligar ? 'Ligar a restrição por carteira?' : 'Desligar a restrição por carteira?',
        texto: ligar ? 'As pessoas marcadas passam a alterar só os clientes da própria carteira. Ninguém deixa de ver cliente.' : 'Todos voltam a alterar clientes de qualquer carteira, conforme as permissões de cada um.',
        confirmar: ligar ? 'Ligar' : 'Desligar', perigo: !ligar });
      if (!ok) return;
      try { await dsBusy(liga, api('/api/crm-196/carteira/restricao', { method: 'PUT', body: { ligada: ligar } })); dsToast(ligar ? 'Restrição por carteira ligada' : 'Restrição por carteira desligada'); fim(); abrir(); } catch (err) { fail(err); }
    };
    d.addEventListener('change', async (e) => {
      const cb = e.target.closest('[data-c196-user]'); if (!cb) return;
      cb.disabled = true;
      try {
        await api(`/api/crm-196/carteira/restritos/${cb.dataset.c196User}`, { method: 'PUT', body: { restrito: cb.checked } });
        dsToast(cb.checked ? 'Pessoa marcada: só a própria carteira' : 'Marca retirada');
      } catch (err) { cb.checked = !cb.checked; fail(err); }
      cb.disabled = false;
    });
    d.showModal();
  }

  /** Selo na ficha do cliente quando a pessoa não pode alterar por carteira. */
  async function selo(c) {
    if (!c?.id || c.anonymized_at) return;
    let a;
    try { a = await api(`/api/crm-196/carteira/clientes/${c.id}/acesso`); } catch { return; }
    const root = $('#crmDetail');
    if (!root || a.pode_alterar || typeof crm !== 'object' || crm.cur?.id !== c.id || $('#c196Selo', root)) return;
    const alvo = $('.cx-ficha-id', root) || $('.com-d-head', root);
    if (!alvo) return;
    const div = document.createElement('div');
    div.id = 'c196Selo';
    div.setAttribute('role', 'status');
    div.title = a.aviso;
    div.className = 'ds-alert warn';
    div.innerHTML = `<div>🔒 <b>Carteira de ${E(a.carteira_de)}</b> — só leitura para você</div>`;
    alvo.appendChild(div);
  }

  // Ficha do cliente: entra na mesma corrente do 360º (crm360.js → cadastros-169.js → aqui)
  const anterior = window.crm360Box;
  window.crm360Box = (d) => { anterior?.(d); selo(d); };

  // Atalhos nas telas que já existem: "Tabelas e regras" (169) e "Carteira de vendedores" (174) são janelas montadas
  // na hora — o botão entra quando a janela aparece.
  const botao = '<button type="button" class="btn small" data-c196-abrir>🔒 Restrição por carteira</button>';
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeName !== 'DIALOG' || n.id === 'c196Dlg' || n.querySelector('[data-c196-abrir]')) continue;
      const titulo = n.querySelector('.dlg-head strong, header strong')?.textContent || '';
      const corpo = n.querySelector('.ds-dlg-body');
      if (!corpo) continue;
      if (titulo.includes('Carteira de vendedores')) corpo.querySelector('p')?.insertAdjacentHTML('afterend', `<p>${botao} <span class="muted small-note">quem só altera os clientes da própria carteira</span></p>`);
      else if (titulo.includes('Tabelas e regras')) (corpo.querySelector('.ds-form') || corpo).insertAdjacentHTML('beforeend', `<div class="ds-full"><h4 class="ds-section-title">Carteira de vendedores</h4><p>Restrição por carteira (quem só altera os clientes da própria carteira) ${botao}</p></div>`);
      else continue;
      n.querySelector('[data-c196-abrir]').onclick = () => abrir();
    }
  }).observe(document.body, { childList: true });

  window.carteira196 = { abrir, selo };
})();
