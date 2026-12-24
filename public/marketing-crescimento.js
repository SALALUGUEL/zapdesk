// 📣 Marketing › abas da migração 098: ✅ Consentimento (LGPD, com evidência e histórico), 📤 Envios (campanha +
// segmento do CRM → Disparo só para quem autorizou, com as travas do motor de Disparos), 🤝 Indicações (programa,
// código do cliente, aprovação do benefício pelas alçadas), ⭐ NPS automático (convite por WhatsApp depois da
// devolução) e 🗓️ Calendário editorial. Usa os utilitários globais de app.js: $, $$, api, esc, toast.
// Documentação: docs/MARKETING.md
(() => {
  const st = { sum: null, month: '', consQ: '', consSt: '' };
  const el = (id) => document.getElementById(id);
  const fail = (err) => dsToast(err.message, 'danger');
  const form = (f) => Object.fromEntries(new FormData(f).entries());
  const qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))).toString();
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const brl = (c) => (c == null ? '—' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const opt = (obj, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(obj).map(([k, v]) => `<option value="${esc(k)}"${String(k) === String(cur ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const optList = (list, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + list.map((x) => `<option value="${x.id}"${String(x.id) === String(cur ?? '') ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  const COLORS = { ok: ['#2e7d32', '#e8f5e9'], warn: ['#b8860b', '#fff8e1'], bad: ['#b42318', '#fdecea'], info: ['#3b5bdb', '#edf2ff'], off: ['#6b7280', '#f3f4f6'] };
  const tag = (kind, label) => { const [c, bg] = COLORS[kind] || COLORS.off; return `<span class="fr-al" style="background:${bg};color:${c};font-weight:600">${esc(label)}</span>`; };
  const card = (inner) => `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;margin:10px 0">${inner}</div>`;
  const grid = 'class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px"';
  const stat = (n, label) => `<div style="padding:8px 12px;border:1px solid var(--line,#ddd);border-radius:8px;min-width:120px"><b style="font-size:1.3em">${esc(String(n ?? '—'))}</b><br><small class="muted">${esc(label)}</small></div>`;
  async function sum() { st.sum = await api('/api/marketing/crescimento'); return st.sum; }
  const RENDER = { mktCons: renderCons, mktEnv: renderEnv, mktInd: renderInd, mktNps: renderNps, mktCal: renderCal };
  $$('#mktTabs button').forEach((b) => { if (RENDER[b.dataset.mktpane]) b.addEventListener('click', () => RENDER[b.dataset.mktpane]()); });

  // ======================================================== CONSENTIMENTO
  async function renderCons() {
    const box = el('mktCons');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { await sum(); r = await api(`/api/marketing/consentimentos?${qs({ q: st.consQ, status: st.consSt })}`); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const K = { autorizado: ['ok', 'autorizou'], saiu: ['warn', 'autorizou, mas respondeu SAIR'], revogado: ['bad', 'retirou'], sem_autorizacao: ['off', 'sem autorização'] };
    const rows = r.list.map((c) => `<tr><td>${esc(c.name)}</td><td>${tag(...K[c.status])}</td><td><small>${dt(c.consent_at)}</small></td><td><small>${esc(c.last_source || '—')}</small></td>
      <td><button type="button" class="btn small" data-mc="hist" data-id="${c.id}">Histórico</button>
      ${st.sum.can_attend ? `<button type="button" class="btn small" data-mc="${c.status === 'autorizado' || c.status === 'saiu' ? 'revogar' : 'conceder'}" data-id="${c.id}" data-name="${esc(c.name)}">${c.status === 'autorizado' || c.status === 'saiu' ? 'Retirar' : 'Registrar autorização'}</button>` : ''}</td></tr>`).join('');
    box.innerHTML = `<p class="muted small-note">Só recebe envio de marketing quem <b>autorizou</b> (LGPD, art. 7º, I e art. 8º) e não respondeu SAIR. A autorização só é registrada com a <b>evidência</b> (como e quando o cliente autorizou). Responder SAIR retira a autorização sozinho. Autorizar de novo não tira ninguém da lista de SAIR (isso é só pelo administrador, em 📣 Disparos).</p>
      <div class="row wrap" style="gap:8px;margin:6px 0">${stat(r.count.autorizados, 'autorizaram')}${stat(r.count.sem_autorizacao, 'sem autorização')}${stat(r.count.revogados, 'retiraram')}${stat(r.count.sairam, 'responderam SAIR')}</div>
      <div class="row wrap" style="gap:6px;margin:6px 0"><input id="mcQ" placeholder="Buscar nome ou telefone" value="${esc(st.consQ)}" />
        <select id="mcSt">${opt({ autorizado: 'Autorizaram', saiu: 'Autorizaram e saíram', revogado: 'Retiraram', sem_autorizacao: 'Sem autorização' }, st.consSt, 'Todos')}</select></div>
      <div id="mcForm"></div>
      <div class="table-wrap"><table class="table com-table"><tr><th>Cliente</th><th>Situação</th><th>Desde</th><th>Última origem</th><th></th></tr>${rows || '<tr><td colspan="5" class="muted">Ninguém com este filtro.</td></tr>'}</table></div>`;
    el('mcQ').onchange = () => { st.consQ = el('mcQ').value; renderCons(); };
    el('mcSt').onchange = () => { st.consSt = el('mcSt').value; renderCons(); };
  }

  // ======================================================== ENVIOS
  async function renderEnv() {
    const box = el('mktEnv');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r; let meta; let segs = { list: [] };
    try {
      await sum();
      [r, meta] = await Promise.all([api('/api/marketing/envios'), api('/api/marketing/meta')]);
      if (st.sum.is_admin) segs = await api('/api/crm/segmentos').catch(() => ({ list: [] }));
    } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const B = { agendado: 'info', enviando: 'warn', pausado: 'warn', concluido: 'ok', cancelado: 'off' };
    const rows = r.list.map((s) => `<tr><td><b>${esc(s.campaign_name || '')}</b><br><small class="muted">segmento ${esc(s.segment_name || '')}</small></td>
      <td>${s.broadcast ? tag(B[s.broadcast.status] || 'off', s.broadcast.status) : '—'}<br><small>${dt(s.broadcast?.send_at)}</small>${s.broadcast?.pause_reason ? `<br><small class="muted">${esc(s.broadcast.pause_reason)}</small>` : ''}</td>
      <td>${s.recipients.enviada} / ${s.recipients.entregue} / ${s.recipients.lida}</td><td>${s.responderam}</td><td>${s.sairam}</td><td>${s.pedidos} / ${s.contratos}</td><td>${brl(s.faturado_cents)}</td></tr>`).join('');
    const camps = (meta.campaigns || []).filter((c) => c.active);
    box.innerHTML = `<p class="muted small-note">O envio da campanha usa o motor de <b>📣 Disparos</b> (pausar e cancelar é por lá) e vai <b>só para quem autorizou marketing</b>, tem conversa no WhatsApp e não respondeu SAIR. As travas nunca passam dos padrões seguros: intervalo de ${r.safe.min_delay}–${r.safe.max_delay} s, lotes de até ${r.safe.batch_size} com pausa de ${r.safe.batch_pause} min, até ${r.safe.daily_limit} por dia, das ${r.safe.hour_start}h às ${r.safe.hour_end}h, com o rodapé SAIR. Resultado na janela de dias do envio: pedidos e contratos criados pelas conversas que receberam.</p>
      ${st.sum.is_admin ? card(`<form id="meF" ${grid}><b style="grid-column:1/-1">Novo envio de campanha</b>
        <label>Campanha*<select name="campaign_id" required>${optList(camps, '', '— escolha —')}</select></label>
        <label>Segmento do CRM*<select name="segment_id" required>${optList(segs.list.filter((x) => x.active), '', '— escolha —')}</select></label>
        <label>Nome<input name="name" placeholder="vazio = Campanha + nome" /></label>
        <label>Quando*<input name="send_at" type="datetime-local" required /></label>
        <label>Limite por dia<input name="daily_limit" type="number" min="1" max="${r.safe.daily_limit}" value="${r.safe.daily_limit}" /></label>
        <label>Janela do resultado (dias)<input name="window_days" type="number" min="1" max="120" value="30" /></label>
        <label style="grid-column:1/-1">Mensagem* <small class="muted">(Primeiro nome — {primeiro_nome} · Nome completo — {nome})</small><textarea name="bodies" rows="4" required></textarea></label>
        <div style="grid-column:1/-1" class="row wrap"><button type="button" class="btn" data-me="previa">Quantos recebem?</button> <button class="btn primary">Agendar envio</button> <span id="mePrev" class="muted"></span></div></form>`) : '<p class="muted">Só administradores agendam envios em massa.</p>'}
      ${camps.length ? '' : '<p class="muted">Cadastre uma campanha ativa na aba 📣 Campanhas.</p>'}
      ${window.avisoTetoHtml?.(r, 'envios de campanha', 'Aparecem os mais recentes.') || ''}<div class="table-wrap"><table class="table com-table"><tr><th>Campanha</th><th>Disparo</th><th>Enviadas / entregues / lidas</th><th>Responderam</th><th>SAIR</th><th>Pedidos / contratos</th><th>Faturado</th></tr>${rows || '<tr><td colspan="7" class="muted">Nenhum envio de campanha.</td></tr>'}</table></div>`;
  }

  // ======================================================== INDICAÇÕES
  async function renderInd() {
    const box = el('mktInd');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { await sum(); r = await api('/api/marketing/indicacoes'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const p = r.program;
    const S = { indicado: 'info', convertido: 'warn', beneficio_aprovado: 'warn', beneficio_concedido: 'ok', cancelado: 'off' };
    const rows = r.list.map((x) => `<tr><td>${esc(x.referrer_name || '')}<br><small class="muted">${esc(x.code || '')}</small></td><td>${esc(x.referred_label || '—')}<br><small class="muted">${x.method === 'automatico' ? 'pelo código na 1ª mensagem' : 'registrada pela equipe'}</small></td>
      <td>${tag(S[x.status], x.status_label)}${x.contract_number ? `<br><small>contrato ${esc(x.contract_number)}</small>` : ''}</td><td><small>${esc(x.benefit_label || '—')}</small></td>
      <td>${x.status === 'convertido' && st.sum.can_approve ? `<button type="button" class="btn small" data-mi="aprovar" data-id="${x.id}">Aprovar benefício</button>` : ''}
      ${x.status === 'beneficio_aprovado' && st.sum.can_manage ? `<button type="button" class="btn small" data-mi="conceder" data-id="${x.id}">Concedido</button>` : ''}
      ${!['beneficio_concedido', 'cancelado'].includes(x.status) && st.sum.can_manage ? `<button type="button" class="btn small" data-mi="cancelar" data-id="${x.id}">Cancelar</button>` : ''}</td></tr>`).join('');
    box.innerHTML = `<p class="muted small-note">A SAL define o benefício (nada vem pronto). Cada cliente indicador tem um código <code>IND-XXXXX</code>: quem chama no WhatsApp (ou no chat do site) com o código vira indicação automática. Quando o indicado tem contrato emitido, a indicação fica "convertida"; o benefício é <b>aprovado</b> por quem tem "Marketing: aprovar desconto" (conforme as alçadas) e depois marcado como <b>concedido</b> pela equipe que o lançou. Nada vai para o financeiro sozinho.</p>
      ${card(`<b>Programa:</b> ${p.active ? tag('ok', 'ligado') : tag('off', 'desligado')} ${esc(p.benefit_label || 'benefício não definido')}${p.conditions ? `<br><small class="muted">${esc(p.conditions)}</small>` : ''}
        ${st.sum.can_manage ? `<form id="miProg" ${grid} style="margin-top:8px"><label>Benefício<select name="benefit_kind">${opt(p.kinds, p.benefit_kind, '— nenhum —')}</select></label>
          <label>Valor (% ou R$)<input name="benefit_value" value="${p.benefit_kind === 'pct' ? esc(String(p.benefit_pct ?? '')) : p.benefit_kind === 'valor' ? ((p.benefit_cents || 0) / 100).toFixed(2).replace('.', ',') : ''}" /></label>
          <label>Descrição (outro benefício)<input name="benefit_text" value="${esc(p.benefit_text || '')}" /></label>
          <label style="grid-column:1/-1">Regras (escritas pela SAL)<textarea name="conditions" rows="2">${esc(p.conditions || '')}</textarea></label>
          <label><input type="checkbox" name="active" value="1"${p.active ? ' checked' : ''}/> Programa ligado</label><div><button class="btn">Salvar programa</button></div></form>` : ''}`)}
      ${st.sum.can_attend ? card(`<form id="miCode" class="row wrap" style="gap:6px"><b>Código do cliente:</b> <input name="q" placeholder="nome do cliente" required /> <button class="btn">Buscar</button></form><div id="miCodeOut"></div>`) + card(`<form id="miNew" ${grid}><b style="grid-column:1/-1">Registrar indicação</b>
        <label>Código do indicador*<input name="code" placeholder="IND-XXXXX" required /></label><label>Nome do indicado*<input name="referred_name" required /></label>
        <label>WhatsApp do indicado*<input name="referred_phone" required placeholder="(65) 99999-9999" /></label><label>Observação<input name="note" /></label><div><button class="btn primary">Registrar</button></div></form>`) : ''}
      ${window.avisoTetoHtml?.(r, 'indicações', 'Aparecem as mais recentes.') || ''}<div class="table-wrap"><table class="table com-table"><tr><th>Indicador</th><th>Indicado</th><th>Situação</th><th>Benefício</th><th></th></tr>${rows || '<tr><td colspan="5" class="muted">Nenhuma indicação.</td></tr>'}</table></div>
      ${r.ranking.length ? `<p><b>Quem mais indica:</b> ${r.ranking.map((x) => `${esc(x.name || '')} (${x.convertidas}/${x.indicacoes})`).join(' · ')}</p>` : ''}`;
  }

  // ======================================================== NPS AUTOMÁTICO
  async function renderNps() {
    const box = el('mktNps');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { await sum(); r = await api('/api/marketing/nps-automatico'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const s = r.settings;
    const S = { enviado: 'ok', enviando: 'info', pulado: 'off', falhou: 'bad' };
    const rows = r.list.map((x) => `<tr><td>${esc(x.contract_number || `#${x.contract_id}`)}</td><td>${esc(x.customer_name || '—')}</td><td>${tag(S[x.status] || 'off', x.status)}${x.reason ? `<br><small class="muted">${esc(x.reason)}</small>` : ''}</td><td><small>${dt(x.sent_at || x.created_at)}</small></td><td>${x.nota ?? '—'}${x.respondido_no_whatsapp ? ' <small class="muted" title="Respondida na conversa do WhatsApp">💬</small>' : ''}</td></tr>`).join('');
    box.innerHTML = `<p class="muted small-note">Depois da devolução (fim da locação de contrato aceito/assinado), o cliente recebe pelo WhatsApp o link da <b>Minha conta</b>, onde dá a nota de 0 a 10 (o resultado entra no NPS do CRM). O cliente também pode responder a mensagem só com o número: a nota é gravada quando não há dúvida (um único convite pendente, o número veio logo depois do convite e sem o robô/menu no meio); a conversa segue normalmente. Um convite por contrato, só para locações que terminaram depois de ligar, só no horário escolhido, com limite por dia e intervalo entre mensagens, nunca enquanto um Disparo está enviando. Quem respondeu SAIR ou retirou a autorização é pulado; o convite leva o rodapé SAIR.</p>
      <div class="row wrap" style="gap:8px;margin:6px 0">${stat(r.count.enviados, 'convites enviados')}${stat(r.count.respondidos, 'responderam')}${stat(r.count.taxa_resposta_pct == null ? '—' : `${r.count.taxa_resposta_pct}%`, 'taxa de resposta')}${stat(r.count.aguardando, 'aguardando a vez')}${stat(r.count.pulados, 'pulados')}</div>
      ${s.so_empresa_do_site ? '<p class="muted">Disponível só na empresa principal (a do site e do WhatsApp).</p>' : ''}
      ${st.sum.can_manage && !s.so_empresa_do_site ? card(`<form id="mnF" ${grid}><label><input type="checkbox" name="enabled" value="1"${s.enabled ? ' checked' : ''}/> <b>Convite automático ligado</b></label>
        <label>Esperar depois da devolução (horas)<input name="delay_hours" type="number" min="1" max="168" value="${s.delay_hours}" /></label>
        <label>Não convidar depois de (dias)<input name="max_age_days" type="number" min="1" max="30" value="${s.max_age_days}" /></label>
        <label>Das (hora)<input name="hour_start" type="number" min="8" max="19" value="${s.hour_start}" /></label><label>Até (hora)<input name="hour_end" type="number" min="9" max="20" value="${s.hour_end}" /></label>
        <label>Limite por dia<input name="daily_limit" type="number" min="1" max="50" value="${s.daily_limit}" /></label>
        <label style="grid-column:1/-1"><input type="checkbox" name="capture_reply" value="1"${s.capture_reply ? ' checked' : ''}/> Gravar a nota respondida na conversa do WhatsApp <small class="muted">(até ${s.janela_resposta_h || 72} h depois do convite)</small></label>
        <label style="grid-column:1/-1">Mensagem <small class="muted">(Primeiro nome — {primeiro_nome} · Endereço onde o cliente dá a nota — {link}, obrigatório · Número do contrato — {contrato})</small><textarea name="message" rows="3">${esc(s.message)}</textarea></label>
        <div><button class="btn primary">Salvar</button></div></form>`) : ''}
      ${window.avisoTetoHtml?.(r, 'convites de pesquisa', 'Aparecem os mais recentes. Os números acima contam só os que aparecem.') || ''}<div class="table-wrap"><table class="table com-table"><tr><th>Contrato</th><th>Cliente</th><th>Convite</th><th>Quando</th><th>Nota</th></tr>${rows || '<tr><td colspan="5" class="muted">Nenhum convite ainda.</td></tr>'}</table></div>`;
  }

  // ======================================================== CALENDÁRIO
  async function renderCal() {
    const box = el('mktCal');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r; let meta;
    try { await sum(); [r, meta] = await Promise.all([api(`/api/marketing/calendario?${qs({ month: st.month })}`), api('/api/marketing/meta')]); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    st.month = r.month; st.cal = r; st.camps = meta.campaigns || [];
    const S = { ideia: 'off', producao: 'info', agendado: 'warn', publicado: 'ok', cancelado: 'off' };
    const rows = r.list.map((x) => `<tr><td>${brDate(x.date)}</td><td><small>${esc(x.channel_label)}</small></td><td><b>${esc(x.title)}</b>${x.campaign_name ? `<br><small class="muted">${esc(x.campaign_name)}</small>` : ''}${x.link ? `<br><a href="${esc(x.link)}" target="_blank" rel="noopener">ver publicação</a>` : ''}</td>
      <td>${tag(S[x.status], x.status_label)}</td><td><small>${esc(x.owner_name || '—')}</small></td><td>${st.sum.can_manage ? `<button type="button" class="btn small" data-mk2="editar-cal" data-id="${x.id}">Editar</button>` : ''}</td></tr>`).join('');
    box.innerHTML = `<div class="row wrap" style="gap:6px;margin:6px 0"><label>Mês <input type="month" id="mkMonth" value="${esc(r.month)}" /></label>
      ${st.sum.can_manage ? '<button type="button" class="btn primary" data-mk2="nova-cal">➕ Nova publicação</button>' : ''} ${r.atrasados ? tag('warn', `${r.atrasados} com a data passada e não publicada(s)`) : ''}</div>
      <div id="mkCalForm"></div>
      <div class="table-wrap"><table class="table com-table"><tr><th>Data</th><th>Canal</th><th>Publicação</th><th>Situação</th><th>Responsável</th><th></th></tr>${rows || '<tr><td colspan="6" class="muted">Nada planejado neste mês.</td></tr>'}</table></div>`;
    el('mkMonth').onchange = () => { st.month = el('mkMonth').value; renderCal(); };
  }
  function calForm(x = null) {
    const r = st.cal;
    el('mkCalForm').innerHTML = card(`<form id="mkCalF" data-id="${x?.id || ''}" ${grid}><b style="grid-column:1/-1">${x ? 'Editar publicação' : 'Nova publicação'}</b>
      <label>Data*<input name="date" type="date" required value="${esc(x?.date || '')}" /></label><label>Canal*<select name="channel" required>${opt(r.channels, x?.channel, '— escolha —')}</select></label>
      <label>Título*<input name="title" required value="${esc(x?.title || '')}" /></label><label>Situação<select name="status">${opt(r.status, x?.status || 'ideia')}</select></label>
      <label>Campanha<select name="campaign_id">${optList(st.camps, x?.campaign_id, '— nenhuma —')}</select></label><label>Responsável<select name="owner_id">${optList(r.users, x?.owner_id, '— ninguém —')}</select></label>
      <label style="grid-column:1/-1">Link publicado<input name="link" value="${esc(x?.link || '')}" placeholder="https://…" /></label>
      <label style="grid-column:1/-1">Briefing<textarea name="briefing" rows="3">${esc(x?.briefing || '')}</textarea></label>
      <div><button class="btn primary">Salvar</button> <button type="button" class="btn" data-mk2="fechar-cal">Cancelar</button></div></form>`);
  }

  // ======================================================== AÇÕES
  $('#mktDlg').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-mc],[data-me],[data-mi],[data-mk2]');
    if (!b) return;
    try {
      if (b.dataset.mc === 'hist') {
        const h = await api(`/api/marketing/consentimentos/${b.dataset.id}`);
        el('mcForm').innerHTML = card(h.list.length ? `<b>Histórico</b><ul style="margin:6px 0 0 18px">${h.list.map((x) => `<li>${dt(x.at)} — ${x.action === 'concedido' ? tag('ok', 'autorizou') : tag('bad', 'retirou')} ${esc(x.source_label)}${x.evidence ? `: <i>${esc(x.evidence)}</i>` : ''}${x.user_name ? ` (${esc(x.user_name)})` : ''}</li>`).join('')}</ul>` : '<p class="muted">Sem registros de consentimento neste módulo (a autorização pode ter sido marcada direto no CRM).</p>');
      } else if (b.dataset.mc === 'conceder') {
        el('mcForm').innerHTML = card(`<form id="mcF" data-id="${b.dataset.id}"><b>Registrar autorização de ${esc(b.dataset.name)}</b><br>
          <label>Como e quando o cliente autorizou?*<textarea name="evidence" rows="2" required placeholder="Ex.: pediu pelo WhatsApp em 10/12/2026 para receber promoções"></textarea></label>
          <button class="btn primary">Registrar</button></form>`);
      } else if (b.dataset.mc === 'revogar') {
        if (!(await dsConfirm({ titulo: 'Marketing', texto: `Retirar a autorização de marketing de ${b.dataset.name}?` }))) return;
        await api('/api/marketing/consentimentos', { method: 'POST', body: { customer_id: b.dataset.id, granted: false, evidence: (await cxPrompt({ titulo: 'Marketing', rotulo: 'Motivo/como pediu (opcional):' })) || '' } });
        toast('Autorização retirada'); renderCons();
      } else if (b.dataset.me === 'previa') {
        const f = el('meF');
        const r = await api('/api/marketing/envios/previa', { method: 'POST', body: { segment_id: f.segment_id.value } });
        el('mePrev').textContent = `${r.recebem} recebem · ${r.no_segmento} no segmento · ${r.sem_autorizacao} sem autorização · ${r.sairam} responderam SAIR`;
      } else if (b.dataset.mi === 'aprovar') {
        const r = await api(`/api/marketing/indicacoes/${b.dataset.id}/aprovar`, { method: 'POST', body: { note: (await cxPrompt({ titulo: 'Marketing', rotulo: 'Comentário (opcional):' })) || '' } });
        toast(r.alcada?.mensagem || 'Benefício aprovado'); renderInd();
      } else if (b.dataset.mi === 'conceder' || b.dataset.mi === 'cancelar') {
        const note = (await cxPrompt({ titulo: 'Marketing', texto: b.dataset.mi === 'conceder' ? 'Onde o benefício foi lançado? (ex.: desconto na fatura 123)' : 'Motivo do cancelamento:', rotulo: 'Resposta' }));
        if (!note) return;
        await api(`/api/marketing/indicacoes/${b.dataset.id}/decidir`, { method: 'POST', body: { action: b.dataset.mi, note } });
        toast('Indicação atualizada'); renderInd();
      } else if (b.dataset.mi === 'codigo') {
        const r = await api('/api/marketing/indicacoes/codigo', { method: 'POST', body: { customer_id: b.dataset.id } });
        el('miCodeOut').innerHTML = `<p><b>${esc(r.code)}</b> ${r.programa_ativo ? '' : tag('warn', 'programa desligado')}<br><small class="muted">${esc(r.texto_sugerido)}</small></p>`;
      } else if (b.dataset.mk2 === 'nova-cal') calForm();
      else if (b.dataset.mk2 === 'editar-cal') calForm(st.cal.list.find((x) => String(x.id) === b.dataset.id));
      else if (b.dataset.mk2 === 'fechar-cal') el('mkCalForm').innerHTML = '';
    } catch (err) { fail(err); }
  });
  $('#mktDlg').addEventListener('submit', async (ev) => {
    const f = ev.target;
    if (!['mcF', 'meF', 'miProg', 'miCode', 'miNew', 'mnF', 'mkCalF'].includes(f.id)) return;
    ev.preventDefault();
    const v = form(f);
    try {
      if (f.id === 'mcF') { await api('/api/marketing/consentimentos', { method: 'POST', body: { customer_id: f.dataset.id, granted: true, evidence: v.evidence } }); toast('Autorização registrada'); return renderCons(); }
      if (f.id === 'meF') {
        if (!(await dsConfirm({ titulo: 'Marketing', texto: 'Agendar este envio? Ele entra na fila de 📣 Disparos e só vai para quem autorizou marketing.' }))) return null;
        await api('/api/marketing/envios', { method: 'POST', body: v }); toast('Envio agendado'); return renderEnv();
      }
      if (f.id === 'miProg') { await api('/api/marketing/indicacoes/programa', { method: 'PUT', body: { ...v, active: v.active ? 1 : 0 } }); toast('Programa salvo'); return renderInd(); }
      if (f.id === 'miCode') {
        const r = await api(`/api/crm/customers?${qs({ q: v.q })}`);
        el('miCodeOut').innerHTML = (r.list || []).slice(0, 10).map((c) => `<div>${esc(c.name)} <button type="button" class="link" data-mi="codigo" data-id="${c.id}">ver código</button></div>`).join('') || '<p class="muted">Nenhum cliente.</p>';
        return null;
      }
      if (f.id === 'miNew') { await api('/api/marketing/indicacoes', { method: 'POST', body: v }); toast('Indicação registrada'); return renderInd(); }
      if (f.id === 'mnF') { await api('/api/marketing/nps-automatico', { method: 'PUT', body: { ...v, enabled: v.enabled ? 1 : 0, capture_reply: v.capture_reply ? 1 : 0 } }); toast('Convite automático salvo'); return renderNps(); }
      if (f.id === 'mkCalF') {
        const id = f.dataset.id;
        await api(id ? `/api/marketing/calendario/${id}` : '/api/marketing/calendario', { method: id ? 'PUT' : 'POST', body: v });
        toast('Calendário salvo'); return renderCal();
      }
    } catch (err) { fail(err); }
    return null;
  });
})();
