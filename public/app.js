const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const state = { me: null, filter: 'fila', chats: [], current: null, users: [], quick: [], file: null };

async function api(url, opts = {}) {
  const isForm = opts.body instanceof FormData;
  const res = await fetch(url, {
    ...opts,
    headers: isForm || !opts.body ? {} : { 'Content-Type': 'application/json' },
    body: isForm || !opts.body ? opts.body : JSON.stringify(opts.body),
  });
  if (res.status === 401 && url !== '/api/login') { showLogin(); throw new Error('Faça login'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erro');
  return data;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Formatação do WhatsApp: *negrito*, _itálico_, ~riscado~ e links
const fmt = (s) => esc(s)
  .replace(/\*([^*\n]+)\*/g, '<b>$1</b>')
  .replace(/(^|\s)_([^_\n]+)_/g, '$1<i>$2</i>')
  .replace(/~([^~\n]+)~/g, '<s>$1</s>')
  .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')
  .replace(/\n/g, '<br>');
const time = (ts) => {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
};
const fullTime = (ts) => new Date(ts * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtPhone = (p) => {
  if (!p) return '';
  const m = p.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : `+${p}`;
};
const chatName = (c) => c.name || fmtPhone(c.phone) || c.id.split('@')[0];

// ---------------- login ----------------
function showLogin() {
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    await api('/api/login', { method: 'POST', body: { username: f.get('username'), password: f.get('password') } });
    start();

// Permite instalar o painel como aplicativo (celular e computador)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  } catch (err) { $('#loginError').textContent = err.message; }
});
$('#btnLogout').onclick = async () => {
  // Para de notificar este aparelho depois de sair
  try {
    const sub = pushSupported() ? await currentSub() : null;
    if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
  } catch { /* segue com o logout */ }
  await api('/api/logout', { method: 'POST' });
  location.reload();
};

// ---------------- início ----------------
let socket;
async function start() {
  try { state.me = await api('/api/me'); } catch { return showLogin(); }
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#meName').textContent = state.me.name;
  document.body.classList.toggle('is-admin', state.me.role === 'admin');
  if (!state.me.ai) { $('#btnSuggest').title = 'Cadastre a chave da Claude em Configurações'; }
  renderWa(state.me.whatsapp);
  [state.users, state.quick, state.departments] = await Promise.all([api('/api/users'), api('/api/quick-replies'), api('/api/departments')]);
  renderQuick();
  loadChats();
  setupPush();
  const params = new URLSearchParams(location.search);
  const openId = params.get('chat');
  const openTeamId = params.get('team');
  if (openId || openTeamId) history.replaceState(null, '', '/');
  if (openId) openChat(openId).catch(() => {});
  if (openTeamId) openTeam(openTeamId).catch(() => {});
  loadTeam().catch(() => {});

  socket = io();
  socket.on('wa:status', renderWa);
  socket.on('message', ({ chat, message }) => {
    upsertChat(chat);
    if (state.current?.id === chat.id) {
      appendMessage(message);
      if (!message.from_me) api(`/api/chats/${encodeURIComponent(chat.id)}/messages`).catch(() => {}); // marca como lida
    }
  });
  socket.on('chat', (chat) => {
    upsertChat(chat);
    if (state.current?.id === chat.id) { state.current = chat; renderHeader(); }
  });
  socket.on('connect', () => { loadChats(); loadTeam().catch(() => {}); });
  socket.on('team', ({ channel, message }) => {
    if (state.teamCurrent === channel && !document.hidden) {
      appendTeamMessage(message);
      api(`/api/team/${encodeURIComponent(channel)}/read`, { method: 'POST' }).catch(() => {});
    }
    clearTimeout(state.teamTimer);
    state.teamTimer = setTimeout(() => loadTeam().catch(() => {}), 300);
  });
}

// ---------------- notificações (Web Push) ----------------
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && !!window.Notification;
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;

function urlB64ToUint8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function currentSub() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function setupPush() {
  const bell = $('#btnBell');
  if (!pushSupported()) {
    bell.title = isIos && !isStandalone ? 'No iPhone, instale o app na Tela de Início para receber notificações' : 'Este navegador não suporta notificações';
    return;
  }
  const sub = await currentSub().catch(() => null);
  const on = !!sub && Notification.permission === 'granted';
  if (on) api('/api/push/subscribe', { method: 'POST', body: sub.toJSON() }).catch(() => {}); // garante o vínculo com o usuário atual
  bell.textContent = on ? '🔔' : '🔕';
  bell.title = on ? 'Notificações ativadas (clique para desativar)' : 'Ativar notificações';
}
$('#btnBell').onclick = () => {
  if (!pushSupported()) {
    alert(isIos && !isStandalone
      ? 'No iPhone as notificações só funcionam com o app instalado: abra no Safari, toque em Compartilhar › Adicionar à Tela de Início, abra o ZapDesk pelo ícone verde e toque no sino de novo.'
      : 'Este navegador não suporta notificações. Use o Chrome, o Edge ou o Safari (iPhone: app instalado na Tela de Início).');
    return;
  }
  // O iPhone só mostra o pedido de permissão se ele for feito logo no toque, antes de qualquer espera
  const permAsk = Notification.permission === 'granted' ? Promise.resolve('granted') : Notification.requestPermission();
  action(async () => {
    const perm = await permAsk;
    if (perm !== 'granted') {
      throw new Error(isIos
        ? 'As notificações estão bloqueadas. No iPhone, vá em Ajustes › Notificações › ZapDesk e ative "Permitir Notificações". Depois toque no sino de novo.'
        : 'As notificações estão bloqueadas para este site. Libere nas configurações do navegador (cadeado ao lado do endereço) e toque no sino de novo.');
    }
    const existing = await currentSub();
    if (existing && $('#btnBell').textContent === '🔔') {
      await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: existing.endpoint } });
      await existing.unsubscribe();
      return setupPush();
    }
    const { key } = await api('/api/push/key');
    const reg = await navigator.serviceWorker.ready;
    const sub = existing || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(key) });
    await api('/api/push/subscribe', { method: 'POST', body: sub.toJSON() });
    await setupPush();
    alert('Notificações ativadas neste aparelho.');
  });
};
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.type === 'open-chat' && e.data.chatId) openChat(e.data.chatId).catch(() => {});
  if (e.data?.type === 'open-team' && e.data.team) openTeam(e.data.team).catch(() => {});
});

