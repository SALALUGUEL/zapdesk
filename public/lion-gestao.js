// 🦁 Lion r2 (140) — gestão do Lion pela empresa:
//  • Ajustes › Atendimento e canais › 🦁 Lion: setor de cada assunto (só administrador) e perguntas frequentes da empresa
//    (permissão "lion.faq": cadastro, revisão humana obrigatória antes de ativar, desativação e histórico).
//  • Orçamento e BI › 🦁 Lion: indicadores (cotações e conversão, encaminhamentos por setor, recusas, perguntas internas,
//    feedback e uso da FAQ), com ds-chart.
// API: /api/lion/gestao/* (src/lion/gestao.js). Componentes .ds-* e ds.js (docs/UX-PADRAO.md); estilo em /css/lion.css.
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, t = 'ok') => (window.dsToast ? window.dsToast(m, t) : null);
  const el = (id) => document.getElementById(id);
  async function api(url, opts = {}) {
    const r = await fetch(url, { credentials: 'same-origin', ...opts, headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || 'Não foi possível falar com o servidor. Confira a internet e tente de novo.'), { code: data.code, status: r.status });
    return data;
  }
  const quando = (ts) => (ts ? new Date(ts * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
  const BASE = '/api/lion/gestao';
  let perms = null;
  const carregarPerms = async () => (perms = await api(`${BASE}/permissoes`));

  // =============================================================== Ajustes › 🦁 Lion
  const btn = () => document.querySelector('#adminTabs button[data-pane="paneLion"]');
  async function ajustarBotao() {
    const b = btn(); if (!b) return;
    try { await carregarPerms(); } catch { perms = { setores: false, faq: false }; }
    b.classList.toggle('hidden', !(perms.setores || perms.faq));
  }
  async function abrirPane() {
    const pane = el('paneLion'); if (!pane) return;
    if (!perms) { try { await carregarPerms(); } catch (err) { window.dsError?.(pane, err, abrirPane); return; } }
    pane.innerHTML = `
      <p class="ds-hint lion-g-intro">O Lion atende clientes no WhatsApp e no chat do site: faz a cotação, responde perguntas frequentes já revisadas pela equipe e encaminha os outros assuntos ao setor certo. Ele nunca aprova, cobra, negocia nem decide nada.</p>
      ${perms.setores ? '<section class="ds-section"><h4 class="ds-section-title">Setor de cada assunto</h4><div id="lionGSet"></div></section>' : ''}
      ${perms.faq ? '<section class="ds-section"><h4 class="ds-section-title">Perguntas frequentes da empresa</h4><div id="lionGFaq"></div></section>' : ''}
      ${!perms.setores && !perms.faq ? '<div id="lionGNada"></div>' : ''}`;
    if (el('lionGNada')) window.dsEmpty?.(el('lionGNada'), { icone: '🔒', titulo: 'Sem permissão', texto: 'Peça ao administrador a permissão "Lion: perguntas frequentes".' });
    if (perms.setores) setores();
    if (perms.faq) faq();
  }

  // ---------------- setor de cada assunto (só administrador)
  async function setores() {
    const box = el('lionGSet');
    box.innerHTML = '<div class="ds-skeleton" style="height:120px"></div>';
    let d;
    try { d = await api(`${BASE}/setores`); } catch (err) { window.dsError?.(box, err, setores); return; }
    const CAMPO = { nome: 'nome', documento: 'CPF/CNPJ', placa: 'placa', local: 'local', assunto: 'assunto' };
    box.innerHTML = `<p class="ds-hint">Quando o cliente fala de outro assunto, o Lion pede só os dados mínimos e passa a conversa para a fila deste setor, com um resumo da conversa. "Automático" usa o primeiro setor ativo com o nome parecido. Os setores são os de Ajustes › Setores e robô.</p>
      <div class="ds-table-wrap"><table class="ds-table lion-g-set"><thead><tr><th>Assunto</th><th>Setor que recebe</th><th>Vai para agora</th></tr></thead><tbody>
      ${d.setores.map((s) => `<tr><td><b>${esc(s.rotulo)}</b><br><small class="muted">Lion pede: ${s.campos.map((c) => esc(CAMPO[c] || c)).join(', ')}</small></td>
        <td><label class="sr-only" for="lionGS_${s.chave}">Setor para ${esc(s.rotulo)}</label><select id="lionGS_${s.chave}" data-lion-setor="${s.chave}">
          <option value="">Automático (pelo nome)</option>${d.departamentos.map((x) => `<option value="${x.id}"${x.id === s.department_id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
          ${s.fixo_invalido ? '<br><small class="ds-badge warn">O setor escolhido foi desativado: vale o automático</small>' : ''}</td>
        <td>${s.efetivo ? esc(s.efetivo.nome) : '<span class="ds-badge warn">Fila geral (nenhum setor com esse nome)</span>'}</td></tr>`).join('')}
      </tbody></table></div>`;
    box.querySelectorAll('[data-lion-setor]').forEach((sel) => {
      sel.onchange = async () => {
        sel.disabled = true;
        try { await api(`${BASE}/setores/${sel.dataset.lionSetor}`, { method: 'PUT', body: { department_id: sel.value || null } }); toast('Setor salvo.'); setores(); } catch (err) { toast(err.message, 'danger'); sel.disabled = false; }
      };
    });
  }

  // ---------------- perguntas frequentes
  const SIT = { pendente: ['warn', 'Aguardando revisão'], ativa: ['ok', 'Ativa'], inativa: ['muted', 'Desativada'] };
  const ACAO = { 'lion.faq.criada': 'Cadastrou', 'lion.faq.alterada': 'Alterou o texto (voltou para revisão)', 'lion.faq.revisada': 'Revisou e ativou', 'lion.faq.desativada': 'Desativou' };
  let faqItens = [];
  let filtro = '';
  async function faq() {
    const box = el('lionGFaq');
    box.innerHTML = '<div class="ds-skeleton" style="height:160px"></div>';
    try { faqItens = (await api(`${BASE}/faq${filtro ? `?status=${filtro}` : ''}`)).itens; } catch (err) { window.dsError?.(box, err, faq); return; }
    box.innerHTML = `<p class="ds-hint">O Lion só usa as perguntas <b>ativas</b>: toda pergunta nova ou alterada fica <b>aguardando revisão</b> até uma pessoa conferir e ativar. Ele repete a resposta exatamente como está aqui, avisando que é informação da empresa, e nunca a usa quando o cliente fala dos próprios dados pessoais ou financeiros (CPF, boleto, saldo, "minha reserva"…) nem para preço (preço só pela tabela). Não escreva CPF, número de cartão ou senha.</p>
      <div class="ds-toolbar"><label class="ds-filter">Situação <select id="lionGFiltro"><option value="">Todas</option><option value="pendente">Aguardando revisão</option><option value="ativa">Ativas</option><option value="inativa">Desativadas</option></select></label>
        <button type="button" class="btn primary" id="lionGNova">➕ Nova pergunta</button></div>
      <form class="ds-form lion-g-form hidden" id="lionGForm" autocomplete="off">
        <input type="hidden" name="id" />
        <div class="ds-field"><label for="lionGQ">Pergunta (como o cliente escreveria)</label><input id="lionGQ" name="question" maxlength="300" required placeholder="Ex.: Vocês entregam o carro no aeroporto?" /></div>
        <div class="ds-field"><label for="lionGA">Resposta da empresa</label><textarea id="lionGA" name="answer" rows="4" maxlength="1500" required placeholder="Texto que o Lion envia ao cliente, sem dados pessoais."></textarea><span class="ds-hint">Depois de salvar, a pergunta fica aguardando revisão.</span></div>
        <div class="ds-form-actions"><button type="button" class="btn" id="lionGCancel">Cancelar</button><button class="btn primary" type="submit">Salvar para revisão</button></div>
      </form>
      <div id="lionGLista"></div>`;
    el('lionGFiltro').value = filtro;
    el('lionGFiltro').onchange = (e) => { filtro = e.target.value; faq(); };
    const form = el('lionGForm');
    el('lionGNova').onclick = () => { form.reset(); form.id.value = ''; form.classList.remove('hidden'); el('lionGQ').focus(); };
    el('lionGCancel').onclick = () => form.classList.add('hidden');
    form.onsubmit = async (e) => {
      e.preventDefault();
      const id = form.id.value; const body = { question: form.question.value, answer: form.answer.value };
      const b = form.querySelector('[type=submit]'); b.disabled = true;
      try { await api(`${BASE}/faq${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body }); toast(id ? 'Pergunta alterada: aguardando revisão.' : 'Pergunta salva: aguardando revisão.'); faq(); } catch (err) { toast(err.message, 'danger'); b.disabled = false; }
    };
    lista();
  }
  function lista() {
    const box = el('lionGLista');
    if (!faqItens.length) { window.dsEmpty?.(box, { icone: '💬', titulo: filtro ? 'Nenhuma pergunta nesta situação' : 'Nenhuma pergunta cadastrada', texto: 'Cadastre as dúvidas que os clientes mais fazem (horário, documentos para alugar, entrega no aeroporto…).' }); return; }
    box.innerHTML = `<div class="lion-g-faq">${faqItens.map((f, i) => {
      const [cls, rot] = SIT[f.status] || ['muted', f.status];
      return `<article class="ds-card lion-g-item">
        <div class="lion-g-item-top"><span class="ds-badge ${cls}">${rot}</span>${f.status === 'ativa' ? `<small class="muted">usada ${f.uses}×</small>` : ''}</div>
        <b class="lion-g-q">${esc(f.question)}</b>
        <p class="lion-g-a">${esc(f.answer)}</p>
        <small class="muted">Cadastro: ${esc(f.criado_por || '—')} · ${quando(f.created_at)}${f.updated_at !== f.created_at && f.alterado_por ? ` · alterada por ${esc(f.alterado_por)}` : ''}${f.reviewed_at ? ` · revisada por ${esc(f.revisado_por || '—')} em ${quando(f.reviewed_at)}` : ''}</small>
        <div class="ds-actions lion-g-acoes">
          ${f.status !== 'ativa' ? (perms.faq_revisar ? `<button type="button" class="btn small primary" data-faq-rev="${i}">✅ Revisar e ativar</button>` : '<small class="muted">Aguardando revisão do dono</small>') : ''}
          <button type="button" class="btn small" data-faq-edit="${i}">✏️ Editar</button>
          ${f.status !== 'inativa' ? `<button type="button" class="btn small" data-faq-off="${i}">⏸️ Desativar</button>` : ''}
          <button type="button" class="btn small" data-faq-hist="${i}">🕘 Histórico</button>
        </div><div class="lion-g-hist hidden" data-hist-box="${i}"></div></article>`;
    }).join('')}</div>`;
    box.querySelectorAll('[data-faq-rev]').forEach((b) => { b.onclick = () => revisar(faqItens[Number(b.dataset.faqRev)]); });
    box.querySelectorAll('[data-faq-edit]').forEach((b) => { b.onclick = () => editar(faqItens[Number(b.dataset.faqEdit)]); });
    box.querySelectorAll('[data-faq-off]').forEach((b) => { b.onclick = () => desativar(faqItens[Number(b.dataset.faqOff)]); });
    box.querySelectorAll('[data-faq-hist]').forEach((b) => { b.onclick = () => historico(faqItens[Number(b.dataset.faqHist)], box.querySelector(`[data-hist-box="${b.dataset.faqHist}"]`)); });
  }
  async function revisar(f) {
    const ok = window.dsConfirm ? await window.dsConfirm({ titulo: 'Revisar e ativar', corpo: `<div class="lion-g-rev"><small class="muted">Pergunta</small><b>${esc(f.question)}</b><small class="muted">Resposta que o Lion vai enviar</small><p>${esc(f.answer)}</p></div>`, texto: 'Conferi que a resposta está correta, é informação da empresa e não tem dados pessoais nem financeiros de clientes. O Lion passa a enviá-la exatamente assim.', confirmar: 'Conferi, ativar' }) : false;
    if (!ok) return;
    try { await api(`${BASE}/faq/${f.id}/revisar`, { method: 'POST', body: { confirmo: true } }); toast('Pergunta ativa: o Lion já pode usar.'); faq(); } catch (err) { toast(err.message, 'danger'); }
  }
  function editar(f) {
    const form = el('lionGForm');
    form.id.value = f.id; form.question.value = f.question; form.answer.value = f.answer;
    form.classList.remove('hidden'); form.scrollIntoView({ block: 'nearest' }); el('lionGQ').focus();
  }
  async function desativar(f) {
    const ok = window.dsConfirm ? await window.dsConfirm({ titulo: 'Desativar pergunta', texto: 'O Lion deixa de usar esta resposta. Ela fica guardada e pode voltar depois de uma nova revisão.', confirmar: 'Desativar' }) : false;
    if (!ok) return;
    try { await api(`${BASE}/faq/${f.id}/desativar`, { method: 'POST' }); toast('Pergunta desativada.'); faq(); } catch (err) { toast(err.message, 'danger'); }
  }
  async function historico(f, box) {
    if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden'); box.innerHTML = '<div class="ds-skeleton" style="height:40px"></div>';
    try {
      const { itens } = await api(`${BASE}/faq/${f.id}/auditoria`);
      box.innerHTML = `<ul class="lion-g-audit">${itens.map((a) => `<li><span class="ds-num">${quando(a.at)}</span> · ${esc(a.pessoa || a.actor_type)} — ${esc(ACAO[a.action] || a.action)}</li>`).join('')}</ul>`;
    } catch (err) { window.dsError?.(box, err, () => { box.classList.add('hidden'); historico(f, box); }); }
  }

  // botão e aba: o app.js cuida de mostrar a aba (showPane); aqui só preenchemos e escondemos o botão de quem não pode
  document.addEventListener('click', (e) => { if (e.target.closest?.('#adminTabs button[data-pane="paneLion"]')) abrirPane(); });
  const adm = el('adminDlg');
  if (adm) new MutationObserver(() => { if (adm.open) ajustarBotao(); }).observe(adm, { attributes: true, attributeFilter: ['open'] });

  // =============================================================== BI › 🦁 Lion
  const SETOR_ROT = { financeiro: 'Financeiro', frota: 'Frota / Assistência', comercial: 'Comercial', juridico: 'Jurídico' };
  const hoje = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
  const pctTxt = (v) => (v == null ? '—' : `${String(v).replace('.', ',')}%`);
  const kpi = (rot, val, sub = '') => `<div class="ds-kpi"><span class="ds-kpi-label">${esc(rot)}</span><strong class="ds-kpi-value ds-num">${val}</strong>${sub ? `<span class="ds-kpi-sub">${sub}</span>` : ''}</div>`;
  const dsN = (n) => (window.dsNum ? window.dsNum(n) : String(n));
  async function renderBi() {
    const box = el('biLion'); if (!box) return;
    if (!box.dataset.pronto) {
      box.innerHTML = `<div class="ds-rel"><div class="ds-toolbar">
        <label class="ds-filter">De <input type="date" id="biLF" value="${hoje().slice(0, 8)}01" /></label>
        <label class="ds-filter">Até <input type="date" id="biLT" value="${hoje()}" /></label>
        <button type="button" class="btn primary" id="biLVer">Ver</button></div>
        <div id="biLHead"></div><div id="biLOut"></div>
        <p class="ds-rel-nota">Só contagens do registro do Lion (perguntas respondidas e conversas encaminhadas aos setores) e dos pedidos de reserva criados por ele. Conversão = pedidos ÷ conversas que receberam cotação; confirmados = pedidos que viraram reserva confirmada (decisão sempre de uma pessoa).</p></div>`;
      box.dataset.pronto = '1';
      el('biLVer').onclick = carregarBi;
    }
    carregarBi();
  }
  const graficos = [];
  async function carregarBi() {
    const out = el('biLOut');
    out.style.opacity = '.55';
    let r;
    try { r = await api(`${BASE}/indicadores?de=${encodeURIComponent(el('biLF').value)}&ate=${encodeURIComponent(el('biLT').value)}`); } catch (err) { out.style.opacity = ''; window.dsError?.(out, err, carregarBi); return; }
    out.style.opacity = '';
    graficos.splice(0).forEach((g) => g?.destruir?.());
    if (window.dsRelatorioHead) window.dsRelatorioHead(el('biLHead'), { titulo: 'Indicadores do Lion', periodo: r.periodo, criterios: [['Fonte', 'Registro do Lion e pedidos com origem Lion']] });
    const c = r.cotacoes; const p = r.perguntas;
    out.innerHTML = `
      <h4 class="ds-section-title">Cotações e conversão</h4>
      <div class="ds-kpis">${kpi('Conversas com cotação', dsN(c.conversas_cotadas), `${dsN(c.cotacoes_enviadas)} cotações enviadas`)}${kpi('Pedidos criados pelo Lion', dsN(c.pedidos), `conversão ${pctTxt(c.conversao_pedido_pct)}`)}${kpi('Confirmados', dsN(c.confirmados), `${pctTxt(c.conversao_confirmado_pct)} dos pedidos`)}${kpi('Perdidos', dsN(c.perdidos), 'recusados, cancelados ou expirados')}</div>
      <div class="lion-g-chart" id="biLCot"></div>
      <div class="lion-g-cols">
        <section><h4 class="ds-section-title">Encaminhamentos por setor <small class="muted">(${dsN(r.encaminhamentos.total)})</small></h4><div class="lion-g-chart" id="biLEnc"></div></section>
        <section><h4 class="ds-section-title">Recusas <small class="muted">(${dsN(r.recusas.total)})</small></h4><p class="ds-hint">Pedidos para o Lion executar operação que é só de pessoas (aprovar, pagar, emitir…). Ele recusa e registra.</p><div class="lion-g-chart" id="biLRec"></div></section>
      </div>
      <h4 class="ds-section-title">Perguntas internas (painel da equipe)</h4>
      <div class="ds-kpis">${kpi('Perguntas', dsN(p.total), `${dsN(p.pessoas)} ${p.pessoas === 1 ? 'pessoa' : 'pessoas'}`)}${kpi('Respondidas', dsN(p.respondidas), `${dsN(p.erros)} com erro · ${dsN(p.sem_ia)} sem IA`)}${kpi('👍 Úteis', dsN(p.bom), `👎 ${dsN(p.ruim)}`)}${kpi('Aprovação', pctTxt(p.util_pct), 'das respostas avaliadas')}</div>
      <div class="lion-g-chart" id="biLPerg"></div>
      <h4 class="ds-section-title">Perguntas frequentes (clientes)</h4>
      <div class="ds-kpis">${kpi('Respostas da FAQ', dsN(r.faq.respostas))}${kpi('Ativas', dsN(r.faq.ativas))}${kpi('Aguardando revisão', dsN(r.faq.pendentes))}</div>
      ${r.faq.mais_usadas.length ? `<div class="ds-table-wrap"><table class="ds-table"><thead><tr><th>Mais usadas no período</th><th class="ds-num">Vezes</th></tr></thead><tbody>${r.faq.mais_usadas.map((f) => `<tr><td>${esc(f.question)}</td><td class="ds-num">${dsN(f.n)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
    if (!window.dsChart) return;
    const vazio = (id, txt) => window.dsEmpty?.(el(id), { icone: '📊', titulo: txt });
    const curto = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
    if (c.por_dia.conversas.some(Boolean) || c.por_dia.pedidos.some(Boolean)) {
      graficos.push(window.dsChart(el('biLCot'), { tipo: 'barras', titulo: 'Conversas com cotação e pedidos por dia', rotulos: c.por_dia.dias.map(curto), formato: 'int', tabela: true,
        series: [{ nome: 'Conversas com cotação', valores: c.por_dia.conversas }, { nome: 'Pedidos', valores: c.por_dia.pedidos, tipo: 'linha' }] }));
    } else vazio('biLCot', 'Nenhuma cotação do Lion no período');
    if (r.encaminhamentos.por_setor.length) {
      graficos.push(window.dsChart(el('biLEnc'), { tipo: 'barras', horizontal: true, formato: 'int', tabela: true, rotulos: r.encaminhamentos.por_setor.map((x) => x.rotulo || SETOR_ROT[x.setor] || x.setor),
        series: [{ nome: 'Encaminhamentos', valores: r.encaminhamentos.por_setor.map((x) => x.n) }] }));
    } else vazio('biLEnc', 'Nenhum encaminhamento no período');
    if (r.recusas.por_modulo.length) {
      graficos.push(window.dsChart(el('biLRec'), { tipo: 'barras', horizontal: true, formato: 'int', tabela: true, rotulos: r.recusas.por_modulo.map((x) => x.modulo_nome || x.module),
        series: [{ nome: 'Recusas', valores: r.recusas.por_modulo.map((x) => x.n) }] }));
    } else vazio('biLRec', 'Nenhuma recusa no período');
    if (p.por_modulo.length) {
      graficos.push(window.dsChart(el('biLPerg'), { tipo: 'barras', horizontal: true, empilhado: true, formato: 'int', tabela: true, titulo: 'Perguntas por módulo e avaliação', rotulos: p.por_modulo.map((x) => x.modulo_nome || x.module),
        series: [{ nome: '👍', valores: p.por_modulo.map((x) => x.bom) }, { nome: '👎', valores: p.por_modulo.map((x) => x.ruim) }, { nome: 'Sem avaliação', valores: p.por_modulo.map((x) => x.n - x.bom - x.ruim) }] }));
    } else vazio('biLPerg', 'Nenhuma pergunta ao Lion no período');
  }
  const orcTabs = el('orcTabs');
  if (orcTabs) orcTabs.addEventListener('click', (e) => { const b = e.target.closest('[data-orcpane="biLion"]'); if (b) renderBi(); });
})();
