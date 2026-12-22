// Frente 203 — três peças de tela, todas com o padrão SAL (public/ds.js, public/css/ds.css):
//  1. ✉️ ENVIAR POR E-MAIL (P-186h + P-187a): janela única para a ordem de serviço, o fechamento da locação, o contrato,
//     a carta de multa e a requisição de compra. Qualquer botão com data-email203="tipo:id" abre a janela
//     (data-email203-modelo="#seletor" informa o <select> do modelo, na carta de multa). API: /api/docs-email.
//  2. BUSCA DE CLIENTE DO CADASTRO (window.f203Cliente): campo reutilizável com <input type="hidden"> dentro do
//     formulário de quem chama. Usa a busca do CRM (/api/crm/customers), que já respeita a restrição por carteira.
//     Usado na Assistência 24h (P-200g, public/assistencia.js) e na ficha do carro (P-199f).
//  3. 🔖 CARRO RESERVADO PARA CLIENTE (P-199f): quadro na ficha do carro (Frota). API: /api/frota-203.
// Usa os utilitários globais de app.js (api) e do ds.js (dsEsc, dsToast, dsConfirm, dsBusy, dsDateTime).
// Documentação: docs/FRENTE-203.md
(() => {
  const E = (s) => dsEsc(s ?? '');
  const maiuscula = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
  const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
  let seq = 0;

  // nomes dos novos eventos nos históricos que já existem (contrato e reserva)
  document.addEventListener('DOMContentLoaded', () => {
    try { if (typeof CT_ACTION === 'object') CT_ACTION.email_enviado = '✉️ Enviou o contrato por e-mail'; } catch { /* tela sem o módulo */ }
    try { if (typeof ACTION_LABEL === 'object') ACTION_LABEL.email_fechamento = '✉️ Fechamento da locação enviado por e-mail'; } catch { /* idem */ }
  });

  // ============================================================ 1. enviar documento por e-mail
  const histItem = (x) => `<li><span class="ds-badge ${x.ok ? 'ok' : 'danger'}">${x.ok ? 'Enviado' : 'Falhou'}</span> ${E(dsDateTime(x.created_at))} · para <b>${E(x.to_email)}</b>${x.user_name ? ` · por ${E(x.user_name)}` : ''}${x.ok ? '' : `<br><small>${E(x.error || '')}</small>`}</li>`;
  const histHtml = (list) => (list?.length ? `<details class="f203-hist"${list.length <= 3 ? ' open' : ''}><summary>Envios anteriores deste documento (${list.length})</summary><ul>${list.map(histItem).join('')}</ul></details>` : '<p class="f203-nota">Este documento ainda não foi enviado por e-mail.</p>');

  async function abrirEmail(kind, id, extra = {}) {
    const qs = extra.modelo ? `?modelo=${encodeURIComponent(extra.modelo)}` : '';
    let p;
    try { p = await api(`/api/docs-email/${encodeURIComponent(kind)}/${encodeURIComponent(id)}${qs}`); } catch (err) { dsToast(err.message, 'danger'); return null; }
    const anterior = document.activeElement;
    const n = ++seq;
    const d = document.createElement('dialog');
    d.className = 'dlg ds-dlg f203-dlg';
    d.setAttribute('aria-labelledby', `f203t${n}`);
    const pronto = p.email_configurado;
    d.innerHTML = `<form method="dialog" novalidate>
      <header class="dlg-head"><strong id="f203t${n}" style="flex:1">✉️ Enviar por e-mail — ${E(p.kind_label)} ${E(p.code || '')}</strong><button type="button" class="icon" data-f aria-label="Fechar">✕</button></header>
      <div class="ds-dlg-body">
        ${pronto ? '' : `<div class="ds-alert warn" role="status"><div><strong>O e-mail do sistema ainda não está configurado.</strong> ${E(maiuscula(String(p.falta || '').replace(/^O e-mail do sistema ainda não está configurado( — )?/, '').replace(/^\./, '').trim()))}</div></div>`}
        ${p.faltando?.length ? `<div class="ds-alert warn">Sem dado na multa para: ${p.faltando.map(E).join(', ')} (saiu um traço no lugar, na carta).</div>` : ''}
        <label class="ds-field"><span>Para (${E(p.para)}) <span class="ds-req" aria-hidden="true">*</span></span>
          <input type="email" name="to" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="200" required value="${E(p.to)}" placeholder="nome@exemplo.com.br" />
          <small class="ds-hint">${p.to ? `Veio do cadastro${p.to_nome ? ` de ${E(p.to_nome)}` : ''}. Confira e troque se precisar.` : `O cadastro${p.to_nome ? ` de ${E(p.to_nome)}` : ''} não tem e-mail: digite o endereço.`}</small></label>
        <label class="ds-field"><span>Assunto</span><input name="subject" maxlength="200" value="${E(p.subject)}" /></label>
        <label class="ds-field"><span>Mensagem</span><textarea name="message" rows="8" maxlength="6000">${E(p.message)}</textarea>
          <small class="ds-hint">O e-mail sai com a marca da empresa. Você pode ajustar o texto antes de enviar.</small></label>
        <p class="f203-anexo">📎 <b>Anexo:</b> o PDF de ${E(p.kind_label.toLowerCase())} ${E(p.code || '')}${p.modelo ? ` (modelo "${E(p.modelo)}")` : ''}, o mesmo do botão de imprimir. Limite de ${E(p.limite_mb)} MB.</p>
        <div data-hist>${histHtml(p.envios)}</div>
        <div class="error" data-err role="alert"></div>
      </div>
      <footer class="ds-dlg-foot"><button type="button" class="btn" data-f>${pronto ? 'Cancelar' : 'Fechar'}</button><button type="submit" class="btn primary" data-s${pronto ? '' : ' disabled'}>✉️ Enviar</button></footer>
    </form>`;
    document.body.appendChild(d);
    const f = d.querySelector('form'); const erro = d.querySelector('[data-err]'); const btn = d.querySelector('[data-s]');
    let enviando = false;
    const fim = () => { if (!d.open) return; d.close(); d.remove(); try { anterior?.focus?.(); } catch { /* sem foco */ } };
    d.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { if (!enviando) fim(); }; });
    d.addEventListener('cancel', (ev) => { ev.preventDefault(); if (!enviando) fim(); });
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (enviando || !pronto) return; // duplo clique: o segundo não faz nada
      erro.textContent = '';
      const to = f.elements.to.value.trim();
      if (!EMAIL.test(to)) { erro.textContent = to ? 'E-mail de destino inválido. Exemplo: nome@exemplo.com.br' : 'Informe o e-mail de destino.'; f.elements.to.focus(); return; }
      if (f.elements.message.value.trim().length < 10) { erro.textContent = 'Escreva a mensagem do e-mail.'; f.elements.message.focus(); return; }
      const corpo = { to, subject: f.elements.subject.value, message: f.elements.message.value, ...(extra.modelo ? { modelo: extra.modelo } : {}) };
      const envia = (b) => api(`/api/docs-email/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, { method: 'POST', body: b });
      enviando = true; btn.disabled = true; btn.classList.add('busy');
      try {
        let r;
        try { r = await envia(corpo); } catch (err) {
          if (err.data?.code !== 'ENVIO_REPETIDO') throw err;
          if (!(await dsConfirm({ titulo: 'Enviar de novo?', texto: `${err.message}\n\nO destinatário vai receber o mesmo documento outra vez.`, confirmar: 'Enviar de novo' }))) return;
          r = await envia({ ...corpo, confirmar_reenvio: true });
        }
        dsToast(`E-mail enviado para ${r.to}`);
        enviando = false; fim();
        extra.aoEnviar?.(r);
      } catch (err) { erro.textContent = err.message; } finally { enviando = false; if (d.isConnected) { btn.disabled = false; btn.classList.remove('busy'); } }
    });
    d.showModal();
    (pronto ? (p.to ? btn : f.elements.to) : d.querySelector('.ds-dlg-foot [data-f]')).focus();
    return d;
  }
  window.docEmail203 = abrirEmail;

  // 204 (P-203b): a ficha da multa mostra as cartas já enviadas por e-mail (a multa não tem histórico próprio; a
  // lista vem dos envios registrados). Quem não vê a multa não chega aqui; falha na consulta não quebra a ficha.
  const chainMulta = window.fmFichaAfter;
  window.fmFichaAfter = async (x, root) => {
    chainMulta?.(x, root);
    if (!root || !x?.id) return;
    let r;
    try { r = await api(`/api/docs-email/multa/${x.id}/envios`); } catch { return; }
    if (!root.isConnected || root.querySelector('[data-f204-envios]')) return;
    const box = document.createElement('div');
    box.className = 'ds-section f203-multa-envios'; box.dataset.f204Envios = String(x.id);
    box.innerHTML = `<h4 class="ds-section-title">✉️ Cartas enviadas por e-mail</h4>${r.envios?.length
      ? `<ul class="f203-envios">${r.envios.map((e) => `<li><span class="ds-badge ${e.ok ? 'ok' : 'danger'}">${e.ok ? 'Enviada' : 'Falhou'}</span> ${E(dsDateTime(e.created_at))} · para <b>${E(e.to_email)}</b>${e.user_name ? ` · por ${E(e.user_name)}` : ''}<br><small>${E(e.subject || '')}${e.ok ? '' : ` — ${E(e.error || '')}`}</small></li>`).join('')}</ul>`
      : '<p class="f203-nota">Nenhuma carta desta multa foi enviada por e-mail. Para enviar: Cadastros LOCAVIA › 📎 Multa: anexos e cartas › ✉️ Carta › Enviar por e-mail.</p>'}`;
    const lig = root.querySelector('#fmLig');
    if (lig) lig.before(box); else root.appendChild(box);
  };
  // qualquer botão data-email203="tipo:id" (telas das frentes 186/187 e o cartão do contrato)
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest?.('[data-email203]');
    if (!b || b.disabled) return;
    ev.preventDefault();
    const [kind, id] = String(b.dataset.email203).split(':');
    const sel = b.dataset.email203Modelo ? document.querySelector(b.dataset.email203Modelo) : null;
    if (b.dataset.email203Modelo && !sel?.value) { dsToast('Escolha o modelo da carta.', 'warn'); return; }
    if (b.classList.contains('busy')) return;
    b.classList.add('busy');
    abrirEmail(kind, id, sel ? { modelo: sel.value } : {}).finally(() => b.classList.remove('busy'));
  });

  // ============================================================ 2. busca de cliente do cadastro
  const docMask = (d) => { const x = String(d || '').replace(/\D/g, ''); return x.length === 11 ? `***.${x.slice(3, 6)}.***-${x.slice(9)}` : x.length === 14 ? `**.${x.slice(2, 5)}.***/${x.slice(8, 12)}-**` : ''; };
  /**
   * Monta em `host` o campo "cliente do cadastro": busca, lista de resultados e o escolhido (num <input type="hidden"
   * name=…>, que vai junto no formulário de quem chama). Devolve { definir({ id, name }, nota), limpar(), valor() }.
   */
  window.f203Cliente = (host, { name = 'customer_id', valor = null, nome = '', rotulo = 'Cliente do cadastro', dica = '', aoMudar = null } = {}) => {
    if (!host) return null;
    const n = ++seq;
    host.innerHTML = `<div class="f203-cli" role="group" aria-labelledby="f203c${n}">
      <span class="f203-cli-rot" id="f203c${n}">${E(rotulo)} <small>(opcional)</small></span>
      <input type="hidden" name="${E(name)}" value="" />
      <div class="f203-cli-sel" hidden><span>👤 <b data-nome></b> <small data-nota></small></span><button type="button" class="btn small" data-tirar>Retirar</button></div>
      <div class="f203-cli-busca"><input type="search" data-q placeholder="Nome, CPF/CNPJ ou telefone" aria-label="Buscar cliente no cadastro" autocomplete="off" enterkeyhint="search" /><button type="button" class="btn" data-buscar>🔎 Buscar</button></div>
      <ul class="f203-cli-res" aria-label="Clientes encontrados"></ul>
      ${dica ? `<small class="ds-hint">${E(dica)}</small>` : ''}
    </div>`;
    const $ = (s) => host.querySelector(s);
    const hid = $('input[type=hidden]'); const sel = $('.f203-cli-sel'); const busca = $('.f203-cli-busca'); const res = $('.f203-cli-res'); const q = $('[data-q]');
    const definir = (c, nota = '') => {
      hid.value = c?.id ? String(c.id) : '';
      sel.hidden = !c?.id; busca.hidden = !!c?.id; res.innerHTML = '';
      $('[data-nome]').textContent = c?.name || ''; $('[data-nota]').textContent = nota ? `(${nota})` : '';
      aoMudar?.(c?.id ? c : null);
    };
    const buscar = async () => {
      const termo = q.value.trim();
      if (termo.length < 3) { res.innerHTML = '<li class="f203-nota">Digite pelo menos 3 letras ou números.</li>'; return; }
      res.innerHTML = '<li class="f203-nota">Buscando…</li>';
      try {
        const list = ((await api(`/api/crm/customers?q=${encodeURIComponent(termo)}`)).list || []).filter((c) => !c.anonymized_at).slice(0, 8);
        res.innerHTML = list.length ? list.map((c) => `<li><button type="button" class="f203-cli-item" data-id="${c.id}" data-name="${E(c.name)}"><b>${E(c.name)}</b><small>${E([docMask(c.doc), c.phone ? (typeof fmtTel === 'function' ? fmtTel(c.phone) : c.phone) : '', c.city].filter(Boolean).join(' · '))}</small></button></li>`).join('')
          : '<li class="f203-nota">Nenhum cliente encontrado com esse termo (clientes de outra carteira não aparecem para quem é restrito).</li>';
      } catch (err) {
        res.innerHTML = `<li class="f203-nota">${E(/permiss/i.test(err.message) ? 'A busca no cadastro precisa da permissão de ver clientes (CRM). Peça a quem tem, ou siga sem o vínculo.' : err.message)}</li>`;
      }
    };
    $('[data-buscar]').onclick = buscar;
    q.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); buscar(); } }); // Enter busca; não envia o formulário de fora
    res.addEventListener('click', (ev) => { const b = ev.target.closest('.f203-cli-item'); if (b) definir({ id: Number(b.dataset.id), name: b.dataset.name }); });
    $('[data-tirar]').onclick = () => { definir(null); q.value = ''; q.focus(); };
    if (valor) { hid.value = String(valor); sel.hidden = false; busca.hidden = true; $('[data-nome]').textContent = nome || `cliente nº ${valor}`; }
    return { definir, limpar: () => definir(null), valor: () => (hid.value ? Number(hid.value) : null) };
  };

  // ============================================================ 3. carro reservado para cliente (ficha do carro)
  async function quadroReservado(v, box) {
    let r;
    try { r = await api(`/api/frota-203/veiculos/${v.id}/cliente-reservado`); } catch (err) { box.querySelector('[data-corpo]').innerHTML = `<p class="f203-nota">${E(err.message)}</p>`; return; }
    const corpo = box.querySelector('[data-corpo]');
    const atual = r.customer ? `Reservado para <b>${E(r.customer.name)}</b>${r.customer.doc ? ` <small class="muted">${E(r.customer.doc)}</small>` : ''}`
      : r.outra_carteira ? 'Reservado para um cliente de <b>outra carteira</b>. Só a gerência altera.' : 'Este carro não está reservado para nenhum cliente.';
    corpo.innerHTML = `<p class="f203-res-atual">${atual}</p>
      ${r.pode_editar ? `<form class="f203-res-form" novalidate><div data-campo></div>
        <div class="ds-toolbar"><button type="submit" class="btn primary">Salvar</button>${r.customer ? '<button type="button" class="btn" data-retirar>Retirar a reserva</button>' : ''}</div></form>` : ''}
      <small class="ds-hint">É uma marcação no cadastro do carro (como no LOCAVIA): não bloqueia a disponibilidade nem cria reserva — isso é feito nas Locações.</small>`;
    const f = corpo.querySelector('form');
    if (!f) return;
    const campo = window.f203Cliente(f.querySelector('[data-campo]'), { name: 'customer_id', rotulo: r.customer ? 'Trocar por outro cliente' : 'Reservar para o cliente',
      dica: r.pode_buscar ? 'Busque o cliente no cadastro, escolha na lista e clique em Salvar.' : 'A busca precisa da permissão de ver clientes (CRM).' });
    const gravar = async (id, botao) => {
      try {
        await dsBusy(botao, api(`/api/frota-203/veiculos/${v.id}/cliente-reservado`, { method: 'PUT', body: { customer_id: id } }));
        dsToast(id ? 'Carro reservado para o cliente' : 'Reserva do carro retirada');
        quadroReservado(v, box);
      } catch (err) { dsToast(err.message, 'danger'); }
    };
    f.onsubmit = (ev) => { ev.preventDefault(); const id = campo.valor(); if (!id) { dsToast('Busque e escolha o cliente antes de salvar.', 'warn'); return; } gravar(id, f.querySelector('[type=submit]')); };
    const tirar = f.querySelector('[data-retirar]');
    if (tirar) tirar.onclick = async () => { if (await dsConfirm({ titulo: 'Retirar a reserva', texto: `O carro ${v.plate} deixa de estar marcado como reservado para ${r.customer.name}.`, confirmar: 'Retirar' })) gravar('', tirar); };
  }
  const chainFicha = window.frFichaAfter;
  window.frFichaAfter = (v, root) => {
    const out = chainFicha?.(v, root);
    if (!root || !v?.id || root.querySelector('[data-f203-res]')) return out;
    const box = document.createElement('div');
    box.className = 'ds-section f203-res'; box.dataset.f203Res = '1';
    box.innerHTML = '<h4 class="ds-section-title">🔖 Carro reservado para cliente</h4><div data-corpo><p class="f203-nota">Carregando…</p></div>';
    (root.querySelector('[data-fr-vpanel="resumo"]') || root).appendChild(box); // fim da aba 📋 Dados da ficha
    quadroReservado(v, box);
    return out;
  };
})();