// ---------------- WhatsApp status ----------------
const WA_LABEL = { conectado: 'Conectado', conectando: 'Conectando…', reconectando: 'Reconectando…', aguardando_qr: 'Ler QR Code', desconectado: 'Desconectado' };
function renderWa(s) {
  if (!s) return;
  const b = $('#waBadge');
  b.textContent = WA_LABEL[s.status] || s.status;
  b.className = `badge ${s.status === 'conectado' ? 'ok' : 'warn'}`;
  $('#waStatus').textContent = `${WA_LABEL[s.status] || s.status}${s.me ? ` (${fmtPhone(s.me)})` : ''}`;
  $('#waQr').classList.toggle('hidden', !s.qr);
  if (s.qr) $('#waQr').src = s.qr;
  $('#btnWaLogout').classList.toggle('hidden', s.status !== 'conectado');
  $('#pairForm').classList.toggle('hidden', s.status !== 'aguardando_qr');
  if (s.status === 'conectado') $('#pairCode').textContent = '';
}

// ---------------- lista de conversas ----------------
let searchTimer;
$('#search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadChats, 250); });
$$('#tabs button').forEach((b) => b.onclick = () => {
  $$('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
  state.filter = b.dataset.filter;
  loadChats();
});

async function loadChats() {
  const { chats, counts } = await api(`/api/chats?filter=${state.filter}&q=${encodeURIComponent($('#search').value)}`);
  state.chats = chats;
  for (const [k, v] of Object.entries(counts)) {
    const el = $(`[data-count="${k}"]`);
    if (el) el.textContent = v ? `(${v})` : '';
  }
  renderList();
}

const inMyQueue = (c) => state.me.role === 'admin' || !state.me.departments?.length || !c.department_id || state.me.departments.includes(c.department_id);
function matchesFilter(c) {
  if (state.filter === 'fila') return c.status === 'fila' && !c.bot_state && inMyQueue(c);
  if (state.filter === 'minhas') return c.status === 'atendimento' && c.assigned_to === state.me.id;
  if (state.filter === 'todas') return c.status !== 'fechada';
  return c.status === 'fechada';
}

let countsTimer;
function upsertChat(chat) {
  state.chats = state.chats.filter((c) => c.id !== chat.id);
  if (matchesFilter(chat)) state.chats.unshift(chat);
  state.chats.sort((a, b) => (b.last_at || 0) - (a.last_at || 0));
  renderList();
  clearTimeout(countsTimer);
  countsTimer = setTimeout(loadChats, 800); // atualiza contadores das abas
}

function renderList() {
  $('#chatList').innerHTML = state.chats.map((c) => `
    <li data-id="${esc(c.id)}" class="${state.current?.id === c.id ? 'active' : ''}">
      <div class="avatar">${esc(chatName(c).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1).toUpperCase() || '#')}</div>
      <div class="li-body">
        <div class="li-top"><strong>${esc(chatName(c))}</strong><small>${time(c.last_at)}</small></div>
        <div class="li-bottom">
          <span class="preview">${esc(c.last_message || '')}</span>
          ${c.unread ? `<span class="unread">${c.unread}</span>` : ''}
        </div>
        <div>${c.department_name ? `<span class="dept-chip">${esc(c.department_name)}</span>` : ''}${c.bot_state ? '<small class="waiting-bot">Escolhendo setor no menu…</small>' : ''}${c.assigned_name && state.filter !== 'minhas' ? `<small class="assigned">👤 ${esc(c.assigned_name)}</small>` : ''}</div>
      </div>
    </li>`).join('') || '<li class="muted none">Nenhuma conversa</li>';
}
$('#chatList').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-id]');
  if (li) openChat(li.dataset.id);
});

