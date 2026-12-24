// ⏱️ Atendimento avançado (migração 100) e 🔗 Webhooks de saída — abas novas em Ajustes.
//  - SLA de 1ª resposta e de resolução por fila, distribuição automática (desligada por padrão), motivos de
//    encerramento (obrigatório só se ligado), setor das respostas rápidas e relatório por atendente/canal/setor/motivo.
//  - Webhooks de saída: destinos, eventos, segredo (mostrado uma vez), teste, entregas e reenvio.
//  - No painel: motivo ao Finalizar (window.atdCloseBody), respostas rápidas do setor (window.atdQuick) e
//    variáveis {nome}, {primeiro_nome}, {atendente}, {setor}, {telefone}, {saudacao} (window.atdFill).
// Usa os utilitários globais de app.js: $, $$, api, esc, state. Documentação: docs/ATENDIMENTO.md e docs/WEBHOOKS.md
(() => {
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const min = (s) => (s == null ? '—' : s < 60 ? `${s}s` : `${Math.round(s / 60)} min`);
  const pct = (v) => (v == null ? '—' : `${String(v).replace('.', ',')}%`);
  const box = (id) => document.getElementById(id);
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });

  // ======================================================== painel: respostas rápidas e variáveis
  window.atdQuick = (list) => {
    const me = state.me;
    if (!me || me.role === 'admin' || (me.permissions || []).includes('atendimento.gerir')) return list;
    const mine = me.departments || [];
    const cur = state.current?.department_id;
    if (!mine.length) return list;
    return list.filter((q) => q.department_id == null || mine.includes(q.department_id) || q.department_id === cur);
  };
  window.atdFill = (text) => {
    const c = state.current || {};
    const nome = String(c.name || '').replace(/^👥\s*/, '').trim();
    const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Cuiaba', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    const saud = h < 12 ? 'bom dia' : h < 18 ? 'boa tarde' : 'boa noite';
    return String(text || '')
      .replaceAll('{nome}', nome).replaceAll('{primeiro_nome}', nome.split(/\s+/)[0] || '')
      .replaceAll('{atendente}', state.me?.name || '').replaceAll('{setor}', c.department_name || '')
      .replaceAll('{telefone}', c.phone ? `+${c.phone}` : '').replaceAll('{saudacao}', saud);
  };

  // ======================================================== painel: motivo ao finalizar
  let motivosCache = null; let motivosAt = 0;
  async function motivos() {
    if (motivosCache && Date.now() - motivosAt < 60000) return motivosCache;
    motivosCache = await api('/api/atendimento/motivos'); motivosAt = Date.now();
    return motivosCache;
  }
  window.atdCloseBody = async () => {
    const pergunta = 'Finalizar este atendimento? O cliente recebe a mensagem de encerramento, se estiver ligada.';
    let m;
    try { m = await motivos(); } catch { return (await dsConfirm({ titulo: 'Finalizar atendimento', texto: pergunta, confirmar: 'Finalizar' })) ? {} : null; }
    if (!m.list.length) return (await dsConfirm({ titulo: 'Finalizar atendimento', texto: pergunta, confirmar: 'Finalizar' })) ? {} : null;
    return new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'dlg';
      dlg.innerHTML = `<header class="dlg-head"><strong>Finalizar atendimento</strong></header>
        <form method="dialog" class="grid" style="padding:12px;min-width:300px">
          <label>Motivo do encerramento${m.obrigatorio ? ' (obrigatório)' : ''}
            <select name="reason_id" ${m.obrigatorio ? 'required' : ''}><option value="">${m.obrigatorio ? 'Escolha…' : '(sem motivo)'}</option>
              ${m.list.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></label>
          <label>Observação (opcional)<input name="reason_note" maxlength="300" /></label>
          <p class="muted small-note">O cliente recebe a mensagem de encerramento, se estiver ligada.</p>
          <div class="row"><button type="button" class="btn" data-x>Cancelar</button><button class="btn danger" value="ok">Finalizar</button></div>
        </form>`;
      document.body.appendChild(dlg);
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      dlg.querySelector('[data-x]').onclick = () => done(null);
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      dlg.querySelector('form').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        done({ reason_id: f.get('reason_id') || null, reason_note: f.get('reason_note') || '' });
      });
      dlg.showModal();
    });
  };

  // ======================================================== Ajustes › SLA, filas e motivos
  const atd = { from: daysAgo(30), to: today() };
  async function loadAtd() {
    const el = box('atdBox');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let meta; let filas; let mot; let rel;
    try {
      [meta, filas, mot, rel] = await Promise.all([api('/api/atendimento/meta'), api('/api/atendimento/filas'), api('/api/atendimento/motivos?todos=1'),
        api(`/api/atendimento/relatorio?from=${atd.from}&to=${atd.to}`)]);
    } catch (err) { el.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    motivosCache = null;
    const modoOpt = (cur) => Object.entries(meta.modos).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
    const filaRow = (f) => `<tr data-dep="${f.department_id}">
        <td><b>${esc(f.department)}</b>${f.department_active ? '' : ' <small class="muted">(inativo)</small>'}<br>
          <small class="muted">${f.membros.length ? f.membros.map((u) => `${u.online ? '🟢' : '⚪'} ${esc(u.name)}`).join(' · ') : 'Ninguém cadastrado no setor (Ajustes › Usuários)'}</small></td>
        <td><input type="number" min="0" max="10080" name="sla_first_min" value="${f.sla_first_min}" style="width:80px" title="0 = sem prazo"></td>
        <td><input type="number" min="0" max="43200" name="sla_resolve_min" value="${f.sla_resolve_min}" style="width:80px" title="0 = sem prazo"></td>
        <td><select name="dist_mode">${modoOpt(f.dist_mode)}</select></td>
        <td><input type="number" min="0" max="100" name="dist_max" value="${f.dist_max}" style="width:60px" title="0 = sem limite"></td>
        <td><button type="button" class="btn small" data-savefila>Salvar</button></td></tr>`;
    const tab = (rows, nameCol = 'Nome') => `<div class="table-wrap"><table class="table com-table"><tr><th>${nameCol}</th><th>Abertos</th><th>Finalizados</th><th>1ª resposta</th><th>Duração</th><th>Nota</th><th>SLA 1ª resp.</th><th>SLA resolução</th></tr>
      ${rows.map((x) => `<tr><td>${esc(x.nome)}</td><td>${x.abertos}</td><td>${x.finalizados}</td><td>${min(x.primeira_resposta_s)}</td><td>${min(x.duracao_s)}</td><td>${x.nota ?? '—'}${x.avaliacoes ? ` <small class="muted">(${x.avaliacoes})</small>` : ''}</td><td>${pct(x.sla1_pct)}</td><td>${pct(x.sla2_pct)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nenhum atendimento no período.</td></tr>'}</table></div>`;
    const quick = (state.quick || []);
    const depOpt = (cur) => `<option value="">Todos os setores</option>${filas.list.map((f) => `<option value="${f.department_id}"${f.department_id === cur ? ' selected' : ''}>${esc(f.department)}</option>`).join('')}`;
    el.classList.remove('muted');
    el.innerHTML = `
      <h3>Relatório de atendimento</h3>
      <div class="row wrap"><label>De <input type="date" id="atdFrom" value="${atd.from}"></label><label>Até <input type="date" id="atdTo" value="${atd.to}"></label>
        <button type="button" class="btn small" id="atdRel">Atualizar</button>
        <a class="btn small" href="/api/atendimento/relatorio.csv?from=${atd.from}&to=${atd.to}">⬇️ Exportar CSV (Excel)</a></div>
      <p class="muted small-note">Total: ${rel.totais.abertos} abertos · ${rel.totais.finalizados || 0} finalizados · 1ª resposta média ${min(rel.totais.primeira_resposta_s)} · duração média ${min(rel.totais.duracao_s)} · nota ${rel.totais.nota ?? '—'} · SLA 1ª resposta ${pct(rel.totais.sla1_pct)} · SLA resolução ${pct(rel.totais.sla2_pct)}. Grupos do WhatsApp ficam de fora. 1ª resposta conta a partir da entrada na fila do setor.</p>
      <details open><summary><b>Por canal</b></summary>${tab(rel.porCanal, 'Canal')}</details>
      <details><summary><b>Por atendente</b></summary>${tab(rel.porAtendente, 'Atendente')}</details>
      <details><summary><b>Por setor</b></summary>${tab(rel.porSetor, 'Setor')}</details>
      <details><summary><b>Por motivo de encerramento</b></summary><ul class="plain">${rel.porMotivo.map((m) => `<li>${esc(m.nome)}: <b>${m.finalizados}</b></li>`).join('') || '<li class="muted">Nenhum.</li>'}</ul></details>
      <details><summary><b>Prazos estourados (${rel.violacoes.length})</b></summary><div class="table-wrap"><table class="table com-table"><tr><th>Quando</th><th>Tipo</th><th>Setor</th><th>Cliente</th><th>Responsável</th></tr>
        ${rel.violacoes.map((v) => `<tr><td><small>${dt(v.at)}</small></td><td>${v.kind === 'primeira_resposta' ? '1ª resposta' : 'Resolução'} (${v.limit_min} min)</td><td>${esc(v.setor || '—')}</td><td>${esc(v.cliente || '—')}</td><td>${esc(v.atendente || 'ninguém')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum.</td></tr>'}</table></div></details>

      <h3>Prazos (SLA) e distribuição por fila</h3>
      <p class="muted small-note">Prazos em minutos corridos, contados da entrada na fila do setor (0 = sem prazo). Só alerta no horário de atendimento: push para quem tem "Atendimento: gerir" e WhatsApp do supervisor, se a Fiscalização estiver ligada. A distribuição automática começa <b>desligada</b>; ligada, entrega a conversa só a atendentes do setor com status 🟢 online e o ZapDesk aberto, respeitando o máximo de conversas (0 = sem limite).</p>
      <div class="table-wrap"><table class="table com-table" id="atdFilas"><tr><th>Setor e atendentes</th><th>1ª resposta (min)</th><th>Resolução (min)</th><th>Distribuição</th><th>Máx. por atendente</th><th></th></tr>${filas.list.map(filaRow).join('')}</table></div>

      <h3>Motivos de encerramento</h3>
      <label class="row"><input type="checkbox" id="atdObrig" ${mot.obrigatorio ? 'checked' : ''}> Exigir motivo ao finalizar</label>
      <ul class="plain" id="atdMotivos">${mot.list.map((r) => `<li data-mot="${r.id}"><span>${r.active ? '' : '<s>'}${esc(r.name)}${r.active ? '' : '</s> <small class="muted">(desativado)</small>'}</span>
        <button type="button" class="btn small" data-togmot="${r.active ? 0 : 1}">${r.active ? 'Desativar' : 'Reativar'}</button></li>`).join('') || '<li class="muted">Nenhum motivo cadastrado.</li>'}</ul>
      <div class="row"><input id="atdNovoMot" placeholder="Novo motivo (ex.: Reserva fechada)" maxlength="80"><button type="button" class="btn small" id="atdAddMot">Adicionar</button></div>

      <h3>Respostas rápidas por setor</h3>
      <p class="muted small-note">Cadastre as respostas em Ajustes › Respostas rápidas. Aqui você escolhe o setor (vazio = todos). Variáveis preenchidas ao usar: ${Object.entries(meta.variaveis).map(([k, v]) => `<code>${esc(k)}</code> ${esc(v)}`).join(' · ')}.</p>
      <ul class="plain">${quick.map((q) => `<li><span><b>${esc(q.shortcut)}</b></span> <select data-qdep="${q.id}">${depOpt(q.department_id)}</select></li>`).join('') || '<li class="muted">Nenhuma resposta cadastrada.</li>'}</ul>
      <div id="atdCanaisBox"><p class="muted">Carregando horários por canal…</p></div>`;
    loadCanais(filas.list); // 112

    box('atdRel').onclick = () => { atd.from = box('atdFrom').value || atd.from; atd.to = box('atdTo').value || atd.to; loadAtd(); };
    el.querySelectorAll('[data-savefila]').forEach((b) => b.onclick = async () => {
      const tr = b.closest('tr');
      const v = (n) => tr.querySelector(`[name=${n}]`).value;
      try {
        await api(`/api/atendimento/filas/${tr.dataset.dep}`, { method: 'PUT', body: { sla_first_min: Number(v('sla_first_min')), sla_resolve_min: Number(v('sla_resolve_min')), dist_mode: v('dist_mode'), dist_max: Number(v('dist_max')) } });
        b.textContent = '✔ Salvo'; setTimeout(() => { b.textContent = 'Salvar'; }, 1500);
      } catch (err) { dsToast(err.message, 'danger'); }
    });
    box('atdObrig').onchange = async (e) => {
      try { await api('/api/atendimento/motivo-obrigatorio', { method: 'PUT', body: { obrigatorio: e.target.checked } }); motivosCache = null; } catch (err) { e.target.checked = !e.target.checked; dsToast(err.message, 'danger'); }
    };
    box('atdAddMot').onclick = async () => {
      try { await api('/api/atendimento/motivos', { method: 'POST', body: { name: box('atdNovoMot').value } }); loadAtd(); } catch (err) { dsToast(err.message, 'danger'); }
    };
    el.querySelectorAll('[data-togmot]').forEach((b) => b.onclick = async () => {
      try { await api(`/api/atendimento/motivos/${b.closest('li').dataset.mot}`, { method: 'PUT', body: { active: b.dataset.togmot === '1' } }); loadAtd(); } catch (err) { dsToast(err.message, 'danger'); }
    });
    el.querySelectorAll('[data-qdep]').forEach((s) => s.onchange = async () => {
      try {
        await api(`/api/atendimento/respostas/${s.dataset.qdep}/setor`, { method: 'PUT', body: { department_id: s.value || null } });
        const q = state.quick.find((x) => String(x.id) === s.dataset.qdep);
        if (q) q.department_id = s.value ? Number(s.value) : null;
      } catch (err) { dsToast(err.message, 'danger'); }
    });
  }

  // ======================================================== 112: horário por canal e etiquetas por equipe
  async function loadCanais(setores) {
    const el = box('atdCanaisBox');
    if (!el) return;
    let h; let tg; let env;
    try { [h, tg, env] = await Promise.all([api('/api/atendimento/horarios'), api('/api/atendimento/etiquetas'), api('/api/atendimento/horarios/envios')]); } catch (err) { el.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const enviados = Object.fromEntries(env.list.map((x) => [x.canal, x.enviadas]));
    const ordem = [1, 2, 3, 4, 5, 6, 0];
    const geral = h.geral.enabled ? `${h.geral.days.map((d) => h.dias[d].slice(0, 3)).join(', ')} ${h.geral.start || ''}–${h.geral.end || ''}` : 'desligado';
    const canalForm = (c) => `<form class="card" data-canal="${c.canal}" style="padding:10px;margin:8px 0">
        <b>${esc(c.nome)}</b> ${c.enabled ? '🟢 regra ligada' : '⚪ desligada (vale o horário geral)'} <small class="muted">· ${enviados[c.canal] || 0} aviso(s) nos últimos 30 dias</small>
        <div class="table-wrap"><table class="table com-table"><tr><th>Dia</th><th>Abre</th><th>Fecha</th></tr>
          ${ordem.map((d) => { const v = c.days[d]; return `<tr><td><label><input type="checkbox" name="on${d}" ${v ? 'checked' : ''}> ${esc(h.dias[d])}</label></td>
            <td><input type="time" name="ini${d}" value="${v ? v[0] : '08:00'}"></td><td><input type="time" name="fim${d}" value="${v ? v[1] : '18:00'}"></td></tr>`; }).join('')}</table></div>
        <label>Mensagem fora do horário (escrita por você; <code>{horario}</code> vira os horários acima)
          <textarea name="message" rows="3" maxlength="1000" style="width:100%">${esc(c.message)}</textarea></label>
        <div class="row wrap"><button type="button" class="btn small" data-rascunho>Usar rascunho editável</button>
          <label>Não repetir para o mesmo cliente antes de <input type="number" name="repeat_min" min="30" max="4320" value="${c.repeat_min}" style="width:80px"> min</label></div>
        <label class="row"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}> Ligar o horário e a mensagem deste canal</label>
        <button class="btn small primary">Salvar</button></form>`;
    const depOpt = (cur) => `<option value="">Todas as equipes</option>${setores.map((f) => `<option value="${f.department_id}"${f.department_id === cur ? ' selected' : ''}>${esc(f.department)}</option>`).join('')}`;
    el.innerHTML = `
      <h3>Horário e mensagem fora do horário por canal</h3>
      <p class="muted small-note">Canal sem regra ligada segue o horário geral do robô (Ajustes › Robô: ${esc(geral)}). Com a regra ligada, o canal usa o próprio horário e manda a SUA mensagem fora dele, sem repetir para o mesmo cliente antes do intervalo. O sistema não tem texto padrão: o rascunho vem marcado "[RASCUNHO…]" e só pode ser ligado depois de revisado. Grupos nunca recebem mensagem automática.</p>
      ${h.list.map(canalForm).join('')}
      <h3>Etiquetas por equipe</h3>
      <p class="muted small-note">Etiqueta com equipe aparece só para quem é do setor (gestores e administradores veem todas). Ao marcar etiquetas numa conversa, as de outras equipes continuam nela. Filtro por etiqueta: na lista de conversas.</p>
      <ul class="plain">${tg.list.map((t) => `<li><span class="tag-toggle on" style="--c:${esc(t.color)}">${esc(t.name)}</span> <small class="muted">${t.conversas} conversa(s)</small> <select data-tagdep="${t.id}">${depOpt(t.department_id)}</select></li>`).join('') || '<li class="muted">Nenhuma etiqueta.</li>'}</ul>`;
    el.querySelectorAll('[data-rascunho]').forEach((b) => b.onclick = async () => {
      const ta = b.closest('form').querySelector('[name=message]');
      if (ta.value.trim() && !(await dsConfirm({ titulo: 'Usar rascunho', texto: 'Trocar o texto atual pelo rascunho?', confirmar: 'Trocar' }))) return;
      ta.value = h.rascunho; ta.focus();
    });
    el.querySelectorAll('form[data-canal]').forEach((f) => f.onsubmit = async (e) => {
      e.preventDefault();
      const days = {};
      for (const d of ordem) if (f[`on${d}`].checked) days[d] = [f[`ini${d}`].value, f[`fim${d}`].value];
      try {
        await api(`/api/atendimento/horarios/${f.dataset.canal}`, { method: 'PUT', body: { days, message: f.message.value, repeat_min: Number(f.repeat_min.value), enabled: f.enabled.checked } });
        loadCanais(setores);
      } catch (err) { dsToast(err.message, 'danger'); }
    });
    el.querySelectorAll('[data-tagdep]').forEach((s) => s.onchange = async () => {
      try { await api(`/api/atendimento/etiquetas/${s.dataset.tagdep}/setor`, { method: 'PUT', body: { department_id: s.value || null } }); state.tags = null; window.atdTagFilterRefresh?.(); } catch (err) { dsToast(err.message, 'danger'); }
    });
  }

  // 112: filtro por etiqueta na lista de conversas (só as etiquetas que a pessoa vê)
  (() => {
    const search = document.getElementById('search');
    if (!search || document.getElementById('tagFilter')) return;
    const sel = document.createElement('select');
    sel.id = 'tagFilter'; sel.className = 'search'; sel.title = 'Filtrar por etiqueta';
    sel.innerHTML = '<option value="">🏷️ Todas as etiquetas</option>';
    search.insertAdjacentElement('afterend', sel);
    window.atdTagFilter = () => sel.value;
    window.atdTagFilterRefresh = async () => {
      try {
        const list = await api('/api/tags');
        const cur = sel.value;
        sel.innerHTML = `<option value="">🏷️ Todas as etiquetas</option>${list.map((t) => `<option value="${t.id}">${esc(t.name)}${t.department_name ? ` (${esc(t.department_name)})` : ''}</option>`).join('')}`;
        if (list.some((t) => String(t.id) === cur)) sel.value = cur;
      } catch { /* sem login ainda */ }
    };
    setTimeout(() => window.atdTagFilterRefresh(), 2000);
    sel.addEventListener('focus', () => window.atdTagFilterRefresh());
    sel.addEventListener('change', () => search.dispatchEvent(new Event('input')));
  })();

  // ======================================================== Ajustes › Webhooks de saída
  async function loadWh() {
    const el = box('whBox');
    el.innerHTML = '<p class="muted">Carregando…</p>';
    let ev; let dest; let ent;
    try { [ev, dest, ent] = await Promise.all([api('/api/webhooks-saida/eventos'), api('/api/webhooks-saida/destinos'), api('/api/webhooks-saida/entregas')]); } catch (err) { el.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const evts = ev.list.filter((e) => e.nome !== 'webhook.teste');
    const checks = (sel = []) => evts.map((e) => `<label title="${esc(e.descricao)}" style="display:block"><input type="checkbox" name="ev" value="${esc(e.nome)}"${sel.includes(e.nome) ? ' checked' : ''}> ${esc(e.descricao)} — <code>${esc(e.nome)}</code></label>`).join('');
    const ST = { pendente: '⏳ pendente', entregue: '✅ entregue', desistiu: '❌ desistiu' };
    el.classList.remove('muted');
    el.innerHTML = `
      <p class="muted small-note">Cada evento é enviado por POST (JSON) com os cabeçalhos <code>X-SAL-Evento</code>, <code>X-SAL-Timestamp</code> e <code>X-SAL-Assinatura</code> = sha256=HMAC(segredo, "timestamp.corpo"). Só https e endereços públicos. Sem resposta 2xx em 10 s, tenta de novo em ${ev.backoff_s.map((s) => (s < 3600 ? `${s / 60} min` : `${s / 3600} h`)).join(', ')} (${ev.max_tentativas} tentativas). Nome e telefone do cliente só vão se você ligar "incluir contato". Como cadastrar e acompanhar as entregas: <button type="button" class="link" data-mn-ir="ajustes/webhooks">abrir o capítulo Webhooks de saída no Manual</button>.</p>
      <div id="whSecret"></div>
      <h3>Destinos</h3>
      <ul class="plain">${dest.list.map((d) => `<li data-wh="${d.id}" style="display:block">
          <b>${esc(d.name)}</b> ${d.active ? '🟢' : '⚪ desligado'} <small class="muted">${esc(d.url)} · segredo …${esc(d.secret_last4)} · ${d.pendentes} na fila · ${d.falhas_24h} falha(s) em 24 h${d.include_contact ? ' · inclui contato' : ''}</small><br>
          <small>${d.events.map((e) => { const nome = ev.list.find((x) => x.nome === e)?.descricao; return `${nome ? `${esc(nome)} — ` : ''}<code>${esc(e)}</code>`; }).join(' · ')}</small><br>
          <button type="button" class="btn small" data-whtest>Enviar teste</button>
          <button type="button" class="btn small" data-whtog="${d.active ? 0 : 1}">${d.active ? 'Desligar' : 'Ligar'}</button>
          <button type="button" class="btn small" data-whrot>Gerar novo segredo</button></li>`).join('') || '<li class="muted">Nenhum destino cadastrado.</li>'}</ul>
      <h3>Novo destino</h3>
      <form id="whForm" class="grid">
        <input name="name" placeholder="Nome (ex.: CRM, Planilha de BI)" maxlength="80" required>
        <input name="url" placeholder="https://…" required>
        <div>${checks()}</div>
        <label><input type="checkbox" name="include_contact"> Incluir nome e telefone do cliente (dado pessoal — LGPD)</label>
        <button class="btn primary">Cadastrar</button>
      </form>
      <h3>Últimas entregas</h3>
      <div class="table-wrap"><table class="table com-table"><tr><th>Criado</th><th>Destino</th><th>Evento</th><th>Situação</th><th>Tentativas</th><th>Último erro</th><th></th></tr>
        ${ent.list.map((d) => `<tr><td><small>${dt(d.created_at)}</small></td><td>${esc(d.endpoint)}</td><td><code>${esc(d.event)}</code></td><td>${ST[d.status] || esc(d.status)}${d.status === 'pendente' && d.next_at ? `<br><small class="muted">próxima ${dt(d.next_at)}</small>` : ''}</td><td>${d.attempts}</td><td><small>${esc(d.last_error || '')}</small></td>
          <td>${d.status !== 'entregue' ? `<button type="button" class="btn small" data-whretry="${d.id}">Reenviar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhuma entrega ainda.</td></tr>'}</table></div>`;
    const showSecret = (r) => {
      box('whSecret').innerHTML = `<div class="card" style="border:2px solid #b8860b;padding:10px;margin:8px 0"><b>Segredo de "${esc(r.name)}"</b> (copie agora: ele não aparece de novo)<br><code style="user-select:all;word-break:break-all">${esc(r.secret)}</code></div>`;
    };
    box('whForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        const r = await api('/api/webhooks-saida/destinos', { method: 'POST', body: { name: f.get('name'), url: f.get('url'), events: f.getAll('ev'), include_contact: !!f.get('include_contact') } });
        await loadWh(); showSecret(r);
      } catch (err) { dsToast(err.message, 'danger'); }
    };
    const id = (b) => b.closest('[data-wh]').dataset.wh;
    el.querySelectorAll('[data-whtest]').forEach((b) => b.onclick = async () => {
      b.disabled = true;
      try { const r = await api(`/api/webhooks-saida/destinos/${id(b)}/testar`, { method: 'POST' }); (r.status === 'entregue' ? dsToast(`Entregue (HTTP ${r.last_http}).`, 'ok') : dsToast(`Falhou: ${r.last_error}`, 'danger')); loadWh(); } catch (err) { dsToast(err.message, 'danger'); b.disabled = false; }
    });
    el.querySelectorAll('[data-whtog]').forEach((b) => b.onclick = async () => {
      try { await api(`/api/webhooks-saida/destinos/${id(b)}`, { method: 'PUT', body: { active: b.dataset.whtog === '1' } }); loadWh(); } catch (err) { dsToast(err.message, 'danger'); }
    });
    el.querySelectorAll('[data-whrot]').forEach((b) => b.onclick = async () => {
      if (!(await dsConfirm({ titulo: 'Gerar novo segredo', texto: 'Gerar um novo segredo? O atual para de valer agora e o destino precisa ser atualizado.', confirmar: 'Gerar', perigo: true }))) return;
      try { const r = await api(`/api/webhooks-saida/destinos/${id(b)}/segredo`, { method: 'POST' }); await loadWh(); showSecret(r); } catch (err) { dsToast(err.message, 'danger'); }
    });
    el.querySelectorAll('[data-whretry]').forEach((b) => b.onclick = async () => {
      try { await api(`/api/webhooks-saida/entregas/${b.dataset.whretry}/reenviar`, { method: 'POST' }); loadWh(); } catch (err) { dsToast(err.message, 'danger'); }
    });
  }

  document.querySelectorAll('#adminTabs button[data-pane="paneAtend"]').forEach((b) => b.addEventListener('click', () => loadAtd()));
  document.querySelectorAll('#adminTabs button[data-pane="paneWebhooks"]').forEach((b) => b.addEventListener('click', () => loadWh()));
})();
