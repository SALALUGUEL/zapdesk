// CRM — Relacionamento (migração 092), lado da equipe. Documentação: docs/CRM.md (seção "Relacionamento").
// • Na ficha do cliente: bloco "🤝 Relacionamento" com a classificação interna (conta aberta por critério), restrições
//   (propor; aprovar/recusar/encerrar com a permissão "crm.restricao.aprovar"), NPS, nível de fidelidade e mesclagens.
// • Aba "🤝 Relacionamento" no CRM: restrições pendentes e ativas, NPS do período, possíveis duplicados (unir),
//   histórico de mesclagens e configuração (classificação e fidelidade; só administrador).
// A classificação e a restrição são só AVISOS para a equipe: nada é bloqueado ou negado automaticamente.
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, fmtDT2, fmtDocJs, fmtPhoneJs, openCrmDetail.
(() => {
  const dDate = (s) => (s ? new Date(s * 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }) : '—');
  const BAND_COLOR = { A: '#1a7f37', B: '#2f6fb3', C: '#b7791f', D: '#c0392b' };
  const st = { meta: null };
  const getMeta = async (force = false) => { if (!st.meta || force) st.meta = await api('/api/crm/relacionamento/meta'); return st.meta; };

  if (!document.getElementById('crmRelCss')) {
    const s = document.createElement('style'); s.id = 'crmRelCss';
    s.textContent = `.rel-band{display:inline-block;min-width:28px;text-align:center;border-radius:6px;color:#fff;font-weight:700;padding:2px 8px;margin-right:6px}
      .rel-warn{border:2px solid #c0392b;border-radius:8px;padding:6px 10px;margin:6px 0;background:rgba(192,57,43,.08)}
      .rel-tbl td,.rel-tbl th{padding:3px 6px;font-size:13px}.rel-sec{margin:12px 0}`;
    document.head.appendChild(s);
  }

  // ===================================================================== FICHA DO CLIENTE
  async function relBox(d) {
    const root = $('#crmDetail');
    if (!root || $('#cdcRel', root) || d.anonymized_at) return;
    const box = document.createElement('div');
    box.className = 'com-card'; box.id = 'cdcRel';
    box.innerHTML = '<b>🤝 Relacionamento</b> <span class="muted">carregando…</span>';
    ($('#cdc360', root) || $('.com-d-head', root))?.after(box);
    await loadBox(d.id, box);
  }
  async function loadBox(id, box) {
    let r; let m;
    try { [r, m] = await Promise.all([api(`/api/crm/customers/${id}/relacionamento`), getMeta()]); } catch (err) { box.innerHTML = `<b>🤝 Relacionamento</b> <span class="error">${esc(err.message)}</span>`; return; }
    const s = r.score;
    const ativas = r.restrictions.filter((x) => x.status === 'ativa');
    const propostas = r.restrictions.filter((x) => x.status === 'proposta');
    box.innerHTML = `<div class="row wrap" style="justify-content:space-between"><b>🤝 Relacionamento</b><button type="button" class="btn small" data-rel="reload">↻</button></div>
      ${ativas.map((x) => `<div class="rel-warn">⚠️ <b>Restrição interna ativa — ${esc(x.category_label)}</b> desde ${dDate(x.decided_at)}<br><small>${esc(x.reason)}</small><br><small class="muted">Proposta por ${esc(x.proposed_by_name)}, aprovada por ${esc(x.decided_by_name)}. É um aviso: a decisão de atender é de quem está atendendo.</small>
        ${m.allowed.decidir ? ` <button type="button" class="btn small" data-rel-lift="${x.id}">Encerrar</button>` : ''}</div>`).join('')}
      ${propostas.map((x) => `<div class="com-hist"><small>📝 Restrição proposta (${esc(x.category_label)}) por ${esc(x.proposed_by_name)} em ${dDate(x.proposed_at)}: ${esc(x.reason)}</small>
        ${m.allowed.decidir ? ` <button type="button" class="btn small" data-rel-ok="${x.id}">✅ Aprovar</button> <button type="button" class="btn small" data-rel-no="${x.id}">✖ Recusar</button>` : ' <small class="muted">aguardando decisão</small>'}</div>`).join('')}
      <p><span class="rel-band" style="background:${BAND_COLOR[s.band.code] || '#777'}">${esc(s.band.code)}</span><b>${s.no_history ? 'Sem histórico' : `${s.score}/100 · ${esc(s.band.label)}`}</b>
        <small class="muted"> classificação interna, últimos ${s.window_months} meses${s.configured ? '' : ' (pontos da sugestão inicial)'}</small> <a href="#" data-rel="conta">ver a conta</a></p>
      <div class="hidden" data-rel-conta><table class="rel-tbl"><thead><tr><th>Critério</th><th>Ocorrências</th><th>Pontos cada</th><th>Total</th></tr></thead><tbody>
        <tr><td>Pontuação inicial</td><td></td><td></td><td>${s.base}</td></tr>
        ${s.items.map((x) => `<tr title="${esc(x.help)}"><td>${esc(x.label)}</td><td>${x.count}</td><td>${x.points_each > 0 ? '+' : ''}${x.points_each}</td><td>${x.points > 0 ? '+' : ''}${x.points}</td></tr>`).join('')}
      </tbody></table><small class="muted">${esc(s.note)}</small></div>
      <p>${r.loyalty ? `🏅 Fidelidade: <b>${esc(r.loyalty.level?.name || 'sem nível ainda')}</b> · ${r.loyalty.rentals} locação(ões) concluída(s)${r.loyalty.level?.benefit ? ` · ${esc(r.loyalty.level.benefit)}` : ''}${r.loyalty.next ? ` · faltam ${r.loyalty.next.missing} para ${esc(r.loyalty.next.name)}` : ''}` : '<small class="muted">🏅 Programa de fidelidade não configurado.</small>'}</p>
      <p>⭐ NPS: ${r.nps.total ? `${r.nps.list.map((n) => `<span title="${esc(n.comment || '')}">${n.score}${n.contract_number ? ` (${esc(n.contract_number)})` : ''}</span>`).join(', ')}` : '<span class="muted">nenhuma resposta</span>'}
        ${m.allowed.nps_registrar ? ' <button type="button" class="btn small" data-rel="nps">➕ Registrar resposta</button>' : ''}</p>
      ${m.allowed.propor ? '<button type="button" class="btn small" data-rel="propor">🚩 Propor restrição</button>' : ''}
      ${r.merges.length ? `<p><small class="muted">🔗 Cadastros unidos a este: ${r.merges.map((x) => `${esc(x.from_name || `#${x.from_id}`)} em ${dDate(x.at)} por ${esc(x.by || '—')}`).join('; ')}</small></p>` : ''}
      <div data-rel-form></div>`;
    const reload = () => loadBox(id, box);
    const call = async (url, body) => { try { await api(url, { method: 'POST', body }); toast('Feito'); st.meta = null; reload(); } catch (err) { dsToast(err.message, 'danger'); } };
    $('[data-rel=reload]', box).onclick = reload;
    $('[data-rel=conta]', box).onclick = (e) => { e.preventDefault(); $('[data-rel-conta]', box).classList.toggle('hidden'); };
    $$('[data-rel-ok]', box).forEach((b) => b.onclick = async () => (await dsConfirm({ titulo: 'Relacionamento', texto: 'Aprovar esta restrição? Ela passa a aparecer como aviso para a equipe.' })) && call(`/api/crm/relacionamento/restricoes/${b.dataset.relOk}/decidir`, { approve: true, note: (await cxPrompt({ titulo: 'Relacionamento', rotulo: 'Observação (opcional):' })) || '' }));
    $$('[data-rel-no]', box).forEach((b) => b.onclick = async () => { const n = (await cxPrompt({ titulo: 'Relacionamento', rotulo: 'Motivo da recusa:' })); if (n) call(`/api/crm/relacionamento/restricoes/${b.dataset.relNo}/decidir`, { approve: false, note: n }); });
    $$('[data-rel-lift]', box).forEach((b) => b.onclick = async () => { const n = (await cxPrompt({ titulo: 'Relacionamento', rotulo: 'Motivo do encerramento (ex.: dívida quitada em 10/12):' })); if (n) call(`/api/crm/relacionamento/restricoes/${b.dataset.relLift}/encerrar`, { reason: n }); });
    $('[data-rel=propor]', box)?.addEventListener('click', () => {
      $('[data-rel-form]', box).innerHTML = `<form class="bc-box" data-rel-pf><legend>🚩 Propor restrição interna</legend>
        <label>Categoria <select name="category">${Object.entries(m.restriction_categories).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
        <label>Motivo (fatos: datas, contrato, valores) <textarea name="reason" rows="3" required minlength="10" maxlength="1000"></textarea></label>
        <small class="muted">Outra pessoa com a permissão de aprovar decide. O cliente pode pedir para ver este registro (LGPD).</small>
        <div class="bc-actions"><button type="button" class="btn" data-rel-cancel>Cancelar</button> <button class="btn primary">Enviar para decisão</button></div></form>`;
      const f = $('[data-rel-pf]', box);
      $('[data-rel-cancel]', f).onclick = () => { f.remove(); };
      f.onsubmit = async (e) => { e.preventDefault(); try { await api(`/api/crm/customers/${id}/restricoes`, { method: 'POST', body: Object.fromEntries(new FormData(f)) }); toast('Restrição proposta'); st.meta = null; reload(); } catch (err) { dsToast(err.message, 'danger'); } };
    });
    $('[data-rel=nps]', box)?.addEventListener('click', () => {
      $('[data-rel-form]', box).innerHTML = `<form class="bc-box" data-rel-nf><legend>⭐ Resposta de NPS (ex.: por telefone)</legend>
        <label>De 0 a 10, quanto recomendaria a SAL? <input name="score" type="number" min="0" max="10" required></label>
        <label>Locação <select name="contract_id"><option value="">(sem contrato)</option>${r.contracts.map((k) => `<option value="${k.id}">${esc(k.number)}</option>`).join('')}</select></label>
        <label>Comentário <textarea name="comment" rows="2" maxlength="1000"></textarea></label>
        <div class="bc-actions"><button type="button" class="btn" data-rel-cancel>Cancelar</button> <button class="btn primary">Salvar</button></div></form>`;
      const f = $('[data-rel-nf]', box);
      $('[data-rel-cancel]', f).onclick = () => { f.remove(); };
      f.onsubmit = async (e) => { e.preventDefault(); try { await api(`/api/crm/customers/${id}/nps`, { method: 'POST', body: Object.fromEntries(new FormData(f)) }); toast('Resposta registrada'); reload(); } catch (err) { dsToast(err.message, 'danger'); } };
    });
  }
  // depois da visão 360º (public/crm360.js), sem mexer em app.js
  const orig360 = window.crm360Box;
  window.crm360Box = (d) => { orig360?.(d); relBox(d); };

  // ===================================================================== ABA DO CRM
  const tabs = $('#crmTabs');
  if (tabs && !$('[data-rpane="crmRel"]', tabs)) {
    tabs.insertAdjacentHTML('beforeend', '<button data-rpane="crmRel">🤝 Relacionamento</button>');
    const pane = document.createElement('div');
    pane.id = 'crmRel'; pane.className = 'crm-pane com-pane hidden';
    ($('#crmSeg') || $('#crmRem')).after(pane);
    tabs.addEventListener('click', (e) => { if (e.target.closest('[data-rpane="crmRel"]')) loadPane(); });
  }

  async function loadPane() {
    const pane = $('#crmRel');
    let m;
    try { m = await getMeta(true); } catch (err) { pane.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    pane.innerHTML = `<div class="rep-filters">
        <button type="button" class="btn small" data-relp="restricoes">🚩 Restrições${m.pending_restrictions ? ` <span class="com-pend">${m.pending_restrictions}</span>` : ''}</button>
        <button type="button" class="btn small" data-relp="nps">⭐ NPS</button>
        <button type="button" class="btn small" data-relp="duplicados">👥 Possíveis duplicados</button>
        <button type="button" class="btn small" data-relp="mesclagens">🔗 Mesclagens</button>
        ${m.allowed.configurar ? '<button type="button" class="btn small" data-relp="config">⚙️ Configurar</button>' : ''}
        <span class="muted small-note">Classificação e restrição são avisos internos: nada é negado automaticamente.</span></div><div id="relBody"></div>`;
    $$('[data-relp]', pane).forEach((b) => b.onclick = () => ({ restricoes, nps, duplicados, mesclagens, config })[b.dataset.relp](m));
    restricoes(m);
  }
  const body = () => $('#relBody');
  const openCli = () => $$('#relBody [data-cid]').forEach((el) => el.onclick = (e) => { e.preventDefault(); openCrmDetail(el.dataset.cid); });

  async function restricoes(m) {
    let r; try { r = await api('/api/crm/relacionamento/restricoes'); } catch (err) { body().innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body().innerHTML = `${window.avisoTetoHtml?.(r, 'restrições', 'As propostas vêm primeiro, depois as ativas. Para ver as de um cliente, abra a ficha dele.') || ''}<div class="table-wrap"><table class="table com-table"><thead><tr><th>Cliente</th><th>Categoria</th><th>Motivo</th><th>Situação</th><th>Quem</th><th></th></tr></thead><tbody>
      ${r.list.map((x) => `<tr><td><a href="#" data-cid="${x.customer_id}">${esc(x.customer_name)}</a></td><td>${esc(x.category_label)}</td><td><small>${esc(x.reason)}</small></td><td>${esc(x.status_label)}</td>
        <td><small>proposta: ${esc(x.proposed_by_name)} ${dDate(x.proposed_at)}${x.decided_by ? `<br>decisão: ${esc(x.decided_by_name)} ${dDate(x.decided_at)}` : ''}${x.lifted_by ? `<br>encerrada: ${esc(x.lifted_by_name)} — ${esc(x.lift_reason)}` : ''}</small></td>
        <td class="nowrap">${m.allowed.decidir && x.status === 'proposta' ? `<button class="btn small" data-ok="${x.id}">✅</button> <button class="btn small" data-no="${x.id}">✖</button>` : ''}${m.allowed.decidir && x.status === 'ativa' ? `<button class="btn small" data-lift="${x.id}">Encerrar</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="6" class="muted">Nenhuma restrição. Para propor, abra a ficha do cliente.</td></tr>'}</tbody></table></div>`;
    openCli();
    const call = async (url, b) => { try { await api(url, { method: 'POST', body: b }); toast('Feito'); loadPane(); } catch (err) { dsToast(err.message, 'danger'); } };
    $$('#relBody [data-ok]').forEach((b) => b.onclick = async () => (await dsConfirm({ titulo: 'Relacionamento', texto: 'Aprovar esta restrição?' })) && call(`/api/crm/relacionamento/restricoes/${b.dataset.ok}/decidir`, { approve: true }));
    $$('#relBody [data-no]').forEach((b) => b.onclick = async () => { const n = (await cxPrompt({ titulo: 'Relacionamento', rotulo: 'Motivo da recusa:' })); if (n) call(`/api/crm/relacionamento/restricoes/${b.dataset.no}/decidir`, { approve: false, note: n }); });
    $$('#relBody [data-lift]').forEach((b) => b.onclick = async () => { const n = (await cxPrompt({ titulo: 'Relacionamento', rotulo: 'Motivo do encerramento:' })); if (n) call(`/api/crm/relacionamento/restricoes/${b.dataset.lift}/encerrar`, { reason: n }); });
  }

  async function nps(m, de = '', ate = '') {
    let r; try { r = await api(`/api/crm/relacionamento/nps?de=${encodeURIComponent(de)}&ate=${encodeURIComponent(ate)}`); } catch (err) { body().innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body().innerHTML = `<form class="rep-filters" id="relNpsF"><label>De <input type="date" name="de" value="${r.from}"></label><label>Até <input type="date" name="ate" value="${r.to}"></label><button class="btn small">Ver</button></form>
      <p><b>NPS ${r.nps ?? '—'}</b> · ${r.total} resposta(s) · ${r.promotores} promotores (9–10) · ${r.neutros} neutros (7–8) · ${r.detratores} detratores (0–6)
        <small class="muted">NPS = % promotores − % detratores</small></p>
      <div class="table-wrap"><table class="table com-table"><thead><tr><th>Quando</th><th>Cliente</th><th>Contrato</th><th>Nota</th><th>Comentário</th><th>Canal</th></tr></thead><tbody>
      ${r.list.map((x) => `<tr><td>${fmtDT2(x.answered_at)}</td><td>${x.customer_id ? `<a href="#" data-cid="${x.customer_id}">${esc(x.customer_name || '')}</a>` : '—'}</td><td>${esc(x.contract_number || '—')}</td><td><b>${x.score}</b></td><td><small>${esc(x.comment || '')}</small></td><td><small>${esc(x.channel_label)}</small></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma resposta no período.</td></tr>'}</tbody></table></div>`;
    openCli();
    $('#relNpsF').onsubmit = (e) => { e.preventDefault(); nps(m, e.target.elements.de.value, e.target.elements.ate.value); };
  }

  async function duplicados(m) {
    let r; try { r = await api('/api/crm/relacionamento/duplicados'); } catch (err) { body().innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body().innerHTML = `<p class="muted small-note">Confira antes de unir: o cadastro escolhido como principal recebe contatos, reservas, contratos, faturas, multas e solicitações do outro, que deixa de existir (a cópia fica no histórico de mesclagens).</p>
      ${r.groups.map((g, i) => `<div class="com-card rel-sec"><b>${esc(g.kind)}</b><ul class="com-hist">${g.list.map((c) => `<li><label><input type="radio" name="relDup${i}" value="${c.id}"> principal</label>
        <a href="#" data-cid="${c.id}">#${c.id} ${esc(c.name)}</a> ${esc(fmtDocJs(c.doc))} ${esc(fmtPhoneJs(c.phone))} ${esc(c.email || '')} <small class="muted">criado ${dDate(c.created_at)}</small></li>`).join('')}</ul>
        ${m.allowed.propor ? `<button type="button" class="btn small" data-merge-g="${i}">🔗 Unir os outros ao principal</button>` : ''}</div>`).join('') || '<p class="muted">Nenhum possível duplicado encontrado.</p>'}`;
    openCli();
    $$('#relBody [data-merge-g]').forEach((b) => b.onclick = async () => {
      const g = r.groups[Number(b.dataset.mergeG)];
      const into = $(`#relBody input[name=relDup${b.dataset.mergeG}]:checked`)?.value;
      if (!into) return dsToast('Marque qual cadastro fica como principal', 'warn');
      const others = g.list.filter((c) => String(c.id) !== into);
      if (!(await dsConfirm({ titulo: 'Relacionamento', texto: `Unir ${others.length} cadastro(s) ao #${into}? Não tem como desfazer automaticamente (a cópia fica no histórico).` }))) return;
      try { for (const o of others) await api(`/api/crm/customers/${into}/merge`, { method: 'POST', body: { from_id: o.id } }); toast('Cadastros unidos'); duplicados(m); } catch (err) { dsToast(err.message, 'danger'); duplicados(m); }
    });
  }

  async function mesclagens() {
    let r; try { r = await api('/api/crm/relacionamento/mesclagens'); } catch (err) { body().innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
    body().innerHTML = `${window.avisoTetoHtml?.(r, 'mesclagens', 'Aparecem as mais recentes. Para ver as de um cliente, abra a ficha dele.') || ''}<div class="table-wrap"><table class="table com-table"><thead><tr><th>Quando</th><th>Principal</th><th>Cadastro unido</th><th>Transferido</th><th>Quem</th></tr></thead><tbody>
      ${r.list.map((x) => `<tr><td>${fmtDT2(x.at)}</td><td>${x.into_name ? `<a href="#" data-cid="${x.into_id}">${esc(x.into_name)}</a>` : `#${x.into_id}`}</td><td>#${x.from_id} ${esc(x.from_name || '')} ${esc(fmtDocJs(x.from_doc))}</td>
        <td><small>${Object.entries(x.moved).map(([k, n]) => `${esc(k.split('.')[0])}: ${n}`).join(' · ') || '—'}</small></td><td>${esc(x.by || '—')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhuma mesclagem registrada.</td></tr>'}</tbody></table></div>`;
    openCli();
  }

  function config(m) {
    const s = m.score; const l = m.loyalty;
    const lv = [...l.levels, { name: '', min_rentals: '', benefit: '' }, { name: '', min_rentals: '', benefit: '' }];
    body().innerHTML = `<form class="bc-box" id="relScoreF"><legend>⚙️ Classificação interna ${s.configured ? '' : '<small class="muted">(usando a sugestão inicial — ajuste e salve)</small>'}</legend>
        <div class="com-grid3"><label>Pontuação inicial <input name="base" type="number" min="0" max="100" value="${s.base}"></label>
        <label>Janela (meses) <input name="janela_meses" type="number" min="1" max="120" value="${s.janela_meses}"></label>
        <label>Limite de pontos a favor <input name="limite_bonus" type="number" min="0" max="100" value="${s.limite_bonus}"></label>
        ${Object.entries(m.criteria).map(([k, c]) => `<label title="${esc(c.help)}">${c.sign > 0 ? '➕' : '➖'} ${esc(c.label)} <input name="p_${k}" type="number" min="0" max="100" value="${s.pontos[k]}"></label>`).join('')}</div>
        <b>Faixas</b> <small class="muted">(do maior mínimo para o menor; a última começa em 0)</small>
        <div class="com-grid3">${[0, 1, 2, 3, 4, 5].map((i) => { const f = s.faixas[i] || {}; return `<span><input name="f_code_${i}" placeholder="Cód." maxlength="3" size="3" value="${esc(f.code || '')}"> <input name="f_label_${i}" placeholder="Rótulo" maxlength="40" value="${esc(f.label || '')}"> mín. <input name="f_min_${i}" type="number" min="0" max="100" style="width:70px" value="${f.min ?? ''}"></span>`; }).join('')}</div>
        <div class="bc-actions"><button class="btn primary">💾 Salvar classificação</button></div></form>
      <form class="bc-box" id="relLoyF"><legend>🏅 Programa de fidelidade</legend>
        <p class="muted small-note">Níveis por número de locações concluídas (contratos aceitos/assinados). Benefício em texto, definido pela SAL — nenhum desconto é aplicado automaticamente. Sem níveis, o programa fica desligado.</p>
        <label class="bc-radio"><input type="checkbox" name="enabled" ${l.enabled ? 'checked' : ''}> Programa ligado</label>
        ${lv.map((x, i) => `<div class="row wrap"><input name="l_name_${i}" placeholder="Nome do nível" maxlength="40" value="${esc(x.name)}"> <input name="l_min_${i}" type="number" min="1" max="1000" placeholder="Locações" style="width:100px" value="${esc(x.min_rentals)}"> <input name="l_ben_${i}" placeholder="Benefício (texto)" maxlength="300" style="flex:1" value="${esc(x.benefit || '')}"></div>`).join('')}
        <div class="bc-actions"><button class="btn primary">💾 Salvar fidelidade</button></div></form>`;
    $('#relScoreF').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target.elements;
      const b = { base: f.base.value, janela_meses: f.janela_meses.value, limite_bonus: f.limite_bonus.value, pontos: {}, faixas: [] };
      for (const k of Object.keys(m.criteria)) b.pontos[k] = f[`p_${k}`].value;
      for (let i = 0; i < 6; i++) if (f[`f_min_${i}`].value !== '') b.faixas.push({ min: f[`f_min_${i}`].value, code: f[`f_code_${i}`].value, label: f[`f_label_${i}`].value });
      try { await api('/api/crm/relacionamento/classificacao', { method: 'PUT', body: b }); toast('Classificação salva'); st.meta = null; config(await getMeta(true)); } catch (err) { dsToast(err.message, 'danger'); }
    };
    $('#relLoyF').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target.elements;
      const levels = lv.map((_, i) => ({ name: f[`l_name_${i}`].value, min_rentals: f[`l_min_${i}`].value, benefit: f[`l_ben_${i}`].value })).filter((x) => x.name.trim() || x.min_rentals);
      try { await api('/api/crm/relacionamento/fidelidade', { method: 'PUT', body: { enabled: f.enabled.checked, levels } }); toast('Fidelidade salva'); config(await getMeta(true)); } catch (err) { dsToast(err.message, 'danger'); }
    };
  }
})();