// ---------------- conversa aberta ----------------
async function openChat(id) {
  const { chat, messages } = await api(`/api/chats/${encodeURIComponent(id)}/messages`);
  state.current = chat;
  state.teamCurrent = null;
  $('#teamView').classList.add('hidden');
  if (state.noteMode) setNoteMode(false);
  $('#emptyState').classList.add('hidden');
  $('#convView').classList.remove('hidden');
  $('#conversation').classList.add('open');
  $('#summaryBox').classList.add('hidden');
  $('#messages').innerHTML = '';
  messages.forEach(appendMessage);
  renderHeader();
  renderList();
  $('#text').focus();
}
$('#btnBack').onclick = () => { $('#conversation').classList.remove('open'); state.current = null; renderList(); };

function renderHeader() {
  const c = state.current;
  $('#convName').textContent = chatName(c);
  const status = { fila: 'Na fila', atendimento: `Com ${c.assigned_name || '—'}`, fechada: 'Finalizada' }[c.status];
  $('#convInfo').textContent = [fmtPhone(c.phone), c.department_name, c.bot_state ? 'Escolhendo setor no menu' : status].filter(Boolean).join(' · ');
  $('#btnTake').classList.toggle('hidden', c.status === 'atendimento' && c.assigned_to === state.me.id);
  $('#btnClose').classList.toggle('hidden', c.status === 'fechada');
  $('#transferSel').innerHTML = '<option value="">Transferir…</option><option value="fila">↩ Devolver para a fila</option>' +
    `<optgroup label="Para um setor">${(state.departments || []).filter((d) => d.active).map((d) => `<option value="d${d.id}">${esc(d.name)}</option>`).join('')}</optgroup>` +
    `<optgroup label="Para um colega">${state.users.filter((u) => u.active && u.id !== c.assigned_to).map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</optgroup>`;
}

function appendMessage(m) {
  const box = $('#messages');
  if ($(`[data-mid="${CSS.escape(m.id)}"]`, box)) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 150;
  const div = document.createElement('div');
  div.dataset.mid = m.id;
  if (m.type === 'system') {
    div.className = 'msg system';
    div.textContent = `${m.body} · ${fullTime(m.ts)}`;
  } else if (m.type === 'note') {
    div.className = 'msg note';
    div.innerHTML = `<div class="who">📝 Nota interna${m.user_name ? ` · ${esc(m.user_name)}` : ''}</div><div class="body">${fmt(m.body)}</div><div class="ts">${fullTime(m.ts)}</div>`;
  } else {
    div.className = `msg ${m.from_me ? 'out' : 'in'}`;
    const src = m.media_file ? `/media/${encodeURIComponent(m.media_file)}` : null;
    let media = '';
    if (m.type === 'image' && src) media = `<a href="${src}" target="_blank"><img src="${src}" loading="lazy"></a>`;
    else if (m.type === 'sticker' && src) media = `<img class="sticker" src="${src}" loading="lazy">`;
    else if (m.type === 'audio' && src) media = `<audio controls preload="none" src="${src}"></audio>`;
    else if (m.type === 'video' && src) media = `<video controls preload="metadata" src="${src}"></video>`;
    else if (m.type === 'document' && src) media = `<a class="doc" href="${src}?name=${encodeURIComponent(m.media_name || 'arquivo')}">📄 ${esc(m.media_name || 'arquivo')}</a>`;
    else if (m.type !== 'text' && !src) media = `<em class="muted">[${{ image: 'Imagem', audio: 'Áudio', video: 'Vídeo', document: 'Documento', sticker: 'Figurinha' }[m.type] || 'Mídia'} não disponível]</em>`;
    div.innerHTML = `
      ${m.from_me && m.user_name ? `<div class="who">${esc(m.user_name)}</div>` : ''}
      ${m.from_me && !m.user_name && m.author ? `<div class="who">🤖 ${esc(m.author)}</div>` : ''}
      ${!m.from_me && m.author ? `<div class="who">${esc(m.author)}</div>` : ''}
      ${media}
      ${m.body ? `<div class="body">${fmt(m.body)}</div>` : ''}
      <div class="ts">${fullTime(m.ts)}</div>`;
  }
  box.appendChild(div);
  if (nearBottom || m.from_me) box.scrollTop = box.scrollHeight;
}

