// 📧 E-mail dentro da plataforma (migração 076): cada pessoa usa a PRÓPRIA caixa (IMAP/SMTP) para receber, ler e
// enviar sem sair daqui; histórico e anexos ficam guardados na plataforma. Ninguém mais lê a caixa da pessoa.
// O HTML das mensagens NUNCA entra nesta página: é saneado no servidor e aberto num <iframe sandbox> sem scripts,
// com imagens remotas bloqueadas até a pessoa clicar em "Mostrar imagens".
// Usa os utilitários globais de app.js: $, $$, api, esc, toast, state. Documentação: docs/EMAIL.md
(() => {
  // 136: diálogos do padrão (public/ds.js) no lugar de prompt()/confirm()/alert() nativos
  const ask = (texto, padrao = '') => { const p = dsPrompt({ titulo: '📧 E-mail', texto: String(texto), rotulo: 'Resposta', obrigatorio: false }); const d = [...document.querySelectorAll('body > dialog.dlg')].pop(); d?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); const v = d?.querySelector('[data-v]'); if (v && padrao != null && padrao !== '') v.value = padrao; return p; };
  const sure = (texto, perigo = false) => { const p = dsConfirm({ titulo: '📧 E-mail', texto: String(texto), perigo }); [...document.querySelectorAll('body > dialog.dlg')].pop()?.querySelector('p')?.style.setProperty('white-space', 'pre-line'); return p; };
  const ex = { meta: null, acc: null, filter: 'todas', q: '', page: 0, thread: null, edit: null };
  const fail = (err) => dsToast(err.message, 'danger');
  const dt = (ts) => (ts ? new Date(Number(ts) * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const short = (ts) => { if (!ts) return ''; const d = new Date(ts * 1000); return new Date().toDateString() === d.toDateString() ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }); };
  const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const people = (l) => (l || []).map((x) => esc(x.name ? `${x.name} <${x.address}>` : x.address)).join(', ');
  const STATE = { nunca: ['#6b7280', 'Ainda não sincronizou'], sincronizando: ['#3b5bdb', 'Sincronizando…'], ok: ['#2e7d32', 'Sincronizada'], erro: ['#b42318', 'Erro'] };
  const tag = (color, label) => `<span style="display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;font-weight:600;color:${color};border:1px solid ${color}">${esc(label)}</span>`;
  const accLabel = (a) => `${a.shared ? '📮 ' : ''}${a.display_name ? `${a.display_name} — ` : ''}${a.address}${a.shared ? ' (compartilhada)' : ''}`;

  // ------------------------------------------------------------------ diálogo (criado aqui; não depende do index.html)
  const dlg = document.createElement('dialog');
  dlg.id = 'emailDlg';
  dlg.className = 'dlg com-dlg';
  dlg.innerHTML = `<header class="dlg-head"><strong>📧 E-mail</strong><button class="icon" data-eclose>✕</button></header>
    <nav class="tabs" id="emailTabs">
      <button data-epane="emailBox" class="active">📥 Caixa</button>
      <button data-epane="emailNew">✏️ Escrever</button>
      <button data-epane="emailAcc">⚙️ Minhas contas</button>
      <button data-epane="emailTeam" class="hidden" data-eadmin>👥 Contas da equipe</button>
    </nav>
    <div id="emailBox" class="email-pane" style="padding:12px"></div>
    <div id="emailNew" class="email-pane hidden" style="padding:12px"></div>
    <div id="emailAcc" class="email-pane hidden" style="padding:12px"></div>
    <div id="emailTeam" class="email-pane hidden" style="padding:12px"></div>`;
  document.body.appendChild(dlg);
  const P = (id) => dlg.querySelector(`#${id}`);
  dlg.querySelector('[data-eclose]').onclick = () => dlg.close();
  dlg.querySelectorAll('#emailTabs button').forEach((b) => { b.onclick = () => go(b.dataset.epane); });

  function pane(id) {
    dlg.querySelectorAll('#emailTabs button').forEach((b) => b.classList.toggle('active', b.dataset.epane === id));
    dlg.querySelectorAll('.email-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
  }
  function go(id, arg) {
    pane(id);
    if (id === 'emailBox') return renderBox();
    if (id === 'emailNew') return renderCompose(arg || {});
    if (id === 'emailAcc') return renderAccounts();
    if (id === 'emailTeam') return renderTeam();
    return null;
  }
  async function loadMeta() {
    ex.meta = await api('/api/email/meta');
    const active = ex.meta.accounts.filter((a) => a.active);
    if (!ex.acc || !active.some((a) => a.id === ex.acc)) ex.acc = active[0]?.id || null;
    dlg.querySelector('[data-eadmin]').classList.toggle('hidden', !ex.meta.is_admin);
    return ex.meta;
  }
  async function open(tab, arg) {
    try { await loadMeta(); } catch (err) { return fail(err); }
    if (!dlg.open) dlg.showModal();
    if (!ex.meta.can_use) {
      pane('emailBox');
      P('emailBox').innerHTML = `<p>Você ainda não tem a permissão <b>E-mail</b>. Peça ao administrador (Ajustes › Equipe › coluna "E-mail").</p>${ex.meta.is_admin ? '<p class="muted">Como administrador você pode ver as contas da equipe na aba 👥.</p>' : ''}`;
      return null;
    }
    return go(tab || (ex.acc ? 'emailBox' : 'emailAcc'), arg);
  }
  /** Abre o módulo E-mail direto numa conversa (usado pela ficha do cliente no CRM). */
  async function openThreadFrom(mid, accountId) {
    try { await loadMeta(); } catch (err) { return fail(err); }
    if (accountId && ex.meta.accounts.some((a) => a.id === Number(accountId))) ex.acc = Number(accountId);
    ex.thread = Number(mid); ex.page = 0; ex.filter = 'todas'; ex.q = '';
    return open('emailBox');
  }
  /** Abre o compor já preenchido para responder a uma mensagem (busca a conversa para citar o texto). */
  async function replyFrom(mid, mode = 'responder') {
    let t;
    try { t = await api(`/api/email/mensagens/${Number(mid)}/conversa`); } catch (err) { return fail(err); }
    const msg = t.messages.find((m) => m.id === Number(mid)) || t.messages.at(-1);
    return open('emailNew', { mode, msg });
  }

  // ------------------------------------------------------------------ CAIXA (conversas + leitura)
  async function renderBox() {
    const box = P('emailBox');
    const accs = ex.meta.accounts.filter((a) => a.active);
    if (!accs.length) { dsEmpty(box, { icone: '📧', titulo: 'Sua caixa de e-mail ainda não está ligada', texto: 'Cadastre a sua conta (endereço, servidor e senha de aplicativo) para receber, ler e enviar e-mails aqui dentro, com histórico e anexos.', acao: { rotulo: '⚙️ Cadastrar minha conta', onClick: () => go('emailAcc') } }); return; } // 136
    const a = accs.find((x) => x.id === ex.acc) || accs[0];
    ex.acc = a.id;
    const st = STATE[a.sync_state] || STATE.nunca;
    box.innerHTML = `<div class="row wrap" style="gap:6px;align-items:center;margin-bottom:8px">
        ${accs.length > 1 ? `<select id="emAcc">${accs.map((x) => `<option value="${x.id}"${x.id === a.id ? ' selected' : ''}>${esc(accLabel(x))}</option>`).join('')}</select>` : `<b>${esc(accLabel(a))}</b>`}
        <select id="emFilter">${[['todas', 'Todas'], ['entrada', 'Recebidas'], ['enviados', 'Enviadas'], ['nao_lidas', 'Não lidas']].map(([k, v]) => `<option value="${k}"${ex.filter === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <input id="emQ" type="search" placeholder="Buscar (assunto, pessoa, texto)" value="${esc(ex.q)}" style="flex:1;min-width:160px" />
        <button class="btn small" id="emSync" title="Buscar mensagens novas agora">🔄 Atualizar</button>
        <button class="btn small primary" id="emNew">✏️ Escrever</button>
      </div>
      <p class="muted small-note" style="margin:0 0 6px">${tag(st[0], a.syncing ? 'Sincronizando…' : st[1])} última vez: ${dt(a.last_sync_at)}${a.last_error ? ` · <span style="color:#b42318">${esc(a.last_error)}</span>` : ''}</p>
      <div style="display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap">
        <div id="emList" style="flex:1 1 300px;max-width:420px;max-height:64vh;overflow:auto;border:1px solid var(--line,#ddd);border-radius:8px"></div>
        <div id="emRead" style="flex:2 1 420px;min-width:300px;max-height:64vh;overflow:auto"><p class="muted">Escolha uma conversa.</p></div>
      </div>`;
    box.querySelector('#emAcc')?.addEventListener('change', (e) => { ex.acc = Number(e.target.value); ex.page = 0; ex.thread = null; renderBox(); });
    box.querySelector('#emFilter').onchange = (e) => { ex.filter = e.target.value; ex.page = 0; loadList(); };
    let t;
    box.querySelector('#emQ').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { ex.q = e.target.value.trim(); ex.page = 0; loadList(); }, 350); };
    box.querySelector('#emNew').onclick = () => go('emailNew', {});
    box.querySelector('#emSync').onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = '⏳ Buscando…';
      try {
        const r = await api(`/api/email/contas/${a.id}/sincronizar`, { method: 'POST' });
        if (r.busy) toast('Já está sincronizando; tente de novo em instantes');
        else if (r.ok) toast(r.new ? `${r.new} mensagem(ns) nova(s)` : 'Nenhuma mensagem nova');
        else dsToast(r.error || 'Não foi possível sincronizar', 'warn');
      } catch (err) { fail(err); }
      await loadMeta().catch(() => {});
      renderBox();
    };
    await loadList();
    if (ex.thread) openThread(ex.thread);
  }
  async function loadList() {
    const list = P('emailBox').querySelector('#emList');
    if (!list) return;
    list.innerHTML = '<p class="muted" style="padding:8px">Carregando…</p>';
    let r;
    try { r = await api(`/api/email/contas/${ex.acc}/conversas?${new URLSearchParams({ pasta: ex.filter, q: ex.q, pagina: ex.page })}`); } catch (err) { list.innerHTML = `<p style="padding:8px">${esc(err.message)}</p>`; return; }
    if (!r.list.length) { list.innerHTML = `<p class="muted" style="padding:8px">${ex.q ? 'Nada encontrado.' : 'Nenhuma mensagem ainda. Clique em 🔄 Atualizar.'}</p>`; return; }
    list.innerHTML = r.list.map((c) => `<div class="em-th" data-mid="${c.message_id}" style="padding:8px 10px;border-bottom:1px solid var(--line,#eee);cursor:pointer;${c.unread ? 'font-weight:600;' : ''}${ex.thread === c.message_id ? 'background:rgba(46,125,50,.08);' : ''}">
        <div class="row" style="justify-content:space-between;gap:6px"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${c.unread ? '🔵 ' : ''}${esc(c.direction === 'saida' && !c.people.length ? 'Você' : c.people.join(', ') || c.last_from || '')}${c.count > 1 ? ` <small class="muted">(${c.count})</small>` : ''}</span><small class="muted">${short(c.last)}</small></div>
        <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${c.has_attachments ? '📎 ' : ''}${c.customer_id ? '👤 ' : ''}${esc(c.subject || '(sem assunto)')}</div>
        <small class="muted" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:400">${esc(c.snippet || '')}</small></div>`).join('')
      + `<div class="row" style="justify-content:space-between;padding:6px">${ex.page ? '<button class="btn small" data-pg="-1">← Mais novas</button>' : '<span></span>'}${r.has_more ? '<button class="btn small" data-pg="1">Mais antigas →</button>' : ''}</div>`;
    list.querySelectorAll('.em-th').forEach((d) => { d.onclick = () => { ex.thread = Number(d.dataset.mid); list.querySelectorAll('.em-th').forEach((x) => { x.style.background = ''; }); d.style.background = 'rgba(46,125,50,.08)'; d.style.fontWeight = ''; openThread(ex.thread); }; });
    list.querySelectorAll('[data-pg]').forEach((b) => { b.onclick = () => { ex.page = Math.max(0, ex.page + Number(b.dataset.pg)); loadList(); }; });
  }
  async function openThread(mid) {
    const read = P('emailBox').querySelector('#emRead');
    if (!read) return;
    read.innerHTML = '<p class="muted">Carregando…</p>';
    let t;
    try { t = await api(`/api/email/mensagens/${mid}/conversa`); } catch (err) { read.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    ex.cur = t;
    const subj = t.messages.find((m) => m.subject)?.subject || '(sem assunto)';
    read.innerHTML = `<h3 style="margin:0 0 6px">${esc(subj)}</h3>${t.shared ? `<p class="muted small-note" style="margin:0 0 6px">📮 Caixa compartilhada ${esc(t.account_address || '')}: quem está na lista vê esta conversa; cada resposta registra quem respondeu.</p>` : ''}${t.customer ? `<p class="muted small-note" style="margin:0 0 6px">👤 Cliente do CRM: <b>${esc(t.customer.name)}</b></p>` : ''}`
      + t.messages.map((m, i) => `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:10px;margin:8px 0">
        <div class="row wrap" style="justify-content:space-between;gap:6px">
          <span><b>${m.direction === 'saida' ? (m.by_me ? 'Você' : esc(m.sent_by_name ? `${m.sent_by_name} (equipe)` : 'Enviada fora da plataforma')) : esc(m.from_name || m.from_addr)}</b> <small class="muted">&lt;${esc(m.from_addr)}&gt;</small>${t.shared && m.direction === 'saida' && m.sent_by_name ? ` <small class="muted">· respondido por <b>${esc(m.sent_by_name)}</b></small>` : ''}</span>
          <small class="muted">${dt(m.date)}${m.direction === 'saida' ? ' · enviada' : ''}</small></div>
        <small class="muted" style="display:block">Para: ${people(m.to)}${m.cc.length ? ` · Cc: ${people(m.cc)}` : ''}${m.bcc.length ? ` · Cco: ${people(m.bcc)}` : ''}</small>
        ${m.note ? `<p class="small-note" style="color:#b8860b;margin:4px 0">${esc(m.note)}</p>` : ''}
        <div class="em-body" data-id="${m.id}" style="margin-top:6px">${m.has_html
          ? `${m.remote_images ? `<p class="small-note muted" style="margin:0 0 4px">🛡️ Imagens externas bloqueadas. <button type="button" class="link" data-img="${m.id}">Mostrar imagens</button></p>` : ''}<iframe title="Mensagem" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" loading="lazy" src="/api/email/mensagens/${m.id}/corpo" style="width:100%;height:${i === t.messages.length - 1 ? 420 : 260}px;border:1px solid var(--line,#eee);border-radius:6px;background:#fff;resize:vertical"></iframe>`
          : `<div style="white-space:pre-wrap;word-wrap:break-word;line-height:1.45">${esc(m.text || '')}</div>`}</div>
        ${m.attachments.length ? `<div class="row wrap" style="gap:6px;margin-top:6px">${m.attachments.map((x) => (x.stored ? `<a class="btn small" href="/api/email/anexos/${x.id}" download>📎 ${esc(x.filename)} <small class="muted">${size(x.size)}</small></a>` : `<span class="btn small" title="Grande demais para guardar">📎 ${esc(x.filename)} <small class="muted">(não guardado)</small></span>`)).join('')}</div>` : ''}
        <div class="row wrap" style="gap:6px;margin-top:8px">
          <button class="btn small" data-rep="responder" data-id="${m.id}">↩️ Responder</button>
          <button class="btn small" data-rep="responder_todos" data-id="${m.id}">↩️ Responder a todos</button>
          <button class="btn small" data-rep="encaminhar" data-id="${m.id}">➡️ Encaminhar</button>
          ${m.direction === 'entrada' ? `<button class="btn small" data-unread="${m.id}">Marcar como não lida</button>` : ''}
        </div></div>`).join('');
    read.querySelectorAll('[data-img]').forEach((b) => { b.onclick = () => { const f = read.querySelector(`.em-body[data-id="${b.dataset.img}"] iframe`); if (f) f.src = `/api/email/mensagens/${b.dataset.img}/corpo?imagens=1`; b.parentElement.remove(); }; });
    read.querySelectorAll('[data-rep]').forEach((b) => { b.onclick = () => go('emailNew', { mode: b.dataset.rep, msg: t.messages.find((m) => m.id === Number(b.dataset.id)) }); });
    read.querySelectorAll('[data-unread]').forEach((b) => { b.onclick = async () => { try { await api(`/api/email/mensagens/${b.dataset.unread}/lida`, { method: 'POST', body: { lida: false } }); toast('Marcada como não lida'); refreshBadge(); loadList(); } catch (err) { fail(err); } }; });
    if (t.messages.some((m) => !m.seen)) { api(`/api/email/mensagens/${mid}/lida`, { method: 'POST', body: { lida: true, conversa: true } }).then(refreshBadge).catch(() => {}); }
    read.scrollTop = 0;
  }

  // ------------------------------------------------------------------ ESCREVER / RESPONDER / ENCAMINHAR
  function quote(m) {
    const head = `\n\nEm ${dt(m.date)}, ${m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr} escreveu:\n`;
    return head + String(m.text || '').split('\n').map((l) => `> ${l}`).join('\n');
  }
  function renderCompose({ mode = 'nova', msg = null, to: preTo = '', subject: preSubject = '' } = {}) {
    const box = P('emailNew');
    const accs = ex.meta.accounts.filter((a) => a.active);
    if (!accs.length) { box.innerHTML = '<p>Cadastre a sua caixa em <b>⚙️ Minhas contas</b> antes de escrever.</p>'; return; }
    const acc = accs.find((a) => a.id === (msg?.account_id || ex.acc)) || accs[0];
    const me = acc.address;
    let to = preTo || ''; let cc = ''; let subject = preSubject || ''; let body = '';
    if (msg && mode !== 'nova') {
      const base = (msg.subject || '').replace(/^\s*((re|res|fw|fwd|enc|rv)\s*:\s*)+/i, '');
      if (mode === 'encaminhar') { subject = `Enc: ${base}`; body = `\n\n---------- Mensagem encaminhada ----------\nDe: ${msg.from_name ? `${msg.from_name} <${msg.from_addr}>` : msg.from_addr}\nData: ${dt(msg.date)}\nAssunto: ${msg.subject || ''}\nPara: ${(msg.to || []).map((x) => x.address).join(', ')}\n\n${msg.text || ''}`; }
      else {
        subject = `Re: ${base}`;
        to = msg.direction === 'saida' ? (msg.to || []).map((x) => x.address).join(', ') : (msg.reply_to || msg.from_addr);
        if (mode === 'responder_todos') {
          const all = [...(msg.to || []), ...(msg.cc || [])].map((x) => x.address).filter((x) => x && x !== me && !to.split(', ').includes(x));
          cc = [...new Set(all)].join(', ');
        }
        body = quote(msg);
      }
    }
    const sig = acc.signature ? `\n\n-- \n${acc.signature}` : '';
    const title = { nova: '✏️ Nova mensagem', responder: '↩️ Responder', responder_todos: '↩️ Responder a todos', encaminhar: '➡️ Encaminhar' }[mode];
    box.innerHTML = `<h3 style="margin:0 0 8px">${title}</h3>
      <form id="emSendF" class="grid" style="display:grid;gap:6px">
        <label>De <select name="account">${accs.map((a) => `<option value="${a.id}"${a.id === acc.id ? ' selected' : ''}>${esc(accLabel(a))}</option>`).join('')}</select></label>
        <label>Para <input name="to" value="${esc(to)}" placeholder="email@exemplo.com.br, outro@exemplo.com.br" required /></label>
        <label>Cc <input name="cc" value="${esc(cc)}" /></label>
        <label>Cco <input name="bcc" value="" /></label>
        <label>Assunto <input name="subject" value="${esc(subject)}" maxlength="300" /></label>
        <textarea name="text" rows="14" style="width:100%;font:inherit">${esc(sig + body)}</textarea>
        ${mode === 'encaminhar' && msg?.attachments?.some((x) => x.stored) ? `<fieldset style="border:1px solid var(--line,#ddd);border-radius:8px;padding:6px 10px"><legend>Anexos da mensagem original</legend>${msg.attachments.filter((x) => x.stored).map((x) => `<label style="display:block"><input type="checkbox" class="em-fwd" value="${x.id}" checked /> ${esc(x.filename)} <small class="muted">${size(x.size)}</small></label>`).join('')}</fieldset>` : ''}
        <label>Anexar arquivos <input type="file" name="files" multiple /> <small class="muted">até ${size(ex.meta.max_upload)} cada, ${size(ex.meta.max_total)} no total</small></label>
        <div class="row" style="gap:8px"><button class="btn primary" id="emSendBtn">📤 Enviar</button><button type="button" class="btn" id="emCancel">Cancelar</button><span id="emSendMsg" class="muted"></span></div>
      </form>`;
    const f = box.querySelector('#emSendF');
    f.elements.text.setSelectionRange?.(0, 0);
    box.querySelector('#emCancel').onclick = () => go('emailBox');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData();
      for (const k of ['to', 'cc', 'bcc', 'subject', 'text']) fd.set(k, f.elements[k].value);
      fd.set('mode', mode);
      if (msg && mode !== 'nova') fd.set('reply_to_id', String(msg.id));
      const fwd = [...box.querySelectorAll('.em-fwd')].filter((c) => c.checked).map((c) => c.value);
      if (fwd.length) fd.set('forward_attachments', fwd.join(','));
      let total = 0;
      for (const file of f.elements.files.files) {
        if (file.size > ex.meta.max_upload) return dsToast(`"${file.name}" passa de ${size(ex.meta.max_upload)}`, 'warn');
        total += file.size; fd.append('files', file);
      }
      if (total > ex.meta.max_total) return dsToast(`Os anexos somam mais de ${size(ex.meta.max_total)}`, 'warn');
      const btn = box.querySelector('#emSendBtn');
      btn.disabled = true; box.querySelector('#emSendMsg').textContent = 'Enviando…';
      try {
        const r = await api(`/api/email/contas/${f.elements.account.value}/enviar`, { method: 'POST', body: fd });
        toast('Mensagem enviada');
        if (r.note) dsToast(r.note, 'warn');
        ex.acc = Number(f.elements.account.value); ex.thread = r.id;
        go('emailBox');
      } catch (err) { btn.disabled = false; box.querySelector('#emSendMsg').textContent = ''; fail(err); }
    };
  }

  // ------------------------------------------------------------------ MINHAS CONTAS
  async function renderAccounts() {
    const box = P('emailAcc');
    try { await loadMeta(); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    const accs = ex.meta.accounts;
    box.innerHTML = `<p class="muted small-note" style="margin-top:0">Cadastre aqui a <b>sua</b> caixa de e-mail. Caixas 📮 compartilhadas (ex.: contato@) aparecem aqui quando o administrador coloca você na lista. A senha fica cifrada e nunca é mostrada de novo; ninguém da equipe (nem o administrador) lê a sua caixa. As mensagens novas chegam sozinhas a cada ${ex.meta.sync_every} minutos; na primeira vez vêm as dos últimos ${ex.meta.first_days} dias.</p>
      ${accs.length ? accs.map((a) => { const st = STATE[a.sync_state] || STATE.nunca; return `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:10px;margin:8px 0">
        <div class="row wrap" style="justify-content:space-between;gap:6px"><span><b>${esc(accLabel(a))}</b> ${a.active ? tag(st[0], st[1]) : tag('#6b7280', 'Desligada')}</span>
          <small class="muted">entrada ${esc(a.imap_host)}:${a.imap_port} · saída ${esc(a.smtp_host)}:${a.smtp_port} · senha ${a.has_password ? 'guardada (cifrada)' : '<b>não informada</b>'}</small></div>
        <small class="muted">Última sincronização: ${dt(a.last_sync_at)}${a.last_error ? ` · <span style="color:#b42318">${esc(a.last_error)}</span>` : ''}</small>
        ${a.shared && a.members ? `<small class="muted" style="display:block">Quem acessa: ${a.members.map((m) => esc(m.name || `#${m.id}`)).join(', ') || 'ninguém'}</small>` : ''}
        <div class="row wrap" style="gap:6px;margin-top:6px">
          ${a.can_manage ? `<button class="btn small" data-ea="testar" data-id="${a.id}">🔌 Testar conexão</button>` : ''}
          ${a.active ? `<button class="btn small" data-ea="sync" data-id="${a.id}">🔄 Atualizar agora</button>` : ''}
          ${a.can_manage && !a.shared ? `<button class="btn small" data-ea="editar" data-id="${a.id}">✏️ Editar</button>` : ''}
          ${a.can_manage && !a.shared && a.active ? `<button class="btn small" data-ea="desligar" data-id="${a.id}">⏻ Desligar</button>` : ''}
          ${a.shared && a.can_manage ? '<small class="muted">Configure em 👥 Contas da equipe › Caixas compartilhadas</small>' : ''}
          <span class="em-test" data-id="${a.id}"></span>
        </div></div>`; }).join('') : '<p>Nenhuma conta ainda.</p>'}
      <div class="row" style="gap:6px;margin:8px 0"><button class="btn primary" data-ea="nova">➕ Cadastrar a minha caixa de e-mail</button></div>
      <div id="emAccForm"></div>`;
    box.querySelectorAll('[data-ea]').forEach((b) => { b.onclick = () => accAction(b.dataset.ea, Number(b.dataset.id)); });
    if (!accs.some((a) => !a.shared)) accForm(null);
  }
  async function accAction(act, id) {
    const box = P('emailAcc');
    if (act === 'nova') return accForm(null);
    if (act === 'editar') return accForm(ex.meta.accounts.find((a) => a.id === id));
    if (act === 'desligar') {
      if (!await sure('Desligar esta conta? A senha é apagada e a sincronização para. As mensagens e anexos já guardados continuam aqui.')) return null;
      try { await api(`/api/email/contas/${id}/desligar`, { method: 'POST' }); toast('Conta desligada'); } catch (err) { fail(err); }
      return renderAccounts();
    }
    const out = box.querySelector(`.em-test[data-id="${id}"]`);
    if (act === 'testar') {
      out.innerHTML = '<span class="muted">Testando…</span>';
      try {
        const r = await api(`/api/email/contas/${id}/testar`, { method: 'POST' });
        out.innerHTML = `${r.imap.ok ? '✅' : '❌'} Entrada: ${esc(r.imap.detail || '')} · ${r.smtp.ok ? '✅' : '❌'} Saída: ${esc(r.smtp.detail || '')}`;
      } catch (err) { out.innerHTML = `❌ ${esc(err.message)}`; }
      return null;
    }
    if (act === 'sync') {
      out.innerHTML = '<span class="muted">Buscando mensagens…</span>';
      try { const r = await api(`/api/email/contas/${id}/sincronizar`, { method: 'POST' }); out.textContent = r.ok ? `✅ ${r.new} nova(s)${r.pending ? ` · ainda faltam ${r.pending} (continuam na próxima rodada)` : ''}` : r.busy ? 'Já está sincronizando' : `❌ ${r.error || 'falhou'}`; } catch (err) { out.textContent = `❌ ${err.message}`; }
      setTimeout(renderAccounts, 1500);
    }
    return null;
  }
  function accForm(a, opt = {}) {
    const box = opt.holder || P('emailAcc').querySelector('#emAccForm');
    const shared = !!(opt.shared || a?.shared);
    const s = ex.meta.suggestion;
    const v = a || { address: '', display_name: shared ? '' : (state.me?.name || ''), imap_host: '', imap_port: 993, smtp_host: '', smtp_port: 465, username: '', signature: '' };
    const ports = (obj, cur) => Object.entries(obj).map(([p, l]) => `<option value="${p}"${Number(cur) === Number(p) ? ' selected' : ''}>${p} (${esc(l)})</option>`).join('');
    box.innerHTML = `<form id="emAccF" class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:12px;display:grid;gap:6px;grid-template-columns:1fr 1fr">
      <h4 style="grid-column:1/-1;margin:0">${a ? `Editar ${esc(a.address)}` : shared ? '📮 Cadastrar caixa compartilhada' : 'Cadastrar a minha caixa'}</h4>
      ${shared ? '<p class="small-note muted" style="grid-column:1/-1;margin:0">Caixa do atendimento (ex.: contato@aluguenasal.com.br). Só as pessoas marcadas na lista leem e respondem; cada resposta registra quem respondeu. Você configura, mas só lê se marcar a si mesmo.</p>' : ''}
      ${shared && opt.users ? `<fieldset style="grid-column:1/-1;border:1px solid var(--line,#ddd);border-radius:8px;padding:6px 10px"><legend>Quem pode acessar</legend>${opt.users.map((x) => `<label style="display:inline-block;margin:2px 12px 2px 0"><input type="checkbox" class="em-mem" value="${x.id}"${(a?.members || []).some((m) => m.id === x.id) ? ' checked' : ''} /> ${esc(x.name)}${x.has_perm ? '' : ' <small class="muted">(sem a permissão E-mail)</small>'}</label>`).join('')}</fieldset>` : ''}
      <p class="small-note muted" style="grid-column:1/-1;margin:0">Usa a Locaweb? <button type="button" class="link" id="emLw">Preencher a sugestão ${esc(s.label)}</button> (${esc(s.imap_host)}, entrada ${s.imap_port}, saída ${s.smtp_port}; confira com o seu provedor). ${esc(s.note)}</p>
      <label>${shared ? 'E-mail da caixa' : 'Seu e-mail'} <input name="address" type="email" required value="${esc(v.address)}" placeholder="fulano@aluguenasal.com.br" /></label>
      <label>Nome que aparece no "De" <input name="display_name" value="${esc(v.display_name || '')}" maxlength="80" /></label>
      <label>Servidor de entrada (IMAP) <input name="imap_host" required value="${esc(v.imap_host)}" placeholder="servidor IMAP do seu provedor" /></label>
      <label>Porta de entrada <select name="imap_port">${ports(ex.meta.imap_ports, v.imap_port)}</select></label>
      <label>Servidor de saída (SMTP) <input name="smtp_host" required value="${esc(v.smtp_host)}" placeholder="servidor SMTP do seu provedor" /></label>
      <label>Porta de saída <select name="smtp_port">${ports(ex.meta.smtp_ports, v.smtp_port)}</select></label>
      <label>Usuário <input name="username" value="${esc(v.username || '')}" placeholder="normalmente o próprio e-mail" autocomplete="off" /></label>
      <label>Senha do e-mail <input name="password" type="password" autocomplete="new-password" ${a ? 'placeholder="(deixe em branco para manter a atual)"' : 'required'} /></label>
      <label style="grid-column:1/-1">Assinatura (vai no fim das mensagens que você escrever; dá para apagar na hora) <textarea name="signature" rows="3">${esc(v.signature || '')}</textarea></label>
      <div class="row" style="grid-column:1/-1;gap:8px"><button class="btn primary">💾 Salvar</button><button type="button" class="btn" id="emAccCancel">Cancelar</button></div>
    </form>`;
    const f = box.querySelector('#emAccF');
    box.querySelector('#emLw').onclick = () => {
      f.elements.imap_host.value = s.imap_host; f.elements.imap_port.value = String(s.imap_port);
      f.elements.smtp_host.value = s.smtp_host; f.elements.smtp_port.value = String(s.smtp_port);
      if (!f.elements.username.value) f.elements.username.value = f.elements.address.value;
    };
    box.querySelector('#emAccCancel').onclick = () => { box.innerHTML = ''; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(f).entries());
      if (!body.username) body.username = body.address;
      if (a && !body.password) delete body.password;
      const members = shared && opt.users ? [...f.querySelectorAll('.em-mem')].filter((c) => c.checked).map((c) => Number(c.value)) : null;
      if (shared && !a) { body.shared = true; if (members) body.members = members; }
      try {
        const r = await api(a ? `/api/email/contas/${a.id}` : '/api/email/contas', { method: a ? 'PUT' : 'POST', body });
        if (shared && a && members) await api(`/api/email/contas/${a.id}/membros`, { method: 'PUT', body: { members } });
        f.elements.password.value = '';
        toast('Conta salva');
        if (opt.after) return opt.after(r);
        ex.acc = r.id;
        await renderAccounts();
        accAction('testar', r.id);
      } catch (err) { fail(err); }
      return null;
    };
    box.scrollIntoView({ block: 'nearest' });
  }

  // ------------------------------------------------------------------ CONTAS DA EQUIPE (administrador; sem acesso às mensagens)
  async function renderTeam() {
    const box = P('emailTeam');
    box.innerHTML = '<p class="muted">Carregando…</p>';
    let r;
    try { r = await api('/api/email/equipe'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    box.innerHTML = `<p class="muted small-note" style="margin-top:0">Só o estado das caixas. Por privacidade, o administrador não lê as mensagens nem vê as senhas.</p>
      ${r.list.length ? `<table class="table ds-table"><tr><th>Pessoa</th><th>E-mail</th><th>Situação</th><th>Última sincronização</th><th>Último erro</th></tr>
      ${r.list.map((x) => { const st = STATE[x.sync_state] || STATE.nunca; return `<tr><td>${x.shared ? `📮 compartilhada (${x.members} pessoa(s))` : esc(x.user_name || '—')}</td><td>${esc(x.address)}</td><td>${x.active ? tag(st[0], x.syncing ? 'Sincronizando…' : st[1]) : tag('#6b7280', 'Desligada')}</td><td>${dt(x.last_sync_at)}</td><td>${esc(x.last_error || '')}</td></tr>`; }).join('')}</table>` : '<p>Ninguém cadastrou caixa de e-mail ainda.</p>'}
      <h3 style="margin:16px 0 4px">📮 Caixas compartilhadas</h3><div id="emShared"><p class="muted">Carregando…</p></div>`;
    renderShared();
  }
  async function renderShared() {
    const box = P('emailTeam').querySelector('#emShared');
    if (!box) return;
    let r;
    try { r = await api('/api/email/compartilhadas'); } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p>`; return; }
    box.innerHTML = `<p class="muted small-note" style="margin-top:0">Opcional: uma caixa do atendimento (ex.: contato@aluguenasal.com.br) que várias pessoas leem e respondem. Só quem está na lista vê; cada resposta registra quem respondeu (histórico e auditoria). As caixas pessoais continuam privadas.</p>
      ${r.list.map((a) => { const st = STATE[a.sync_state] || STATE.nunca; return `<div class="int-card" style="border:1px solid var(--line,#ddd);border-radius:10px;padding:10px;margin:8px 0">
        <div class="row wrap" style="justify-content:space-between;gap:6px"><span><b>${esc(accLabel(a))}</b> ${a.active ? tag(st[0], st[1]) : tag('#6b7280', 'Desligada')}</span><small class="muted">senha ${a.has_password ? 'guardada (cifrada)' : '<b>não informada</b>'}</small></div>
        <small class="muted" style="display:block">Quem acessa: ${a.members.map((m) => esc(m.name || `#${m.id}`)).join(', ') || '<b>ninguém ainda</b>'}${a.last_error ? ` · <span style="color:#b42318">${esc(a.last_error)}</span>` : ''}</small>
        <div class="row wrap" style="gap:6px;margin-top:6px">
          <button class="btn small" data-es="editar" data-id="${a.id}">✏️ Editar e quem acessa</button>
          <button class="btn small" data-es="testar" data-id="${a.id}">🔌 Testar conexão</button>
          ${a.active ? `<button class="btn small" data-es="desligar" data-id="${a.id}">⏻ Desligar</button>` : ''}
          <span class="em-stest" data-id="${a.id}"></span></div></div>`; }).join('') || '<p>Nenhuma caixa compartilhada.</p>'}
      <button class="btn primary" data-es="nova">➕ Cadastrar caixa compartilhada</button><div id="emSharedForm" style="margin-top:8px"></div>`;
    const holder = box.querySelector('#emSharedForm');
    const after = () => { loadMeta().catch(() => {}); renderShared(); };
    box.querySelectorAll('[data-es]').forEach((b) => { b.onclick = async () => {
      const id = Number(b.dataset.id);
      const a = r.list.find((x) => x.id === id);
      if (b.dataset.es === 'nova') return accForm(null, { holder, shared: true, users: r.users, after });
      if (b.dataset.es === 'editar') return accForm(a, { holder, shared: true, users: r.users, after });
      if (b.dataset.es === 'desligar') {
        if (!await sure('Desligar esta caixa compartilhada? A senha é apagada e a sincronização para. O histórico continua.')) return null;
        try { await api(`/api/email/contas/${id}/desligar`, { method: 'POST' }); toast('Caixa desligada'); } catch (err) { fail(err); }
        return after();
      }
      const out = box.querySelector(`.em-stest[data-id="${id}"]`);
      out.innerHTML = '<span class="muted">Testando…</span>';
      try { const t = await api(`/api/email/contas/${id}/testar`, { method: 'POST' }); out.innerHTML = `${t.imap.ok ? '✅' : '❌'} Entrada: ${esc(t.imap.detail || '')} · ${t.smtp.ok ? '✅' : '❌'} Saída: ${esc(t.smtp.detail || '')}`; } catch (err) { out.innerHTML = `❌ ${esc(err.message)}`; }
      return null;
    }; });
  }

  // ------------------------------------------------------------------ BOTÃO E CONTADOR
  async function refreshBadge() {
    try {
      if (!state.me) return;
      const s = await api('/api/email/selo');
      const btn = $('#btnEmail');
      if (!btn) return;
      btn.classList.toggle('hidden', !!s.off && !(state.me.role === 'admin'));
      const c = $('#emailBadge');
      if (c) { c.textContent = s.unread; c.classList.toggle('hidden', !s.unread); c.title = `${s.unread} mensagem(ns) não lida(s)`; }
    } catch { /* sem sessão */ }
  }
  if ($('#btnEmail')) $('#btnEmail').onclick = () => open();
  setTimeout(refreshBadge, 7000);
  setInterval(refreshBadge, 120000);
  window.openEmail = open;
  window.openEmailThread = openThreadFrom;
  window.emailReply = replyFrom;
})();