// ---------------- ações ----------------
const chatUrl = (p) => `/api/chats/${encodeURIComponent(state.current.id)}/${p}`;
async function action(fn) { try { await fn(); } catch (err) { alert(err.message); } }

$('#btnTake').onclick = () => action(async () => { state.current = await api(chatUrl('assign'), { method: 'POST', body: {} }); renderHeader(); });
$('#btnClose').onclick = () => action(async () => {
  if (!confirm('Finalizar este atendimento? O cliente recebe a mensagem de encerramento, se estiver ligada.')) return;
  await api(chatUrl('close'), { method: 'POST' });
  $('#btnBack').click();
});
$('#transferSel').onchange = (e) => action(async () => {
  const v = e.target.value; e.target.value = '';
  if (!v) return;
  const body = v === 'fila' ? { user_id: null } : v.startsWith('d') ? { department_id: Number(v.slice(1)) } : { user_id: Number(v) };
  state.current = await api(chatUrl('assign'), { method: 'POST', body });
  renderHeader();
});
$('#convName').ondblclick = () => action(async () => {
  const name = prompt('Nome do contato:', state.current.name || '');
  if (name !== null) { state.current = await api(chatUrl('rename'), { method: 'POST', body: { name } }); renderHeader(); }
});

// Claude
$('#btnSuggest').onclick = () => action(async () => {
  const btn = $('#btnSuggest');
  btn.disabled = true; btn.textContent = '✨ Pensando…';
  try {
    const { text } = await api(chatUrl('ai/suggest'), { method: 'POST', body: { instruction: $('#aiInstruction').value } });
    $('#text').value = text;
    $('#text').focus();
  } finally { btn.disabled = false; btn.textContent = '✨ Sugerir resposta'; }
});
$('#btnSummary').onclick = () => action(async () => {
  const box = $('#summaryBox');
  box.classList.remove('hidden');
  box.textContent = '✨ Resumindo…';
  try {
    const { text } = await api(chatUrl('ai/summary'), { method: 'POST' });
    box.innerHTML = `<button class="icon" onclick="this.parentElement.classList.add('hidden')">✕</button>${fmt(text)}`;
  } catch (err) { box.classList.add('hidden'); throw err; }
});

// Envio
function renderQuick() {
  $('#quickSel').innerHTML = '<option value="">Respostas rápidas</option>' + state.quick.map((q) => `<option value="${q.id}">${esc(q.shortcut)}</option>`).join('');
}
$('#quickSel').onchange = (e) => {
  const q = state.quick.find((x) => String(x.id) === e.target.value);
  if (q) { $('#text').value = q.text; $('#text').focus(); }
  e.target.value = '';
};
$('#fileInput').onchange = (e) => {
  state.file = e.target.files[0] || null;
  $('#fileChip').classList.toggle('hidden', !state.file);
  if (state.file) $('#fileChip').innerHTML = `📎 ${esc(state.file.name)} <button type="button" class="icon" id="rmFile">✕</button>`;
};
$('#fileChip').addEventListener('click', (e) => {
  if (e.target.id === 'rmFile') { state.file = null; $('#fileInput').value = ''; $('#fileChip').classList.add('hidden'); }
});
$('#text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#composer').requestSubmit(); }
});
$('#composer').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('#text').value.trim();
  if (state.noteMode) {
    if (!text) return;
    return action(async () => {
      const msg = await api(chatUrl('notes'), { method: 'POST', body: { text } });
      appendMessage(msg);
      $('#text').value = '';
      setNoteMode(false);
    });
  }
  if (!text && !state.file) return;
  action(async () => {
    const fd = new FormData();
    fd.append('text', text);
    if (state.file) fd.append('file', state.file);
    const btn = $('#composer button[type=submit]');
    btn.disabled = true;
    try {
      const msg = await api(chatUrl('messages'), { method: 'POST', body: fd });
      appendMessage(msg);
      $('#text').value = ''; $('#aiInstruction').value = '';
      $('#rmFile')?.click();
    } finally { btn.disabled = false; }
  });
});

// ---------------- nota interna ----------------
function setNoteMode(on) {
  state.noteMode = on;
  $('#btnNote').setAttribute('aria-pressed', String(on));
  $('#composer').classList.toggle('note-mode', on);
  $('#noteHint').classList.toggle('hidden', !on);
  $('#text').placeholder = on ? 'Escreva a nota interna (só a equipe vê)' : 'Digite a mensagem (Enter envia, Shift+Enter quebra linha)';
  $('#composer button[type=submit]').textContent = on ? 'Salvar nota' : 'Enviar';
  $('#text').focus();
}
$('#btnNote').onclick = () => setNoteMode(!state.noteMode);

// ---------------- chat da equipe ----------------
async function loadTeam() {
  state.teamChannels = await api('/api/team');
  const total = state.teamChannels.reduce((n, c) => n + c.unread, 0);
  $('#teamBadge').textContent = total > 99 ? '99+' : total;
  $('#teamBadge').classList.toggle('hidden', !total);
  renderTeamList();
}
function renderTeamList() {
  $('#teamList').innerHTML = (state.teamChannels || []).map((c) => `
    <li data-team="${esc(c.id)}" class="${state.teamCurrent === c.id ? 'active' : ''}">
      <div class="avatar ${c.kind === 'geral' ? 'geral' : ''}">${c.kind === 'geral' ? '👥' : esc(c.name.slice(0, 1).toUpperCase())}</div>
      <div class="li-body">
        <div class="li-top"><strong>${esc(c.name)}</strong><small>${c.last ? time(c.last.ts) : ''}</small></div>
        <div class="li-bottom">
          <span class="preview">${c.last ? esc(`${c.kind === 'geral' ? `${c.last.user_name || ''}: ` : ''}${c.last.body}`) : '<em>Nenhuma mensagem</em>'}</span>
          ${c.unread ? `<span class="unread">${c.unread}</span>` : ''}
        </div>
      </div>
    </li>`).join('');
}
function showTeamSide(on) {
  state.mode = on ? 'team' : 'chats';
  $('#teamSide').classList.toggle('hidden', !on);
  ['#tabs', '#search', '#chatList'].forEach((s) => $(s).classList.toggle('hidden', on));
  if (on) loadTeam();
}
$('#btnTeam').onclick = () => showTeamSide(state.mode !== 'team');
$('#btnTeamClose').onclick = () => { showTeamSide(false); closeTeamView(); };
$('#teamList').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-team]');
  if (li) openTeam(li.dataset.team);
});
async function openTeam(channel) {
  if (state.mode !== 'team') showTeamSide(true);
  const msgs = await api(`/api/team/${encodeURIComponent(channel)}`);
  state.teamCurrent = channel;
  state.current = null;
  $('#emptyState').classList.add('hidden');
  $('#convView').classList.add('hidden');
  $('#teamView').classList.remove('hidden');
  $('#conversation').classList.add('open');
  const ch = (state.teamChannels || []).find((c) => c.id === channel);
  $('#teamTitle').textContent = ch?.name || 'Equipe';
  $('#teamInfo').textContent = channel === 'geral' ? 'Todos os atendentes veem' : 'Conversa direta, só vocês dois veem';
  $('#teamMsgs').innerHTML = '';
  msgs.forEach(appendTeamMessage);
  loadTeam();
  renderList();
  $('#teamText').focus();
}
function closeTeamView() {
  state.teamCurrent = null;
  $('#teamView').classList.add('hidden');
  $('#conversation').classList.remove('open');
  if (!state.current) $('#emptyState').classList.remove('hidden');
  renderTeamList();
}
$('#btnTeamBack').onclick = closeTeamView;
function appendTeamMessage(m) {
  const box = $('#teamMsgs');
  if ($(`[data-tid="${m.id}"]`, box)) return;
  const mine = m.user_id === state.me.id;
  const div = document.createElement('div');
  div.dataset.tid = m.id;
  div.className = `msg ${mine ? 'team-out' : 'team-in'}`;
  div.innerHTML = `${!mine ? `<div class="who">${esc(m.user_name || 'Usuário removido')}</div>` : ''}<div class="body">${fmt(m.body)}</div><div class="ts">${fullTime(m.ts)}</div>`;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}
$('#teamText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#teamComposer').requestSubmit(); }
});
$('#teamComposer').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('#teamText').value.trim();
  if (!text || !state.teamCurrent) return;
  action(async () => {
    const m = await api(`/api/team/${encodeURIComponent(state.teamCurrent)}`, { method: 'POST', body: { text } });
    appendTeamMessage(m);
    $('#teamText').value = '';
  });
});

// Ao voltar para o app, recarrega o canal aberto (mensagens que chegaram em segundo plano)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.teamCurrent) openTeam(state.teamCurrent).catch(() => {});
});

// ---------------- nova conversa ----------------
$('#btnNew').onclick = () => { $('#newMsg').textContent = ''; $('#newDlg').showModal(); };
$('#newForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const chat = await api('/api/chats/new', { method: 'POST', body: { phone: f.get('phone'), name: f.get('name') } });
    $('#newDlg').close(); e.target.reset();
    openChat(chat.id);
  } catch (err) { $('#newMsg').textContent = err.message; }
});

// ---------------- configurações ----------------
$$('dialog [data-close]').forEach((b) => b.onclick = () => b.closest('dialog').close());
$$('#adminTabs button').forEach((b) => b.onclick = () => showPane(b.dataset.pane));
function showPane(id) {
  $$('#adminTabs button').forEach((x) => x.classList.toggle('active', x.dataset.pane === id));
  $$('#adminDlg .pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
}
$('#btnAdmin').onclick = async () => {
  $('#adminDlg').showModal();
  if (state.me.role !== 'admin') return showPane('panePass');
  showPane('paneWa');
  renderWa(await api('/api/whatsapp'));
  renderUsers();
  renderQuickAdmin();
  const s = await api('/api/settings');
  $('#settingsForm [name=company_context]').value = s.company_context || '';
  $('#settingsForm [name=sign_messages]').checked = s.sign_messages;
  $('#settingsForm [name=include_groups]').checked = s.include_groups;
  $('#settingsForm [name=ai_model]').value = s.ai_model || 'economico';
  $('#settingsForm [name=anthropic_api_key]').value = '';
  $('#settingsForm [name=anthropic_api_key]').placeholder = s.has_api_key ? '•••••••• (chave cadastrada; cole outra para trocar)' : 'sk-ant-...';
  fillBot(s);
  renderBackup();
};

// ---------------- setores e robô ----------------
const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
function fillBot(s) {
  const f = $('#botForm');
  for (const k of ['menu_enabled', 'hours_enabled', 'closing_enabled']) f[k].checked = !!s[k];
  for (const k of ['menu_text', 'msg_dept_chosen', 'msg_after_hours', 'msg_closing']) f[k].value = s[k] || '';
  f.start.value = s.hours?.start || '08:00';
  f.end.value = s.hours?.end || '18:00';
  $('#hoursDays').innerHTML = DAYS.map((d, i) => `<label class="check"><input type="checkbox" name="day" value="${i}" ${s.hours?.days?.includes(i) ? 'checked' : ''}/> ${d}</label>`).join('');
  $('#openNow').textContent = s.open_now ? '· agora: dentro do horário' : '· agora: fora do horário';
  renderDepts();
}
function renderDepts() {
  $('#deptList').innerHTML = (state.departments || []).map((d) => `
    <li><span class="num">${d.position}</span><input type="text" value="${esc(d.name)}" data-dept-name="${d.id}" />
      <label class="check"><input type="checkbox" data-dept-active="${d.id}" ${d.active ? 'checked' : ''}/> ativo</label></li>`).join('');
  updateMenuPreview();
}
function updateMenuPreview() {
  const list = (state.departments || []).filter((d) => d.active).map((d) => `*${d.position}* - ${d.name}`).join('\n');
  $('#menuPreview').innerHTML = fmt(`${$('#botForm').menu_text.value}\n\n${list}`);
}
$('#botForm').menu_text.addEventListener('input', updateMenuPreview);
$('#deptList').addEventListener('change', (e) => action(async () => {
  const id = e.target.dataset.deptName || e.target.dataset.deptActive;
  if (!id) return;
  const body = e.target.dataset.deptName ? { name: e.target.value } : { active: e.target.checked };
  state.departments = await api(`/api/departments/${id}`, { method: 'PATCH', body });
  renderDepts();
}));
$('#btnAddDept').onclick = () => action(async () => {
  const name = $('#newDept').value.trim();
  if (!name) return;
  state.departments = await api('/api/departments', { method: 'POST', body: { name } });
  $('#newDept').value = '';
  renderDepts();
});
$('#botForm').addEventListener('submit', (e) => action(async () => {
  e.preventDefault();
  const f = e.target;
  await api('/api/settings', { method: 'PUT', body: {
    menu_enabled: f.menu_enabled.checked, hours_enabled: f.hours_enabled.checked, closing_enabled: f.closing_enabled.checked,
    menu_text: f.menu_text.value, msg_dept_chosen: f.msg_dept_chosen.value, msg_after_hours: f.msg_after_hours.value, msg_closing: f.msg_closing.value,
    hours: { days: $$('#hoursDays input:checked').map((i) => Number(i.value)), start: f.start.value, end: f.end.value },
  } });
  fillBot(await api('/api/settings'));
  $('#botMsg').textContent = 'Salvo!';
  setTimeout(() => $('#botMsg').textContent = '', 2000);
}));

// ---------------- backup ----------------
async function renderBackup() {
  const s = await api('/api/backup');
  const l = s.last;
  $('#backupStatus').innerHTML = l
    ? `Último backup: <b>${new Date(l.at).toLocaleString('pt-BR')}</b> · ${l.local ? 'cópia no servidor ✅' : 'cópia no servidor ❌'}${l.dropbox ? ` · Dropbox ${l.dropbox === 'ok' ? '✅' : '❌'}` : ''}${l.error ? `<br><span class="error">${esc(l.error)}</span>` : ''}`
    : 'Nenhum backup feito ainda. O primeiro acontece hoje a partir das 3h, ou clique em "Fazer backup agora".';
  $('#dbxOn').classList.toggle('hidden', !s.dropbox_connected);
  $('#dbxOff').classList.toggle('hidden', s.dropbox_connected);
  if (s.dropbox_app_key && !$('#dbxKey').value) $('#dbxKey').value = s.dropbox_app_key;
}
$('#btnBackupNow').onclick = () => action(async () => {
  $('#btnBackupNow').disabled = true;
  try { await api('/api/backup/run', { method: 'POST' }); await renderBackup(); } finally { $('#btnBackupNow').disabled = false; }
});
$('#btnDbxStart').onclick = () => action(async () => {
  const { url } = await api('/api/backup/dropbox/start', { method: 'POST', body: { app_key: $('#dbxKey').value } });
  $('#dbxLink').href = url;
  $('#dbxCodeRow').classList.remove('hidden');
  window.open(url, '_blank', 'noopener');
});
$('#btnDbxFinish').onclick = () => action(async () => {
  const r = await api('/api/backup/dropbox/finish', { method: 'POST', body: { code: $('#dbxCode').value } });
  $('#dbxCode').value = '';
  $('#dbxCodeRow').classList.add('hidden');
  await renderBackup();
  $('#backupMsg').textContent = r.dropbox === 'ok' ? 'Dropbox conectado e primeiro backup enviado!' : 'Dropbox conectado, mas o primeiro envio falhou. Veja a mensagem acima.';
});
$('#btnDbxOff').onclick = () => action(async () => {
  await api('/api/backup/dropbox/disconnect', { method: 'POST' });
  await renderBackup();
});

$('#pairForm').addEventListener('submit', (e) => action(async () => {
  e.preventDefault();
  const { code } = await api('/api/whatsapp/pair', { method: 'POST', body: { phone: e.target.phone.value } });
  $('#pairCode').textContent = code;
}));
$('#btnWaLogout').onclick = () => action(async () => {
  if (confirm('Desconectar o número? Será preciso ler o QR Code de novo.')) await api('/api/whatsapp/logout', { method: 'POST' });
});

async function renderUsers() {
  state.users = await api('/api/users');
  state.departments = await api('/api/departments');
  const depts = state.departments.filter((d) => d.active);
  $('#usersTable').innerHTML = '<tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>Setores <small class="muted">(nenhum = todos)</small></th><th></th></tr>' + state.users.map((u) => `
    <tr class="${u.active ? '' : 'inactive'}">
      <td>${esc(u.name)}</td><td>${esc(u.username)}</td><td>${u.role === 'admin' ? 'Admin' : 'Atendente'}</td>
      <td>${depts.map((d) => `<button type="button" class="dept-toggle ${u.departments?.includes(d.id) ? 'on' : ''}" data-user="${u.id}" data-dept="${d.id}">${esc(d.name.split(' (')[0])}</button>`).join('')}</td>
      <td class="row">
        <button class="btn small" data-act="name" data-id="${u.id}" data-name="${esc(u.name)}">Nome</button>
        ${u.id === state.me.id ? '' : `
          <button class="btn small" data-act="pass" data-id="${u.id}">Senha</button>
          <button class="btn small" data-act="toggle" data-id="${u.id}" data-active="${u.active}">${u.active ? 'Desativar' : 'Ativar'}</button>`}
      </td>
    </tr>`).join('');
}
$('#usersTable').addEventListener('click', (e) => action(async () => {
  const t = e.target.closest('button[data-dept]');
  if (t) {
    const u = state.users.find((x) => x.id === Number(t.dataset.user));
    const id = Number(t.dataset.dept);
    const ids = u.departments.includes(id) ? u.departments.filter((d) => d !== id) : [...u.departments, id];
    await api(`/api/users/${u.id}/departments`, { method: 'PUT', body: { ids } });
    return renderUsers();
  }
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  if (b.dataset.act === 'name') {
    const name = prompt('Novo nome (aparece na assinatura das mensagens):', b.dataset.name);
    if (name && name.trim()) {
      await api(`/api/users/${b.dataset.id}`, { method: 'PATCH', body: { name: name.trim() } });
      if (Number(b.dataset.id) === state.me.id) { state.me.name = name.trim(); $('#meName').textContent = state.me.name; }
    }
  } else if (b.dataset.act === 'pass') {
    const password = prompt('Nova senha:');
    if (password) await api(`/api/users/${b.dataset.id}`, { method: 'PATCH', body: { password } });
  } else {
    await api(`/api/users/${b.dataset.id}`, { method: 'PATCH', body: { active: b.dataset.active !== '1' } });
  }
  renderUsers();
}));
$('#userForm').addEventListener('submit', (e) => action(async () => {
  e.preventDefault();
  await api('/api/users', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
  e.target.reset();
  renderUsers();
}));

async function renderQuickAdmin() {
  state.quick = await api('/api/quick-replies');
  renderQuick();
  $('#quickList').innerHTML = state.quick.map((q) => `
    <li><div><strong>${esc(q.shortcut)}</strong><br><span class="muted">${esc(q.text)}</span></div>
    <button class="btn small danger" data-del="${q.id}">Excluir</button></li>`).join('') || '<li class="muted">Nenhuma resposta cadastrada</li>';
}
$('#quickList').addEventListener('click', (e) => action(async () => {
  const id = e.target.dataset.del;
  if (id) { await api(`/api/quick-replies/${id}`, { method: 'DELETE' }); renderQuickAdmin(); }
}));
$('#quickForm').addEventListener('submit', (e) => action(async () => {
  e.preventDefault();
  await api('/api/quick-replies', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
  e.target.reset();
  renderQuickAdmin();
}));

$('#settingsForm').addEventListener('submit', (e) => action(async () => {
  e.preventDefault();
  await api('/api/settings', { method: 'PUT', body: {
    company_context: e.target.company_context.value,
    sign_messages: e.target.sign_messages.checked,
    include_groups: e.target.include_groups.checked,
    anthropic_api_key: e.target.anthropic_api_key.value || undefined,
    ai_model: e.target.ai_model.value,
  } });
  $('#settingsMsg').textContent = 'Salvo!';
  setTimeout(() => $('#settingsMsg').textContent = '', 2000);
}));
$('#passForm').addEventListener('submit', (e) => action(async () => {
  e.preventDefault();
  await api(`/api/users/${state.me.id}`, { method: 'PATCH', body: { password: e.target.password.value } });
  e.target.reset();
  $('#passMsg').textContent = 'Senha alterada!';
}));

start();
