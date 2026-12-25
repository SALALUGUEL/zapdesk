const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const state = { me: null, filter: 'fila', chats: [], current: null, users: [], quick: [], file: null };

async function api(url, opts = {}) {
  const isForm = opts.body instanceof FormData;
  const fichaLida = String(url).split('?')[0], versaoLida = opts.method === 'PUT' && opts.versao !== false ? API_VERSOES.get(fichaLida) : null; // 212
  const res = await fetch(url, {
    ...opts,
    headers: { ...(isForm || !opts.body ? {} : { 'Content-Type': 'application/json' }), ...(versaoLida ? { 'X-Versao-Lida': versaoLida } : {}) },
    body: isForm || !opts.body ? opts.body : JSON.stringify(opts.body),
  });
  if (res.status === 401 && url !== '/api/login' && url !== '/api/accounts/add') { showLogin(); throw new Error('Faça login'); }
  const data = await res.json().catch(() => ({}));
  // 212: fichas críticas (cliente, carro, reserva, OS) devolvem a "versão" lida; ao salvar, a tela manda a versão de volta e
  // o servidor avisa se outra pessoa alterou no meio-tempo. O aviso sai UMA vez: salvar de novo sem reabrir grava por cima.
  const versaoNova = res.headers.get('X-Versao');
  if (res.status === 409 && data.code === 'ALTERADO_POR_OUTRA_PESSOA') { API_VERSOES.delete(fichaLida); setTimeout(() => dsAlert({ titulo: 'Alterada por outra pessoa', texto: data.error, tipo: 'warn' }), 0); } else if (versaoNova) API_VERSOES.set(fichaLida, versaoNova);
  if (!res.ok) throw Object.assign(new Error(data.error || 'Erro'), { data });
  const licAviso = res.headers.get('X-Licenciamento-Aviso'); if (licAviso) setTimeout(() => dsAlert({ titulo: 'Limite do plano', texto: decodeURIComponent(licAviso), tipo: 'warn' }), 0); // 126: limite do plano do licenciado (modo "só avisar")
  return data;
}

// 212: versão lida de cada ficha (caminho → versão). Fica numa constante própria, e não pendurada na função: outras telas
// trocam window.api por uma função que embrulha esta (filtro regional, frente 183) e a propriedade se perderia.
const API_VERSOES = new Map();
api.versoes = API_VERSOES;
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
const isWebJid = (id) => String(id || '').endsWith('@web');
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
    const body = { username: f.get('username'), password: f.get('password') };
    if (!$('#loginCode').classList.contains('hidden')) body.code = f.get('code'); // M20: só para quem ligou a 2FA
    await api('/api/login', { method: 'POST', body });
    start(true);

// Permite instalar o painel como aplicativo (celular e computador)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  } catch (err) {
    $('#loginError').textContent = err.message;
    if (err.data?.need_2fa) { $('#loginCode').classList.remove('hidden'); $('#loginCode').required = true; $('#loginCode').focus(); }
    if (err.data?.need_2fa && window.login2faHint) window.login2faHint(err.data); // 080: código pelo WhatsApp — reenviar/recuperação (public/compliance.js)
    if (err.data?.need_2fa_setup && window.login2faSetup) window.login2faSetup({ username: f.get('username'), password: f.get('password') }, err.data); // 082: 2FA obrigatória (public/compliance.js)
  }
});
$('#btnLogout').onclick = () => logout(false);
async function logout(all) {
  // Se não sobra outra conta neste aparelho, para de notificar (com outra conta, as notificações passam para ela)
  let others = 0;
  try { others = (await api('/api/accounts')).filter((a) => !a.current).length; } catch { /* segue */ }
  if (all || !others) {
    try {
      const sub = pushSupported() ? await currentSub() : null;
      if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
    } catch { /* segue com o logout */ }
  }
  await api('/api/logout', { method: 'POST', body: { all: !!all } });
  location.reload();
}

// ---------------- início ----------------
let socket;
async function start(depoisDoLogin = false) {
  try { state.me = await api('/api/me'); } catch (err) {
    showLogin();
    // Logo depois de entrar: em vez de voltar ao login sem dizer nada, mostra o motivo (o código já foi usado, então não adianta digitá-lo de novo)
    if (depoisDoLogin) $('#loginError').textContent = `O código foi aceito, mas o painel não abriu (${err.message === 'Faça login' ? 'o navegador não guardou a sessão: libere cookies para este site ou use uma janela anônima' : err.message}). Peça um código novo em "Reenviar código" e tente de novo.`;
    return;
  }
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#meName').textContent = state.me.name;
  if (state.me.server_time) state.clockSkew = state.me.server_time - Date.now() / 1000;
  initTopbar();
  document.body.classList.toggle('is-admin', state.me.role === 'admin');
  await window.empresaAtivaInit?.(state.me); // 111: seletor de empresa ativa
  if (state.me.atendimento === false) return window.empresaAtivaSemAtendimento?.(); // 111: conversas só na empresa principal
  if (!state.me.ai) { $('#btnSuggest').title = 'Cadastre a chave da Claude em Configurações'; }
  renderWa(state.me.whatsapp);
  state.myRequests = new Set(state.me.my_requests || []);
  await refreshMediaKey();
  setInterval(refreshMediaKey, 60 * 60 * 1000);
  loadRequests();
  [state.users, state.quick, state.departments] = await Promise.all([api('/api/users'), api('/api/quick-replies'), api('/api/departments')]);
  renderQuick();
  loadChats();
  setupPush();
  const params = new URLSearchParams(location.search);
  const openId = params.get('chat');
  const openTeamId = params.get('team');
  const openPortalId = params.get('portal');
  if (openId || openTeamId || openPortalId) history.replaceState(null, '', '/');
  if (openPortalId) setTimeout(() => openPortal({ id: openPortalId }), 500);
  if (openId) openChat(openId).catch(() => {});
  if (openTeamId) openTeam(openTeamId).catch(() => {});
  loadTeam().catch(() => {});

  socket = io();
  socket.on('wa:status', renderWa);
  socket.on('session:ended', () => { socket.disconnect(); showLogin(); }); // 105: sessão encerrada em outro lugar
  socket.on('broadcast', () => { if ($('#bcDlg').open) bcRefresh(); });
  socket.on('presence', (list) => { state.presence = new Map(list.map((p) => [p.id, p.status])); renderTeamList(); if (state.current && !state.current.locked) renderHeader(); });
  socket.on('message', ({ chat, message }) => {
    upsertChat(chat);
    if (!message.from_me && message.type !== 'system' && message.type !== 'note' && chat.bot_state !== 'awaiting' && chat.status !== 'fechada'
      && (chat.status === 'fila' ? inMyQueue(chat) : chat.assigned_to === state.me.id)
      && (document.hidden || state.current?.id !== chat.id)) ding();
    if (state.current?.id === chat.id) {
      appendMessage(message);
      if (!message.from_me) api(`/api/chats/${encodeURIComponent(chat.id)}/messages${document.hidden ? '?seen=0' : ''}`).catch(() => {}); // marca como lida
    }
  });
  socket.on('chat', (chat) => {
    upsertChat(chat);
    if (state.current?.id === chat.id) {
      if (chat.locked) showLocked(chat);
      else if (state.current.locked) openChat(chat.id).catch(() => {});
      else { state.current = chat; renderHeader(); }
    }
  });
  socket.on('chat-request', () => loadRequests());
  socket.on('msg-status', ({ messageId, chatId, status, error }) => {
    if (state.current?.id !== chatId) return;
    const t = $(`[data-mid="${CSS.escape(messageId)}"] .ticks`);
    if (t) t.outerHTML = ticks(status, error);
    const m = state.msgById?.get(messageId);
    if (m) { m.status = status; m.send_error = error || null; }
  });
  socket.on('msg-update', ({ chatId, message }) => { if (state.current?.id === chatId) replaceMessage(message); });
  socket.on('reaction', ({ messageId, chatId, reaction }) => {
    if (state.current?.id !== chatId) return;
    const el = $(`[data-mid="${CSS.escape(messageId)}"]`);
    if (!el) return;
    $('.reaction', el)?.remove();
    if (reaction) el.insertAdjacentHTML('beforeend', `<span class="reaction">${esc(reaction)}</span>`);
  });
  socket.on('chat-request-decided', (r) => {
    loadRequests();
    if (r.from_user !== state.me.id) return;
    state.myRequests.delete(r.chat_id);
    const name = r.chat_name || fmtPhone(r.chat_phone);
    if (r.status === 'aprovada') { toast(`✅ ${name}: conversa liberada para você`); loadChats(); if (state.current?.id === r.chat_id) openChat(r.chat_id).catch(() => {}); }
    else { toast(`❌ ${name}: pedido recusado`); if (state.current?.id === r.chat_id) showLocked(state.current); renderList(); }
  });
  socket.on('connect', () => { loadChats(); loadTeam().catch(() => {}); });
  socket.on('team-refresh', async () => {
    await loadTeam().catch(() => {});
    if (state.teamCurrent?.startsWith('g:')) {
      const ch = (state.teamChannels || []).find((c) => c.id === state.teamCurrent);
      if (!ch) { closeTeamView(); toast('Você não faz mais parte deste grupo'); }
      else { $('#teamTitle').textContent = ch.name; $('#teamInfo').textContent = `Grupo · ${ch.members_count} participantes`; }
    }
  });
  socket.on('portal', (d) => portalLive(d));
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
  $('.ri', bell).textContent = on ? '🔔' : '🔕';
  $('#tbBell').textContent = on ? '🔔' : '🔕'; $('#tbBell').title = on ? 'Notificações ativadas (clique para desativar)' : 'Ativar notificações';
  bell.dataset.on = on ? '1' : '';
  bell.title = on ? 'Notificações ativadas (clique para desativar)' : 'Ativar notificações';
  $('#moreBell').textContent = on ? '🔔 Notificações ativadas (desativar)' : '🔕 Ativar notificações';
}
$('#btnBell').onclick = () => {
  if (!pushSupported()) {
    dsAlert({ titulo: 'Notificações', tipo: 'warn', texto: isIos && !isStandalone
      ? 'No iPhone as notificações só funcionam com o app instalado: abra no Safari, toque em Compartilhar › Adicionar à Tela de Início, abra o ZapDesk pelo ícone verde e toque no sino de novo.'
      : 'Este navegador não suporta notificações. Use o Chrome, o Edge ou o Safari (iPhone: app instalado na Tela de Início).' });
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
    if (existing && $('#btnBell').dataset.on === '1') {
      await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: existing.endpoint } });
      await existing.unsubscribe();
      return setupPush();
    }
    const { key } = await api('/api/push/key');
    const reg = await navigator.serviceWorker.ready;
    const sub = existing || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(key) });
    await api('/api/push/subscribe', { method: 'POST', body: sub.toJSON() });
    await setupPush();
    dsToast('Notificações ativadas neste aparelho.');
  });
};
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.type === 'open-chat' && e.data.chatId) openChat(e.data.chatId).catch(() => {});
  if (e.data?.type === 'open-team' && e.data.team) openTeam(e.data.team).catch(() => {});
  if (e.data?.type === 'open-portal' && e.data.id) openPortal({ id: e.data.id });
});

// ---------------- WhatsApp status ----------------
// 201 (P-200d): situação do WhatsApp por extenso na Transmissão (antes saía o código "aguardando_qr")
const WA_SITUACAO = { conectando: 'conectando…', reconectando: 'reconectando…', aguardando_qr: 'aguardando a leitura do QR Code', desconectado: 'desconectado' };
const WA_LABEL = { conectado: 'Conectado', conectando: 'Conectando…', reconectando: 'Reconectando…', aguardando_qr: 'Ler QR Code', desconectado: 'Desconectado' };
function renderWa(s) {
  if (!s) return;
  const b = $('#waBadge');
  b.textContent = WA_LABEL[s.status] || s.status;
  b.className = `badge ${s.status === 'conectado' ? 'ok' : 'warn'}`;
  $('#waStatus').textContent = `${WA_LABEL[s.status] || s.status}${s.me ? ` (${fmtPhone(s.me)})` : ''}`
    + (s.history ? ` · ${s.history} mensagens antigas importadas (veja em Fechadas)` : '');
  if (s.status !== 'conectado' && s.lastClose) {
    $('#waStatus').textContent += ` · Última queda: ${new Date(s.lastClose.at * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} — ${s.lastClose.reason}${s.lastClose.code ? ` (código ${s.lastClose.code})` : ''}`;
  }
  if (s.history && state.filter === 'fechadas') { clearTimeout(renderWa.t); renderWa.t = setTimeout(loadChats, 1500); }
  $('#waQr').classList.toggle('hidden', !s.qr);
  if (s.qr) $('#waQr').src = s.qr;
  $('#btnWaLogout').classList.toggle('hidden', s.status !== 'conectado');
  $('#pairForm').classList.toggle('hidden', s.status !== 'aguardando_qr');
  if (s.status === 'conectado') $('#pairCode').textContent = '';
}

// ---------------- barra de cima ----------------
const PRES_LABEL = { online: 'Online', ausente: 'Ausente', offline: 'Offline' };
const PRES_ICON = { online: '🟢', ausente: '🟡', offline: '⚫' };
state.presence = new Map();
const presenceOf = (id) => state.presence.get(id) || 'offline';
function renderMyPresence(p) {
  state.me.presence = p;
  $('#meDot').className = `pdot ${p}`;
  $('#tbPresence').setAttribute('aria-checked', String(p === 'online'));
  $('#tbPresence').dataset.p = p;
  $('#tbPresenceLabel').textContent = PRES_LABEL[p];
  $$('#meMenu [data-presence]').forEach((b) => b.classList.toggle('on', b.dataset.presence === p));
}
async function setPresence(p) {
  const old = state.me.presence;
  renderMyPresence(p);
  try { await api('/api/me/presence', { method: 'PUT', body: { status: p } }); toast(`Você está ${PRES_LABEL[p].toLowerCase()}`); }
  catch (e) { renderMyPresence(old); toast(e.message || 'Não foi possível mudar o status'); }
}
function toggleMeMenu(open) {
  const m = $('#meMenu'); const on = open ?? m.classList.contains('hidden');
  m.classList.toggle('hidden', !on); $('#tbMe').setAttribute('aria-expanded', String(on));
  if (on) renderAccounts();
}
// ---------- trocar de conta sem sair (ex.: perfil de atendente e de administrador) ----------
const ROLE_LABEL = (r) => (r === 'admin' ? 'Administrador' : 'Operador');
async function renderAccounts() {
  let list = [];
  try { list = await api('/api/accounts'); } catch { return; }
  $('#meAccounts').innerHTML = list.map((a) => `
    <div class="acc ${a.current ? 'current' : ''}" ${a.current ? '' : `data-switch="${a.id}" role="menuitem" tabindex="0" title="Trocar para esta conta"`}>
      <span class="tb-av sm">${esc(a.name.trim().slice(0, 1).toUpperCase())}</span>
      <span class="acc-who"><b>${esc(a.name)}</b><small>${ROLE_LABEL(a.role)} · ${esc(a.username)}</small></span>
      ${a.current ? '<span class="acc-badge">ATUAL</span><span class="acc-check">✓</span>' : `<button type="button" class="acc-rm" data-accrm="${a.id}" title="Tirar esta conta deste aparelho">✕</button>`}
    </div>`).join('');
  $('#meAddAcc').classList.toggle('hidden', list.length >= 5);
}
async function switchAccount(id) {
  try {
    const r = await api('/api/accounts/switch', { method: 'POST', body: { user_id: id } });
    toast(`Entrando como ${r.name}…`);
    setTimeout(() => location.reload(), 300);
  } catch (e) { toast(e.message); renderAccounts(); }
}
$('#meAccounts').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-accrm]');
  if (rm) {
    e.stopPropagation();
    return action(async () => {
      if (!(await dsConfirm({ titulo: 'Tirar conta do aparelho', texto: 'Tirar esta conta deste aparelho? Para voltar a usar, será preciso entrar com usuário e senha.', confirmar: 'Tirar conta', perigo: true }))) return;
      await api('/api/accounts/remove', { method: 'POST', body: { user_id: Number(rm.dataset.accrm) } });
      renderAccounts();
    });
  }
  const sw = e.target.closest('[data-switch]');
  if (sw) { toggleMeMenu(false); switchAccount(Number(sw.dataset.switch)); }
});
$('#meAccounts').addEventListener('keydown', (e) => { const sw = e.target.closest('[data-switch]'); if (sw && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); sw.click(); } });
$('#meAddAcc').onclick = () => { toggleMeMenu(false); $('#accUser').value = ''; $('#accPass').value = ''; $('#accCode').value = ''; $('#accCode').classList.add('hidden'); $('#accError').textContent = ''; $('#accountDlg').showModal(); $('#accUser').focus(); };
$('#accForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#accError').textContent = '';
  try {
    const body = { username: $('#accUser').value, password: $('#accPass').value };
    if (!$('#accCode').classList.contains('hidden')) body.code = $('#accCode').value; // M20: só para quem ligou a 2FA
    const r = await api('/api/accounts/add', { method: 'POST', body });
    $('#accountDlg').close();
    toast(`Entrando como ${r.name}…`);
    setTimeout(() => location.reload(), 300);
  } catch (err) {
    $('#accError').textContent = err.message;
    if (err.data?.need_2fa) { $('#accCode').classList.remove('hidden'); $('#accCode').focus(); }
  }
});
function syncThemeIcon() { $('#tbTheme').textContent = document.documentElement.dataset.theme === 'dark' ? '☀️' : '🌙'; }
function initTopbar() {
  $('#meAvatar').firstChild.textContent = (state.me.name || '?').trim().slice(0, 1).toUpperCase();
  $('#meRole').textContent = state.me.role === 'admin' ? 'Administrador' : 'Operador';
  renderMyPresence(state.me.presence || 'online');
  syncThemeIcon();
  api('/api/presence').then((list) => { state.presence = new Map(list.map((p) => [p.id, p.status])); renderTeamList(); }).catch(() => {});
}
$('#tbPresence').onclick = () => setPresence(state.me.presence === 'online' ? 'offline' : 'online');
$('#tbChat').onclick = () => { if (state.mode !== 'team') showTeamSide(true); else { showTeamSide(false); closeTeamView(); } };
$('#tbBell').onclick = () => $('#btnBell').click();
$('#tbTheme').onclick = () => {
  localStorageSet('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  applyTheme(); syncThemeIcon();
};
$('#tbMe').onclick = (e) => { e.stopPropagation(); toggleMeMenu(); };
$('#meMenu').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  toggleMeMenu(false);
  if (b.dataset.presence) return setPresence(b.dataset.presence);
  if (b.dataset.menu === 'team') return $('#tbChat').click();
  if (b.dataset.menu === 'wall') return openWall();
  if (b.dataset.menu === 'seguranca') return window.openSeguranca?.(); // M20: public/compliance.js
  if (b.dataset.menu === 'ajuda') return window.open('/ajuda.html', '_blank', 'noopener'); // 121: gerada de docs/ por src/ajuda.js
  if (b.dataset.menu === 'logout') return $('#btnLogout').click();
  if (b.dataset.menu === 'logoutall') return logout(true);
});
document.addEventListener('click', (e) => { if (!e.target.closest('#meMenu') && !$('#meMenu').classList.contains('hidden')) toggleMeMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#meMenu').classList.contains('hidden')) { toggleMeMenu(false); e.stopImmediatePropagation(); } }, true);

// ---------------- lista de conversas ----------------
let searchTimer;
$('#search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadChats, 250); });
const FILTER_TITLES = { fila: 'Fila', minhas: 'Minhas conversas', todas: 'Todas em aberto', fechadas: 'Fechadas', web: 'Web · todas as conversas' };
function selectFilter(filter) {
  if (state.mode === 'team') { showTeamSide(false); closeTeamView(); }
  $$('#tabs button').forEach((x) => x.classList.toggle('active', x.dataset.filter === filter));
  $('#btnTeam').classList.remove('active');
  state.filter = filter;
  $('#listTitle').textContent = FILTER_TITLES[filter];
  loadChats();
}
$$('#tabs button').forEach((b) => b.onclick = () => selectFilter(b.dataset.filter));

// Celular: "Mais" abre as opções que não cabem na barra de baixo
$('#btnMore').onclick = () => $('#moreDlg').showModal();
$('#moreDlg').addEventListener('click', (e) => {
  const b = e.target.closest('[data-more]');
  if (!b) return;
  $('#moreDlg').close();
  const act = b.dataset.more;
  if (act === 'fechadas') selectFilter('fechadas');
  else if (act === 'web') selectFilter('web');
  else if (act === 'wall') openWall();
  else if (act === 'broadcast') openBroadcasts();
  else if (act === 'portal') openPortal();
  else if (act === 'frota') openFrota();
  else ({ new: '#btnNew', bell: '#btnBell', admin: '#btnAdmin', logout: '#btnLogout' })[act] && $(({ new: '#btnNew', bell: '#btnBell', admin: '#btnAdmin', logout: '#btnLogout' })[act]).click();
});

// Celular: ações da conversa no menu ⋯ e ferramentas de escrita no ＋
$('#btnActions').onclick = (e) => {
  e.stopPropagation();
  const open = $('#convActions').classList.toggle('open');
  $('#btnActions').setAttribute('aria-expanded', String(open));
};
$('#convActions').addEventListener('click', (e) => { if (e.target.closest('button')) $('#convActions').classList.remove('open'); });
$('#transferSel').addEventListener('change', () => $('#convActions').classList.remove('open'));
document.addEventListener('click', (e) => { if (!e.target.closest('#convActions, #btnActions')) $('#convActions').classList.remove('open'); });
$('#btnTools').onclick = () => {
  const open = $('#composer').classList.toggle('tools-open');
  $('#btnTools').setAttribute('aria-expanded', String(open));
  $('#btnTools').textContent = open ? '✕' : '＋';
};
function closeTools() {
  $('#composer').classList.remove('tools-open');
  $('#btnTools').textContent = '＋';
  $('#btnTools').setAttribute('aria-expanded', 'false');
}

async function loadChats() {
  const { chats, counts, total, cortada } = await api(`/api/chats?filter=${state.filter}&q=${encodeURIComponent($('#search').value)}${window.atdTagFilter?.() ? `&tag=${window.atdTagFilter()}` : ''}`); // 112: filtro por etiqueta
  state.chats = chats;
  state.chatsTeto = cortada ? { total, vieram: chats.length } : null; // 221 (P-219a): a lista veio cortada pelo teto do servidor
  for (const [k, v] of Object.entries(counts)) {
    const el = $(`[data-count="${k}"]`);
    if (el) el.textContent = v ? (v > 99 ? '99+' : v) : '';
  }
  renderList();
}

const inMyQueue = (c) => state.me.role === 'admin' || !state.me.departments?.length || !c.department_id || state.me.departments.includes(c.department_id);
const isGroupMember = (c) => !!c.members?.includes(state.me.id);
function matchesFilter(c) {
  const teamGroup = c.members?.length > 0; // grupo com equipe definida: não passa pela fila
  if (state.filter === 'fila') return c.status === 'fila' && c.bot_state !== 'awaiting' && inMyQueue(c) && !teamGroup;
  if (state.filter === 'minhas') return (c.status === 'atendimento' && c.assigned_to === state.me.id) || isGroupMember(c);
  if (state.filter === 'web') return true; // admin: todas, sem filtro de status nem de atendente
  const mine = c.assigned_to === state.me.id;
  if (c.locked) return false;
  if (state.filter === 'todas') return state.me.privacy ? (c.status === 'atendimento' && mine) || isGroupMember(c) || (c.status === 'fila' && c.bot_state !== 'awaiting' && inMyQueue(c) && !teamGroup) : c.status !== 'fechada' || isGroupMember(c);
  return c.status === 'fechada' && (!state.me.privacy || mine);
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
  updateTitle();
  $('#chatList').innerHTML = state.chats.map((c) => c.locked ? `
    <li data-id="${esc(c.id)}" class="locked ${state.current?.id === c.id ? 'active' : ''}">
      <div class="avatar">🔒</div>
      <div class="li-body">
        <div class="li-top"><strong>${esc(chatName(c))}</strong><small>${time(c.last_at)}</small></div>
        <div class="li-bottom"><span class="preview">${lockedLabel(c)}</span></div>
      </div>
    </li>` : `
    <li data-id="${esc(c.id)}" class="${state.current?.id === c.id ? 'active' : ''}">
      ${avatarHtml(c)}
      <div class="li-body">
        <div class="li-top"><strong>${isWebJid(c.id) ? '<span class="web-chip" title="Conversa pelo chat do site">🌐</span> ' : ''}${esc(chatName(c))}</strong><small>${waitBadge(c)}${time(c.last_at)}</small></div>
        <div class="li-bottom">
          <span class="preview">${esc(c.last_message || '')}</span>
          ${c.unread ? `<span class="unread">${c.unread}</span>` : ''}
        </div>
        <div>${c.department_name ? `<span class="dept-chip">${esc(c.department_name)}</span>` : ''}${(c.tags || []).map((t) => `<span class="tag" style="background:${esc(t.color)}">${esc(t.name)}</span> `).join('')}${c.bot_state === 'awaiting' ? '<small class="waiting-bot">Escolhendo setor no menu…</small>' : ''}${state.filter === 'web' && c.status !== 'atendimento' ? `<small class="assigned">${c.status === 'fila' ? '📥 Na fila' : '✅ Finalizada'}</small> ` : ''}${c.members?.length ? `<small class="assigned">👥 ${c.members.length} da equipe${isGroupMember(c) ? ' · você' : ''}</small>` : c.assigned_name && state.filter !== 'minhas' ? `<small class="assigned">👤 ${esc(c.assigned_name)}</small>` : ''}</div>
        ${c.company ? `<div class="client-meta">${esc(c.company)}</div>` : ''}
      </div>
    </li>`).join('') || '<li class="muted none">Nenhuma conversa</li>';
  // 221 (P-219a): fim da lista cortada — diz quantas conversas o filtro tem e como achar as demais (não é item clicável: sem data-id)
  if (state.chatsTeto) $('#chatList').insertAdjacentHTML('beforeend', `<li class="muted aviso-teto" style="display:block;white-space:normal;cursor:default;background:none;font-size:.85rem"><span class="ds-badge warn">Lista cortada</span> Mostrando as <b>${Number(state.chatsTeto.vieram).toLocaleString('pt-BR')}</b> conversas de movimento mais recente, de <b>${Number(state.chatsTeto.total).toLocaleString('pt-BR')}</b>. Para achar as demais, procure pelo nome, telefone, documento ou etiqueta — a procura olha todas.</li>`);
}
$('#chatList').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-id]');
  if (li) openChat(li.dataset.id);
});

// ---------------- conversa aberta ----------------
function lockedLabel(c) {
  const busy = c.status === 'atendimento' && c.assigned_name && c.assigned_to !== state.me?.id;
  const who = busy ? `Com ${c.assigned_name}` : c.status === 'fechada' ? `Finalizada${c.assigned_name ? ` por ${c.assigned_name}` : ''}` : c.status === 'fila' ? 'Em outro setor' : 'Sem atendente';
  const hint = state.myRequests?.has(c.id) ? ' · ⏳ pedido enviado' : (busy || c.status === 'fila') ? ' · toque para solicitar' : ' · toque para iniciar';
  return `${esc(who)}${hint}`;
}
// Conversa de outra pessoa (modo privado): mostra só o aviso e o botão de pedir
function showLocked(chat) {
  state.current = chat;
  state.teamCurrent = null;
  $('#teamView').classList.add('hidden');
  $('#emptyState').classList.add('hidden');
  $('#convView').classList.remove('hidden');
  $('#convView').classList.add('is-locked');
  $('#conversation').classList.add('open');
  $('#summaryBox').classList.add('hidden');
  $('#convAvatar').outerHTML = avatarHtml(chat, 'conv-avatar').replace('<div class="avatar', '<div id="convAvatar" class="avatar');
  $('#convName').textContent = chatName(chat);
  $('#convInfo').textContent = [fmtPhone(chat.phone), chat.department_name].filter(Boolean).join(' · ');
  $('#convTags').innerHTML = '';
  const sent = state.myRequests?.has(chat.id);
  const busy = chat.status === 'atendimento' && chat.assigned_to && chat.assigned_to !== state.me.id && chat.assigned_name;
  const direct = chat.status !== 'fila' && !busy; // finalizada: o atendente inicia direto
  $('#messages').innerHTML = direct ? `<div class="locked-box">
    <div class="locked-icon">💬</div>
    <p><b>${esc(lockedLabel(chat).split(' · ')[0])}</b></p>
    <p class="muted">Esta conversa está encerrada. Você pode iniciar um novo atendimento com este contato agora, sem precisar de liberação.</p>
    <button class="btn primary" id="btnRequestChat">💬 Iniciar conversa</button>
  </div>` : `<div class="locked-box">
    <div class="locked-icon">🔒</div>
    <p><b>${busy ? `Este contato já tem um atendente: ${esc(chat.assigned_name)}` : esc(lockedLabel(chat).split(' · ')[0])}</b></p>
    <p class="muted">${busy ? `${esc(chat.assigned_name)} está atendendo este contato agora. Se precisar mesmo assumir, peça a conversa: ${esc(chat.assigned_name)} ou um administrador libera.` : 'Esta conversa está na fila de outro setor. Peça a conversa: um administrador libera.'}</p>
    <button class="btn ${busy ? '' : 'primary'}" id="btnRequestChat" ${sent ? 'disabled' : ''}>${sent ? '⏳ Pedido enviado, aguardando' : '🙋 Solicitar conversa'}</button>
  </div>`;
  $('#btnRequestChat').onclick = () => action(async () => {
    const r = await api(chatUrl('request'), { method: 'POST' });
    if (r.taken) { toast('Atendimento iniciado'); await openChat(chat.id); loadChats(); return; }
    state.myRequests.add(chat.id);
    showLocked(chat); renderList();
  });
  renderList();
}

async function openChat(id) {
  if (state.editing) stopEdit();
  let chat, messages;
  try {
    ({ chat, messages } = await api(`/api/chats/${encodeURIComponent(id)}/messages`));
  } catch (err) {
    if (err.data?.locked) return showLocked(err.data.chat);
    throw err;
  }
  $('#convView').classList.remove('is-locked');
  state.current = chat;
  state.teamCurrent = null;
  $('#teamView').classList.add('hidden');
  if (state.noteMode) setNoteMode(false);
  setReply(null);
  closeTools();
  $('#convActions').classList.remove('open');
  $('#emptyState').classList.add('hidden');
  $('#convView').classList.remove('hidden');
  $('#conversation').classList.add('open');
  $('#summaryBox').classList.add('hidden');
  $('#messages').innerHTML = '';
  messages.forEach(appendMessage);
  renderHeader();
  loadScheduled().catch(() => {});
  renderList();
  $('#text').focus();
}
$('#btnBack').onclick = () => { $('#conversation').classList.remove('open'); state.current = null; renderList(); };

// 144: imagem que não carrega some (no lugar do onerror inline, barrado pela CSP do painel)
document.addEventListener('error', (e) => { if (e.target?.matches?.('img[data-sem-erro]')) e.target.remove(); }, true);
function avatarHtml(c, cls = '') {
  const letter = esc(chatName(c).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1).toUpperCase() || '#');
  const img = c.avatar ? `<img src="/media/${c.avatar.split('?')[0]}?${c.avatar.split('?')[1] || ''}&k=${encodeURIComponent(state.mediaKey || '')}" alt="" loading="lazy" data-sem-erro>` : '';
  return `<div class="avatar ${cls}">${letter}${img}</div>`;
}
function renderHeader() {
  const c = state.current;
  $('#convAvatar').outerHTML = avatarHtml(c, 'conv-avatar').replace('<div class="avatar', '<div id="convAvatar" class="avatar');
  $('#convName').textContent = chatName(c);
  const status = { fila: 'Na fila', atendimento: `Com ${c.assigned_name || '—'}`, fechada: 'Finalizada' }[c.status];
  $('#convInfo').textContent = [isWebJid(c.id) ? '🌐 Chat do site' : fmtPhone(c.phone), c.company, c.department_name, c.bot_state === 'awaiting' ? 'Escolhendo setor no menu' : status].filter(Boolean).join(' · ');
  $('#btnWaGroup').classList.toggle('hidden', isWebJid(c.id));
  $('#convTags').innerHTML = (c.tags || []).map((t) => `<span class="tag" style="background:${esc(t.color)}">${esc(t.name)}</span>`).join('');
  $('#btnTake').classList.toggle('hidden', c.status === 'atendimento' && c.assigned_to === state.me.id);
  $('#btnClose').classList.toggle('hidden', c.status === 'fechada');
  $('#btnWaGroup').textContent = isGroupJid(c.id) ? '👥 Membros do grupo' : '👥 Pôr em grupo';
  $('#btnWaGroup').title = isGroupJid(c.id) ? 'Ver e adicionar membros deste grupo' : 'Adicionar este cliente em um grupo do WhatsApp';
  $('#transferSel').innerHTML = '<option value="">Transferir…</option><option value="fila">↩ Devolver para a fila</option>' +
    `<optgroup label="Para um setor">${(state.departments || []).filter((d) => d.active).map((d) => `<option value="d${d.id}">${esc(d.name)}</option>`).join('')}</optgroup>` +
    `<optgroup label="Para um colega">${state.users.filter((u) => u.active && u.id !== c.assigned_to).map((u) => `<option value="${u.id}">${PRES_ICON[presenceOf(u.id)]} ${esc(u.name)}${presenceOf(u.id) === 'online' ? '' : ` (${PRES_LABEL[presenceOf(u.id)].toLowerCase()})`}</option>`).join('')}</optgroup>`;
}

function appendMessage(m) {
  const box = $('#messages');
  if ($(`[data-mid="${CSS.escape(m.id)}"]`, box)) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 150;
  box.appendChild(buildMessage(m));
  if (nearBottom || m.from_me) box.scrollTop = box.scrollHeight;
}
/** Troca a mensagem já na tela (apagada, editada…) */
function replaceMessage(m) {
  const old = $(`#messages [data-mid="${CSS.escape(m.id)}"]`);
  if (old) old.replaceWith(buildMessage(m));
}
function mediaHtml(m) {
    const src = m.media_file ? `/media/${encodeURIComponent(m.media_file)}?k=${encodeURIComponent(state.mediaKey || '')}` : null;
    let media = '';
    if (m.type === 'image' && src) media = `<a href="${src}" target="_blank" data-view="image"><img src="${src}" loading="lazy"></a><button type="button" class="print-btn" data-print="${src}" data-kind="image" title="Imprimir esta foto">🖨️ Imprimir</button>`;
    else if (m.type === 'gif' && src) media = `<video class="gif" src="${src}" autoplay loop muted playsinline data-view="video"></video>`;
    else if (m.type === 'sticker' && src) media = `<img class="sticker" src="${src}" loading="lazy">`;
    else if (m.type === 'audio' && src) media = `<audio controls preload="metadata" src="${src}"></audio><a class="media-dl" href="${src}&name=audio.${(m.media_file.split('.').pop() || 'ogg')}&dl=1">⬇️ baixar áudio</a>`;
    else if (m.type === 'video' && src) media = `<video controls playsinline preload="metadata" src="${src}"></video>`;
    else if (m.type === 'document' && src) media = `<a class="doc" target="_blank" rel="noopener" href="${src}&name=${encodeURIComponent(m.media_name || 'arquivo')}">📄 ${esc(m.media_name || 'arquivo')}</a><button type="button" class="print-btn" data-print="${src}&name=${encodeURIComponent(m.media_name || 'arquivo')}" data-kind="${printKind(m.media_name)}" title="Imprimir este arquivo">🖨️ Imprimir</button>`;
    else if (m.type !== 'text' && !src) media = `<em class="muted">[${{ image: 'Imagem', audio: 'Áudio', video: 'Vídeo', gif: 'GIF', document: 'Documento', sticker: 'Figurinha' }[m.type] || 'Mídia'} não disponível]</em>${!m.from_me && m.chat_id ? ` <button type="button" class="btn small" data-redl="${esc(m.id)}">🔄 Baixar de novo</button>` : ''}`;
    return media;
}
function buildMessage(m) {
  state.msgById ||= new Map();
  state.msgById.set(m.id, m);
  const div = document.createElement('div');
  div.dataset.mid = m.id;
  if (m.deleted === 3) { div.className = 'msg hidden'; return div; } // apagada só no ZapDesk
  if (m.type === 'system') {
    div.className = 'msg system';
    div.textContent = `${m.body} · ${fullTime(m.ts)}`;
  } else if (m.type === 'note') {
    div.className = 'msg note';
    div.innerHTML = `<div class="who">📝 Nota interna${m.user_name ? ` · ${esc(m.user_name)}` : ''}</div><div class="body">${fmt(m.body)}</div><div class="ts">${fullTime(m.ts)}</div>`;
  } else {
    div.className = `msg ${m.from_me ? 'out' : 'in'}`;
    let media = m.type === 'contact' && m.contacts ? contactCards(m.contacts) : mediaHtml(m);
    if (m.deleted === 1) {
      div.classList.add('deleted');
      div.innerHTML = `${m.from_me && m.user_name ? `<div class="who">${esc(m.user_name)}</div>` : ''}<div class="body"><i>🚫 Mensagem apagada para todos</i></div><div class="ts">${fullTime(m.ts)}</div>`;
      return div;
    }
    if (m.deleted === 2) div.classList.add('client-deleted');
    div.innerHTML = `
      ${m.id.startsWith('sys-') ? '' : `<button type="button" class="msg-menu-btn" title="Responder, encaminhar, editar, apagar…" data-msgmenu="${esc(m.id)}" aria-haspopup="true">⌄</button>`}
      ${m.deleted === 2 ? '<div class="del-label">🚫 O cliente apagou esta mensagem (só a equipe ainda vê)</div>' : ''}
      ${m.forwarded ? '<div class="fwd-label">↪ Encaminhada</div>' : ''}
      ${m.from_me && m.user_name ? `<div class="who">${esc(m.user_name)}${m.author === 'Agendada' ? ' · ⏰ agendada' : ''}</div>` : ''}
      ${m.from_me && !m.user_name && m.author ? `<div class="who">🤖 ${esc(m.author)}</div>` : ''}
      ${!m.from_me && m.author ? `<div class="who">${esc(m.author)}</div>` : ''}
      ${m.quoted_body ? `<div class="quote">${esc(m.quoted_body)}</div>` : ''}
      ${media}
      ${m.body && !(m.type === 'contact' && m.contacts) ? `<div class="body">${fmt(m.body)}</div>` : ''}
      <div class="ts">${m.edited_at ? '<span class="edited">editada · </span>' : ''}${fullTime(m.ts)}${m.from_me && !m.id.startsWith('sys-') ? ticks(m.status, m.send_error) : ''}</div>
      ${m.reaction ? `<span class="reaction">${esc(m.reaction)}</span>` : ''}`;
  }
  return div;
}

// ---------------- ações ----------------
const chatUrl = (p) => `/api/chats/${encodeURIComponent(state.current.id)}/${p}`;
async function action(fn) { try { await fn(); } catch (err) { dsToast(err.message, 'danger'); } }

$('#btnTake').onclick = () => action(async () => { state.current = await api(chatUrl('assign'), { method: 'POST', body: {} }); renderHeader(); });
$('#btnUnread').onclick = () => action(async () => {
  const id = state.current.id;
  $('#btnBack').click(); // sai da conversa antes, para não marcar como lida de novo
  upsertChat(await api(`/api/chats/${encodeURIComponent(id)}/unread`, { method: 'POST' }));
});
$('#btnClose').onclick = () => action(async () => {
  // 100: motivo de encerramento (public/atendimento-avancado.js); null = cancelou
  const closeBody = window.atdCloseBody ? await window.atdCloseBody() : ((await dsConfirm({ titulo: 'Finalizar atendimento', texto: 'O cliente recebe a mensagem de encerramento, se estiver ligada.', confirmar: 'Finalizar' })) ? {} : null);
  if (!closeBody) return;
  await api(chatUrl('close'), { method: 'POST', body: closeBody });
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
  const name = (await dsPrompt({ titulo: 'Nome do contato', rotulo: 'Nome', valor: state.current.name || '', tipo: 'text', obrigatorio: false, confirmar: 'Salvar' }));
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
    box.innerHTML = `<button type="button" class="icon" data-fechar-resumo aria-label="Fechar resumo">✕</button>${fmt(text)}`;
    box.querySelector('[data-fechar-resumo]').onclick = () => box.classList.add('hidden'); // 144: sem onclick inline (CSP)
  } catch (err) { box.classList.add('hidden'); throw err; }
});

// Envio
function renderQuick() {
  $('#quickSel').innerHTML = '<option value="">Respostas rápidas</option>' + (window.atdQuick ? window.atdQuick(state.quick) : state.quick).map((q) => `<option value="${q.id}">${esc(q.shortcut)}</option>`).join('');
}
$('#quickSel').onchange = (e) => {
  const q = state.quick.find((x) => String(x.id) === e.target.value);
  if (q) { $('#text').value = window.atdFill ? window.atdFill(q.text) : q.text; $('#text').focus(); }
  e.target.value = '';
};
// Vários anexos de uma vez: ficam na fila e são enviados um atrás do outro
state.files = [];
function renderFiles() {
  const fs = state.files;
  $('#fileChip').classList.toggle('hidden', !fs.length);
  if (!fs.length) { $('#fileChip').innerHTML = ''; return; }
  $('#fileChip').innerHTML = fs.map((f, i) => {
    const thumb = f.type.startsWith('image/') ? `<img class="chip-thumb" src="${f._url || (f._url = URL.createObjectURL(f))}" alt="">` : '📎';
    return `<span class="file-item">${thumb} <span class="fname">${esc(f.name)}</span><button type="button" class="icon" data-rmfile="${i}" title="Tirar este anexo">✕</button></span>`;
  }).join('') + (fs.length > 1 ? `<span class="file-count">${fs.length} arquivos · a mensagem vai junto com o primeiro</span>` : '');
}
function attachFile(file) { if (file) addFiles([file]); }
function addFiles(list) {
  const arr = [...(list || [])].filter(Boolean);
  if (!arr.length) return;
  const room = 30 - state.files.length;
  if (arr.length > room) toast('Dá para mandar até 30 arquivos por vez.');
  state.files.push(...arr.slice(0, Math.max(0, room)));
  renderFiles();
  $('#text').focus();
}
function clearFiles() { state.files.forEach((f) => f._url && URL.revokeObjectURL(f._url)); state.files = []; $('#fileInput').value = ''; renderFiles(); }
$('#fileInput').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };

// Colar print (⌘+V / Ctrl+V) direto na conversa: vira anexo, pronto para enviar com legenda
document.addEventListener('paste', (e) => {
  if (!state.current || state.current.locked || state.mode === 'team' || document.querySelector('dialog[open]')) return;
  const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
  if (!files.length) return;
  e.preventDefault();
  const stamp = new Date().toLocaleString('sv-SE').replace(/[^0-9]/g, '').slice(0, 12);
  addFiles(files.map((f, n) => {
    const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
    return f.name && f.name !== 'image.png' ? f : new File([f], `print-${stamp}${n ? `-${n + 1}` : ''}.${ext}`, { type: f.type });
  }));
});
// Arrastar arquivo para a conversa
$('#conversation').addEventListener('dragover', (e) => { if (state.current && !state.current.locked && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); $('#conversation').classList.add('drop'); } });
$('#conversation').addEventListener('dragleave', (e) => { if (!e.relatedTarget || !$('#conversation').contains(e.relatedTarget)) $('#conversation').classList.remove('drop'); });
$('#conversation').addEventListener('drop', (e) => {
  $('#conversation').classList.remove('drop');
  const files = e.dataTransfer?.files;
  if (!files?.length || !state.current || state.current.locked) return;
  e.preventDefault();
  addFiles(files);
});
$('#fileChip').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rmfile]'); if (!b) return;
  const [f] = state.files.splice(Number(b.dataset.rmfile), 1);
  if (f?._url) URL.revokeObjectURL(f._url);
  renderFiles();
});
$('#text').addEventListener('keydown', (e) => {
  if (slashKeys(e)) { if (e.key === 'Escape') e.preventDefault(); return; }
  // Seta ↑ com a caixa vazia: edita a sua última mensagem (igual ao WhatsApp Web)
  if (e.key === 'ArrowUp' && !$('#text').value && !state.editing && !state.noteMode) {
    const mine = [...$$('#messages .msg.out[data-mid]')].map((el) => state.msgById?.get(el.dataset.mid)).filter((m) => m && m.type === 'text' && !m.deleted && m.user_id === state.me.id).pop();
    if (mine && nowSec() - mine.ts < 15 * 60) { e.preventDefault(); startEdit(mine); }
    else if (mine) toast('Sua última mensagem passou de 15 minutos e não pode mais ser editada');
    return;
  }
  if (e.key === 'Escape' && state.editing) { e.preventDefault(); e.stopPropagation(); stopEdit(); return; }
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#composer').requestSubmit(); }
});

// ---------------- tempo de espera ----------------
function waitBadge(c) {
  if (!c.waiting_since || c.status === 'fechada' || c.bot_state === 'awaiting') return '';
  const mins = Math.floor((Date.now() / 1000 - c.waiting_since) / 60);
  if (mins < 1) return '';
  const late = state.me.wait_alert_minutes && mins >= state.me.wait_alert_minutes;
  const label = mins >= 60 ? `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}` : `${mins} min`;
  return `<span class="wait ${late ? 'late' : ''}" title="Cliente esperando resposta">⏱ ${label}</span> `;
}
setInterval(() => { if (state.mode !== 'team' && state.chats?.length) renderList(); }, 30000);

// ---------------- responder citando ----------------
function setReply(m) {
  state.replyTo = m;
  $('#replyBar').classList.toggle('hidden', !m);
  if (m) { $('#replyText').textContent = (m.body || 'Mensagem').slice(0, 120); $('#text').focus(); }
}
$('#replyCancel').onclick = () => setReply(null);
function msgSummary(id) {
  const m = state.msgById?.get(id);
  const el = $(`#messages [data-mid="${CSS.escape(id)}"]`);
  return m?.body || (el && ($('.doc', el)?.textContent || ($('img', el) ? '📷 Imagem' : $('audio', el) ? '🎤 Áudio' : $('video', el) ? '🎥 Vídeo' : ''))) || 'Mensagem';
}
function replyTo(id) { setReply({ id, body: msgSummary(id) }); }

// ---------------- menu da mensagem: responder, encaminhar, editar, copiar, apagar ----------------
const nowSec = () => Date.now() / 1000 + (state.clockSkew || 0); // usa o relógio do servidor
function closeMsgMenu() { $('#msgMenu')?.remove(); }
function openMsgMenu(btn) {
  closeMsgMenu();
  const m = state.msgById?.get(btn.dataset.msgmenu); if (!m) return;
  const editable = m.from_me && m.type === 'text' && !m.deleted;
  const left = Math.ceil((15 * 60 - (nowSec() - m.ts)) / 60);
  const canEdit = editable && left > 0;
  const canDelAll = m.from_me && !m.deleted && nowSec() - m.ts < 2 * 24 * 3600;
  const menu = document.createElement('div');
  menu.id = 'msgMenu'; menu.className = 'msg-menu'; menu.setAttribute('role', 'menu');
  menu.innerHTML = `
    <button type="button" data-act="reply">↩️ Responder</button>
    <button type="button" data-act="forward">↪️ Encaminhar</button>
    ${m.body ? '<button type="button" data-act="copy">📋 Copiar texto</button>' : ''}
    ${canEdit ? `<button type="button" data-act="edit">✏️ Editar <small class="muted">(${left} min restante${left > 1 ? 's' : ''})</small></button>` : ''}
    ${editable && !canEdit ? '<button type="button" disabled title="O WhatsApp só deixa editar até 15 minutos depois do envio">✏️ Editar <small class="muted">(só até 15 min após enviar)</small></button>' : ''}
    ${canDelAll ? '<button type="button" data-act="delall" class="danger">🗑️ Apagar para todos</button>' : ''}
    <button type="button" data-act="delme" class="danger">🙈 Apagar só no ZapDesk</button>`;
  menu.dataset.mid = m.id;
  document.body.appendChild(menu);
  const r = btn.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw))}px`;
  menu.style.top = `${r.bottom + mh + 8 > window.innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4}px`;
  menu.querySelector('button')?.focus();
}
$('#messages').addEventListener('click', (e) => {
  const b = e.target.closest('[data-msgmenu]');
  if (!b) return;
  e.stopPropagation();
  if ($('#msgMenu')?.dataset.mid === b.dataset.msgmenu) return closeMsgMenu();
  openMsgMenu(b);
});
// Clique com o botão direito (ou toque longo no celular) também abre o menu
$('#messages').addEventListener('contextmenu', (e) => {
  const el = e.target.closest('.msg[data-mid]');
  const b = el && $('[data-msgmenu]', el);
  if (!b || e.target.closest('a, video, audio')) return;
  e.preventDefault(); openMsgMenu(b);
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('#msgMenu button');
  if (!b) { if (!e.target.closest('#msgMenu')) closeMsgMenu(); return; }
  const id = $('#msgMenu').dataset.mid; closeMsgMenu();
  msgAction(b.dataset.act, id);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#msgMenu')) { closeMsgMenu(); e.stopImmediatePropagation(); } }, true);
$('#messages').addEventListener('scroll', closeMsgMenu);

function msgAction(act, id) {
  const m = state.msgById?.get(id); if (!m) return;
  const url = chatUrl(`messages/${encodeURIComponent(id)}`);
  if (act === 'reply') return replyTo(id);
  if (act === 'copy') { navigator.clipboard?.writeText(m.body || '').then(() => toast('Texto copiado'), () => dsPrompt({ titulo: 'Copiar texto', texto: 'Não foi possível copiar sozinho. Selecione e copie (Ctrl+C):', rotulo: 'Texto', valor: m.body || '', obrigatorio: false, selecionar: true, confirmar: 'Fechar' })); return; }
  if (act === 'forward') return openForward(m);
  if (act === 'edit') return startEdit(m);
  if (act === 'delall') return action(async () => {
    if (!(await dsConfirm({ titulo: 'Apagar para todos', texto: 'Apagar esta mensagem para todos? Ela some também no WhatsApp do cliente.', confirmar: 'Apagar', perigo: true }))) return;
    replaceMessage(await api(`${url}/delete`, { method: 'POST', body: { everyone: true } }));
    toast('Mensagem apagada para todos');
  });
  if (act === 'delme') return action(async () => {
    if (!(await dsConfirm({ texto: m.from_me ? 'Apagar só aqui no ZapDesk? O cliente continua vendo no WhatsApp dele.' : 'Apagar esta mensagem só aqui no ZapDesk? (A mensagem do cliente continua no WhatsApp do celular.)', titulo: 'Apagar só aqui', confirmar: 'Apagar', perigo: true }))) return;
    replaceMessage(await api(`${url}/delete`, { method: 'POST', body: { everyone: false } }));
    toast('Mensagem apagada do ZapDesk');
  });
}

// Editar: usa a própria caixa de mensagem, com uma faixa "Editando"
function startEdit(m) {
  setReply(null);
  state.editing = m;
  $('#editBar').classList.remove('hidden');
  $('#editText').textContent = (m.body || '').slice(0, 120);
  $('#text').value = m.body || '';
  $('#text').focus();
  $('#composer button[type=submit]').textContent = 'Salvar edição';
}
function stopEdit() {
  state.editing = null;
  $('#editBar').classList.add('hidden');
  $('#text').value = '';
  $('#composer button[type=submit]').textContent = state.noteMode ? 'Salvar nota' : 'Enviar';
}
$('#editCancel').onclick = stopEdit;

// Encaminhar para outras conversas
const fwd = { m: null, sel: new Set() };
async function openForward(m) {
  fwd.m = m; fwd.sel = new Set();
  $('#fwdSearch').value = '';
  $('#fwdPreview').textContent = msgSummary(m.id).slice(0, 160);
  $('#fwdResult').innerHTML = '';
  $('#forwardDlg').showModal();
  await renderFwdList();
  $('#fwdSearch').focus();
}
let fwdTimer;
async function renderFwdList() {
  const q = $('#fwdSearch').value.trim();
  let list;
  try {
    const qs = q ? `&q=${encodeURIComponent(q)}` : '';
    const parts = await Promise.all([api(`/api/chats?filter=todas${qs}`), q ? api(`/api/chats?filter=fechadas${qs}`) : { chats: [] }]);
    const seen = new Set(); list = parts.flatMap((p) => p.chats || []).filter((c) => !seen.has(c.id) && seen.add(c.id));
  } catch { list = state.chats || []; }
  list = list.filter((c) => !c.locked && c.id !== state.current?.id).slice(0, 60);
  $('#fwdList').innerHTML = list.map((c) => `
    <label class="member ${fwd.sel.has(c.id) ? 'on' : ''}"><input type="checkbox" value="${esc(c.id)}" ${fwd.sel.has(c.id) ? 'checked' : ''}>
      ${avatarHtml(c, 'sm')}<span class="member-name">${esc(chatName(c))} <small class="muted">${esc(fmtPhone(c.phone) || '')}</small></span></label>`).join('')
    || '<p class="muted">Nenhuma conversa encontrada. Para mandar a um número novo, use ➕ Nova conversa e depois encaminhe.</p>';
  $('#fwdSend').textContent = fwd.sel.size ? `↪️ Encaminhar (${fwd.sel.size})` : '↪️ Encaminhar';
}
$('#fwdSearch').addEventListener('input', () => { clearTimeout(fwdTimer); fwdTimer = setTimeout(renderFwdList, 250); });
$('#fwdList').addEventListener('change', (e) => {
  if (!e.target.value) return;
  e.target.checked ? fwd.sel.add(e.target.value) : fwd.sel.delete(e.target.value);
  e.target.closest('.member').classList.toggle('on', e.target.checked);
  $('#fwdSend').textContent = fwd.sel.size ? `↪️ Encaminhar (${fwd.sel.size})` : '↪️ Encaminhar';
});
$('#fwdSend').onclick = () => action(async () => {
  if (!fwd.sel.size) return toast('Escolha pelo menos uma conversa');
  $('#fwdSend').disabled = true; $('#fwdSend').textContent = 'Encaminhando…';
  try {
    const res = await api(chatUrl(`messages/${encodeURIComponent(fwd.m.id)}/forward`), { method: 'POST', body: { to: [...fwd.sel] } });
    const bad = res.filter((r) => !r.ok);
    if (!bad.length) { $('#forwardDlg').close(); toast(`Encaminhada para ${res.length} conversa(s)`); return; }
    $('#fwdResult').innerHTML = `<div class="wg-notice">${res.map((r) => r.ok ? `✅ ${esc(r.name || '')}` : `❌ ${esc(r.name || r.id)}: ${esc(r.error)}`).join('<br>')}</div>`;
    fwd.sel = new Set(bad.map((r) => r.id)); renderFwdList();
  } finally { $('#fwdSend').disabled = false; }
});

// ---------------- atalho "/" das respostas rápidas ----------------
let slashSel = 0;
function slashMatches() {
  const v = $('#text').value;
  if (!v.startsWith('/') || v.includes('\n')) return null;
  const q = v.slice(1).toLowerCase();
  return (window.atdQuick ? window.atdQuick(state.quick) : state.quick).filter((r) => r.shortcut.toLowerCase().includes(q) || r.text.toLowerCase().includes(q)).slice(0, 8);
}
function renderSlash() {
  const list = slashMatches();
  const menu = $('#slashMenu');
  if (!list) { menu.classList.add('hidden'); return; }
  slashSel = Math.min(slashSel, Math.max(0, list.length - 1));
  menu.innerHTML = list.length
    ? list.map((r, i) => `<li data-q="${r.id}" class="${i === slashSel ? 'sel' : ''}"><b>/${esc(r.shortcut)}</b><span>${esc(r.text)}</span></li>`).join('')
    : `<li class="muted">${state.quick.length ? 'Nenhuma resposta rápida com esse nome' : 'Nenhuma resposta rápida cadastrada (Configurações › Respostas rápidas)'}</li>`;
  menu.classList.remove('hidden');
}
function pickSlash(id) {
  const r = state.quick.find((x) => String(x.id) === String(id));
  if (!r) return;
  $('#text').value = window.atdFill ? window.atdFill(r.text) : r.text;
  $('#slashMenu').classList.add('hidden');
  $('#text').focus();
}
function slashKeys(e) {
  const list = slashMatches();
  if (!list || !list.length || $('#slashMenu').classList.contains('hidden')) return false;
  if (e.key === 'ArrowDown') { slashSel = (slashSel + 1) % list.length; renderSlash(); e.preventDefault(); return true; }
  if (e.key === 'ArrowUp') { slashSel = (slashSel - 1 + list.length) % list.length; renderSlash(); e.preventDefault(); return true; }
  if (e.key === 'Enter' || e.key === 'Tab') { pickSlash(list[slashSel].id); e.preventDefault(); return true; }
  if (e.key === 'Escape') { $('#slashMenu').classList.add('hidden'); return true; }
  return false;
}
$('#text').addEventListener('input', () => { slashSel = 0; renderSlash(); });
$('#slashMenu').addEventListener('mousedown', (e) => { const li = e.target.closest('li[data-q]'); if (li) { e.preventDefault(); pickSlash(li.dataset.q); } });
$('#text').addEventListener('blur', () => setTimeout(() => $('#slashMenu').classList.add('hidden'), 150));

// ---------------- ficha do cliente ----------------
const PROFILE_FIELDS = ['name', 'doc', 'contract', 'company', 'email', 'notes'];
async function renderProfileTags() {
  state.tags = state.tags || await api('/api/tags');
  const on = new Set((state.current.tags || []).map((t) => t.id));
  $('#profileTags').innerHTML = state.tags.map((t) => `<button type="button" class="tag-toggle ${on.has(t.id) ? 'on' : ''}" style="--c:${esc(t.color)}" data-tag="${t.id}">${esc(t.name)}</button>`).join('');
}
$('#btnProfile').onclick = () => action(async () => {
  const f = $('#profileForm');
  for (const k of PROFILE_FIELDS) f[k].value = state.current[k] || '';
  $('#profileMsg').textContent = '';
  state.tags = await api('/api/tags');
  await renderProfileTags();
  $('#profileDlg').showModal();
});
// ---------------- arquivos da conversa (fotos, vídeos, áudios, documentos) ----------------
const md = { items: [], tab: 'all', sel: new Set() };
const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const mediaSrc = (f, extra = '') => `/media/${encodeURIComponent(f)}?k=${encodeURIComponent(state.mediaKey || '')}${extra}`;
async function openChatMedia() {
  if (!state.current || state.current.locked) return;
  await refreshMediaKey();
  md.items = await api(chatUrl('media'));
  md.tab = 'all'; md.sel.clear();
  $('#mdTitle').textContent = `Arquivos de ${chatName(state.current)}`;
  renderChatMedia();
  if ($('#profileDlg').open) $('#profileDlg').close();
  $('#mediaDlg').showModal();
}
function renderChatMedia() {
  $$('#mdTabs [data-mdtab]').forEach((b) => {
    const n = b.dataset.mdtab === 'all' ? md.items.length : md.items.filter((i) => i.kind === b.dataset.mdtab).length;
    b.classList.toggle('on', b.dataset.mdtab === md.tab);
    b.dataset.n = n;
  });
  const list = md.items.filter((i) => md.tab === 'all' || i.kind === md.tab);
  $('#mdList').innerHTML = list.map((i) => {
    const src = mediaSrc(i.media_file);
    const when = `${fullTime(i.ts)} · ${i.from_me ? 'enviado' : 'recebido'} · ${fmtSize(i.size)}`;
    const name = i.media_name || { foto: 'Foto', video: 'Vídeo', audio: 'Áudio', documento: 'Arquivo' }[i.kind];
    const preview = i.kind === 'foto' ? `<a href="${src}" data-view="image" class="md-thumb"><img src="${src}" loading="lazy" alt=""></a>`
      : i.kind === 'video' ? `<a href="${src}" data-view="video" class="md-thumb md-icon">🎥</a>`
      : i.kind === 'audio' ? '<span class="md-thumb md-icon">🎤</span>'
      : `<a href="${mediaSrc(i.media_file, `&name=${encodeURIComponent(name)}`)}" target="_blank" rel="noopener" class="md-thumb md-icon">📄</a>`;
    return `<div class="md-item ${md.sel.has(i.id) ? 'on' : ''}">
      <input type="checkbox" data-mdsel="${esc(i.id)}" ${md.sel.has(i.id) ? 'checked' : ''}>
      ${preview}
      <div class="md-info"><b>${esc(name)}</b><small class="muted">${esc(when)}</small>
        ${i.kind === 'audio' ? `<audio controls preload="none" src="${src}"></audio>` : ''}</div>
      ${['foto', 'documento'].includes(i.kind) && !state.current?.id?.endsWith('@g.us') ? `<button type="button" class="btn small" data-savedoc="${esc(i.id)}" title="Salvar como documento do cliente (LION DOCS)">🪪</button>` : ''}
      <a class="btn small" href="${mediaSrc(i.media_file, `&name=${encodeURIComponent(name)}&dl=1`)}" title="Baixar este arquivo">⬇️</a>
    </div>`;
  }).join('') || '<p class="muted" style="padding:20px;text-align:center">Nenhum arquivo nesta conversa ainda.</p>';
  const shown = list.map((i) => i.id);
  $('#mdAll').checked = shown.length > 0 && shown.every((id) => md.sel.has(id));
  $('#mdCount').textContent = md.sel.size ? `${md.sel.size} marcado(s)` : `${list.length} arquivo(s)`;
  $('#mdZipSel').disabled = !md.sel.size;
  $('#mdZipAll').textContent = md.tab === 'all' ? '🗜️ Baixar tudo (.zip)' : `🗜️ Baixar ${$(`#mdTabs [data-mdtab="${md.tab}"]`).textContent.replace(/^\S+\s/, '').toLowerCase()} (.zip)`;
  $('#mdZipAll').disabled = !list.length;
}
function downloadZip(ids) {
  const q = new URLSearchParams({ k: state.mediaKey || '' });
  if (ids) q.set('ids', ids.join(','));
  const a = document.createElement('a');
  a.href = `${chatUrl('media.zip')}?${q}`;
  a.download = '';
  document.body.appendChild(a); a.click(); a.remove();
  toast('Preparando o .zip… o download começa em instantes');
}
$('#btnChatMedia').onclick = () => action(openChatMedia);
$('#mdTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-mdtab]'); if (!b) return; md.tab = b.dataset.mdtab; renderChatMedia(); });
$('#mdList').addEventListener('change', (e) => {
  const cb = e.target.closest('[data-mdsel]'); if (!cb) return;
  cb.checked ? md.sel.add(cb.dataset.mdsel) : md.sel.delete(cb.dataset.mdsel);
  renderChatMedia();
});
$('#mdList').addEventListener('click', openViewer);
$('#mdAll').onchange = () => {
  const list = md.items.filter((i) => md.tab === 'all' || i.kind === md.tab);
  list.forEach((i) => ($('#mdAll').checked ? md.sel.add(i.id) : md.sel.delete(i.id)));
  renderChatMedia();
};
$('#mdZipSel').onclick = () => downloadZip([...md.sel]);
$('#mdZipAll').onclick = () => downloadZip(md.tab === 'all' ? null : md.items.filter((i) => i.kind === md.tab).map((i) => i.id));

$('#profileTags').addEventListener('click', (e) => action(async () => {
  const b = e.target.closest('[data-tag]');
  if (!b) return;
  const id = Number(b.dataset.tag);
  const ids = new Set((state.current.tags || []).map((t) => t.id));
  ids.has(id) ? ids.delete(id) : ids.add(id);
  state.current = await api(chatUrl('tags'), { method: 'PUT', body: { ids: [...ids] } });
  renderHeader(); await renderProfileTags();
}));
$('#btnAddTag').onclick = () => action(async () => {
  const name = $('#newTag').value.trim();
  if (!name) return;
  state.tags = await api('/api/tags', { method: 'POST', body: { name, color: $('#newTagColor').value } });
  $('#newTag').value = '';
  await renderProfileTags();
});
$('#profileForm').addEventListener('submit', (e) => action(async () => {
  e.preventDefault();
  const body = Object.fromEntries(PROFILE_FIELDS.map((k) => [k, e.target[k].value]));
  state.current = await api(chatUrl('profile'), { method: 'PATCH', body });
  renderHeader(); renderList();
  $('#profileMsg').textContent = 'Ficha salva!';
  setTimeout(() => $('#profileDlg').close(), 600);
}));

// ---------------- mensagens agendadas ----------------
const pad2 = (n) => String(n).padStart(2, '0');
const toLocalInput = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
async function loadScheduled() {
  const list = await api(chatUrl('scheduled'));
  const pending = list.filter((s) => s.status === 'pendente');
  $('#schedCount').textContent = pending.length;
  $('#schedCount').classList.toggle('hidden', !pending.length);
  $('#schedList').innerHTML = list.map((s) => `
    <li><div><b>${new Date(s.send_at * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</b>
      ${s.status === 'falhou' ? `<span class="error">· falhou: ${esc(s.error || '')}</span>` : ''}<br><span class="muted">${esc(s.body)}</span>
      <br><small class="muted">por ${esc(s.user_name || '—')}</small></div>
      <button type="button" class="btn small danger" data-unsched="${s.id}">Cancelar</button></li>`).join('') || '<li class="muted">Nenhuma mensagem agendada.</li>';
}
$('#btnSched').onclick = () => action(async () => {
  const f = $('#schedForm');
  f.text.value = $('#text').value.trim();
  const d = new Date(Date.now() + 60 * 60 * 1000); d.setSeconds(0);
  f.when.value = toLocalInput(d);
  f.when.min = toLocalInput(new Date());
  const tomorrow9 = new Date(); tomorrow9.setDate(tomorrow9.getDate() + 1); tomorrow9.setHours(9, 0, 0, 0);
  const in1h = new Date(Date.now() + 3600e3); const in3h = new Date(Date.now() + 3 * 3600e3);
  $('#schedQuick').innerHTML = [['Em 1 hora', in1h], ['Em 3 horas', in3h], ['Amanhã às 9h', tomorrow9]]
    .map(([l, dt]) => `<button type="button" class="btn small" data-when="${toLocalInput(dt)}">${l}</button>`).join('');
  $('#schedMsg').textContent = '';
  await loadScheduled();
  $('#schedDlg').showModal();
});
$('#schedQuick').addEventListener('click', (e) => { const b = e.target.closest('[data-when]'); if (b) $('#schedForm').when.value = b.dataset.when; });
$('#schedForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  const at = new Date(f.when.value).getTime() / 1000;
  api(chatUrl('scheduled'), { method: 'POST', body: { text: f.text.value, send_at: at } })
    .then(async () => { f.text.value = ''; $('#text').value = ''; await loadScheduled(); $('#schedMsg').textContent = ''; $('#schedDlg').close(); })
    .catch((err) => { $('#schedMsg').textContent = err.message; });
});
$('#schedList').addEventListener('click', (e) => action(async () => {
  const b = e.target.closest('[data-unsched]');
  if (!b) return;
  await api(`/api/scheduled/${b.dataset.unsched}`, { method: 'DELETE' });
  await loadScheduled();
}));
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
  if (state.editing) {
    if (!text) return;
    const m = state.editing;
    return action(async () => {
      const updated = await api(chatUrl(`messages/${encodeURIComponent(m.id)}/edit`), { method: 'POST', body: { text } });
      replaceMessage(updated); stopEdit(); toast('Mensagem editada');
    });
  }
  if (!text && !state.files.length) return;
  action(async () => {
    const files = [...state.files];
    const btn = $('#composer button[type=submit]');
    btn.disabled = true;
    try {
      const steps = files.length ? files : [null];
      for (let i = 0; i < steps.length; i++) {
        if (steps.length > 1) btn.textContent = `Enviando ${i + 1}/${steps.length}…`;
        const fd = new FormData();
        fd.append('text', i === 0 ? text : ''); // a mensagem vai junto com o primeiro arquivo
        if (steps[i]) fd.append('file', steps[i]);
        if (i === 0 && state.replyTo) fd.append('quoted_id', state.replyTo.id);
        const msg = await api(chatUrl('messages'), { method: 'POST', body: fd });
        appendMessage(msg);
        if (i === 0) { $('#text').value = ''; $('#aiInstruction').value = ''; setReply(null); }
        // tira da fila o que já foi, assim se der erro no meio dá para reenviar só o resto
        if (steps[i]) { state.files.splice(state.files.indexOf(steps[i]), 1); renderFiles(); }
      }
    } finally { btn.disabled = false; btn.textContent = state.noteMode ? 'Salvar nota' : 'Enviar'; }
  });
});

// ---------------- nota interna ----------------
function setNoteMode(on) {
  state.noteMode = on;
  $('#btnNote').setAttribute('aria-pressed', String(on));
  $('#composer').classList.toggle('note-mode', on);
  $('#noteHint').classList.toggle('hidden', !on);
  $('#text').placeholder = on ? 'Escreva a nota interna (só a equipe vê)' : 'Digite a mensagem…';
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
  $('#tbTeamBadge').textContent = total > 99 ? '99+' : total;
  $('#tbTeamBadge').classList.toggle('hidden', !total);
  renderTeamList();
}
function renderTeamList() {
  $('#teamList').innerHTML = (state.teamChannels || []).map((c) => `
    <li data-team="${esc(c.id)}" class="${state.teamCurrent === c.id ? 'active' : ''}">
      <div class="avatar ${c.kind === 'geral' ? 'geral' : c.kind === 'grupo' ? 'grupo' : ''}">${c.kind === 'geral' ? '👥' : c.kind === 'grupo' ? '💬' : esc(c.name.slice(0, 1).toUpperCase())}${c.user_id ? `<i class="pdot ${presenceOf(c.user_id)}" title="${PRES_LABEL[presenceOf(c.user_id)]}"></i>` : ''}</div>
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
  ['#search', '#chatList', '#tagFilter'].forEach((s) => $(s)?.classList.toggle('hidden', on)); // 112: #tagFilter
  $('#btnTeam').classList.toggle('active', on);
  $$('#tabs button').forEach((x) => x.classList.toggle('active', !on && x.dataset.filter === state.filter));
  $('#listTitle').textContent = on ? 'Equipe' : FILTER_TITLES[state.filter];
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
  if (state.teamCurrent !== channel && state.teamFiles?.length) clearTeamFiles(); // anexos não passam para outro canal
  state.teamCurrent = channel;
  state.current = null;
  $('#emptyState').classList.add('hidden');
  $('#convView').classList.add('hidden');
  $('#teamView').classList.remove('hidden');
  $('#conversation').classList.add('open');
  const ch = (state.teamChannels || []).find((c) => c.id === channel);
  $('#teamTitle').textContent = ch?.name || 'Equipe';
  $('#teamInfo').textContent = channel === 'geral' ? 'Todos os atendentes veem' : ch?.kind === 'grupo' ? `Grupo · ${ch.members_count} participantes` : 'Conversa direta, só vocês dois veem';
  $('#btnTeamMembers').classList.toggle('hidden', ch?.kind !== 'grupo');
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
  if (!m.user_id && String(m.body).startsWith('ℹ️')) { div.className = 'msg system'; div.textContent = `${m.body.replace(/^ℹ️\s*/, '')} · ${fullTime(m.ts)}`; box.appendChild(div); box.scrollTop = box.scrollHeight; return; }
  div.className = `msg ${mine ? 'team-out' : 'team-in'}`;
  const media = m.media_file ? mediaHtml(m) : '';
  const onlyLabel = m.media_file && m.body === teamFileLabel(m.type, m.media_name); // anexo sem mensagem
  div.innerHTML = `${!mine ? `<div class="who">${esc(m.user_name || 'Usuário removido')}</div>` : ''}${m.contacts ? contactCards(m.contacts) : `${media}${onlyLabel ? '' : `<div class="body">${fmt(m.body)}</div>`}`}<div class="ts">${fullTime(m.ts)}</div>`;
  box.appendChild(div);
  div.querySelectorAll('img, video').forEach((el) => el.addEventListener(el.tagName === 'IMG' ? 'load' : 'loadedmetadata', () => { box.scrollTop = box.scrollHeight; }, { once: true }));
  box.scrollTop = box.scrollHeight;
}
$('#teamText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#teamComposer').requestSubmit(); }
});
const teamFileLabel = (type, name) => ({ image: '📷 Foto', video: '🎥 Vídeo', audio: '🎤 Áudio' }[type] || `📎 ${name || 'Arquivo'}`);
// Anexos no chat interno (vários de uma vez, igual à conversa com cliente)
state.teamFiles = [];
function renderTeamFiles() {
  const fs = state.teamFiles;
  $('#teamFileChip').classList.toggle('hidden', !fs.length);
  $('#teamFileChip').innerHTML = !fs.length ? '' : fs.map((f, i) => {
    const thumb = f.type.startsWith('image/') ? `<img class="chip-thumb" src="${f._url || (f._url = URL.createObjectURL(f))}" alt="">` : '📎';
    return `<span class="file-item">${thumb} <span class="fname">${esc(f.name)}</span><button type="button" class="icon" data-rmteamfile="${i}" title="Tirar este anexo">✕</button></span>`;
  }).join('') + (fs.length > 1 ? `<span class="file-count">${fs.length} arquivos · a mensagem vai junto com o primeiro</span>` : '');
}
function addTeamFiles(list) {
  const arr = [...(list || [])].filter(Boolean);
  if (!arr.length || !state.teamCurrent) return;
  const room = 30 - state.teamFiles.length;
  if (arr.length > room) toast('Dá para mandar até 30 arquivos por vez.');
  state.teamFiles.push(...arr.slice(0, Math.max(0, room)));
  renderTeamFiles();
  $('#teamText').focus();
}
function clearTeamFiles() { state.teamFiles.forEach((f) => f._url && URL.revokeObjectURL(f._url)); state.teamFiles = []; renderTeamFiles(); }
$('#teamFileInput').onchange = (e) => { addTeamFiles(e.target.files); e.target.value = ''; };
$('#teamFileChip').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rmteamfile]'); if (!b) return;
  const [f] = state.teamFiles.splice(Number(b.dataset.rmteamfile), 1);
  if (f?._url) URL.revokeObjectURL(f._url);
  renderTeamFiles();
});
// Colar print e arrastar arquivo também funcionam no chat interno
document.addEventListener('paste', (e) => {
  if (state.mode !== 'team' || !state.teamCurrent || document.querySelector('dialog[open]')) return;
  const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
  if (!files.length) return;
  e.preventDefault();
  const stamp = new Date().toLocaleString('sv-SE').replace(/[^0-9]/g, '').slice(0, 12);
  addTeamFiles(files.map((f, n) => (f.name && f.name !== 'image.png' ? f : new File([f], `print-${stamp}${n ? `-${n + 1}` : ''}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: f.type }))));
});
$('#teamView').addEventListener('dragover', (e) => { if (state.teamCurrent && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); $('#teamView').classList.add('drop'); } });
$('#teamView').addEventListener('dragleave', (e) => { if (!e.relatedTarget || !$('#teamView').contains(e.relatedTarget)) $('#teamView').classList.remove('drop'); });
$('#teamView').addEventListener('drop', (e) => {
  $('#teamView').classList.remove('drop');
  if (!e.dataTransfer?.files?.length || !state.teamCurrent) return;
  e.preventDefault(); addTeamFiles(e.dataTransfer.files);
});
$('#teamComposer').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('#teamText').value.trim();
  if ((!text && !state.teamFiles.length) || !state.teamCurrent) return;
  const channel = state.teamCurrent;
  action(async () => {
    const btn = $('#teamComposer button[type=submit]');
    btn.disabled = true;
    try {
      const files = [...state.teamFiles];
      const steps = files.length ? files : [null];
      for (let i = 0; i < steps.length; i++) {
        if (steps.length > 1) btn.textContent = `Enviando ${i + 1}/${steps.length}…`;
        const fd = new FormData();
        fd.append('text', i === 0 ? text : '');
        if (steps[i]) fd.append('file', steps[i]);
        const m = await api(`/api/team/${encodeURIComponent(channel)}`, { method: 'POST', body: fd });
        if (state.teamCurrent === channel) appendTeamMessage(m);
        if (i === 0) $('#teamText').value = '';
        if (steps[i]) { state.teamFiles.splice(state.teamFiles.indexOf(steps[i]), 1); if (steps[i]._url) URL.revokeObjectURL(steps[i]._url); renderTeamFiles(); }
      }
    } finally { btn.disabled = false; btn.textContent = 'Enviar'; }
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
  if (id === 'paneReports') loadReports().catch((err) => dsToast(err.message, 'danger'));
  if (id === 'paneSup') loadSup().catch((err) => dsToast(err.message, 'danger'));
  if (id === 'paneLogins') loadLogins().catch((err) => dsToast(err.message, 'danger'));
  if (id === 'paneLgpd') loadLgpd().catch((err) => dsToast(err.message, 'danger'));
  if (id === 'paneAvisos') loadAvisos().catch((err) => dsToast(err.message, 'danger'));
  if (id === 'paneWebchat') loadWebchat().catch((err) => dsToast(err.message, 'danger'));
  if (id === 'paneCanal') loadCanal().catch((err) => dsToast(err.message, 'danger'));
  if (id === 'paneSystem') loadSystem().catch((err) => dsToast(err.message, 'danger'));
  if (id === 'paneBot') loadEncaminhamento().catch((err) => dsToast(err.message, 'danger'));
  admGroupsHead(id); // 136
}
// 136: Configurações organizadas por grupos, com título e descrição curta de cada aba (menu lateral no computador,
// seletor no celular). Só reorganiza a navegação: as abas, os ids e o que cada uma faz continuam iguais.
const ADM_GROUPS = [
  ['atend', 'Atendimento e canais', {
    paneWa: ['📱 WhatsApp', 'Número conectado ao painel: QR Code, conexão por código e desconexão.'],
    paneCanal: ['✅ Canal oficial', 'API oficial do WhatsApp (Meta): estado das credenciais e do envio.'],
    paneWebchat: ['🌐 Chat do site', 'Botão de conversa no site da empresa; as conversas caem na mesma fila.'],
    paneLion: ['🦁 Lion', 'Setor de cada assunto do Lion e perguntas frequentes da empresa (com revisão antes de ativar).'], // 140
    paneQuick: ['⚡ Respostas rápidas', 'Textos prontos que a equipe chama digitando / na conversa.'],
    paneBot: ['🤖 Setores e robô', 'Menu de setores, horários, mensagens automáticas e grupos por setor.'],
    paneAtend: ['⏱️ SLA, filas e motivos', 'Prazos de resposta, filas de atendimento e motivos de encerramento.'],
    paneAvisos: ['🔔 Avisos automáticos', 'Mensagens automáticas por WhatsApp (vencimentos, lembretes) e o que já foi enviado.'],
    paneSup: ['🕵️ Fiscalização', 'Nota da IA para cada atendimento e alertas de atendimento ruim no seu WhatsApp.'],
    paneReports: ['📊 Relatórios', 'Volume, tempos e satisfação do atendimento por atendente e por setor.'],
  }],
  ['equipe', 'Equipe e acessos', {
    paneUsers: ['👤 Usuários', 'Quem entra no painel, perfil, setores e o que cada um pode aprovar.'],
    paneLogins: ['🔑 Acessos', 'Últimas entradas no painel e tentativas com senha errada.'],
  }],
  ['empresa', 'Empresa e inteligência', {
    paneEmpresas: ['🏢 Empresas e unidades', 'CNPJs do grupo e as unidades de cada um.'],
    paneSettings: ['🧠 IA e geral', 'Chave e modelo da IA, informações da empresa e preferências gerais do atendimento.'],
  }],
  ['dados', 'Dados, segurança e sistema', {
    paneBackup: ['💾 Backup', 'Cópias automáticas diárias, cópia no Dropbox e chaves de recuperação.'],
    paneLgpd: ['🧾 LGPD', 'Prazo de guarda dos dados dos clientes, relatório do titular e registro de ações.'],
    paneWebhooks: ['🔗 Webhooks de saída', 'Avisos automáticos para outros sistemas quando algo acontece no painel.'],
    paneSystem: ['🩺 Sistema', 'Saúde do servidor: serviços, armazenamento e alertas técnicos.'],
  }],
  ['conta', 'Minha conta', {
    panePass: ['🔒 Minha senha', 'Troque a sua senha de acesso.'],
  }],
];
function admGroupsInit() {
  const dlg = $('#adminDlg'); const nav = $('#adminTabs');
  if (!dlg || !nav || dlg.classList.contains('p-adm')) return;
  const main = document.createElement('div'); main.className = 'p-adm-main';
  main.innerHTML = '<label class="p-adm-pick">Ir para <select id="admPick" aria-label="Escolher a configuração"></select></label><div class="p-adm-head" id="admHead"><h3 class="ds-h2"></h3><p></p></div>';
  [...dlg.querySelectorAll(':scope > .pane')].forEach((p) => main.appendChild(p));
  dlg.appendChild(main);
  const btns = [...nav.querySelectorAll('button[data-pane]')];
  const used = new Set();
  for (const [g, label, panes] of ADM_GROUPS) {
    const h = document.createElement('span'); h.className = 'p-adm-grp'; h.dataset.g = g; h.textContent = label; nav.appendChild(h);
    for (const [id, [t]] of Object.entries(panes)) {
      const b = btns.find((x) => x.dataset.pane === id); if (!b) continue;
      const tn = [...b.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim()); if (tn) tn.textContent = `${t} `; // mesmo rótulo do título (com ícone)
      nav.appendChild(b); used.add(b);
    }
  }
  const rest = btns.filter((b) => !used.has(b)); // abas criadas por outros módulos continuam no fim
  if (rest.length) { const h = document.createElement('span'); h.className = 'p-adm-grp'; h.textContent = 'Outros'; nav.appendChild(h); rest.forEach((b) => nav.appendChild(b)); }
  $('#admPick').onchange = (e) => { const b = nav.querySelector(`button[data-pane="${e.target.value}"]`); if (b) b.click(); };
  dlg.classList.add('p-adm');
}
function admInfo(id) { for (const [, gl, panes] of ADM_GROUPS) if (panes[id]) return { g: gl, t: panes[id][0], d: panes[id][1] }; return null; }
function admGroupsHead(id) {
  admGroupsInit();
  const nav = $('#adminTabs'); const b = nav?.querySelector(`button[data-pane="${id}"]`);
  const i = admInfo(id) || { t: b ? b.textContent.trim() : '', d: '' };
  $('#admHead h3').textContent = i.t; $('#admHead p').textContent = i.d;
  // seletor do celular: só as abas visíveis para quem está logado
  const pick = $('#admPick'); const vis = [...nav.querySelectorAll('button[data-pane]')].filter((x) => getComputedStyle(x).display !== 'none' && !x.classList.contains('hidden'));
  pick.innerHTML = ADM_GROUPS.map(([, gl, panes]) => { const o = vis.filter((x) => panes[x.dataset.pane]); return o.length ? `<optgroup label="${esc(gl)}">${o.map((x) => `<option value="${x.dataset.pane}">${esc(panes[x.dataset.pane][0])}</option>`).join('')}</optgroup>` : ''; }).join('')
    + vis.filter((x) => !admInfo(x.dataset.pane)).map((x) => `<option value="${x.dataset.pane}">${esc(x.textContent.trim())}</option>`).join('');
  pick.value = id;
}

// ---------------- canal oficial ----------------
const fmtTs = (t) => (t ? fmtDT2(t) : '—');
function renderCanal(c) {
  $('#canalEstado').textContent = c.rotulo;
  const li = (ic, t, d) => `<li><span class="sys-ic">${ic}</span><div><b>${esc(t)}</b><br><span class="muted">${esc(d)}</span></div></li>`;
  const v = c.verificacao;
  const rows = [
    li(c.canal_ligado ? '🟢' : '⚪', 'Canal oficial', c.canal_ligado ? `Ligado (${c.provedor})` : 'Desligado: o WhatsApp segue pela conexão atual'),
    li(c.faltando.length ? '🔴' : '🟢', 'Credenciais', c.faltando.length ? `Faltam variáveis: ${c.faltando.join(', ')}` : 'Todas as variáveis estão definidas'),
    li(!v ? '⚪' : v.ok ? '🟢' : '🔴', 'Verificação no provedor', !v ? 'Ainda não verificado' : v.ok ? `OK${v.numero ? ' · ' + v.numero : ''}${v.qualidade ? ' · qualidade ' + v.qualidade : ''}${v.limite ? ' · ' + v.limite : ''}` : `Falhou: ${v.detalhe || v.tipo}`),
    li(c.ultimo_webhook ? '🟢' : '🟡', 'Webhook', `Último evento: ${fmtTs(c.ultimo_webhook)}${c.webhook_url ? ' · URL cadastrada: ' + c.webhook_url : ''}`),
    li(c.coexistence_visto ? '🟢' : '⚪', 'Coexistence', c.coexistence_visto ? `Evento do aplicativo recebido em ${fmtTs(c.coexistence_visto)}` : 'Nenhum evento do aplicativo recebido ainda'),
    li('⚪', 'Histórico', c.historico ? `${c.historico}${c.historico_progresso ? ' (' + c.historico_progresso + '%)' : ''}` : 'Não recebido'),
    li('⚪', 'Eventos nas últimas 24 h', Object.entries(c.eventos_24h).map(([k, n]) => `${k}: ${n}`).join(' · ') || 'nenhum'),
  ];
  $('#canalChecks').innerHTML = rows.join('');
}
async function loadPedidos() {
  const r = await api('/api/mcp/aprovacoes');
  const linha = (p) => {
    const botoes = p.status === 'pendente'
      ? '<button class="btn small" data-ap="' + p.id + '" data-d="aprovar">Aprovar</button> <button class="btn small" data-ap="' + p.id + '" data-d="recusar">Recusar</button>' : '';
    return '<tr><td>' + fmtDT2(p.created_at) + '</td><td><small>' + esc(p.resumo) + '</small></td><td>' + esc(p.status) + '</td><td>' + botoes + '</td></tr>';
  };
  $('#mcpPedidos').innerHTML = r.length
    ? '<thead><tr><th>Quando</th><th>Pedido</th><th>Situação</th><th></th></tr></thead><tbody>' + r.map(linha).join('') + '</tbody>'
    : '<tbody><tr><td class="muted">Nenhum pedido.</td></tr></tbody>';
  document.querySelectorAll('#mcpPedidos [data-ap]').forEach((b) => {
    b.onclick = async () => {
      try { await api('/api/mcp/aprovacoes/' + b.dataset.ap, { method: 'POST', body: { decisao: b.dataset.d } }); } catch (err) { dsToast(err.message, 'danger'); }
      loadPedidos().catch(() => {});
    };
  });
}
async function loadCreds() {
  const r = await api('/api/canal-oficial/credenciais');
  $('#credNome').innerHTML = r.map((c) => '<option value="' + c.nome + '">' + c.nome + '</option>').join('');
  $('#credLista').innerHTML = r.map((c) => {
    const ic = c.configurado ? '🟢' : '⚪';
    const info = c.configurado ? ('configurada (' + c.origem + ')' + (c.valor ? ' · ' + esc(c.valor) : '')) : 'não configurada';
    const rm = c.origem === 'painel' ? ' <button type="button" class="btn small" data-credrm="' + c.nome + '">Remover</button>' : '';
    return '<li><span class="sys-ic">' + ic + '</span><div><b>' + c.nome + '</b><br><span class="muted">' + info + '</span>' + rm + '</div></li>';
  }).join('');
  document.querySelectorAll('[data-credrm]').forEach((b) => {
    b.onclick = async () => {
      if (!(await dsConfirm({ titulo: 'Remover credencial', texto: 'Remover ' + b.dataset.credrm + '?', confirmar: 'Remover', perigo: true }))) return;
      try { await api('/api/canal-oficial/credenciais', { method: 'POST', body: { acao: 'remover', nome: b.dataset.credrm } }); loadCreds().catch(() => {}); } catch (err) { dsToast(err.message, 'danger'); }
    };
  });
}
$('#credForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try { await api('/api/canal-oficial/credenciais', { method: 'POST', body: { nome: f.get('nome'), valor: f.get('valor') } }); e.target.reset(); loadCreds().catch(() => {}); } catch (err) { dsToast(err.message, 'danger'); }
};
async function loadChaves() {
  const k = await api('/api/mcp/chaves');
  const txt = (v, env) => (v ? 'ativa' + (env ? ' (definida no servidor)' : '') : 'não gerada');
  $('#mcpChaves').textContent = 'Chave de consulta: ' + txt(k.read, k.origem_env.read) + ' · Chave de ação: ' + txt(k.action, k.origem_env.action);
}
document.querySelectorAll('[data-mcpkey]').forEach((b) => {
  b.onclick = async () => {
    if (!(await dsConfirm({ titulo: 'Gerar chave nova', texto: 'Gerar uma chave nova? A anterior deixa de funcionar.', confirmar: 'Gerar', perigo: true }))) return;
    try {
      const r = await api('/api/mcp/chaves', { method: 'POST', body: { tipo: b.dataset.mcpkey } });
      await dsPrompt({ titulo: 'Chave gerada', texto: 'Copie a chave agora: ela não será mostrada de novo.', rotulo: 'Chave', valor: r.chave, tipo: 'text', obrigatorio: false, selecionar: true, confirmar: 'Já copiei', cancelar: 'Fechar' });
      loadChaves().catch(() => {});
    } catch (err) { dsToast(err.message, 'danger'); }
  };
});
document.querySelectorAll('[data-mcprev]').forEach((b) => {
  b.onclick = async () => {
    if (!(await dsConfirm({ titulo: 'Revogar chave', texto: 'Revogar esta chave? Quem a usa perde o acesso na hora.', confirmar: 'Revogar', perigo: true }))) return;
    try { await api('/api/mcp/chaves', { method: 'POST', body: { acao: 'revogar', tipo: b.dataset.mcprev } }); loadChaves().catch(() => {}); } catch (err) { dsToast(err.message, 'danger'); }
  };
});
async function loadCanal() { renderCanal(await api('/api/canal-oficial')); loadPedidos().catch(() => {}); loadChaves().catch(() => {}); loadCreds().catch(() => {}); }
$('#canalVerificar').onclick = async () => { try { renderCanal(await api('/api/canal-oficial/verificar', { method: 'POST' })); } catch (err) { dsToast(err.message, 'danger'); } };

// ---------------- saúde do sistema ----------------
const SYS_ICON = { ok: '🟢', aviso: '🟡', erro: '🔴' };
function sysBadge(status) {
  const bad = status === 'erro';
  $('#sysDot')?.classList.toggle('hidden', !bad);
  $('#btnAdmin')?.classList.toggle('sys-alert', bad);
}
async function loadSystem() {
  const h = await api('/api/system/health');
  sysBadge(h.status);
  $('#sysSummary').textContent = h.status === 'ok' ? '✅ Tudo funcionando.' : h.status === 'aviso' ? '🟡 Funcionando, com pontos de atenção.' : '🔴 Há problemas que precisam de atenção.';
  $('#sysChecks').innerHTML = h.checks.map((c) => `<li class="sys-${c.status}"><span class="sys-ic">${SYS_ICON[c.status]}</span><div><b>${esc(c.label)}</b><br><span class="muted">${esc(c.detail)}</span></div></li>`).join('');
  $('#sysErrors').innerHTML = h.errors.length
    ? `<thead><tr><th>Quando</th><th>Erro</th></tr></thead><tbody>${h.errors.map((e) => `<tr><td>${fmtDT2(e.at)}</td><td><small>${esc(e.text)}</small></td></tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="muted">Nenhum erro nas últimas 24 horas.</td></tr></tbody>';
  $('#sysErrBox').querySelector('summary').textContent = `Erros registrados nas últimas 24 horas (${h.errors.length})`;
}
$('#sysRefresh').onclick = () => loadSystem().catch((err) => dsToast(err.message, 'danger'));
// administrador: confere a saúde ao entrar e a cada 10 minutos (bolinha vermelha em Ajustes se houver erro)
async function sysPoll() {
  if (state.me?.role !== 'admin') return;
  try { const h = await api('/api/system/health'); sysBadge(h.status); } catch { /* sem conexão */ }
}
setTimeout(sysPoll, 4000);
setInterval(sysPoll, 10 * 60 * 1000);

// ---------------- chat do site ----------------
async function loadWebchat() {
  const w = await api('/api/webchat/settings');
  const f = $('#wcForm');
  f.elements.enabled.checked = w.enabled;
  f.elements.title.value = w.title || '';
  f.elements.greeting.value = w.greeting || '';
  f.elements.color.value = w.color;
  f.elements.origins.value = (w.origins || []).join('\n');
  const base = location.origin;
  $('#wcCode').value = `<script src="${base}/webchat.js" async><` + '/script>';
  $('#wcLink').value = `${base}/webchat`;
  $('#wcMsg').textContent = w.enabled ? '🟢 Ligado' : '⚪ Desligado: o botão não aparece no site e o link mostra "indisponível".';
}
$('#wcForm').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.target;
  try {
    await api('/api/webchat/settings', { method: 'PUT', body: { enabled: f.elements.enabled.checked, title: f.elements.title.value, greeting: f.elements.greeting.value, color: f.elements.color.value, origins: f.elements.origins.value } });
    await loadWebchat(); $('#wcMsg').textContent = `✅ Salvo. ${$('#wcMsg').textContent}`;
  } catch (err) { dsToast(err.message, 'danger'); }
});
$$('[data-copy]').forEach((b) => b.onclick = async () => { const el = $(b.dataset.copy); el.select(); try { await navigator.clipboard.writeText(el.value); toast('Copiado'); } catch { document.execCommand('copy'); } });
$('#wcTest').onclick = () => window.open('/webchat', '_blank', 'noopener');

// ---------------- LGPD: prazo de guarda e registro ----------------
const LGPD_ACT = { 'lgpd.relatorio_titular': '📄 Relatório do titular gerado', 'lgpd.cliente_anonimizado': '🗑️ Cliente anonimizado', 'lgpd.prazo_guarda': '⚙️ Prazo de guarda alterado' };
let lgpdCfg = null;
async function loadLgpd() {
  lgpdCfg = await api('/api/crm/lgpd/retention');
  const f = $('#lgpdForm');
  f.elements.enabled.checked = lgpdCfg.months > 0;
  f.elements.months.value = lgpdCfg.months || lgpdCfg.suggested_months;
  f.elements.docs_days.value = lgpdCfg.docs_days;
  $('#lgpdPreviewOut').innerHTML = '';
  $('#lgpdMsg').textContent = lgpdCfg.last_run ? `Última verificação automática: ${fmtDT2(lgpdCfg.last_run)} · ${lgpdCfg.last_count} cliente(s) anonimizado(s).` : (lgpdCfg.months ? 'A rotina roda a cada 12 horas.' : 'Desligado: nenhum cliente é anonimizado automaticamente.');
  const who = (l) => (l.actor_type === 'system' ? 'Rotina automática' : esc(l.user_name || 'Usuário'));
  const what = (l) => `${LGPD_ACT[l.action] || esc(l.action)}${l.entity_id && l.action !== 'lgpd.prazo_guarda' ? ` · cliente #${esc(l.entity_id)}` : ''}${l.detail?.reason ? ` · ${esc(l.detail.reason)}` : ''}${l.action === 'lgpd.prazo_guarda' && l.detail ? ` · ${l.detail.months ? `${esc(l.detail.months)} meses` : 'desligado'}` : ''}`;
  $('#lgpdLog').innerHTML = lgpdCfg.log.length
    ? `<thead><tr><th>Quando</th><th>O que</th><th>Quem</th></tr></thead><tbody>${lgpdCfg.log.map((l) => `<tr><td>${fmtDT2(l.at)}</td><td>${what(l)}</td><td>${who(l)}</td></tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="muted">Nenhuma ação registrada ainda.</td></tr></tbody>';
}
async function lgpdSimulate(months) {
  const r = await api('/api/crm/lgpd/retention/preview', { method: 'POST', body: { months } });
  $('#lgpdPreviewOut').innerHTML = r.total
    ? `<div class="com-edit-banner">Com ${r.months} meses, <b>${r.total} cliente(s)</b> seriam anonimizados agora.${r.sample.length ? `<ul class="com-hist">${r.sample.map((c) => `<li>${esc(c.name)} <small class="muted">último contato ${new Date(c.last_activity * 1000).toLocaleDateString('pt-BR')}</small></li>`).join('')}</ul>${r.total > r.sample.length ? `<small class="muted">e mais ${r.total - r.sample.length}…</small>` : ''}` : ''}</div>`
    : `<div class="com-edit-banner">Com ${r.months} meses, nenhum cliente seria anonimizado agora.</div>`;
  return r;
}
$('#lgpdPreview').onclick = () => lgpdSimulate(Number($('#lgpdForm').elements.months.value)).catch((err) => dsToast(err.message, 'danger'));
$('#lgpdForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target; const on = f.elements.enabled.checked; const months = Number(f.elements.months.value);
  try {
    if (on && months !== lgpdCfg.months) {
      const r = await lgpdSimulate(months);
      if (!(await dsConfirm({ titulo: 'Ligar prazo de guarda', texto: `Ligar o prazo de guarda de ${months} meses?\n\n${r.total} cliente(s) serão anonimizados na próxima verificação (em até 12 horas). Isso NÃO tem volta.`, confirmar: 'Ligar', perigo: true }))) return;
    }
    await api('/api/crm/lgpd/retention', { method: 'PUT', body: { months: on ? months : 0, docs_days: Number(f.elements.docs_days.value) } });
    await loadLgpd();
    $('#lgpdMsg').textContent = '✅ Salvo. ' + $('#lgpdMsg').textContent;
  } catch (err) { dsToast(err.message, 'danger'); }
});

// ---------------- relatórios ----------------
const dur = (s) => (s == null ? '—' : s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)}h${String(Math.round((s % 3600) / 60)).padStart(2, '0')}`);
const kpi = (v, l, alertOn) => `<div class="kpi ${alertOn ? 'alert' : ''}"><b>${v ?? 0}</b><span>${l}</span></div>`;
// datas no horário de Cuiabá (AAAA-MM-DD)
const ymd = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });
function repRange() {
  const v = $('#repPeriod').value;
  const today = ymd(Date.now());
  const [y, m] = today.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  const lastDay = (yy, mm) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  if (v === 'today') return { from: today, to: today };
  if (v === 'yesterday') { const d = ymd(Date.now() - 86400000); return { from: d, to: d }; }
  if (v === 'month') return { from: `${y}-${pad(m)}-01`, to: today };
  if (v === 'lastmonth') { const py = m === 1 ? y - 1 : y; const pm = m === 1 ? 12 : m - 1; return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${lastDay(py, pm)}` }; }
  if (v === 'custom') return { from: $('#repFrom').value || today, to: $('#repTo').value || today };
  return { from: ymd(Date.now() - (Number(v) - 1) * 86400000), to: today };
}
function repQuery() {
  const r = repRange();
  const q = new URLSearchParams({ from: r.from, to: r.to });
  if ($('#repUser').value) q.set('user', $('#repUser').value);
  if ($('#repDept').value !== '') q.set('dept', $('#repDept').value);
  return q;
}
const brDate = (s) => s.split('-').reverse().join('/');
function repFilterText() {
  const r = repRange();
  const parts = [r.from === r.to ? `Dia ${brDate(r.from)}` : `De ${brDate(r.from)} até ${brDate(r.to)}`];
  if ($('#repUser').value) parts.push(`Atendente: ${$('#repUser').selectedOptions[0].text}`);
  if ($('#repDept').value !== '') parts.push(`Setor: ${$('#repDept').selectedOptions[0].text}`);
  return parts.join(' · ');
}
function fillRepSelects() {
  const keepU = $('#repUser').value, keepD = $('#repDept').value;
  $('#repUser').innerHTML = '<option value="">Todos</option>' + (state.users || []).filter((u) => u.active !== 0).map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('');
  $('#repDept').innerHTML = '<option value="">Todos</option>' + (state.departments || []).map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('') + '<option value="0">Sem setor</option>';
  $('#repUser').value = keepU; $('#repDept').value = keepD;
}
const fmtDT = (s) => (s ? new Date(s * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
let lastReport = null;
function repTables(r) {
  const t = r.totals;
  return {
    users: '<tr><th>Atendente</th><th class="num">Finalizados</th><th class="num">1ª resposta</th><th class="num">Duração média</th><th class="num">Nota cliente</th><th class="num">Avaliações</th><th class="num">Nota IA</th></tr>'
      + (r.porAtendente.map((u) => `<tr><td>${esc(u.name)}</td><td class="num">${u.finalizados || 0}</td><td class="num">${dur(u.primeira_resposta)}</td><td class="num">${dur(u.duracao)}</td><td class="num">${u.nota ?? '—'}</td><td class="num">${u.avaliacoes || 0}</td><td class="num">${u.nota_ia ?? '—'}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhum atendente.</td></tr>'),
    depts: '<tr><th>Setor</th><th class="num">Finalizados</th><th class="num">1ª resposta</th><th class="num">Duração média</th><th class="num">Nota</th></tr>'
      + (r.porSetor.map((d) => `<tr><td>${esc(d.name)}</td><td class="num">${d.finalizados}</td><td class="num">${dur(d.primeira_resposta)}</td><td class="num">${dur(d.duracao)}</td><td class="num">${d.nota ?? '—'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum atendimento finalizado no período.</td></tr>'),
    totals: [[t.abertos || 0, 'atendimentos abertos'], [t.finalizados || 0, 'finalizados'], [dur(t.primeira_resposta), '1ª resposta (média)'], [dur(t.duracao), 'duração média'], [t.nota ?? '—', `nota média (${t.avaliacoes || 0} avaliações)`]],
  };
}
function repListRows(list) {
  return '<tr><th>Aberto em</th><th>Cliente</th><th>Setor</th><th>Atendente</th><th class="num">1ª resposta</th><th class="num">Duração</th><th class="num">Nota</th></tr>'
    + (list.map((x) => `<tr><td>${fmtDT(x.opened_at)}</td><td>${esc(x.cliente || '')}<br><small class="muted">${esc(fmtTel(x.phone))}</small></td><td>${esc(x.setor || 'Sem setor')}</td><td>${esc(x.atendente || '—')}</td><td class="num">${dur(x.primeira_resposta)}</td><td class="num">${x.closed_at ? dur(x.duracao) : '<i>em aberto</i>'}</td><td class="num">${x.rating ? `${x.rating} ★` : '—'}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhum atendimento com esses filtros.</td></tr>');
}
function repFilteredList() {
  const s = $('#repSearch').value.trim().toLowerCase();
  const list = lastReport?.lista || [];
  if (lastReport?.busca_no_servidor != null) return list; // 215: período com mais atendimentos do que a tela recebe — a procura já veio feita do servidor, sobre todos
  return s ? list.filter((x) => `${x.cliente} ${x.phone} ${x.atendente} ${x.setor}`.toLowerCase().includes(s)) : list;
}
function renderRepList() {
  const list = repFilteredList();
  $('#repList').innerHTML = repListRows(list);
  const r = lastReport;
  $('#repListCount').textContent = `(${list.length.toLocaleString('pt-BR')}${r?.lista_cortada ? ` de ${Number(r.lista_total).toLocaleString('pt-BR')}` : ''})`;
  // 215 (P-212c): avisa quando o período tem mais atendimentos do que a tela mostra
  avisoTeto('#repList', r && { cortada: r.lista_cortada, total: r.lista_total, list: r.lista }, 'atendimentos', 'Aparecem os abertos mais recentemente. A procura abaixo olha todos os atendimentos do período; o botão Planilha (Excel) leva todos.');
}
// 215 (P-212c): quando a lista foi cortada, a procura é refeita no servidor (olha todos os atendimentos do período, não só os da tela)
let repBuscaT, repBuscaN = 0;
function repBuscar() {
  const s = $('#repSearch').value.trim();
  if (!lastReport || !(lastReport.lista_cortada || lastReport.busca_no_servidor != null)) { renderRepList(); return; }
  clearTimeout(repBuscaT);
  repBuscaT = setTimeout(async () => {
    const vez = ++repBuscaN;
    try {
      const r = await api(`/api/reports?${repQuery()}&q=${encodeURIComponent(s)}`);
      if (vez !== repBuscaN || !lastReport) return;
      Object.assign(lastReport, { lista: r.lista, lista_total: r.lista_total, lista_cortada: r.lista_cortada, busca_no_servidor: s || null });
      renderRepList();
    } catch (err) { toast(err.message); }
  }, 300);
}
async function loadReports() {
  fillRepSelects();
  $$('.rep-custom').forEach((l) => l.classList.toggle('hidden', $('#repPeriod').value !== 'custom'));
  const r = await api(`/api/reports?${repQuery()}`);
  lastReport = r;
  $('#repRange').textContent = repFilterText();
  const a = r.agora;
  $('#repNow').innerHTML = kpi(a.na_fila, 'na fila agora') + kpi(a.em_atendimento, 'em atendimento') + kpi(a.escolhendo_setor, 'escolhendo setor')
    + kpi(a.esperando_demais, `esperando há mais de ${r.wait_alert_minutes} min`, a.esperando_demais > 0) + kpi(dur(a.espera_mais_antiga), 'maior espera agora', a.espera_mais_antiga > r.wait_alert_minutes * 60);
  const tb = repTables(r);
  $('#repTotals').innerHTML = tb.totals.map(([v, l]) => kpi(v, l)).join('');
  $('#repUsers').innerHTML = tb.users;
  $('#repDepts').innerHTML = tb.depts;
  const max = Math.max(1, ...Object.values(r.notas));
  $('#repStars').innerHTML = [5, 4, 3, 2, 1].map((n) => `<div><span>${n} ★</span><i style="width:${((r.notas[n] || 0) / max) * 100}%"></i><span class="num">${r.notas[n] || 0}</span></div>`).join('');
  renderRepList();
  if (r.lista_cortada && $('#repSearch').value.trim()) repBuscar(); // 215: a procura digitada vale para todos os atendimentos do período
}
function printReport() {
  const r = lastReport;
  if (!r) return;
  const tb = repTables(r);
  const list = repFilteredList();
  const stars = [5, 4, 3, 2, 1].map((n) => `<td>${n} ★: <b>${r.notas[n] || 0}</b></td>`).join('');
  printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Relatório de atendimentos</title><style>
    @page{margin:12mm} body{font:11px/1.4 system-ui,Arial,sans-serif;color:#111;margin:0}
    header{display:flex;align-items:center;gap:8mm;border-bottom:2px solid #B62025;padding-bottom:8px;margin-bottom:10px}
    header img{height:42px} header .t{margin-left:auto;text-align:right}
    /* 163: logo oficial SAL (public/marca), 34 mm, área de segurança 3x; o da Pantanal fica separado, como era */
    header img.sal{width:34mm;height:auto;padding:4.7mm 0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    h2{font-size:13px;margin:14px 0 6px;color:#B62025} .k{display:flex;flex-wrap:wrap;gap:6px}
    .k div{border:1px solid #ccc;border-radius:6px;padding:5px 9px;min-width:90px} .k b{display:block;font-size:15px}
    table{width:100%;border-collapse:collapse} th,td{border-bottom:1px solid #ddd;padding:3px 5px;text-align:left;vertical-align:top}
    th{background:#f3f3f3} .num{text-align:right} small{color:#666} tr{break-inside:avoid} .muted{color:#777}
  </style></head><body><header><img class="sal" src="${location.origin}/marca/sal-logo.svg" alt="SAL Aluguel de Carros"><img src="${location.origin}/icons/logo-pantanal.png" alt="Pantanal Locadora">
  <div class="t"><b>Relatório de atendimentos</b><br>${esc(repFilterText())}<br>Impresso em ${dsDateTime(Date.now())}</div></header>
  <h2>Resumo do período</h2><div class="k">${tb.totals.map(([v, l]) => `<div><b>${esc(String(v))}</b>${esc(l)}</div>`).join('')}</div>
  <h2>Por atendente</h2><table>${tb.users}</table>
  <h2>Por setor</h2><table>${tb.depts}</table>
  <h2>Notas da pesquisa de satisfação</h2><table><tr>${stars}</tr></table>
  <h2>Atendimentos (${list.length})</h2><table>${repListRows(list)}</table></body></html>`);
}
const repReload = () => loadReports().catch((err) => dsToast(err.message, 'danger'));
['#repPeriod', '#repUser', '#repDept', '#repFrom', '#repTo'].forEach((s) => { $(s).onchange = repReload; });
$('#repRefresh').onclick = repReload;
$('#repSearch').oninput = repBuscar; // 215: com lista cortada, procura no servidor
$('#repPrint').onclick = printReport;
$('#repCsv').onclick = () => {
  const q = repQuery();
  if (state.mediaKey) q.set('k', state.mediaKey);
  const a = document.createElement('a'); a.href = `/api/reports.csv?${q}`; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
};

// ---------------- fiscalização ----------------
const scoreTag = (v, max) => {
  if (v == null) return '<span class="score none">—</span>';
  const p = v / max;
  return `<span class="score ${p >= 0.7 ? 'good' : p >= 0.5 ? 'mid' : 'bad'}">${v}</span>`;
};
async function loadSup() {
  const s = await api('/api/supervisor');
  const f = $('#supForm');
  for (const k of ['sup_enabled', 'sup_ai_eval', 'sup_daily']) f[k].checked = s[k] === '1';
  for (const k of ['sup_phone', 'sup_ai_min', 'sup_rating_max', 'sup_wait_minutes', 'sup_daily_hour']) f[k].value = s[k] || '';
  $('#supAiWarn').textContent = s.ai ? '' : '(cadastre a chave da Claude em "IA e geral" para funcionar)';
  await loadSupTickets();
}
async function loadSupTickets() {
  const rows = await api(`/api/supervisor/tickets${$('#supLow').checked ? '?low=1' : ''}`);
  state.supRows = rows;
  $('#supTable').innerHTML = '<tr><th>Finalizado</th><th>Atendente</th><th>Cliente</th><th class="num">Nota cliente</th><th class="num">Nota IA</th><th>Resumo</th></tr>'
    + (rows.map((r) => `<tr class="sup-row" data-sup="${r.id}">
        <td>${new Date(r.closed_at * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
        <td>${esc(r.agent || '—')}</td><td>${esc(r.client_name || (r.phone ? fmtTel(r.phone) : '—'))}</td>
        <td class="num">${scoreTag(r.rating, 5)}</td><td class="num">${scoreTag(r.ai_score, 10)}</td>
        <td>${esc(r.ai_feedback?.resumo || (r.ai_status && r.ai_status !== 'ok' ? { avaliando: 'Avaliando…', sem_chave: 'Sem chave da Claude', sem_conversa: 'Sem conversa para avaliar' }[r.ai_status] || r.ai_status : '—'))}</td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">Nenhum atendimento finalizado ainda.</td></tr>');
}
$('#supLow').onchange = () => loadSupTickets().catch((err) => dsToast(err.message, 'danger'));
$('#supTable').addEventListener('click', (e) => action(async () => {
  const btn = e.target.closest('[data-sup-act]');
  if (btn) {
    if (btn.dataset.supAct === 'open') { $('#adminDlg').close(); await openChat(btn.dataset.chat); }
    if (btn.dataset.supAct === 'eval') { btn.disabled = true; btn.textContent = 'Avaliando…'; await api(`/api/supervisor/tickets/${btn.dataset.id}/evaluate`, { method: 'POST' }); await loadSupTickets(); }
    return;
  }
  const tr = e.target.closest('tr[data-sup]');
  if (!tr) return;
  const next = tr.nextElementSibling;
  if (next?.classList.contains('sup-detail')) { next.remove(); return; }
  const r = state.supRows.find((x) => String(x.id) === tr.dataset.sup);
  const fb = r.ai_feedback;
  const list = (t, items) => (items?.length ? `<b>${t}</b><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '');
  tr.insertAdjacentHTML('afterend', `<tr class="sup-detail"><td colspan="6">
    ${fb ? `${fb.gravidade === 'grave' ? '<b class="error">Gravidade: grave</b><br>' : ''}${list('A melhorar', fb.pontos_a_melhorar)}${list('Pontos positivos', fb.pontos_positivos)}` : '<span class="muted">Sem avaliação da IA.</span>'}
    <div class="muted">Setor: ${esc(r.department || '—')} · 1ª resposta: ${dur(r.first_response)}</div>
    <div class="row" style="margin-top:6px"><button type="button" class="btn small" data-sup-act="open" data-chat="${esc(r.chat_id)}">Abrir conversa</button>
    <button type="button" class="btn small" data-sup-act="eval" data-id="${r.id}">${fb ? 'Avaliar de novo' : 'Avaliar agora'}</button></div></td></tr>`);
}));
$('#supForm').addEventListener('submit', (e) => action(async () => {
  e.preventDefault();
  const f = e.target;
  await api('/api/supervisor', { method: 'PUT', body: {
    sup_enabled: f.sup_enabled.checked, sup_ai_eval: f.sup_ai_eval.checked, sup_daily: f.sup_daily.checked, sup_phone: f.sup_phone.value,
    sup_ai_min: f.sup_ai_min.value, sup_rating_max: f.sup_rating_max.value, sup_wait_minutes: f.sup_wait_minutes.value, sup_daily_hour: f.sup_daily_hour.value,
  } });
  $('#supMsg').textContent = 'Salvo!';
  setTimeout(() => $('#supMsg').textContent = '', 2000);
}));
$('#supTest').onclick = () => action(async () => {
  await api('/api/supervisor', { method: 'PUT', body: { sup_phone: $('#supForm').sup_phone.value } });
  await api('/api/supervisor/test', { method: 'POST' });
  $('#supMsg').textContent = 'Mensagem de teste enviada. Confira seu WhatsApp.';
});
$('#supSummary').onclick = () => action(async () => {
  await api('/api/supervisor/summary', { method: 'POST' });
  $('#supMsg').textContent = 'Resumo enviado para o seu WhatsApp.';
});

// ---------------- acessos ----------------
async function loadLogins() {
  const rows = await api('/api/logins');
  const device = (ua) => (/iphone|ipad/i.test(ua) ? 'iPhone' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : 'Outro');
  $('#loginsTable').innerHTML = '<tr><th>Quando</th><th>Usuário</th><th>Resultado</th><th>Aparelho</th><th>IP</th></tr>' + rows.map((e) => `
    <tr><td>${new Date(e.at * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
    <td>${esc(e.user_name || e.username)}</td><td>${e.ok ? '✅ entrou' : '<span class="error">❌ senha errada</span>'}</td>
    <td>${device(e.user_agent || '')}</td><td>${esc(e.ip || '')}</td></tr>`).join('');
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
  $('#settingsForm [name=privacy_mode]').checked = s.privacy_mode;
  $('#settingsForm [name=read_receipts]').checked = s.read_receipts;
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
  for (const k of ['menu_enabled', 'hours_enabled', 'closing_enabled', 'rating_enabled', 'welcome_enabled', 'lunch_enabled', 'closing_warn_enabled', 'auto_close_enabled']) f[k].checked = !!s[k];
  f.lunch_start.value = s.lunch_start || '12:00'; f.lunch_end.value = s.lunch_end || '13:00'; f.closing_warn_minutes.value = s.closing_warn_minutes ?? 15;
  $('#lunchNow').textContent = s.lunch_now ? '· agora: em horário de almoço' : '';
  f.wait_alert_minutes.value = s.wait_alert_minutes ?? 10;
  for (const k of ['menu_text', 'msg_dept_chosen', 'msg_after_hours', 'msg_handoff_closed', 'msg_closing', 'msg_rating', 'msg_rating_thanks', 'msg_welcome', 'msg_lunch', 'msg_closing_warn']) f[k].value = s[k] || '';
  f.google_review_enabled.checked = !!s.google_review_enabled; f.google_review_url.value = s.google_review_url || ''; f.google_review_min.value = String(s.google_review_min || 4); f.msg_google_review.value = s.msg_google_review || '';
  f.maint_destination.value = s.maint_destination || '';
  $('#maintGroups').innerHTML = (s.known_groups || []).map((g) => `<option value="${esc(g.id)}">${esc(g.name || g.id)}</option>`).join('');
  f.start.value = s.hours?.start || '08:00';
  f.end.value = s.hours?.end || '18:00';
  $('#hoursDays').innerHTML = DAYS.map((d, i) => `<label class="check"><input type="checkbox" name="day" value="${i}" ${s.hours?.days?.includes(i) ? 'checked' : ''}/> ${d}</label>`).join('');
  $('#openNow').textContent = s.open_now ? '· agora: dentro do horário' : '· agora: fora do horário';
  renderDepts();
}
function renderDepts() {
  const deps = state.departments || [];
  $('#deptList').innerHTML = deps.map((d) => `
    <li><span class="num">${d.position}</span><input type="text" value="${esc(d.name)}" data-dept-name="${d.id}" />
      <label class="check"><input type="checkbox" data-dept-active="${d.id}" ${d.active ? 'checked' : ''}/> ativo</label>
      <span class="dept-sel"><select data-dept-intake="${d.id}" title="O que acontece quando o cliente escolhe este setor"><option value="">Atendimento normal</option><option value="manutencao" ${d.intake === 'manutencao' ? 'selected' : ''}>Agendar manutenção</option></select>
      <select data-dept-parent="${d.id}" title="Em que tela do robô este setor aparece">
        <option value="">Na primeira tela</option>
        ${deps.filter((p) => p.id !== d.id && !p.parent_id).map((p) => `<option value="${p.id}" ${d.parent_id === p.id ? 'selected' : ''}>Dentro de ${esc(p.name)}</option>`).join('')}
      </select></span></li>`).join('');
  updateMenuPreview();
}
function updateMenuPreview() {
  const list = (state.departments || []).filter((d) => d.active && !d.parent_id).map((d) => `*${d.position}* - ${d.name}`).join('\n');
  $('#menuPreview').innerHTML = fmt(`${$('#botForm').menu_text.value}\n\n${list}`);
}
$('#botForm').menu_text.addEventListener('input', updateMenuPreview);
$('#deptList').addEventListener('change', (e) => action(async () => {
  const id = e.target.dataset.deptName || e.target.dataset.deptActive || e.target.dataset.deptIntake || e.target.dataset.deptParent;
  if (!id) return;
  const body = e.target.dataset.deptName ? { name: e.target.value } : e.target.dataset.deptIntake ? { intake: e.target.value }
    : e.target.dataset.deptParent ? { parent_id: e.target.value ? Number(e.target.value) : null } : { active: e.target.checked };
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
    menu_enabled: f.menu_enabled.checked, hours_enabled: f.hours_enabled.checked, closing_enabled: f.closing_enabled.checked, rating_enabled: f.rating_enabled.checked,
    msg_rating: f.msg_rating.value, msg_rating_thanks: f.msg_rating_thanks.value, google_review_enabled: f.google_review_enabled.checked, google_review_url: f.google_review_url.value, google_review_min: Number(f.google_review_min.value), msg_google_review: f.msg_google_review.value, wait_alert_minutes: Number(f.wait_alert_minutes.value || 0),
    menu_text: f.menu_text.value, msg_dept_chosen: f.msg_dept_chosen.value, msg_after_hours: f.msg_after_hours.value, msg_handoff_closed: f.msg_handoff_closed.value, msg_closing: f.msg_closing.value,
    hours: { days: $$('#hoursDays input:checked').map((i) => Number(i.value)), start: f.start.value, end: f.end.value },
    welcome_enabled: f.welcome_enabled.checked, msg_welcome: f.msg_welcome.value,
    lunch_enabled: f.lunch_enabled.checked, lunch_start: f.lunch_start.value, lunch_end: f.lunch_end.value, msg_lunch: f.msg_lunch.value,
    closing_warn_enabled: f.closing_warn_enabled.checked, closing_warn_minutes: Number(f.closing_warn_minutes.value || 0), msg_closing_warn: f.msg_closing_warn.value,
    auto_close_enabled: f.auto_close_enabled.checked,
    maint_destination: f.maint_destination.value.trim(),
  } });
  fillBot(await api('/api/settings'));
  $('#botMsg').textContent = 'Salvo!';
  setTimeout(() => $('#botMsg').textContent = '', 2000);
}));

// ---------------- setores: grupo e responsável por setor, caixa de saída ----------------
const encN = (e, k) => e.resumo?.[k] || 0;
function rotuloCaixa(i, conectado) {
  if (i.status === 'pendente') return conectado ? 'pendente: aguardando o envio' : 'pendente: aguardando a conexão do WhatsApp';
  if (i.status === 'sem_destino') return 'sem grupo configurado: nada foi enviado';
  if (i.status === 'enviado') return i.recibo ? 'enviada: o WhatsApp confirmou, aguardando o recibo de entrega' : 'enviada: aguardando a confirmação do WhatsApp';
  if (i.status === 'entregue') return 'entregue: recibo do WhatsApp recebido';
  return `falhou: ${i.ultimo_erro || 'motivo não informado'}`;
}
function renderEncaminhamento(e) {
  $('#encStatus').innerHTML = `WhatsApp: ${e.conectado ? '<b>conectado</b> ✅' : '<b>desconectado</b> ❌ (as mensagens ficam pendentes até conectar)'} · pendentes: ${encN(e, 'pendente')} · enviadas: ${encN(e, 'enviado')} · entregues: ${encN(e, 'entregue')} · falhas: ${encN(e, 'falhou')} · sem grupo: ${encN(e, 'sem_destino')}`;
  // Lista de grupos com o nome (o teclado do celular mostra o ID do grupo, por isso não usamos datalist)
  const opcoesGrupo = (atual) => {
    const lista = e.grupos.map((g) => ({ id: g.id, nome: g.name || g.id }));
    if (atual && !lista.some((g) => g.id === atual)) lista.unshift({ id: atual, nome: `${atual} (não está na lista)` });
    return '<option value="">— escolha o grupo —</option>' + lista.map((g) => `<option value="${esc(g.id)}"${g.id === atual ? ' selected' : ''}>${esc(g.nome)}</option>`).join('');
  };
  $('#encSetores').innerHTML = e.setores.map((s) => `
    <li data-enc-setor="${s.id}"><span class="num">${s.position}</span> <b>${esc(s.name)}</b>${s.active ? '' : ' <span class="muted">(inativo)</span>'}
      <div class="enc-campos">
        <label>Prefixo <input name="prefixo" maxlength="4" size="5" value="${esc(s.prefixo || '')}" placeholder="COM" title="Começo do protocolo, ex.: COM-000001" /></label>
        <label>Grupo do WhatsApp <select name="grupo_jid">${opcoesGrupo(s.grupo_jid)}</select></label>
        <label>Responsável <input name="responsavel" maxlength="80" value="${esc(s.responsavel || '')}" /></label>
        <label>Contato do responsável <input name="responsavel_contato" value="${esc(s.contato)}" placeholder="67 99999-0000" /></label>
      </div>
      <div class="row wrap">
        <button type="button" class="btn small" data-enc-salvar="${s.id}">Salvar</button>
        <button type="button" class="btn small" data-enc-teste="${s.id}" ${s.grupo_jid ? '' : 'disabled'}>Enviar teste ao grupo</button>
        ${s.grupo_nome ? `<span class="muted small-note">Grupo: ${esc(s.grupo_nome)}</span>` : ''}
      </div></li>`).join('');
  $('#encCaixa').innerHTML = e.itens.length ? e.itens.map((i) => `
    <li><div class="muted small-note">${dsDateTime(i.criado_em * 1000)} · ${esc(i.setor || 'sem setor')} · ${i.protocolo ? `<b>${esc(i.protocolo)}</b>` : 'sem protocolo'}</div>
      <div>${esc(i.texto.slice(0, 200))}</div>
      <div class="small-note">${esc(rotuloCaixa(i, e.conectado))}${i.tentativas ? ` · tentativas: ${i.tentativas}` : ''}</div>
      ${i.status === 'falhou' ? `<button type="button" class="btn small" data-enc-reenviar="${i.id}">Reenviar</button>` : ''}</li>`).join('')
    : '<li class="muted">Nada na caixa ainda.</li>';
}
async function loadEncaminhamento() { renderEncaminhamento(await api('/api/encaminhamento')); }
$('#btnEncAtualizar').onclick = () => action(loadEncaminhamento);
$('#encSetores').addEventListener('click', (ev) => {
  const salvar = ev.target.closest('[data-enc-salvar]');
  const teste = ev.target.closest('[data-enc-teste]');
  if (salvar) action(async () => {
    const li = salvar.closest('[data-enc-setor]');
    const campo = (nome) => li.querySelector(`[name="${nome}"]`).value.trim();
    renderEncaminhamento(await api(`/api/encaminhamento/setores/${salvar.dataset.encSalvar}`, { method: 'PUT', body: {
      prefixo: campo('prefixo'), grupo_jid: campo('grupo_jid'), responsavel: campo('responsavel'), responsavel_contato: campo('responsavel_contato'),
    } }));
    $('#encMsg').textContent = 'Salvo!';
    setTimeout(() => $('#encMsg').textContent = '', 2000);
  });
  if (teste) action(async () => {
    if (!(await dsConfirm({ titulo: 'Mensagem de teste', texto: 'Mandar uma mensagem de teste para o grupo deste setor?', confirmar: 'Mandar' }))) return;
    renderEncaminhamento(await api(`/api/encaminhamento/setores/${teste.dataset.encTeste}/teste`, { method: 'POST' }));
  });
});
$('#encCaixa').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-enc-reenviar]');
  if (b) action(async () => {
    if (!(await dsConfirm({ titulo: 'Reenviar', texto: 'Se a mensagem já tiver chegado ao grupo, ele vai receber de novo. Reenviar mesmo assim?', confirmar: 'Reenviar' }))) return;
    renderEncaminhamento(await api(`/api/encaminhamento/caixa/${b.dataset.encReenviar}/reenviar`, { method: 'POST' }));
  });
});

// ---------------- backup ----------------
async function renderBackup() {
  const s = await api('/api/backup');
  const l = s.last;
  $('#backupStatus').innerHTML = l
    ? `Último backup: <b>${dsDateTime(l.at)}</b> · ${l.local ? 'cópia no servidor ✅' : 'cópia no servidor ❌'}${l.dropbox ? ` · Dropbox ${l.dropbox === 'ok' ? '✅' : '❌'}` : ''}${l.error ? `<br><span class="error">${esc(l.error)}</span>` : ''}${l.dropbox === 'ok' && l.dropbox_cifrado ? ' · banco cifrado 🔒' : ''}`
    : 'Nenhum backup feito ainda. O primeiro acontece hoje a partir das 3h, ou clique em "Fazer backup agora".';
  if (s.cifra_banco?.aviso) $('#backupStatus').insertAdjacentHTML('beforeend', `<span class="ds-alert warn" style="display:block;margin-top:6px">⚠️ ${esc(s.cifra_banco.aviso)}</span>`); // 159
  renderBackupCifra(s.cifra_banco);
  const tr = s.teste_restauracao; // 213: teste automático de restauração (restaura a última cópia numa pasta temporária)
  if (tr) $('#backupTeste').innerHTML = `Teste de restauração: ${tr.rodando ? '⏳ em andamento… ' : ''}${!tr.ultimo ? '' : { ok: '✅', aviso: '⚠️', erro: '❌' }[tr.situacao.status] || ''} <span class="${tr.situacao.status === 'erro' ? 'error' : ''}">${esc(tr.situacao.detalhe)}</span>`;
  $('#dbxOn').classList.toggle('hidden', !s.dropbox_connected);
  $('#dbxOff').classList.toggle('hidden', s.dropbox_connected);
  if (s.dropbox_app_key && !$('#dbxKey').value) $('#dbxKey').value = s.dropbox_app_key;
  const f = s.files;
  $('#bkFiles').classList.toggle('hidden', !s.dropbox_connected || !f);
  if (f && s.dropbox_connected) {
    const mb = (b) => `${(b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
    const l = f.last;
    $('#bkFilesStatus').innerHTML = (f.running ? '⏳ Enviando arquivos agora… ' : '')
      + (l ? `Último envio: <b>${dsDateTime(l.finished_at || l.started_at)}</b> · ${l.sent} arquivo(s), ${mb(l.bytes)}${l.ok ? ' ✅' : ` · <span class="error">${l.errors} erro(s): ${esc(l.last_error || '')}</span>`}${l.remaining ? ` · faltaram ${l.remaining} (vão na próxima rodada)` : ''}`
        : 'Nenhum arquivo enviado ainda: o primeiro envio acontece logo depois do próximo backup, ou clique em "Enviar arquivos agora".')
      + `<br><small class="muted">${f.sent} arquivo(s) já no Dropbox · ${f.pending} esperando envio (${mb(f.pending_bytes)})</small>`;
    $('#bkFilesTable').innerHTML = `<tr><th>Pasta</th><th>Arquivos</th><th>Tamanho</th><th>Falta enviar</th></tr>${f.folders.map((x) => `<tr><td>${esc(x.label)}</td><td>${x.files}</td><td>${mb(x.bytes)}</td><td>${x.pending ? x.pending : '✅'}</td></tr>`).join('')}`;
  }
}
// 159: cifra da cópia do banco (baixar chaves → guardar → confirmar). O servidor confere de novo (só administrador).
function renderBackupCifra(c) {
  if (!c) return;
  const quem = c.alterada ? ` por ${esc(c.alterada.nome || 'administrador')} em ${dsDateTime(c.alterada.at)}` : '';
  $('#bkCifraStatus').innerHTML = c.ligada && !c.chave
    ? `<p class="ds-alert warn" style="margin:0">Ligada${quem}, mas o servidor está sem a chave: a cópia do banco sobe sem cifra. Avise o desenvolvimento.</p>`
    : c.ligada
    ? `<p class="ds-alert ok" style="margin:0">🔒 Ligada${quem}: a cópia do banco sobe cifrada (zapdesk-dia-DD.db.zde).</p>`
    : `<p class="ds-alert warn" style="margin:0">Desligada: a cópia do banco sobe sem cifra.${c.chaves_baixadas_em ? ` Chaves baixadas pela última vez em ${dsDateTime(c.chaves_baixadas_em * 1000)}.` : ' As chaves ainda não foram baixadas.'}</p>`;
  $('#bkCifraConfRow').classList.toggle('hidden', !!c.ligada);
  $('#btnBkCifraOn').classList.toggle('hidden', !!c.ligada);
  $('#btnBkCifraOff').classList.toggle('hidden', !c.ligada);
}
$('#btnBkCifraOn').onclick = () => action(async () => {
  if (!$('#bkCifraConf').checked) return dsToast('Marque a confirmação de que baixou e guardou as chaves fora do Dropbox.', 'warn');
  await api('/api/backup/cifra', { method: 'POST', body: { ligar: true, confirmo: true } });
  $('#bkCifraConf').checked = false;
  dsToast('Cifra do banco ligada: vale a partir do próximo backup.', 'ok');
  await renderBackup();
});
$('#btnBkCifraOff').onclick = () => action(async () => {
  const ok = await dsConfirm({ titulo: 'Desligar a cifra do banco', texto: 'A cópia do banco volta a subir sem cifra para o Dropbox. Continuar?', confirmar: 'Desligar', perigo: true });
  if (!ok) return;
  await api('/api/backup/cifra', { method: 'POST', body: { ligar: false } });
  dsToast('Cifra do banco desligada.', 'warn');
  await renderBackup();
});
$('#btnBkFilesNow').onclick = () => action(async () => {
  await api('/api/backup/arquivos/run', { method: 'POST' });
  $('#backupMsg').textContent = 'Envio dos arquivos iniciado. Pode fechar esta tela: ele continua sozinho.';
  setTimeout(renderBackup, 3000);
});
$('#btnBkKeys').onclick = async (e) => { // 145: o link só baixa depois do "Baixar" no diálogo do padrão
  e.preventDefault();
  const ok = await dsConfirm({ titulo: 'Chaves de recuperação', texto: 'Guarde o arquivo em lugar seguro, separado do Dropbox, e não envie por WhatsApp ou e-mail.', confirmar: 'Baixar', icone: '🔑' });
  if (ok) location.href = $('#btnBkKeys').href;
};
$('#btnBackupNow').onclick = () => action(async () => {
  $('#btnBackupNow').disabled = true;
  try { await api('/api/backup/run', { method: 'POST' }); await renderBackup(); } finally { $('#btnBackupNow').disabled = false; }
});
$('#btnBackupTeste').onclick = () => action(async () => { // 213
  $('#btnBackupTeste').disabled = true;
  $('#backupTeste').textContent = '⏳ Restaurando a última cópia numa pasta temporária e conferindo…';
  try {
    const r = await api('/api/backup/teste-restauracao', { method: 'POST' });
    dsToast(r.ok ? 'A cópia restaurou e conferiu.' : r.ok === false ? 'O teste de restauração FALHOU: veja a mensagem na tela.' : r.detalhe, r.ok ? 'ok' : 'danger');
  } finally { $('#btnBackupTeste').disabled = false; await renderBackup(); }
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
  if ((await dsConfirm({ titulo: 'Desconectar WhatsApp', texto: 'Desconectar o número? Será preciso ler o QR Code de novo.', confirmar: 'Desconectar', perigo: true }))) await api('/api/whatsapp/logout', { method: 'POST' });
});

async function renderUsers() {
  state.users = await api('/api/users');
  state.departments = await api('/api/departments');
  const depts = state.departments.filter((d) => d.active);
  $('#usersTable').innerHTML = '<tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>WhatsApp</th><th>Setores <small class="muted">(nenhum = todos)</small></th><th title="Pode aprovar pedidos de reserva e liberar pagamentos">Aprova reservas</th><th title="Pode aprovar, reprovar ou bloquear fornecedores cadastrados pelo site">Aprova fornecedores</th><th title="Pode cadastrar veículos, lançar manutenções, saídas e devoluções e importar a planilha da frota (ver a frota todos podem)">Edita frota</th><th title="Vê e edita licitações, contratos públicos e certidões da empresa">Licitações</th><th title="Vê e lança cobranças de clientes e pagamentos a fornecedores (aparecem na Minha conta do site)">Financeiro</th><th title="Vê, emite e cancela faturas e recibos, registra notas fiscais e dá baixa (Faturamento)">Faturamento</th><th title="Vê, abre e edita ordens de serviço de manutenção (Frota › Ordens de serviço)">Manutenção (OS)</th><th title="Aprova ou reprova orçamentos das ordens de serviço de manutenção">Aprova OS</th><th title="Vê, registra e edita sinistros e apólices de seguro (Frota › Sinistros e seguros)">Sinistros</th><th title="Decisões com dinheiro em sinistros: aprovação/negativa e indenização da seguradora, cobrar o cliente">Decide sinistros</th><th title="Vê o estoque, cadastra itens e locais, lança entradas, saídas (inclusive em OS), devoluções, transferências e recebe compras (📦 Compras)">Estoque</th><th title="Ajusta o inventário (com motivo) e autoriza saldo negativo">Ajusta estoque</th><th title="Abre requisições de compra">Pede compras</th><th title="Comprador: cota com fornecedores, escolhe a cotação, emite e cancela pedidos de compra">Comprador</th><th title="Aprova ou reprova compras">Aprova compras</th><th title="Vê a lista de colaboradores (sem CPF, salário e dados bancários), férias e afastamentos (👥 RH)">RH (ver)</th><th title="Dados sensíveis dos colaboradores, documentos (CNH, ASO), admissão, desligamento, programar férias, afastamentos e ponto">RH (gerenciar)</th><th title="Aprova ou recusa férias dos colaboradores">Aprova férias</th><th title="Vê processos, partes, andamentos, audiências, prazos, custos, documentos e modelos (⚖️ Jurídico)">Jurídico (ver)</th><th title="Cadastra e altera processos, prazos, audiências, custos (acordos e condenações), documentos e modelos">Jurídico (gerenciar)</th><th title="Vê plano de contas, lançamentos, balancete, DRE, razão e exporta ao contador (📒 Contabilidade)">Contabilidade (ver)</th><th title="Cria e lança lançamentos contábeis, gera rascunhos do Financeiro, estorna, mexe no plano de contas e no de-para">Contabilidade (lançar)</th><th title="Fecha o mês contábil de cada CNPJ (reabrir só o administrador)">Fecha mês contábil</th><th title="Vê a agenda de entregas e retiradas de veículos (Frota › Entregas e retiradas); o motorista inicia e conclui a própria">Logística (ver)</th><th title="Agenda entregas e retiradas, escolhe o motorista, muda a situação, cancela e cria a tarefa do motorista">Logística (gerenciar)</th><th title="Vê os chamados da 🆘 Assistência 24h (Frota): prazos, prestadores e linha do tempo">Assistência 24h (ver)</th><th title="Abre chamados de assistência, assume o plantão, despacha prestador, pede carro reserva e encaminha para OS/sinistro (Frota › 🆘 Assistência 24h)">Assistência 24h (atender)</th><th title="Vê a apuração ESTIMADA de tributos, guias pagas, tabelas tributárias, simulação IBS/CBS e obrigações (🧾 Fiscal)">Fiscal (ver)</th><th title="Altera tabelas tributárias e tipos de receita, salva e CONFERE apurações estimadas, registra guias pagas e obrigações (nada é transmitido ao governo)">Fiscal (gerenciar)</th><th title="Vê as versões do orçamento, o orçado × realizado e os centros de custo (📊 Orçamento e BI)">Orçamento (ver)</th><th title="Monta e altera orçamentos em rascunho (linhas, importação, revisão) e centros de custo">Orçamento (editar)</th><th title="APROVA a versão do orçamento anual (a aprovada fica travada)">Aprova orçamento</th><th title="Vê o hub de Relatórios e exporta CSV/XLSX — só dos módulos que a pessoa já pode ver">Relatórios</th><th title="Vê a Precificação (🦁 Comercial › 💡 Precificação): custo por categoria, equilíbrio, ocupação, sugestões e histórico">Precificação (ver)</th><th title="Altera as regras de precificação e ACEITA ou rejeita sugestões de preço (o aceite grava a diária na Tabela de preços)">Aprova preços</th><th title="Vê a matriz de riscos, as políticas de retenção e o relatório do que passou do prazo, os incidentes e quem tem verificação em duas etapas (🛡️ Compliance)">Compliance (ver)</th><th title="Cadastra e revisa riscos, define políticas de retenção (o sistema só relata) e registra incidentes (nada é enviado à ANPD)">Compliance (gerenciar)</th><th title="Central de integrações (🔌): status e logs de todas as integrações e gravar, rotacionar ou revogar credenciais do cofre (o valor nunca volta para a tela)">Integrações</th><th title="Vê na 🏅 Qualidade as trilhas e o progresso de todos, os registros de capacitação e certificados, os aceites dos POPs, as não conformidades e os indicadores (as próprias trilhas todos veem)">Qualidade (ver)</th><th title="Cadastra materiais, trilhas e POPs (versões novas), registra treinamentos externos com certificado e trata não conformidades">Qualidade (gerenciar)</th><th title="Vê os licenciados, planos, territórios e indicadores (🤝 Licenciados) — só vale para usuários da matriz SAL">Licenciamento (ver)</th><th title="Cadastra e altera licenciados, planos, territórios, situação e documentos (nenhuma cobrança é gerada) — só na matriz SAL">Licenciamento (gerenciar)</th><th title="Vê os bens não veiculares, valor contábil, depreciação, movimentações, termos, inventários e relatórios (🗄️ Patrimônio)">Patrimônio (ver)</th><th title="Cadastra e transfere bens, inventaria, dá BAIXA/VENDE e gera os lançamentos de depreciação (com Contabilidade: lançar)">Patrimônio (gerenciar)</th><th title="Vê campanhas, cupons e usos, a origem dos leads e o relatório por origem/campanha (📣 Marketing)">Marketing (ver)</th><th title="Cadastra campanhas e CUPONS DE DESCONTO, registra e decide o uso de cupom (o desconto é só sugerido) e marca a origem dos leads">Marketing (gerenciar)</th><th title="Cadastra os níveis e as REGRAS DE ALÇADA de aprovação (faixa de valor, 1 ou 2 aprovações, autoaprovação) e vê todo o histórico (✍️ Alçadas)">Alçadas (gerenciar)</th><th title="Vê o 🏛️ Painel da diretoria (indicadores consolidados do grupo e por CNPJ/unidade) e exporta; cada bloco exige também a permissão do módulo de origem">Diretoria (painel)</th><th title="Usa a 📧 E-mail: cadastra a PRÓPRIA caixa de e-mail e recebe/envia pela plataforma (cada pessoa só vê a própria caixa; o Lion nunca)">E-mail</th><th></th></tr>' + state.users.map((u) => `
    <tr class="${u.active ? '' : 'inactive'}">
      <td>${esc(u.name)}</td><td>${esc(u.username)}</td><td>${u.role === 'admin' ? 'Admin' : 'Atendente'}</td>
      <td><button class="btn small" data-act="phone" data-id="${u.id}" data-phone="${esc(u.phone || '')}" title="Celular/WhatsApp da pessoa: recebe o código da verificação em duas etapas e serve para adicionar em grupos">${u.phone ? esc(fmtPhone(u.phone)) : '📱 Cadastrar'}</button></td>
      <td>${depts.map((d) => `<button type="button" class="dept-toggle ${u.departments?.includes(d.id) ? 'on' : ''}" data-user="${u.id}" data-dept="${d.id}">${esc(d.name.split(' (')[0])}</button>`).join('')}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('reservas.aprovar') ? 'on' : ''}" data-act="approve" data-id="${u.id}" title="Aprovar reservas, conferir documentos e liberar pagamentos">${(JSON.parse(u.permissions || '[]')).includes('reservas.aprovar') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('fornecedores.aprovar') ? 'on' : ''}" data-act="supplier" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('fornecedores.aprovar') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('frota.editar') ? 'on' : ''}" data-act="frota" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('frota.editar') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('licitacoes.ver') ? 'on' : ''}" data-act="licit" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('licitacoes.ver') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('financeiro.ver') ? 'on' : ''}" data-act="fin" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('financeiro.ver') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('faturamento.ver') ? 'on' : ''}" data-act="fat" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('faturamento.ver') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('manutencao.ver') ? 'on' : ''}" data-act="os" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('manutencao.ver') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('manutencao.aprovar') ? 'on' : ''}" data-act="os-aprovar" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('manutencao.aprovar') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('sinistros.ver') ? 'on' : ''}" data-act="sin" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('sinistros.ver') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('sinistros.decidir') ? 'on' : ''}" data-act="sin-decidir" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('sinistros.decidir') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('estoque.movimentar') ? 'on' : ''}" data-act="ce-estoque" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('estoque.movimentar') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('estoque.ajustar') ? 'on' : ''}" data-act="ce-ajustar" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('estoque.ajustar') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('compras.solicitar') ? 'on' : ''}" data-act="ce-pedir" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('compras.solicitar') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('compras.gerenciar') ? 'on' : ''}" data-act="ce-comprar" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('compras.gerenciar') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('compras.aprovar') ? 'on' : ''}" data-act="ce-aprovar" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('compras.aprovar') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('rh.ver') ? 'on' : ''}" data-act="rh-ver" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('rh.ver') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('rh.gerenciar') ? 'on' : ''}" data-act="rh-ger" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('rh.gerenciar') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('rh.aprovar_ferias') ? 'on' : ''}" data-act="rh-fer" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('rh.aprovar_ferias') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('juridico.ver') ? 'on' : ''}" data-act="jur-ver" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('juridico.ver') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('juridico.gerenciar') ? 'on' : ''}" data-act="jur-ger" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('juridico.gerenciar') ? '✅ Sim' : 'Não'}</button>`}</td>
      ${['contabil.ver', 'contabil.lancar', 'contabil.fechar'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['ctb-ver', 'ctb-lan', 'ctb-fec'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['logistica.ver', 'logistica.gerenciar'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['log-ver', 'log-ger'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['assistencia.ver', 'assistencia.atender'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['ass-ver', 'ass-ate'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['fiscal.ver', 'fiscal.gerenciar'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['fis-ver', 'fis-ger'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['orcamento.ver', 'orcamento.editar', 'orcamento.aprovar', 'relatorios.ver'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['orc-ver', 'orc-edi', 'orc-apr', 'rel-ver'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['precos.ver', 'precos.aprovar'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['prc-ver', 'prc-apr'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['compliance.ver', 'compliance.gerenciar'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['cmp-ver', 'cmp-ger'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['integracoes.gerenciar'].map((p) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="int-ger" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['qualidade.ver', 'qualidade.gerenciar'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['qa-ver', 'qa-ger'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['licenciamento.ver', 'licenciamento.gerenciar'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['lcn-ver', 'lcn-ger'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['patrimonio.ver', 'patrimonio.gerenciar'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['pat-ver', 'pat-ger'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      ${['marketing.ver', 'marketing.gerenciar'].map((p, i) => `<td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes(p) ? 'on' : ''}" data-act="${['mkt-ver', 'mkt-ger'][i]}" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes(p) ? '✅ Sim' : 'Não'}</button>`}</td>`).join('')}
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('governanca.alcadas') ? 'on' : ''}" data-act="alc-ger" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('governanca.alcadas') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('diretoria.ver') ? 'on' : ''}" data-act="dir-ver" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('diretoria.ver') ? '✅ Sim' : 'Não'}</button>`}</td>
      <td>${u.role === 'admin' ? '<small class="muted">sempre</small>' : `<button type="button" class="dept-toggle ${(JSON.parse(u.permissions || '[]')).includes('email.usar') ? 'on' : ''}" data-act="email-usar" data-id="${u.id}">${(JSON.parse(u.permissions || '[]')).includes('email.usar') ? '✅ Sim' : 'Não'}</button>`}</td>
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
  if (b.dataset.act === 'approve') {
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const on = cur.includes('reservas.aprovar');
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} aprove pedidos de reserva, confira documentos de clientes, emita contratos, libere pagamentos e veja o painel executivo?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((p) => !['reservas.aprovar', 'pagamentos.liberar', 'docs.validar', 'contratos.emitir', 'painel.ver'].includes(p)) : [...new Set([...cur, 'reservas.aprovar', 'pagamentos.liberar', 'docs.validar', 'contratos.emitir', 'painel.ver'])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'fin') {
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const on = cur.includes('financeiro.ver');
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} veja e lance cobranças e pagamentos (o cliente/fornecedor vê na Minha conta do site)?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((p) => !p.startsWith('financeiro.')) : [...new Set([...cur, 'financeiro.ver', 'financeiro.editar'])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'fat') {
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const on = cur.includes('faturamento.ver');
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} veja, emita e cancele faturas e recibos, registre notas fiscais e dê baixa?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((p) => !p.startsWith('faturamento.')) : [...new Set([...cur, 'faturamento.ver', 'faturamento.emitir'])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'os' || b.dataset.act === 'os-aprovar') { // M09: ordens de serviço de manutenção
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    let next;
    if (b.dataset.act === 'os') {
      const on = cur.includes('manutencao.ver');
      if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} veja, abra e edite ordens de serviço de manutenção (oficina, orçamento, custos e anexos)?`, confirmar: 'Permitir' }))) return;
      next = on ? cur.filter((p) => !['manutencao.ver', 'manutencao.editar', 'manutencao.aprovar'].includes(p)) : [...new Set([...cur, 'manutencao.ver', 'manutencao.editar'])];
    } else {
      const on = cur.includes('manutencao.aprovar');
      if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} APROVE orçamentos de manutenção (autoriza o gasto com a oficina)?`, confirmar: 'Permitir' }))) return;
      next = on ? cur.filter((p) => p !== 'manutencao.aprovar') : [...new Set([...cur, 'manutencao.ver', 'manutencao.aprovar'])];
    }
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'log-ver' || b.dataset.act === 'log-ger') { // M12: entregas e retiradas
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    let next;
    if (b.dataset.act === 'log-ver') {
      const on = cur.includes('logistica.ver');
      next = on ? cur.filter((p) => !p.startsWith('logistica.')) : [...new Set([...cur, 'logistica.ver'])];
    } else {
      const on = cur.includes('logistica.gerenciar');
      if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} agende entregas e retiradas, escolha o motorista e mude a situação?`, confirmar: 'Permitir' }))) return;
      next = on ? cur.filter((p) => p !== 'logistica.gerenciar') : [...new Set([...cur, 'logistica.ver', 'logistica.gerenciar'])];
    }
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'sin' || b.dataset.act === 'sin-decidir') { // M10: sinistros e seguros
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    let next;
    if (b.dataset.act === 'sin') {
      const on = cur.includes('sinistros.ver');
      if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} veja, registre e edite sinistros e apólices de seguro (valores, terceiros e anexos)?`, confirmar: 'Permitir' }))) return;
      next = on ? cur.filter((p) => !p.startsWith('sinistros.')) : [...new Set([...cur, 'sinistros.ver', 'sinistros.editar'])];
    } else {
      const on = cur.includes('sinistros.decidir');
      if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} tome DECISÕES COM DINHEIRO em sinistros (registrar indenização da seguradora e cobrar o cliente)?`, confirmar: 'Permitir' }))) return;
      next = on ? cur.filter((p) => p !== 'sinistros.decidir') : [...new Set([...cur, 'sinistros.ver', 'sinistros.decidir'])];
    }
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('rh-')) { // M13: RH
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'rh-ver': { key: 'rh.ver', add: ['rh.ver'], off: ['rh.ver', 'rh.gerenciar', 'rh.aprovar_ferias'], msg: 'veja a lista de colaboradores, férias e afastamentos (sem CPF, salário e dados bancários)' },
      'rh-ger': { key: 'rh.gerenciar', add: ['rh.ver', 'rh.gerenciar'], off: ['rh.gerenciar'], msg: 'veja DADOS SENSÍVEIS dos colaboradores (CPF, salário, dados bancários, documentos), registre admissões, desligamentos, afastamentos e ponto' },
      'rh-fer': { key: 'rh.aprovar_ferias', add: ['rh.ver', 'rh.aprovar_ferias'], off: ['rh.aprovar_ferias'], msg: 'APROVE OU RECUSE FÉRIAS dos colaboradores' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('jur-')) { // M14: Jurídico
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'jur-ver': { key: 'juridico.ver', add: ['juridico.ver'], off: ['juridico.ver', 'juridico.gerenciar'], msg: 'veja os PROCESSOS do Jurídico (partes, andamentos, prazos, custos e documentos)' },
      'jur-ger': { key: 'juridico.gerenciar', add: ['juridico.ver', 'juridico.gerenciar'], off: ['juridico.gerenciar'], msg: 'cadastre e altere processos, prazos, audiências, CUSTOS (acordos e condenações), documentos e modelos do Jurídico' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('fis-')) { // M16: Fiscal
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'fis-ver': { key: 'fiscal.ver', add: ['fiscal.ver'], off: ['fiscal.ver', 'fiscal.gerenciar'], msg: 'veja o FISCAL (apuração estimada de tributos, guias pagas, tabelas, simulação IBS/CBS e obrigações)' },
      'fis-ger': { key: 'fiscal.gerenciar', add: ['fiscal.ver', 'fiscal.gerenciar'], off: ['fiscal.gerenciar'], msg: 'altere as TABELAS TRIBUTÁRIAS, salve e CONFIRA apurações estimadas e registre guias pagas (nada é transmitido ao governo)' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'int-ger') { // M23: Central de integrações
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const on = cur.includes('integracoes.gerenciar');
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} veja a CENTRAL DE INTEGRAÇÕES (status e logs) e grave, rotacione ou revogue CREDENCIAIS do cofre?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => x !== 'integracoes.gerenciar') : [...new Set([...cur, 'integracoes.gerenciar'])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('lcn-')) { // M22: Licenciamento (só na matriz)
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'lcn-ver': { key: 'licenciamento.ver', add: ['licenciamento.ver'], off: ['licenciamento.ver', 'licenciamento.gerenciar'], msg: 'veja os LICENCIADOS, planos, territórios e indicadores' },
      'lcn-ger': { key: 'licenciamento.gerenciar', add: ['licenciamento.ver', 'licenciamento.gerenciar'], off: ['licenciamento.gerenciar'], msg: 'cadastre e altere LICENCIADOS, PLANOS, territórios, situação e documentos' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('mkt-')) { // Marketing (migração 065)
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'mkt-ver': { key: 'marketing.ver', add: ['marketing.ver'], off: ['marketing.ver', 'marketing.gerenciar'], msg: 'veja o MARKETING (campanhas e investido, cupons e usos, origem dos leads e o relatório por origem/campanha)' },
      'mkt-ger': { key: 'marketing.gerenciar', add: ['marketing.ver', 'marketing.gerenciar'], off: ['marketing.gerenciar'], msg: 'cadastre CAMPANHAS e CUPONS DE DESCONTO, registre e decida o USO de cupom (o desconto é só sugerido; a equipe aplica onde couber) e marque a ORIGEM dos leads' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'email-usar') { // 📧 E-mail de cada pessoa (migração 076)
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const on = cur.includes('email.usar');
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} use o E-MAIL na plataforma (cadastrar a própria caixa, receber e enviar)? Ninguém mais lê a caixa dela.`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => x !== 'email.usar') : [...new Set([...cur, 'email.usar'])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'dir-ver') { // Governança: Painel da diretoria (src/diretoria.js)
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const on = cur.includes('diretoria.ver');
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} veja o PAINEL DA DIRETORIA (números consolidados do grupo) e exporte? Cada bloco ainda exige a permissão do módulo de origem.`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => x !== 'diretoria.ver') : [...new Set([...cur, 'diretoria.ver'])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'alc-ger') { // Governança: alçadas de aprovação (migração 067)
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const on = cur.includes('governanca.alcadas');
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} cadastre os níveis e as REGRAS DE ALÇADA de aprovação (quem aprova o quê, por faixa de valor) e veja todo o histórico?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => x !== 'governanca.alcadas') : [...new Set([...cur, 'governanca.alcadas'])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('ass-')) { // Assistência 24h (migração 073)
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'ass-ver': { key: 'assistencia.ver', add: ['assistencia.ver'], off: ['assistencia.ver', 'assistencia.atender'], msg: 'veja os chamados da ASSISTÊNCIA 24H (prazos, prestadores e linha do tempo)' },
      'ass-ate': { key: 'assistencia.atender', add: ['assistencia.ver', 'assistencia.atender'], off: ['assistencia.atender'], msg: 'ATENDA a Assistência 24h: abra chamados, assuma o plantão, despache prestadores, peça carro reserva e encaminhe para OS/sinistro' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('pat-')) { // Patrimônio (migração 064)
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'pat-ver': { key: 'patrimonio.ver', add: ['patrimonio.ver'], off: ['patrimonio.ver', 'patrimonio.gerenciar'], msg: 'veja o PATRIMÔNIO (bens, valor contábil, depreciação, movimentações, inventários e relatórios)' },
      'pat-ger': { key: 'patrimonio.gerenciar', add: ['patrimonio.ver', 'patrimonio.gerenciar'], off: ['patrimonio.gerenciar'], msg: 'cadastre e transfira BENS, faça INVENTÁRIO, dê BAIXA/VENDA e gere os LANÇAMENTOS de depreciação (este último exige também Contabilidade: lançar)' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('qa-')) { // M21: Qualidade e treinamento
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'qa-ver': { key: 'qualidade.ver', add: ['qualidade.ver'], off: ['qualidade.ver', 'qualidade.gerenciar'], msg: 'veja na QUALIDADE as trilhas e o progresso de todos, os registros de capacitação e certificados, os aceites dos POPs, as não conformidades e os indicadores' },
      'qa-ger': { key: 'qualidade.gerenciar', add: ['qualidade.ver', 'qualidade.gerenciar'], off: ['qualidade.gerenciar'], msg: 'cadastre MATERIAIS, TRILHAS e POPs (versões novas), registre TREINAMENTOS EXTERNOS com certificado e trate NÃO CONFORMIDADES' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('cmp-')) { // M20: Compliance e riscos
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'cmp-ver': { key: 'compliance.ver', add: ['compliance.ver'], off: ['compliance.ver', 'compliance.gerenciar'], msg: 'veja o COMPLIANCE (matriz de riscos, políticas de retenção e relatório do que passou do prazo, incidentes e quem tem verificação em duas etapas)' },
      'cmp-ger': { key: 'compliance.gerenciar', add: ['compliance.ver', 'compliance.gerenciar'], off: ['compliance.gerenciar'], msg: 'cadastre e revise RISCOS, defina POLÍTICAS DE RETENÇÃO (o sistema só relata; nada é apagado) e registre INCIDENTES' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('prc-')) { // M18: Precificação
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'prc-ver': { key: 'precos.ver', add: ['precos.ver'], off: ['precos.ver', 'precos.aprovar'], msg: 'veja a PRECIFICAÇÃO (custo por categoria, ponto de equilíbrio, ocupação, sugestões de preço e histórico)' },
      'prc-apr': { key: 'precos.aprovar', add: ['precos.ver', 'precos.aprovar'], off: ['precos.aprovar'], msg: 'altere as REGRAS de precificação e ACEITE sugestões de preço (o aceite muda a diária publicada na Tabela de preços)' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('orc-') || b.dataset.act === 'rel-ver') { // M17: Orçamento e BI
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'orc-ver': { key: 'orcamento.ver', add: ['orcamento.ver'], off: ['orcamento.ver', 'orcamento.editar', 'orcamento.aprovar'], msg: 'veja o ORÇAMENTO (versões, orçado × realizado e centros de custo)' },
      'orc-edi': { key: 'orcamento.editar', add: ['orcamento.ver', 'orcamento.editar'], off: ['orcamento.editar'], msg: 'monte e altere orçamentos em rascunho e os centros de custo' },
      'orc-apr': { key: 'orcamento.aprovar', add: ['orcamento.ver', 'orcamento.aprovar'], off: ['orcamento.aprovar'], msg: 'APROVE o orçamento anual (a versão aprovada fica travada)' },
      'rel-ver': { key: 'relatorios.ver', add: ['relatorios.ver'], off: ['relatorios.ver'], msg: 'veja o hub de RELATÓRIOS e exporte CSV/XLSX (só dos módulos que já pode ver)' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('ctb-')) { // M15: Contabilidade
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'ctb-ver': { key: 'contabil.ver', add: ['contabil.ver'], off: ['contabil.ver', 'contabil.lancar', 'contabil.fechar'], msg: 'veja a CONTABILIDADE (plano de contas, lançamentos, balancete, DRE) e exporte ao contador' },
      'ctb-lan': { key: 'contabil.lancar', add: ['contabil.ver', 'contabil.lancar'], off: ['contabil.lancar'], msg: 'crie e LANCE lançamentos contábeis, gere rascunhos do Financeiro, estorne e altere o plano de contas e o de-para' },
      'ctb-fec': { key: 'contabil.fechar', add: ['contabil.ver', 'contabil.fechar'], off: ['contabil.fechar'], msg: 'FECHE O MÊS contábil de cada CNPJ (depois de fechado, só o administrador reabre)' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    const next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act?.startsWith('ce-')) { // M11: compras e estoque
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const cfg = {
      'ce-estoque': { key: 'estoque.movimentar', add: ['estoque.ver', 'estoque.movimentar'], off: ['estoque.movimentar', 'estoque.ajustar'], msg: 'veja o estoque, cadastre itens e lance entradas, saídas, transferências e recebimentos' },
      'ce-ajustar': { key: 'estoque.ajustar', add: ['estoque.ver', 'estoque.ajustar'], off: ['estoque.ajustar'], msg: 'AJUSTE O INVENTÁRIO e autorize saldo negativo no estoque' },
      'ce-pedir': { key: 'compras.solicitar', add: ['compras.solicitar'], off: ['compras.solicitar'], msg: 'abra requisições de compra' },
      'ce-comprar': { key: 'compras.gerenciar', add: ['compras.solicitar', 'compras.gerenciar', 'estoque.ver'], off: ['compras.gerenciar'], msg: 'cote com fornecedores, escolha cotações e emita pedidos de compra' },
      'ce-aprovar': { key: 'compras.aprovar', add: ['compras.aprovar'], off: ['compras.aprovar'], msg: 'APROVE COMPRAS (autoriza o gasto com o fornecedor)' },
    }[b.dataset.act];
    const on = cur.includes(cfg.key);
    if (!on && !(await dsConfirm({ titulo: 'Liberar permissão', texto: `Permitir que ${u.name} ${cfg.msg}?`, confirmar: 'Permitir' }))) return;
    let next = on ? cur.filter((x) => !cfg.off.includes(x)) : [...new Set([...cur, ...cfg.add])];
    if (on && !next.some((x) => ['estoque.movimentar', 'estoque.ajustar', 'compras.gerenciar'].includes(x))) next = next.filter((x) => x !== 'estoque.ver');
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'licit') {
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const on = cur.includes('licitacoes.ver');
    const next = on ? cur.filter((p) => !p.startsWith('licitacoes.')) : [...new Set([...cur, 'licitacoes.ver', 'licitacoes.editar'])];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'supplier' || b.dataset.act === 'frota') {
    const perm = b.dataset.act === 'frota' ? 'frota.editar' : 'fornecedores.aprovar';
    const u = state.users.find((x) => x.id === Number(b.dataset.id));
    const cur = JSON.parse(u.permissions || '[]');
    const on = cur.includes(perm);
    const next = on ? cur.filter((p) => p !== perm) : [...cur, perm];
    await api(`/api/lion/users/${u.id}/permissions`, { method: 'PUT', body: { permissions: next } });
    return renderUsers();
  }
  if (b.dataset.act === 'name') {
    const name = (await dsPrompt({ titulo: 'Trocar nome', rotulo: 'Novo nome', dica: 'Aparece na assinatura das mensagens.', valor: b.dataset.name, tipo: 'text', confirmar: 'Salvar' }));
    if (name && name.trim()) {
      await api(`/api/users/${b.dataset.id}`, { method: 'PATCH', body: { name: name.trim() } });
      if (Number(b.dataset.id) === state.me.id) { state.me.name = name.trim(); $('#meName').textContent = state.me.name; }
    }
  } else if (b.dataset.act === 'phone') {
    const phone = (await dsPrompt({ titulo: 'Celular/WhatsApp', texto: 'É para onde vai o código da verificação em duas etapas (e serve para adicionar em grupos).', rotulo: 'Celular com DDD', dica: 'Ex.: 65 99999-1234. Deixe vazio para apagar.', valor: b.dataset.phone ? fmtPhone(b.dataset.phone) : '', tipo: 'tel', obrigatorio: false, confirmar: 'Salvar' }));
    if (phone !== null) await api(`/api/users/${b.dataset.id}`, { method: 'PATCH', body: { phone: phone.trim() } });
  } else if (b.dataset.act === 'pass') {
    const self = Number(b.dataset.id) === state.me.id; // 105: a própria senha pede a atual
    const current_password = self ? (await dsPrompt({ titulo: 'Trocar senha', rotulo: 'Sua senha atual', tipo: 'password', confirmar: 'Continuar' })) : undefined;
    const password = (!self || current_password) ? (await dsPrompt({ titulo: 'Trocar senha', rotulo: 'Nova senha', tipo: 'password', confirmar: 'Salvar' })) : null;
    if (password) await api(`/api/users/${b.dataset.id}`, { method: 'PATCH', body: { password, current_password } });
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
    privacy_mode: e.target.privacy_mode.checked,
    read_receipts: e.target.read_receipts.checked,
    anthropic_api_key: e.target.anthropic_api_key.value || undefined,
    ai_model: e.target.ai_model.value,
  } });
  $('#settingsMsg').textContent = 'Salvo!';
  setTimeout(() => $('#settingsMsg').textContent = '', 2000);
}));
$('#passForm').addEventListener('submit', (e) => action(async () => {
  e.preventDefault();
  // 105: trocar a própria senha exige a senha atual; os outros aparelhos saem
  await api(`/api/users/${state.me.id}`, { method: 'PATCH', body: { password: e.target.password.value, current_password: e.target.current_password.value } });
  e.target.reset();
  $('#passMsg').textContent = 'Senha alterada! Os outros aparelhos conectados nesta conta saíram.';
}));

start();

// ---------------- pedidos de conversa (modo privado) ----------------
function toast(text) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 5000);
}
async function loadRequests() {
  let data;
  try { data = await api('/api/requests'); } catch { return; }
  state.myRequests = new Set(data.mine);
  $('#reqBar').innerHTML = data.pending.map((r) => `
    <div class="req" data-req="${r.id}">
      <span>🙋 <b>${esc(r.from_name)}</b> pediu a conversa com <b>${esc(r.chat_name || fmtPhone(r.chat_phone))}</b></span>
      <span class="req-actions"><button class="btn small primary" data-ok="1">Liberar</button><button class="btn small" data-ok="0">Recusar</button></span>
    </div>`).join('');
}
$('#reqBar').addEventListener('click', (e) => action(async () => {
  const b = e.target.closest('[data-ok]');
  if (!b) return;
  const id = b.closest('[data-req]').dataset.req;
  b.disabled = true;
  await api(`/api/requests/${id}`, { method: 'POST', body: { approve: b.dataset.ok === '1' } });
  loadRequests();
}));

// Chave temporária dos arquivos (permite abrir fotos/documentos fora do app, no navegador do celular)
async function refreshMediaKey() {
  try { state.mediaKey = (await api('/api/media-key')).key; } catch { /* sem chave: usa o login */ }
}
setInterval(() => { if (state.me) refreshMediaKey(); }, 3 * 3600 * 1000); // a chave vale 12 h; renova antes de vencer
// Ao tocar num arquivo, usa sempre a chave mais nova (a página pode ter ficado aberta por horas)
['#messages', '#teamMsgs'].forEach((box) => $(box).addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/media/"]');
  if (a && state.mediaKey) { const u = new URL(a.href); u.searchParams.set('k', state.mediaKey); a.href = u.pathname + u.search; }
}, true));

// Som de mensagem nova e contador no título da aba (com o ZapDesk aberto)
let audioCtx;
document.addEventListener('pointerdown', () => { try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch { /* sem som */ } }, { once: false, passive: true });
function ding() {
  if (!audioCtx || localStorageGet('mute') === '1') return;
  try {
    const t = audioCtx.currentTime;
    [880, 1320].forEach((f, i) => {
      const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t + i * 0.12); g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.12 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.25);
      o.connect(g).connect(audioCtx.destination); o.start(t + i * 0.12); o.stop(t + i * 0.12 + 0.3);
    });
  } catch { /* sem som */ }
}
function localStorageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function updateTitle() {
  const n = (state.chats || []).filter((c) => !c.locked && c.unread > 0).length;
  document.title = n ? `(${n}) ZapDesk` : 'ZapDesk';
  try { if ('setAppBadge' in navigator) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch { /* sem selo */ }
}

// ---------------- papel de parede (guardado só neste aparelho) ----------------
const DOODLE = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160' fill='none' stroke='#dcd1c3' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'><path d='M20 40h22l6-8h16l6 8h4v10H20z'/><circle cx='30' cy='50' r='4'/><circle cx='64' cy='50' r='4'/><path d='M100 20h36a6 6 0 0 1 6 6v18a6 6 0 0 1-6 6h-24l-10 8v-8h-2a6 6 0 0 1-6-6V26a6 6 0 0 1 6-6z'/><path d='M30 100a12 12 0 1 1 24 0c0 10-12 20-12 20s-12-10-12-20z'/><circle cx='42' cy='100' r='4'/><path d='M100 96l8 8 18-18'/><path d='M96 130h40M96 140h28'/><path d='M140 110l6-6M146 116l-6 6'/></svg>`)}")`;
const WALLS = [
  // 164: sem logo atrás das mensagens. Os antigos "SAL + Pantanal" e "Só SAL" punham o logo sob um véu claro (marca d'água),
  // o que o manual da marca não prevê, e as mensagens passavam por cima dele. "SAL" agora é o fundo areia liso (padrão);
  // quem tinha "Só SAL" guardado cai no padrão (WALLS[0]). Nenhum arquivo de imagem foi apagado.
  { id: 'sal', name: 'SAL', bg: '#f6f0e8' },
  { id: 'padrao', name: 'Padrão', bg: '#e5ddd5' },
  { id: 'desenhos', name: 'Desenhos', bg: `${DOODLE}, #efe7dd`, size: '160px 160px, auto' },
  { id: 'verde', name: 'Verde', bg: '#d9fdd3' },
  { id: 'azul', name: 'Azul', bg: '#dbeafe' },
  { id: 'cinza', name: 'Cinza', bg: '#f0f2f5' },
  { id: 'areia', name: 'Areia', bg: 'linear-gradient(160deg, #fdf6e3, #f3dcbc)' },

  { id: 'escuro', name: 'Escuro', bg: '#0b141a' },
];
function localStorageSet(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true; } catch { return false; } }
if (localStorageGet('wallpaper') === 'salonly') localStorageSet('wallpaper', 'sal'); // 164: "Só SAL" saiu da lista
function applyWall() {
  const v = localStorageGet('wallpaper') || 'sal'; // padrão da empresa: fundo areia liso, sem logo (164)
  const box = $('#messages');
  if (v.startsWith('data:')) { box.style.setProperty('--wall', `url("${v}") center / cover, #e5ddd5`); box.style.setProperty('--wall-size', 'cover'); box.style.setProperty('--wall-pos', 'center'); }
  else { const w = WALLS.find((x) => x.id === v) || WALLS[0]; box.style.setProperty('--wall', w.bg); box.style.setProperty('--wall-size', w.size || 'auto'); box.style.setProperty('--wall-pos', w.pos || 'center'); }
}
function renderWalls() {
  const cur = localStorageGet('wallpaper') || 'sal';
  $('#wallGrid').innerHTML = WALLS.map((w) => `<button type="button" class="wall-opt ${cur === w.id ? 'on' : ''}" data-wall="${w.id}" style="background:${w.bg.replace(/"/g, '&quot;')};${w.size ? `background-size:${w.size};background-position:${w.pos || 'center'}` : ''}"><span>${w.name}</span></button>`).join('')
    + (cur.startsWith('data:') ? `<button type="button" class="wall-opt on" data-wall="custom" style="background-image:url('${cur}')"><span>Sua foto</span></button>` : '');
}
function openWall() { renderWalls(); renderBubbles(); $('#wallMsg').textContent = ''; $('#wallDlg').showModal(); }
$('#btnWall').onclick = openWall;
$('#wallGrid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-wall]');
  if (!b || b.dataset.wall === 'custom') return;
  localStorageSet('wallpaper', b.dataset.wall); applyWall(); renderWalls();
});
$('#wallFile').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const img = new Image();
  img.onload = () => {
    // Reduz a foto para caber no aparelho (máx. 1280 px)
    const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/jpeg', 0.75);
    URL.revokeObjectURL(img.src);
    if (!localStorageSet('wallpaper', data)) { $('#wallMsg').textContent = 'Não foi possível guardar esta foto neste aparelho. Tente uma menor.'; return; }
    applyWall(); renderWalls(); $('#wallMsg').textContent = 'Foto aplicada!';
  };
  img.onerror = () => { $('#wallMsg').textContent = 'Não consegui abrir esta imagem.'; };
  img.src = URL.createObjectURL(file);
  e.target.value = '';
});
applyWall();

// Esc: sai da conversa sem finalizar (ela continua em "Minhas", com você)
function closeConversation() {
  $('#btnBack').click();
  $('#convView').classList.add('hidden');
  $('#emptyState').classList.remove('hidden');
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  if (state.replyTo) { setReply(null); return; }
  if ($('#convActions').classList.contains('open')) { $('#convActions').classList.remove('open'); return; }
  if (state.current) { e.preventDefault(); closeConversation(); }
});

// ---------------- ver foto/vídeo dentro do app ----------------
function openViewer(e) {
  const el = e.target.closest('[data-view]');
  if (!el) return;
  e.preventDefault();
  const url = el.getAttribute('href') || el.getAttribute('src');
  const u = new URL(url, location.href);
  if (state.mediaKey) u.searchParams.set('k', state.mediaKey);
  const src = u.pathname + u.search;
  $('#viewerBody').innerHTML = el.dataset.view === 'image' ? `<img src="${src}" alt="">` : `<video src="${src}" controls autoplay playsinline loop></video>`;
  $('#viewerOpen').href = src;
  $('#viewerPrint').dataset.print = src; $('#viewerPrint').dataset.kind = el.dataset.view;
  $('#viewerPrint').classList.toggle('hidden', el.dataset.view !== 'image');
  $('#viewerDlg').showModal();
}
$('#messages').addEventListener('click', openViewer);
$('#teamMsgs').addEventListener('click', openViewer); // fotos e vídeos do chat interno também abrem aqui
$('#viewerDlg').addEventListener('click', (e) => { if (e.target.id === 'viewerBody' || e.target.id === 'viewerDlg') $('#viewerDlg').close(); });
$('#viewerDlg').addEventListener('close', () => { $('#viewerBody').innerHTML = ''; });

// Mídia que não chegou: baixa de novo do WhatsApp
$('#messages').addEventListener('click', (e) => {
  const b = e.target.closest('[data-redl]'); if (!b) return;
  action(async () => {
    b.disabled = true; b.textContent = 'Baixando…';
    try { replaceMessage(await api(chatUrl(`messages/${encodeURIComponent(b.dataset.redl)}/redownload`), { method: 'POST' })); toast('Arquivo baixado'); }
    finally { if (b.isConnected) { b.disabled = false; b.textContent = '🔄 Baixar de novo'; } }
  });
});
// Áudio/vídeo que o navegador não consegue tocar: avisa e deixa baixar
document.addEventListener('error', (e) => {
  const el = e.target;
  if (!(el instanceof HTMLMediaElement) || el.dataset.failed) return;
  el.dataset.failed = '1';
  const note = document.createElement('div');
  note.className = 'muted media-fail';
  note.textContent = 'Este navegador não conseguiu tocar. Use "baixar" e abra no computador/celular.';
  el.after(note);
}, true);

// ---------------- contatos (cartão de contato) ----------------
function parseContacts(raw) { try { const v = typeof raw === 'string' ? JSON.parse(raw) : raw; return Array.isArray(v) ? v : []; } catch { return []; } }
function contactCards(raw) {
  return parseContacts(raw).map((c) => {
    const phone = (c.phones || [])[0] || '';
    return `<div class="ct-card">
      <div class="ct-head"><span class="avatar sm">${esc((c.name || '#').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1).toUpperCase() || '#')}</span>
        <span class="ct-info"><b>${esc(c.name || 'Contato')}</b>${phone ? `<small>${esc(fmtPhone(phone))}</small>` : ''}</span></div>
      ${phone ? `<div class="ct-acts"><button type="button" data-ctchat="${esc(phone)}" data-ctname="${esc(c.name || '')}">💬 Conversar</button><button type="button" data-ctcopy="${esc(phone)}">📋 Copiar número</button></div>` : ''}
    </div>`;
  }).join('');
}
// Botões do cartão: abrir conversa com o contato (salva o nome) ou copiar o número
document.addEventListener('click', (e) => {
  const chat = e.target.closest('[data-ctchat]');
  const copy = e.target.closest('[data-ctcopy]');
  if (copy) { const n = `+${copy.dataset.ctcopy}`; navigator.clipboard?.writeText(n).then(() => toast('Número copiado'), () => dsPrompt({ titulo: 'Copiar número', texto: 'Selecione e copie (Ctrl+C):', rotulo: 'Número', valor: n, tipo: 'text', obrigatorio: false, selecionar: true, confirmar: 'Fechar' })); return; }
  if (!chat) return;
  action(async () => {
    const c = await api('/api/chats/new', { method: 'POST', body: { phone: chat.dataset.ctchat, name: chat.dataset.ctname || '' } });
    if (state.mode === 'team') { showTeamSide(false); closeTeamView(); }
    openChat(c.id);
  });
});

const ct = { target: 'chat', chosen: [] };
function openContactPicker(target) {
  ct.target = target; ct.chosen = [];
  $('#ctSearch').value = ''; $('#ctName').value = ''; $('#ctPhone').value = ''; $('#ctManualBox').open = false;
  const chName = target === 'team' ? ((state.teamChannels || []).find((c) => c.id === state.teamCurrent)?.name || 'Equipe') : chatName(state.current);
  $('#ctTo').innerHTML = `Para: <b>${esc(chName)}</b>${target === 'team' ? ' (chat interno)' : ''}`;
  renderCtChosen(); renderCtList();
  $('#contactDlg').showModal();
  $('#ctSearch').focus();
}
let ctTimer;
async function renderCtList() {
  let list = [];
  try { list = await api(`/api/contacts?q=${encodeURIComponent($('#ctSearch').value.trim())}`); } catch { /* sem lista */ }
  const chosen = new Set(ct.chosen.map((c) => c.phone));
  $('#ctList').innerHTML = list.map((c) => `
    <label class="member ${chosen.has(c.phone) ? 'on' : ''}"><input type="checkbox" data-ctpick="${esc(c.phone)}" data-name="${esc(c.name || '')}" ${chosen.has(c.phone) ? 'checked' : ''}>
      ${avatarHtml(c, 'sm')}<span class="member-name">${esc(c.name || fmtPhone(c.phone))} ${c.name ? `<small class="muted">${esc(fmtPhone(c.phone))}</small>` : ''}</span></label>`).join('')
    || '<p class="muted">Nenhum contato salvo encontrado. Use "Digitar um número" abaixo.</p>';
}
function renderCtChosen() {
  $('#ctChosen').innerHTML = ct.chosen.map((c, i) => `<span class="ct-chip">👤 ${esc(c.name || fmtPhone(c.phone))}<button type="button" data-ctrm="${i}" title="Tirar">✕</button></span>`).join('');
  $('#ctSend').textContent = ct.chosen.length > 1 ? `👤 Enviar ${ct.chosen.length} contatos` : '👤 Enviar';
}
$('#ctSearch').addEventListener('input', () => { clearTimeout(ctTimer); ctTimer = setTimeout(renderCtList, 250); });
$('#ctList').addEventListener('change', (e) => {
  const cb = e.target.closest('[data-ctpick]'); if (!cb) return;
  const phone = cb.dataset.ctpick;
  if (cb.checked) { if (ct.chosen.length >= 10) { cb.checked = false; return toast('Até 10 contatos por vez'); } ct.chosen.push({ name: cb.dataset.name, phone }); }
  else ct.chosen = ct.chosen.filter((c) => c.phone !== phone);
  cb.closest('.member').classList.toggle('on', cb.checked);
  renderCtChosen();
});
$('#ctChosen').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ctrm]'); if (!b) return;
  ct.chosen.splice(Number(b.dataset.ctrm), 1); renderCtChosen(); renderCtList();
});
$('#ctAddManual').onclick = () => {
  const digits = $('#ctPhone').value.replace(/\D/g, '');
  if (digits.length < 10) { toast('Digite o número com DDD'); return $('#ctPhone').focus(); }
  ct.chosen.push({ name: $('#ctName').value.trim(), phone: digits });
  $('#ctName').value = ''; $('#ctPhone').value = '';
  renderCtChosen();
};
$('#ctPhone').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#ctAddManual').click(); } });
$('#ctSend').onclick = () => action(async () => {
  if (!ct.chosen.length) return toast('Escolha pelo menos um contato');
  $('#ctSend').disabled = true;
  try {
    if (ct.target === 'team') {
      const m = await api(`/api/team/${encodeURIComponent(state.teamCurrent)}/contacts`, { method: 'POST', body: { contacts: ct.chosen } });
      appendTeamMessage(m);
    } else {
      const m = await api(chatUrl('contacts'), { method: 'POST', body: { contacts: ct.chosen } });
      appendMessage(m);
    }
    $('#contactDlg').close();
    toast(ct.chosen.length > 1 ? 'Contatos enviados' : 'Contato enviado');
  } finally { $('#ctSend').disabled = false; }
});
$('#btnContact').onclick = () => { if (state.current && !state.current.locked) openContactPicker('chat'); };
$('#btnTeamContact').onclick = () => { if (state.teamCurrent) openContactPicker('team'); };

// ---------------- grupos do chat interno ----------------
const tg = { id: null, selected: new Set() };
function renderTgMembers() {
  const q = $('#tgSearch').value.trim().toLowerCase();
  const users = state.users.filter((u) => u.active && (!q || u.name.toLowerCase().includes(q)));
  $('#tgMembers').innerHTML = users.map((u) => `
    <label class="member ${tg.selected.has(u.id) ? 'on' : ''}">
      <input type="checkbox" value="${u.id}" ${tg.selected.has(u.id) ? 'checked' : ''} ${u.id === state.me.id ? 'disabled' : ''}>
      <span class="avatar sm">${esc(u.name.slice(0, 1).toUpperCase())}<i class="pdot ${presenceOf(u.id)}"></i></span>
      <span class="member-name">${esc(u.name)}${u.id === state.me.id ? ' <small class="muted">(você)</small>' : ''}</span>
    </label>`).join('') || '<p class="muted">Nenhum colega encontrado.</p>';
  $('#tgCount').textContent = `${tg.selected.size} selecionado(s)`;
}
async function openTeamGroup(groupId) {
  tg.id = groupId || null;
  tg.selected = new Set([state.me.id]);
  $('#tgName').value = ''; $('#tgSearch').value = '';
  $('#tgTitle').textContent = groupId ? 'Membros do grupo' : 'Novo grupo';
  $('#tgSave').textContent = groupId ? 'Salvar' : 'Criar grupo';
  $('#tgDelete').classList.add('hidden'); $('#tgLeave').classList.toggle('hidden', !groupId);
  if (groupId) {
    try {
      const g = await api(`/api/team-groups/${groupId}`);
      $('#tgName').value = g.name; tg.selected = new Set(g.members);
      $('#tgDelete').classList.toggle('hidden', !(state.me.role === 'admin' || g.created_by === state.me.id));
    } catch (e) { return toast(e.message); }
  }
  renderTgMembers();
  $('#teamGroupDlg').showModal();
  if (!groupId) $('#tgName').focus();
}
$('#btnNewGroup').onclick = () => openTeamGroup(null);
$('#btnTeamMembers').onclick = () => { const ch = (state.teamChannels || []).find((c) => c.id === state.teamCurrent); if (ch?.group_id) openTeamGroup(ch.group_id); };
$('#tgSearch').addEventListener('input', renderTgMembers);
$('#tgMembers').addEventListener('change', (e) => {
  const id = Number(e.target.value); if (!id) return;
  e.target.checked ? tg.selected.add(id) : tg.selected.delete(id);
  renderTgMembers();
});
$('#tgForm').addEventListener('submit', (e) => {
  e.preventDefault();
  action(async () => {
    const body = { name: $('#tgName').value, members: [...tg.selected] };
    const g = tg.id ? await api(`/api/team-groups/${tg.id}`, { method: 'PUT', body }) : await api('/api/team-groups', { method: 'POST', body });
    $('#teamGroupDlg').close();
    await loadTeam();
    toast(tg.id ? 'Grupo atualizado' : 'Grupo criado');
    openTeam(`g:${g.id}`);
  });
});
$('#tgLeave').onclick = () => action(async () => {
  if (!(await dsConfirm({ titulo: 'Sair do grupo', texto: 'Sair deste grupo? Você deixa de ver as mensagens dele.', confirmar: 'Sair', perigo: true }))) return;
  await api(`/api/team-groups/${tg.id}/leave`, { method: 'POST' });
  $('#teamGroupDlg').close(); closeTeamView(); loadTeam();
});
$('#tgDelete').onclick = () => action(async () => {
  if (!(await dsConfirm({ titulo: 'Apagar grupo', texto: 'Apagar o grupo e todas as mensagens dele? Não dá para desfazer.', confirmar: 'Apagar', perigo: true }))) return;
  await api(`/api/team-groups/${tg.id}`, { method: 'DELETE' });
  $('#teamGroupDlg').close(); closeTeamView(); loadTeam();
});

// ---------------- grupos do WhatsApp ----------------
const isGroupJid = (id) => String(id || '').endsWith('@g.us');
const fmtPart = (p) => p.name ? `${esc(p.name)}${p.phone ? ` <small class="muted">${esc(fmtPhone(p.phone))}</small>` : ''}` : (p.phone ? esc(fmtPhone(p.phone)) : '<span class="muted">Participante (número oculto)</span>');
function groupResults(results) {
  return results.map((r) => r.ok ? `✅ ${esc(r.input)}` : `❌ ${esc(r.input)}: ${esc(r.error)}${r.invited ? ' — <b>enviamos o link de convite no privado</b>' : ''}`).join('<br>');
}
async function openWaGroup() {
  const c = state.current; if (!c) return;
  $('#wgBody').innerHTML = '<p class="muted">Carregando…</p>';
  $('#waGroupDlg').showModal();
  try { isGroupJid(c.id) ? await renderWaGroup(c.id) : await renderPickGroup(c); }
  catch (e) { $('#wgBody').innerHTML = `<p>${esc(e.message)}</p>`; }
}
// Conversa de grupo: membros + adicionar números
// Atendentes que podem entrar no grupo (com WhatsApp cadastrado e que ainda não estão nele)
function teamForGroup(g) {
  const inGroup = new Set(g.participants.map((p) => p.phone).filter(Boolean));
  const users = (state.groupUsers || []).filter((u) => u.active);
  if (!users.length) return '<p class="muted">Nenhum usuário encontrado.</p>';
  return users.map((u) => {
    const already = u.phone && inGroup.has(u.phone);
    const hint = !u.phone ? 'sem WhatsApp cadastrado' : already ? 'já está no grupo' : fmtPhone(u.phone);
    return `<label class="member ${!u.phone || already ? 'off' : ''}"><input type="checkbox" data-wgteam="${esc(u.phone || '')}" ${!u.phone || already ? 'disabled' : ''}>
      <span class="avatar sm">${esc(u.name.slice(0, 1).toUpperCase())}</span>
      <span class="member-name">${esc(u.name)} <small class="muted">${esc(hint)}</small></span></label>`;
  }).join('') + (users.some((u) => !u.phone) ? `<p class="muted" style="font-size:12px;margin:4px 2px">${state.me.role === 'admin' ? 'Para quem está "sem WhatsApp cadastrado": Ajustes → Usuários → 📱 Cadastrar.' : 'Quem está "sem WhatsApp cadastrado" precisa que um administrador cadastre o número em Ajustes → Usuários.'}</p>` : '');
}
async function renderWaGroup(jid, notice) {
  const [g, users] = await Promise.all([api(`/api/wa-groups/${encodeURIComponent(jid)}`), api('/api/users').catch(() => [])]);
  state.groupUsers = users;
  const byPhone = new Map(users.filter((u) => u.phone).map((u) => [u.phone, u.name]));
  for (const p of g.participants) if (!p.me && byPhone.has(p.phone)) p.name = `${byPhone.get(p.phone)} (equipe)`;
  const isAdm = state.me.role === 'admin';
  $('#wgTitle').textContent = g.name;
  const members = new Set(state.current?.members || []);
  $('#wgBody').innerHTML = `
    ${notice ? `<div class="wg-notice">${notice}</div>` : ''}
    <div class="wg-crew">
      <strong>👥 Equipe que acompanha este grupo no ZapDesk</strong>
      <p class="muted" style="margin:2px 0 6px;font-size:13px">Quem estiver marcado vê o grupo em <b>Minhas</b> e recebe aviso das mensagens. No modo privado, só eles (e os administradores) veem o grupo. Sem ninguém marcado, o grupo funciona como antes.</p>
      <div class="member-list" id="wgCrew">${users.filter((u) => u.active).map((u) => `
        <label class="member"><input type="checkbox" data-crew="${u.id}" ${members.has(u.id) ? 'checked' : ''}>
          <span class="avatar sm">${esc(u.name.slice(0, 1).toUpperCase())}</span><span class="member-name">${esc(u.name)}${u.id === state.me.id ? ' <small class="muted">(você)</small>' : ''}</span></label>`).join('')}</div>
      <div class="row" style="justify-content:flex-end;margin-top:6px"><button type="button" class="btn primary" id="wgCrewSave">Salvar equipe do grupo</button></div>
    </div>
    ${g.me_admin ? '' : '<div class="wg-warn">⚠️ O número da empresa <b>não é administrador</b> deste grupo. Para adicionar pessoas, peça para um administrador do grupo tornar o número da empresa admin.</div>'}
    <label><strong>Adicionar membros</strong>
      <textarea id="wgPeople" rows="3" placeholder="Um número por linha, com DDD. Ex.:\n65 99999-1234\n65 98888-4321" ${g.me_admin ? '' : 'disabled'}></textarea></label>
    ${g.me_admin ? `<details class="wg-team" ${state.wgTeamOpen ? 'open' : ''}>
      <summary>📱 Pôr no grupo do WhatsApp atendentes com número próprio</summary>
      <div class="member-list" id="wgTeamList">${teamForGroup(g)}</div>
    </details>` : ''}
    <label class="row" style="gap:6px;font-size:13px"><input type="checkbox" id="wgInvite" checked> Se a pessoa não permitir ser adicionada, mandar o link de convite no privado</label>
    <div class="row wrap" style="justify-content:space-between">
      <button type="button" class="btn" id="wgLink">🔗 Copiar link de convite</button>
      <button type="button" class="btn" id="wgFix" title="Use quando alguém do grupo não está recebendo as mensagens enviadas pelo ZapDesk">🔑 Corrigir entrega</button>
      <button type="button" class="btn primary" id="wgAdd" ${g.me_admin ? '' : 'disabled'}>➕ Adicionar</button>
    </div>
    <div class="row" style="justify-content:space-between"><strong>Participantes (${g.participants.length})</strong></div>
    <div class="member-list wg-list">${g.participants.map((p) => `
      <div class="member">
        <span class="avatar sm">${p.me ? '🏢' : esc((p.name || (p.phone ? '#' : '?')).slice(0, 1).toUpperCase())}</span>
        <span class="member-name">${p.me ? '<b>Número da empresa</b>' : fmtPart(p)}${p.admin ? ' <span class="wg-admin">admin</span>' : ''}</span>
        ${isAdm && g.me_admin && !p.me ? `<span class="wg-acts">
          ${p.admin ? `<button type="button" class="btn small" data-wg="demote" data-pid="${esc(p.id)}" title="Tirar de administrador">⬇️</button>` : `<button type="button" class="btn small" data-wg="promote" data-pid="${esc(p.id)}" title="Tornar administrador">⭐</button>`}
          <button type="button" class="btn small danger" data-wg="remove" data-pid="${esc(p.id)}" title="Remover do grupo">✕</button></span>` : ''}
      </div>`).join('')}</div>`;
  $('#wgBody .wg-team')?.addEventListener('toggle', (e) => { state.wgTeamOpen = e.target.open; });
  $('#wgCrewSave').onclick = () => action(async () => {
    const ids = [...$$('#wgCrew [data-crew]:checked')].map((c) => Number(c.dataset.crew));
    const chat = await api(`/api/chats/${encodeURIComponent(jid)}/members`, { method: 'PUT', body: { ids } });
    if (state.current?.id === jid) { state.current = { ...state.current, ...chat }; renderHeader(); }
    upsertChat?.(chat);
    toast(ids.length ? `Equipe do grupo salva (${ids.length})` : 'Equipe tirada: todos voltam a ver o grupo');
    await renderWaGroup(jid);
  });
  $('#wgAdd').onclick = () => action(async () => {
    const team = [...$$('#wgTeamList [data-wgteam]:checked')].map((c) => c.dataset.wgteam);
    const people = [...$('#wgPeople').value.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean), ...team];
    if (!people.length) return $('#wgPeople').focus();
    $('#wgAdd').disabled = true; $('#wgAdd').textContent = 'Adicionando…';
    try {
      const res = await api(`/api/wa-groups/${encodeURIComponent(jid)}/participants`, { method: 'POST', body: { action: 'add', people, invite: $('#wgInvite').checked } });
      await renderWaGroup(jid, groupResults(res));
    } finally { if ($('#wgAdd')) { $('#wgAdd').disabled = false; $('#wgAdd').textContent = '➕ Adicionar'; } }
  });
  $('#wgFix').onclick = () => action(async () => {
    await api(`/api/wa-groups/${encodeURIComponent(jid)}/fix-delivery`, { method: 'POST' });
    dsAlert({ titulo: 'Entrega corrigida', tipo: 'ok', texto: 'Pronto! A próxima mensagem que você mandar neste grupo vai junto com a chave para todos os celulares.\n\nMande uma mensagem nova (ex.: "teste") e peça para a pessoa conferir. Se ainda aparecer "Aguardando mensagem" para ela, peça que abra o WhatsApp dela com internet ligada e espere alguns segundos.' });
  });
  $('#wgLink').onclick = () => action(async () => {
    const { link } = await api(`/api/wa-groups/${encodeURIComponent(jid)}/invite`);
    try { await navigator.clipboard.writeText(link); toast('Link copiado'); } catch { dsPrompt({ titulo: 'Copiar link do grupo', texto: 'Selecione e copie (Ctrl+C):', rotulo: 'Link', valor: link, tipo: 'text', obrigatorio: false, selecionar: true, confirmar: 'Fechar' }); }
  });
  $('#wgBody').querySelectorAll('[data-wg]').forEach((b) => b.onclick = () => action(async () => {
    const act = b.dataset.wg;
    if (act === 'remove' && !(await dsConfirm({ titulo: 'Remover do grupo', texto: 'Remover esta pessoa do grupo?', confirmar: 'Remover', perigo: true }))) return;
    const res = await api(`/api/wa-groups/${encodeURIComponent(jid)}/participants`, { method: 'POST', body: { action: act, people: [b.dataset.pid] } });
    await renderWaGroup(jid, res.every((r) => r.ok) ? { remove: 'Removido do grupo', promote: 'Agora é administrador', demote: 'Não é mais administrador' }[act] : groupResults(res));
  }));
}
// Conversa com cliente: escolher um grupo e colocar o cliente nele
async function renderPickGroup(c) {
  $('#wgTitle').textContent = 'Colocar em um grupo';
  const groups = await api('/api/groups');
  const can = groups.filter((g) => g.me_admin);
  $('#wgBody').innerHTML = `
    <p>Adicionar <b>${esc(chatName(c))}</b> (${esc(fmtPhone(c.phone))}) em qual grupo do WhatsApp?</p>
    <input id="wgFilter" class="search" placeholder="Buscar grupo">
    <div class="member-list wg-list" id="wgGroups">${can.map((g) => `
      <label class="member"><input type="radio" name="wgg" value="${esc(g.id)}"><span class="avatar sm grupo">👥</span><span class="member-name">${esc(g.name)} <small class="muted">${g.size} pessoas</small></span></label>`).join('') || '<p class="muted">O número da empresa não é administrador de nenhum grupo. Só dá para adicionar pessoas em grupos onde a empresa é admin.</p>'}</div>
    ${groups.length > can.length ? `<p class="muted" style="font-size:12px;margin:0">${groups.length - can.length} grupo(s) não aparecem porque a empresa não é administradora deles.</p>` : ''}
    <label class="row" style="gap:6px;font-size:13px"><input type="checkbox" id="wgInvite" checked> Se a pessoa não permitir ser adicionada, mandar o link de convite no privado</label>
    <div id="wgResult"></div>
    <div class="row" style="justify-content:flex-end"><button type="button" class="btn primary" id="wgPut" ${can.length ? '' : 'disabled'}>➕ Adicionar no grupo</button></div>`;
  $('#wgFilter').oninput = () => { const q = $('#wgFilter').value.toLowerCase(); $$('#wgGroups .member').forEach((l) => l.classList.toggle('hidden', !l.textContent.toLowerCase().includes(q))); };
  $('#wgPut').onclick = () => action(async () => {
    const sel = $('#wgGroups input:checked'); if (!sel) return toast('Escolha um grupo');
    $('#wgPut').disabled = true;
    try {
      const res = await api(`/api/wa-groups/${encodeURIComponent(sel.value)}/participants`, { method: 'POST', body: { action: 'add', people: [c.phone], invite: $('#wgInvite').checked } });
      $('#wgResult').innerHTML = `<div class="wg-notice">${res[0]?.ok ? `✅ ${esc(chatName(c))} foi adicionado ao grupo.` : groupResults(res)}</div>`;
    } finally { $('#wgPut').disabled = false; }
  });
}
$('#btnWaGroup').onclick = () => { $('#convActions').classList.remove('open'); openWaGroup(); };

// ---------------- imprimir ----------------
// Abre a janela de impressão do aparelho. A impressora é escolhida lá (o navegador lembra a última usada).
function printKind(name) {
  const ext = String(name || '').toLowerCase().split('.').pop();
  if (ext === 'pdf') return 'pdf';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'].includes(ext)) return 'image';
  if (['txt', 'csv', 'htm', 'html'].includes(ext)) return 'pdf'; // o navegador mostra e imprime direto
  return 'other';
}
const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function printFrame(setup) {
  document.getElementById('printFrame')?.remove();
  const fr = document.createElement('iframe');
  fr.id = 'printFrame'; fr.setAttribute('aria-hidden', 'true');
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(fr);
  setup(fr);
}
function doPrint(fr) { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch { toast('Não foi possível abrir a impressão. Use "Abrir / salvar" e imprima por lá.'); } }
function printHtml(html) {
  printFrame((fr) => {
    fr.onload = () => {
      const imgs = [...fr.contentDocument.images];
      Promise.all(imgs.map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })))).then(() => setTimeout(() => doPrint(fr), 150));
    };
    fr.srcdoc = html;
  });
}
function printMedia(url, kind) {
  const u = new URL(url, location.href);
  if (state.mediaKey) u.searchParams.set('k', state.mediaKey);
  const src = u.pathname + u.search;
  if (kind === 'image') {
    return printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Imprimir</title><style>@page{margin:10mm}html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100vh;object-fit:contain}</style></head><body><img src="${location.origin}${src}"></body></html>`);
  }
  if (kind === 'pdf') {
    // No celular o PDF abre na tela; aí é só tocar em Compartilhar → Imprimir
    if (isMobile) { window.open(src, '_blank', 'noopener'); return toast('Toque em Compartilhar (ou ⋮) → Imprimir'); }
    return printFrame((fr) => { fr.onload = () => setTimeout(() => doPrint(fr), 400); fr.src = src; });
  }
  // Word, Excel etc.: o navegador não consegue imprimir direto
  u.searchParams.set('dl', '1');
  window.open(u.pathname + u.search, '_blank', 'noopener');
  toast('Este tipo de arquivo abre no Word/Excel do computador. Imprima por lá (Ctrl+P).');
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-print]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  printMedia(b.dataset.print, b.dataset.kind);
});

async function printConversation() {
  const c = state.current; if (!c || c.locked) return;
  let data;
  try { data = await api(`/api/chats/${encodeURIComponent(c.id)}/messages?seen=0`); } catch { return toast('Não foi possível carregar a conversa.'); }
  const key = state.mediaKey ? `?k=${encodeURIComponent(state.mediaKey)}` : '';
  const rows = (data.messages || []).filter((m) => m.type !== 'note').map((m) => {
    const who = m.type === 'system' ? '' : m.from_me ? (m.user_name || m.author || 'SAL') : (c.name || c.phone);
    let body = m.body ? esc(m.body).replace(/\n/g, '<br>') : '';
    if (m.type === 'image' && m.media_file) body = `<img src="${location.origin}/media/${encodeURIComponent(m.media_file)}${key}">${body ? `<br>${body}` : ''}`;
    else if (m.type !== 'text' && m.type !== 'system' && !body) body = `<i>[${{ audio: 'Áudio', video: 'Vídeo', document: `Arquivo: ${esc(m.media_name || '')}`, sticker: 'Figurinha', gif: 'GIF', image: 'Imagem' }[m.type] || 'Mídia'}]</i>`;
    if (m.type === 'system') return `<div class="sys">${body} · ${fullTime(m.ts)}</div>`;
    return `<div class="m ${m.from_me ? 'out' : 'in'}"><div class="h"><b>${esc(who)}</b> · ${fullTime(m.ts)}</div>${body}</div>`;
  }).join('');
  printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Conversa - ${esc(c.name || c.phone)}</title><style>
    @page{margin:12mm} body{font:12px/1.45 system-ui,Arial,sans-serif;color:#111;margin:0}
    header{display:flex;align-items:center;gap:8mm;border-bottom:2px solid #B62025;padding-bottom:8px;margin-bottom:10px}
    header img{height:42px} header .t{margin-left:auto;text-align:right}
    /* 163: logo oficial SAL (public/marca), 34 mm, área de segurança 3x; o da Pantanal fica separado, como era */
    header img.sal{width:34mm;height:auto;padding:4.7mm 0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .m{border:1px solid #ddd;border-radius:6px;padding:5px 8px;margin:4px 0;max-width:85%;break-inside:avoid}
    .m.out{margin-left:auto;background:#f5f5f5} .h{font-size:10px;color:#555;margin-bottom:2px}
    .m img{max-width:220px;max-height:220px;display:block;margin:3px 0} .sys{text-align:center;font-size:10px;color:#777;margin:6px 0}
  </style></head><body><header><img class="sal" src="${location.origin}/marca/sal-logo.svg" alt="SAL Aluguel de Carros"><img src="${location.origin}/icons/logo-pantanal.png" alt="Pantanal Locadora">
  <div class="t"><b>${esc(c.name || '')}</b><br>${esc(fmtTel(c.phone))}<br>Impresso em ${dsDateTime(Date.now())}</div></header>${rows}</body></html>`);
}
$('#btnPrint').addEventListener('click', printConversation);

// ---------------- emojis ----------------
const EMOJIS = '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😋 😎 🤩 🥳 😏 😌 🤔 🤗 🤭 😐 😶 🙄 😬 😴 😢 😭 😤 😡 🤯 😳 🥺 😱 🤝 👍 👎 👏 🙌 🙏 💪 👋 ✌️ 👌 🤞 👉 👆 ☝️ ✋ ❤️ 🧡 💛 💚 💙 💜 🖤 💔 ✨ ⭐ 🔥 🎉 🎊 ✅ ❌ ⚠️ ❗ ❓ 💯 ⏰ ⏳ 📅 📍 📞 📱 💬 📄 📝 📎 🔑 💰 💳 🧾 🚗 🚙 🚘 🛻 🚐 🛞 ⛽ 🔧 🛠️ 🏢 🏛️ 🤖 ☀️ 🌧️ 😷'.split(' ');
function renderEmojis() {
  $('#emojiPanel').innerHTML = EMOJIS.map((e) => `<button type="button" data-emoji="${e}">${e}</button>`).join('');
}
$('#btnEmoji').onclick = (e) => {
  e.stopPropagation();
  const p = $('#emojiPanel');
  if (!p.innerHTML) renderEmojis();
  p.classList.toggle('hidden');
};
$('#emojiPanel').addEventListener('click', (e) => {
  const b = e.target.closest('[data-emoji]');
  if (!b) return;
  const t = $('#text');
  const start = t.selectionStart ?? t.value.length, end = t.selectionEnd ?? t.value.length;
  t.value = t.value.slice(0, start) + b.dataset.emoji + t.value.slice(end);
  t.selectionStart = t.selectionEnd = start + b.dataset.emoji.length;
  t.focus();
});
document.addEventListener('click', (e) => { if (!e.target.closest('#emojiPanel, #btnEmoji')) $('#emojiPanel').classList.add('hidden'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#emojiPanel').classList.contains('hidden')) { $('#emojiPanel').classList.add('hidden'); e.preventDefault(); } }, true);
$('#composer').appendChild($('#emojiPanel')); // painel de emojis fica logo acima da caixa de texto

// Tiques das mensagens enviadas: ✓ enviada, ✓✓ entregue, ✓✓ azul lida
function ticks(status, error) {
  const st = Number(status || 0);
  if (st < 0) return ` <span class="ticks failed" title="Não enviada: ${esc(error || 'o WhatsApp recusou')}. Copie o texto e mande de novo.">⚠️ não enviada</span>`;
  const label = st >= 4 ? 'Lida pelo cliente' : st === 3 ? 'Entregue' : st === 2 ? 'Enviada' : 'Enviando…';
  return ` <span class="ticks ${st >= 4 ? 'read' : ''}" title="${label}">${st >= 3 ? '✓✓' : st === 2 ? '✓' : '🕓'}</span>`;
}

// Cor do balão das mensagens enviadas (só neste aparelho)
const BUBBLES = [
  { id: 'amarelo', name: 'Amarelo SAL', c: '#fff1c7' }, { id: 'verde', name: 'Verde', c: '#dcf8c6' },
  { id: 'azul', name: 'Azul', c: '#d6e9ff' }, { id: 'rosa', name: 'Rosa', c: '#fde2e4' },
  { id: 'lilas', name: 'Lilás', c: '#ece4fb' }, { id: 'laranja', name: 'Laranja', c: '#ffe2c6' },
  { id: 'cinza', name: 'Cinza', c: '#e9edef' }, { id: 'branco', name: 'Branco', c: '#ffffff' },
];
function applyBubble() {
  const b = BUBBLES.find((x) => x.id === localStorageGet('bubble')) || BUBBLES[0];
  document.documentElement.style.setProperty('--bubble-out', b.c);
}
function renderBubbles() {
  const cur = localStorageGet('bubble') || 'amarelo';
  $('#bubbleGrid').innerHTML = BUBBLES.map((b) => `<button type="button" class="bubble-opt ${cur === b.id ? 'on' : ''}" data-bubble="${b.id}" style="background:${b.c}">${b.name}</button>`).join('');
}
$('#bubbleGrid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-bubble]');
  if (!b) return;
  localStorageSet('bubble', b.dataset.bubble); applyBubble(); renderBubbles();
});
applyBubble();

// Modo escuro: claro, escuro ou automático (segue o aparelho). Vale só para este aparelho.
const darkMq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
function applyTheme() {
  const t = localStorageGet('theme') || 'auto';
  const dark = t === 'dark' || (t === 'auto' && darkMq && darkMq.matches);
  if (dark) document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
  const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.content = dark ? '#460f11' : '#B62025'; // 162: vermelho oficial da marca (#B62025) e o tom escuro derivado dele
  document.querySelectorAll('[data-theme-opt]').forEach((b) => b.classList.toggle('on', b.dataset.themeOpt === t));
}
darkMq?.addEventListener?.('change', applyTheme);
$('#themeGrid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-theme-opt]'); if (!b) return;
  localStorageSet('theme', b.dataset.themeOpt); applyTheme(); syncThemeIcon();
});
applyTheme();

// ---------------- largura da lista de conversas (arrastar a borda) ----------------
(() => {
  const KEY = 'zapdesk_list_w';
  const DEFAULT = 340;
  const clamp = (w) => Math.round(Math.min(Math.max(w, 240), Math.max(260, Math.min(720, window.innerWidth - 84 - 420))));
  const apply = (w) => document.documentElement.style.setProperty('--list-w', `${clamp(w)}px`);
  let saved = DEFAULT;
  try { saved = Number(localStorage.getItem(KEY)) || DEFAULT; } catch { /* sem armazenamento */ }
  apply(saved);
  const handle = $('#listResizer');
  if (!handle) return;
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
    const left = $('.sidebar').getBoundingClientRect().left;
    const move = (ev) => apply(ev.clientX - left);
    const up = () => {
      document.body.classList.remove('resizing');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      try { localStorage.setItem(KEY, String(parseInt(getComputedStyle(document.documentElement).getPropertyValue('--list-w'), 10))); } catch { /* ok */ }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
  handle.addEventListener('dblclick', () => { apply(DEFAULT); try { localStorage.removeItem(KEY); } catch { /* ok */ } });
  window.addEventListener('resize', () => { let w = DEFAULT; try { w = Number(localStorage.getItem(KEY)) || DEFAULT; } catch { /* ok */ } apply(w); });
})();


// ---------------- disparos (mensagens em massa) ----------------
const BC_TPL = {
  natal: { name: 'Feliz Natal', bodies: [
    '🎄 Olá, {primeiro_nome}! A equipe da *SAL Aluguel de Carros* e da *Pantanal Locadora* deseja a você e à sua família um Feliz Natal, cheio de paz, saúde e alegria! Obrigado pela confiança. ❤️',
    'Oi, {primeiro_nome}! 🎅 Passando para desejar um Natal abençoado para você e todos que você ama. Obrigado por fazer parte da nossa história! — SAL Aluguel de Carros e Pantanal Locadora',
    '🎄✨ {primeiro_nome}, que este Natal traga muita luz e boas estradas para você! Um abraço de toda a equipe SAL e Pantanal Locadora.',
  ], date: '12-24T09:00' },
  ano: { name: 'Feliz Ano Novo', bodies: [
    '🎆 Olá, {primeiro_nome}! Que o novo ano venha com muita saúde, conquistas e ótimas viagens. Feliz Ano Novo! — SAL Aluguel de Carros e Pantanal Locadora',
    'Oi, {primeiro_nome}! 🥂 Obrigado por estar com a gente neste ano. Desejamos um Ano Novo cheio de alegria e boas estradas! Equipe SAL e Pantanal Locadora',
    '✨ {primeiro_nome}, Feliz Ano Novo! Que venham novos caminhos e muitas realizações. Conte sempre com a SAL e a Pantanal Locadora. 🚗',
  ], date: '12-31T09:00' },
  natal_ano: { name: 'Boas Festas', bodies: [
    '🎄🎆 Olá, {primeiro_nome}! A SAL Aluguel de Carros e a Pantanal Locadora desejam a você um Feliz Natal e um Ano Novo de muita saúde, paz e boas viagens! Obrigado pela confiança. ❤️',
    'Oi, {primeiro_nome}! ✨ Boas Festas! Que o Natal seja de paz e o Ano Novo cheio de conquistas. Um abraço de toda a equipe SAL e Pantanal Locadora.',
  ], date: '12-23T09:00' },
};
const BC_STATUS = { agendado: ['📅 Agendado', 'st-sched'], enviando: ['🚀 Enviando', 'st-run'], pausado: ['⏸️ Pausado', 'st-pause'], concluido: ['✅ Concluído', 'st-done'], cancelado: ['✖️ Cancelado', 'st-cancel'] };
const bc = { list: [], editing: null, media: null, detail: null, recStatus: '', timer: null };
const bcView = (v) => { ['#bcListView', '#bcForm', '#bcDetailView'].forEach((s) => $(s).classList.toggle('hidden', s !== v)); $('#bcDlg').scrollTop = 0; };
const fmtWhen = (s) => new Date(s * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const bcInput = (s) => { const d = new Date(s * 1000 - 4 * 3600000); return d.toISOString().slice(0, 16); };

async function openBroadcasts() {
  state.tags = state.tags || await api('/api/tags').catch(() => []);
  $('#bcDlg').showModal();
  bcView('#bcListView');
  $('#bcTitle').textContent = '📣 Disparos';
  await bcRefresh();
}
async function bcRefresh() {
  try {
    const r = await api('/api/broadcasts');
    bc.list = r.list; bc.corte = r; // 222 (P-221a): total/limite/cortada da lista de disparos
    const e = r.engine; bc.engine = e;
    const running = r.list.some((b) => b.status === 'enviando');
    $('#bcEngine').innerHTML = `WhatsApp: <b>${e.whatsapp === 'conectado' ? '🟢 conectado' : '🔴 ' + esc(WA_SITUACAO[e.whatsapp] || String(e.whatsapp || 'desconectado').replace(/_/g, ' '))}</b> · Enviadas hoje: <b>${e.sent_today}</b>`
      + (running && e.next_send_in ? ` · Próxima em ${dur(e.next_send_in)}` : '');
    $('#bcOptCount').textContent = r.optouts ? `(${r.optouts})` : '';
    renderBcList();
    if (bc.detail) renderBcDetail();
  } catch (err) { toast(err.message); }
}
function renderBcList() {
  $('#bcList').innerHTML = bc.list.length ? avisoTetoHtml(bc.corte, 'disparos', 'Os que estão enviando, pausados ou agendados vêm primeiro; depois os mais recentes. Apague os antigos que não servem mais para os demais aparecerem.') + bc.list.map((b) => { // 222 (P-221a)
    const s = b.stats; const [label, cls] = BC_STATUS[b.status] || [b.status, ''];
    const total = s.total || 0; const pct = total ? Math.round(((s.enviada + s.falhou + s.pulada) / total) * 100) : 0;
    const acts = [];
    if (b.status === 'enviando' || b.status === 'agendado') acts.push(`<button class="btn small" data-bca="pause">⏸️ Pausar</button>`);
    if (b.status === 'pausado') acts.push(`<button class="btn small primary" data-bca="resume">▶️ Continuar</button>`);
    if (!b.started_at && b.status !== 'cancelado') acts.push(`<button class="btn small" data-bca="edit">✏️ Editar</button>`);
    if (total) acts.push(`<button class="btn small" data-bca="detail">📋 Ver lista</button>`);
    if (s.falhou) acts.push(`<button class="btn small" data-bca="retry">🔁 Reenviar falhas (${s.falhou})</button>`);
    acts.push(`<button class="btn small" data-bca="dup">📄 Duplicar</button>`);
    if (!['concluido', 'cancelado'].includes(b.status)) acts.push(`<button class="btn small danger" data-bca="cancel">✖️ Cancelar</button>`);
    if (b.status !== 'enviando') acts.push(`<button class="btn small danger" data-bca="del">🗑️</button>`);
    const aud = b.audience.type === 'segment' ? `Segmento do CRM: ${b.audience.segment_name || `#${b.audience.segment_id}`}` : b.audience.type === 'tags' ? `Etiquetas: ${b.audience.tags.map((id) => (state.tags || []).find((t) => t.id === id)?.name || '?').join(', ')}`
      : b.audience.type === 'recent' ? `Quem conversou nos últimos ${b.audience.days} dias` : 'Todos os clientes';
    return `<div class="bc-card" data-bc="${b.id}">
      <div class="bc-card-head"><b>${esc(b.name)}</b><span class="bc-st ${cls}">${label}</span>${b.repeat_yearly ? '<span class="bc-st">🔁 todo ano</span>' : ''}</div>
      <div class="muted">${b.started_at ? 'Começou' : 'Começa'} em ${fmtWhen(b.send_at)} · ${esc(aud)}${b.media_name ? ' · 🖼️ com anexo' : ''}</div>
      <div class="bc-snip">${esc(b.bodies[0]).slice(0, 160)}${b.bodies[0].length > 160 ? '…' : ''}${b.bodies.length > 1 ? ` <span class="muted">(+${b.bodies.length - 1} versões)</span>` : ''}</div>
      ${total ? `<div class="bc-bar"><i style="width:${pct}%"></i></div>
      <div class="bc-nums"><span title="Saíram do ZapDesk">📤 ${s.enviada} enviadas</span>${s.entregue ? `<span title="Chegaram no celular do cliente">📬 ${s.entregue} entregues</span>` : ''}${s.lida ? `<span>👁️ ${s.lida} lidas</span>` : ''}${s.sem_confirmacao ? `<span class="err" title="O WhatsApp ainda não confirmou o recebimento destas mensagens">❓ ${s.sem_confirmacao} sem confirmação do WhatsApp</span>` : ''}<span>⏳ ${s.pendente + s.enviando} na fila</span>${s.falhou ? `<span class="err">⚠️ ${s.falhou} falharam ou foram recusadas</span>` : ''}${s.pulada ? `<span>⏭️ ${s.pulada} puladas</span>` : ''}<span class="muted">de ${total}</span></div>` : ''}
      ${b.status === 'enviando' && bc.engine?.whatsapp !== 'conectado' ? '<div class="bc-warn">⏳ Esperando o WhatsApp conectar para continuar.</div>'
        : b.status === 'enviando' && (bc.engine?.hour < b.hour_start || bc.engine?.hour >= b.hour_end) ? `<div class="bc-warn">🌙 Fora do horário de envio. Continua às ${b.hour_start}h.</div>`
        : b.status === 'enviando' && bc.engine?.sent_today >= b.daily_limit ? '<div class="bc-warn">📊 Limite do dia atingido. Continua amanhã.</div>' : ''}
      ${b.pause_reason && b.status === 'pausado' ? `<div class="bc-warn">${esc(b.pause_reason)}</div>` : ''}
      <div class="bc-card-acts">${acts.join('')}</div></div>`;
  }).join('') : '<p class="muted bc-empty">Nenhum disparo ainda. Clique em <b>➕ Novo disparo</b> e escolha um modelo pronto (Feliz Natal, Ano Novo...).</p>';
}
$('#btnBroadcast').onclick = openBroadcasts;
$('#bcNew').onclick = () => bcEdit(null);
$('#bcBack').onclick = () => { bcView('#bcListView'); $('#bcTitle').textContent = '📣 Disparos'; };
$('#bcDlg').addEventListener('click', (e) => { if (e.target.closest('[data-bcback]')) { bc.detail = null; bcView('#bcListView'); $('#bcTitle').textContent = '📣 Disparos'; } });
$('#bcList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-bca]'); if (!btn) return;
  const id = Number(btn.closest('[data-bc]').dataset.bc); const b = bc.list.find((x) => x.id === id); const act = btn.dataset.bca;
  try {
    if (act === 'edit') return bcEdit(b);
    if (act === 'dup') return bcEdit({ ...b, id: null, name: `${b.name} (cópia)`, send_at: null, started_at: null });
    if (act === 'detail') { bc.detail = id; bc.recStatus = ''; $$('#bcRecTabs button').forEach((x) => x.classList.toggle('active', x.dataset.rst === '')); bcView('#bcDetailView'); $('#bcTitle').textContent = `📋 ${b.name}`; return renderBcDetail(); }
    if (act === 'cancel' && !(await dsConfirm({ titulo: 'Cancelar disparo', texto: `Cancelar o disparo "${b.name}"? As mensagens que faltam não serão enviadas.`, confirmar: 'Cancelar disparo', cancelar: 'Voltar', perigo: true }))) return;
    if (act === 'del') { if (!(await dsConfirm({ titulo: 'Apagar disparo', texto: `Apagar o disparo "${b.name}" e o histórico dele?`, confirmar: 'Apagar', perigo: true }))) return; await api(`/api/broadcasts/${id}`, { method: 'DELETE' }); return bcRefresh(); }
    const r = await api(`/api/broadcasts/${id}/${act}`, { method: 'POST' });
    if (act === 'retry') toast(`${r.n} mensagens voltaram para a fila`);
    bcRefresh();
  } catch (err) { dsToast(err.message, 'danger'); }
});
async function renderBcDetail() {
  const r222 = await api(`/api/broadcasts/${bc.detail}/recipients?status=${bc.recStatus}&com_total=1`); const rows = r222.list; // 222 (P-221a)
  const ST = { pendente: '⏳ na fila', enviando: '📤 enviando', enviada: '✅ enviada', falhou: '⚠️ falhou', pulada: '⏭️ pulada' };
  $('#bcRecTable').innerHTML = '<tr><th>Cliente</th><th>Telefone</th><th>Situação</th><th>Quando</th></tr>'
    + (rows.map((r) => `<tr><td>${esc(r.name || '—')}</td><td>${esc(fmtTel(r.phone))}</td><td>${r.status === 'enviada' ? (r.read_at ? '👁️ lida' : r.delivered_at ? '📬 entregue' : (r.wa_status || 0) >= 2 ? '✅ aceita pelo WhatsApp' : '❓ sem confirmação do WhatsApp') : (ST[r.status] || r.status)}${r.error ? `<br><small class="muted">${esc(r.error)}</small>` : ''}</td><td>${r.sent_at ? fmtWhen(r.sent_at) : '—'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Ninguém aqui.</td></tr>');
  avisoTeto('#bcRecTable', r222, 'destinatários', 'Aparecem os de envio mais recente. Para ver os demais, escolha a situação (na fila, enviadas, falharam, puladas).'); // 222 (P-221a)
}
$('#bcRecTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rst]'); if (!b) return;
  bc.recStatus = b.dataset.rst; $$('#bcRecTabs button').forEach((x) => x.classList.toggle('active', x === b)); renderBcDetail();
});
$('#bcOptouts').onclick = async () => {
  const rows = await api('/api/broadcasts/optouts');
  bc.detail = null; bcView('#bcDetailView'); $('#bcTitle').textContent = '🚫 Pediram para não receber';
  $('#bcRecTabs').classList.add('hidden');
  $('#bcRecTable').innerHTML = '<tr><th>Cliente</th><th>Telefone</th><th>Desde</th><th></th></tr>'
    + (rows.map((r) => `<tr><td>${esc(r.name || '—')}</td><td>${esc(fmtTel(r.phone))}</td><td>${fmtWhen(r.at)}</td><td><button class="btn small" data-unopt="${esc(r.chat_id)}">Voltar a receber</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Ninguém pediu para sair.</td></tr>');
};
$('#bcRecTable').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-unopt]'); if (!b) return;
  if (!(await dsConfirm({ titulo: 'Voltar a receber', texto: 'Este cliente pediu para não receber. Só volte a mandar se ele pedir. Continuar?', confirmar: 'Voltar a receber' }))) return;
  try { await api(`/api/broadcasts/optouts/${encodeURIComponent(b.dataset.unopt)}`, { method: 'DELETE' }); } catch (err) { return dsToast(err.message, 'danger'); }
  $('#bcOptouts').click();
});
$('#bcDlg').addEventListener('close', () => { bc.detail = null; $('#bcRecTabs').classList.remove('hidden'); });
$('[data-bcback]').addEventListener('click', () => $('#bcRecTabs').classList.remove('hidden'));

// ----- editor -----
function bcBodyBox(text = '') {
  const n = $$('#bcBodies .bc-body-item').length + 1;
  const d = document.createElement('div'); d.className = 'bc-body-item';
  d.innerHTML = `<div class="bc-body-head"><span>Versão ${n}</span>${n > 1 ? '<button type="button" class="icon" data-rmbody title="Tirar esta versão">✕</button>' : ''}</div>
    <textarea rows="4" maxlength="4000" placeholder="Ex.: 🎄 Olá, {primeiro_nome}! Desejamos um Feliz Natal...">${esc(text)}</textarea>`;
  $('#bcBodies').appendChild(d);
  $('#bcAddBody').classList.toggle('hidden', n >= 5);
}
$('#bcAddBody').onclick = () => { bcBodyBox(''); bcUpdate(); };
$('#bcBodies').addEventListener('click', (e) => {
  if (!e.target.closest('[data-rmbody]')) return;
  e.target.closest('.bc-body-item').remove();
  $$('#bcBodies .bc-body-head span').forEach((s, i) => { s.textContent = `Versão ${i + 1}`; });
  $('#bcAddBody').classList.remove('hidden'); bcUpdate();
});
let bcLastArea = null;
$('#bcBodies').addEventListener('focusin', (e) => { if (e.target.tagName === 'TEXTAREA') bcLastArea = e.target; });
$$('#bcForm [data-var]').forEach((b) => b.onclick = () => {
  const ta = bcLastArea && document.contains(bcLastArea) ? bcLastArea : $('#bcBodies textarea');
  const v = b.dataset.var; const s = ta.selectionStart ?? ta.value.length;
  ta.value = ta.value.slice(0, s) + v + ta.value.slice(ta.selectionEnd ?? s); ta.focus(); ta.selectionStart = ta.selectionEnd = s + v.length; bcUpdate();
});
function bcTagBoxes(sel, chosen, name) {
  $(sel).innerHTML = (state.tags || []).map((t) => `<label class="tag-toggle ${chosen.includes(t.id) ? 'on' : ''}" style="--c:${esc(t.color)}"><input type="checkbox" name="${name}" value="${t.id}" ${chosen.includes(t.id) ? 'checked' : ''} hidden />${esc(t.name)}</label>`).join('') || '<span class="muted">Nenhuma etiqueta criada.</span>';
}
$('#bcForm').addEventListener('change', (e) => {
  if (e.target.matches('.bc-tags input')) { e.target.closest('label').classList.toggle('on', e.target.checked); if (e.target.name === 'tag') $('#bcForm [name=aud][value=tags]').checked = true; }
  bcUpdate();
});
$('#bcForm').addEventListener('input', (e) => { if (e.target.matches('textarea, .bc-num')) bcUpdate(); });
function bcData() {
  const f = $('#bcForm'); const v = (n) => f.elements[n].value;
  return {
    name: v('name').trim(), bodies: $$('#bcBodies textarea').map((x) => x.value),
    audience: { type: f.querySelector('[name=aud]:checked').value, days: Number(v('days')), segment_id: Number(f.elements.segment_id?.value) || 0,
      tags: $$('#bcTags input:checked').map((x) => Number(x.value)), excludeTags: $$('#bcExTags input:checked').map((x) => Number(x.value)) },
    send_at: v('send_at'), repeat_yearly: f.elements.repeat_yearly.checked, optout_footer: f.elements.optout_footer.checked,
    min_delay: Number(v('min_delay')), max_delay: Number(v('max_delay')), hour_start: Number(v('hour_start')), hour_end: Number(v('hour_end')),
    batch_size: Number(v('batch_size')), batch_pause: Number(v('batch_pause')), daily_limit: Number(v('daily_limit')),
    ...(bc.media || {}),
  };
}
const bcSampleName = 'Maria Silva';
function bcRender(tpl, name) {
  const fn = (name || '').trim().split(/\s+/)[0] || '';
  return tpl.replace(/\{primeiro_nome\}/gi, fn).replace(/\{nome\}/gi, fn ? name : '')
    .replace(/,\s*(?=[!.?,])/g, '').replace(/(^|\s),\s*/g, '$1').replace(/ +([,!.?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
}
let bcCountTimer = null; let bcCountN = 0;
function bcUpdate() {
  const d = bcData();
  const first = d.bodies.find((x) => x.trim()) || '';
  let txt = bcRender(first, bcSampleName);
  if (d.optout_footer) txt += '\n\n_Para não receber mais estas mensagens, responda SAIR._';
  $('#bcPreview').innerHTML = (bc.media ? `<div class="bc-prev-media">${bc.media.media_mime?.startsWith('image/') && bc.media.preview ? `<img src="${bc.media.preview}">` : `📎 ${esc(bc.media.media_name)}`}</div>` : '')
    + (txt ? fmt(txt).replace(/\n/g, '<br>') : '<span class="muted">Escreva a mensagem acima…</span>')
    + `<div class="bc-prev-note">Exemplo com o nome "${bcSampleName}"${d.bodies.filter((x) => x.trim()).length > 1 ? ' · versão 1 de ' + d.bodies.filter((x) => x.trim()).length : ''}</div>`;
  clearTimeout(bcCountTimer);
  bcCountTimer = setTimeout(async () => {
    try { bcCountN = (await api('/api/broadcasts/count', { method: 'POST', body: { audience: d.audience } })).n; } catch { bcCountN = 0; }
    $('#bcCount').innerHTML = `Vai para <b>${bcCountN.toLocaleString('pt-BR')}</b> cliente${bcCountN === 1 ? '' : 's'}.`;
    bcEstimate();
  }, 300);
  bcEstimate();
}
function bcEstimate() {
  const d = bcData(); const n = bcCountN;
  if (!n) { $('#bcEstimate').textContent = ''; return; }
  const avg = (Math.max(10, d.min_delay) + Math.max(d.min_delay, d.max_delay)) / 2;
  const perHour = 3600 / avg; const hoursPerDay = Math.max(1, d.hour_end - d.hour_start);
  const perDay = Math.min(d.daily_limit, Math.floor(perHour * hoursPerDay * (d.batch_size ? d.batch_size * avg / (d.batch_size * avg + d.batch_pause * 60) : 1)));
  const days = Math.ceil(n / Math.max(1, perDay));
  const totalSec = n * avg + (d.batch_size ? Math.floor(n / d.batch_size) * d.batch_pause * 60 : 0);
  $('#bcEstimate').innerHTML = `⏱️ Tempo estimado: ${days > 1 ? `<b>cerca de ${days} dias</b> (até ${perDay} por dia)` : `<b>cerca de ${dur(Math.round(totalSec))}</b>`}. `
    + (days > 1 ? '<span class="muted">Dica: comece 1 ou 2 dias antes da data.</span>' : '');
}
function bcEdit(b) {
  bc.editing = b?.id || null;
  bc.media = b?.media_file ? { media_file: b.media_file, media_name: b.media_name, media_mime: b.media_mime, preview: b.media_mime?.startsWith('image/') ? `/media/${b.media_file}` : null } : null;
  const f = $('#bcForm'); f.reset();
  f.elements.name.value = b?.name || '';
  $('#bcBodies').innerHTML = '';
  (b?.bodies?.length ? b.bodies : ['']).forEach((x) => bcBodyBox(x));
  const aud = b?.audience || { type: 'all', tags: [], excludeTags: [], days: 365 };
  f.querySelector(`[name=aud][value=${aud.type}]`).checked = true;
  f.elements.days.value = aud.days || 365;
  bcTagBoxes('#bcTags', aud.tags || [], 'tag'); bcTagBoxes('#bcExTags', aud.excludeTags || [], 'extag');
  window.crmSegFill?.(aud.segment_id); // segmentos do CRM como público (public/crm360.js)
  f.elements.send_at.value = b?.send_at ? bcInput(b.send_at) : bcInput(Math.floor(Date.now() / 1000) + 3600).slice(0, 14) + '00';
  if (b) {
    for (const k of ['min_delay', 'max_delay', 'hour_start', 'hour_end', 'batch_size', 'batch_pause', 'daily_limit']) if (b[k] != null) f.elements[k].value = b[k];
    f.elements.repeat_yearly.checked = !!b.repeat_yearly; f.elements.optout_footer.checked = b.optout_footer !== 0;
  }
  bcMediaUi();
  $('#bcMsg').textContent = '';
  $('#bcSave').textContent = bc.editing ? '💾 Salvar alterações' : '📅 Agendar disparo';
  $('#bcTitle').textContent = bc.editing ? '✏️ Editar disparo' : '➕ Novo disparo';
  bcView('#bcForm');
  bcUpdate();
}
$$('#bcForm [data-tpl]').forEach((btn) => btn.onclick = () => {
  const tpl = BC_TPL[btn.dataset.tpl]; const f = $('#bcForm');
  const year = new Date().getFullYear();
  f.elements.name.value = `${tpl.name} ${year}`;
  $('#bcBodies').innerHTML = ''; tpl.bodies.forEach((x) => bcBodyBox(x));
  let when = `${year}-${tpl.date}`;
  if (new Date(`${when}:00-04:00`) < new Date()) when = `${year + 1}-${tpl.date}`;
  f.elements.send_at.value = when;
  bcUpdate();
});
function bcMediaUi() {
  $('#bcFileName').textContent = bc.media ? `📎 ${bc.media.media_name}` : '';
  $('#bcClearFile').classList.toggle('hidden', !bc.media);
}
$('#bcPickFile').onclick = () => $('#bcFile').click();
$('#bcClearFile').onclick = () => { bc.media = null; bcMediaUi(); bcUpdate(); };
$('#bcFile').onchange = async () => {
  const file = $('#bcFile').files[0]; if (!file) return;
  if (file.size > 16 * 1024 * 1024) { $('#bcFile').value = ''; return dsToast('Arquivo grande demais para disparo (máximo 16 MB).', 'warn'); }
  const fd = new FormData(); fd.append('file', file);
  $('#bcFileName').textContent = 'Enviando…';
  try {
    const r = await api('/api/broadcasts/media', { method: 'POST', body: fd });
    bc.media = { ...r, preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null };
  } catch (err) { dsToast(err.message, 'danger'); }
  $('#bcFile').value = ''; bcMediaUi(); bcUpdate();
};
$('#bcTestBtn').onclick = async () => {
  const phone = $('#bcTestPhone').value.trim();
  if (!phone) return $('#bcTestPhone').focus();
  const btn = $('#bcTestBtn'); btn.disabled = true; btn.textContent = 'Enviando…';
  try {
    const d = bcData(); if (!d.name) d.name = 'Teste';
    await api('/api/broadcasts/test', { method: 'POST', body: { ...d, phone } });
    toast('Teste enviado! Confira no WhatsApp desse número.');
    try { localStorage.setItem('zapdesk_bc_test', phone); } catch {}
  } catch (err) { dsToast(err.message, 'danger'); }
  btn.disabled = false; btn.textContent = '📲 Enviar teste para este número';
};
try { $('#bcTestPhone').value = localStorage.getItem('zapdesk_bc_test') || ''; } catch {}
$('#bcForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const d = bcData();
  $('#bcMsg').textContent = '';
  if (!bcCountN && !(await dsConfirm({ titulo: 'Disparo sem clientes', texto: 'Nenhum cliente com esse filtro agora. Agendar mesmo assim?', confirmar: 'Agendar mesmo assim' }))) return;
  const when = new Date(`${d.send_at}:00-04:00`);
  const msg = `Confirmar o disparo "${d.name}" para ${bcCountN.toLocaleString('pt-BR')} clientes, começando em ${when.toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', dateStyle: 'short', timeStyle: 'short' })}?`
    + (when < new Date() ? '\n\nA data já passou: o envio começa AGORA.' : '');
  if (!bc.editing && !(await dsConfirm({ titulo: 'Confirmar disparo', texto: msg, confirmar: 'Agendar disparo' }))) return;
  try {
    await api(bc.editing ? `/api/broadcasts/${bc.editing}` : '/api/broadcasts', { method: bc.editing ? 'PUT' : 'POST', body: d });
    toast(bc.editing ? 'Disparo atualizado' : 'Disparo agendado! 📣');
    bcView('#bcListView'); $('#bcTitle').textContent = '📣 Disparos'; bcRefresh();
  } catch (err) { $('#bcMsg').textContent = err.message; }
});
// atualiza o contador "próxima em..." enquanto a janela está aberta
setInterval(() => { if ($('#bcDlg').open && !$('#bcListView').classList.contains('hidden') && bc.list.some((b) => b.status === 'enviando')) bcRefresh(); }, 15000);

// ---------------- comercial: cotação, pedidos de reserva, aprovação, tabela de preços ----------------
const com = { cat: null, perms: new Set(), editing: null, detail: null, quoteTimer: null, cp: 'cats', list: [] };
const money = (c) => (c == null ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const toCents = (v) => { const s = String(v ?? '').trim(); if (!s) return null; const n = Number(s.replace(/[R$\s.]/g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
const centsIn = (c) => (c == null ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const cuiabaTs = (v) => (v ? Math.floor(new Date(`${v}:00-04:00`).getTime() / 1000) : null);
const tsInput = (s) => (s ? new Date(s * 1000 - 4 * 3600000).toISOString().slice(0, 16) : '');
const fmtDT2 = (s) => (s ? new Date(s * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const COM_ST = { solicitada: 'st-sched', em_analise: 'st-sched', docs_pendentes: 'st-pause', correcao: 'st-pause', aprovada: 'st-run', aguardando_pagamento: 'st-run', confirmada: 'st-done', rejeitada: 'st-cancel', cancelada: 'st-cancel', expirada: 'st-cancel' };
const comStatusChip = (s, label) => `<span class="bc-st ${COM_ST[s] || ''}">${esc(label || s)}</span>`;

async function loadCom() {
  com.cat = await api('/api/lion/catalog');
  com.perms = new Set(com.cat.my_permissions);
  $$('.com-admin').forEach((el) => el.classList.toggle('hidden', !com.perms.has('precos.gerenciar')));
  $$('.com-ct-tab').forEach((el) => el.classList.toggle('hidden', !com.perms.has('contratos.ver')));
  $$('.com-dash-tab').forEach((el) => el.classList.toggle('hidden', !com.perms.has('painel.ver')));
  $$('.com-pricing-tab').forEach((el) => el.classList.toggle('hidden', !com.perms.has('precos.ver') && !com.perms.has('precos.aprovar')));
}
function comPane(id) {
  $$('#comTabs button').forEach((b) => b.classList.toggle('active', b.dataset.cpane === id || (id === 'comDetail' && b.dataset.cpane === 'comList')));
  $$('#comDlg .com-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
  $('#comDlg').scrollTop = 0;
}
async function openCom(opts = {}) {
  try { await loadCom(); } catch (err) { return dsToast(err.message, 'danger'); }
  $('#comDlg').showModal();
  if (opts.pane === 'auto') opts.pane = com.perms.has('reservas.aprovar') ? 'comList' : null;
  if (opts.chat) { cqReset(); cqFillChat(opts.chat); comPane('comQuote'); }
  else if (opts.pane === 'comList') { comPane('comList'); loadComList(); }
  else { comPane('comQuote'); if (!com.editing) cqReset(true); }
  refreshComBadge();
}
$('#btnCom').onclick = () => openCom({ pane: 'auto' });
$('#btnQuote').onclick = () => state.current && openCom({ chat: state.current });
$('#btnNewReq').onclick = () => {
  const c = state.current; if (!c) return;
  const named = c.name && !/^\+?\d[\d\s()-]*$/.test(c.name);
  openPortalNew({ name: named ? c.name : '', phone: c.phone ? fmtPhone(c.phone) : '', email: c.email || '', doc: c.doc || '', plate: c.plate || '' });
};
$('#comTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cpane]'); if (!b) return;
  comPane(b.dataset.cpane);
  if (b.dataset.cpane === 'comList') loadComList();
  if (b.dataset.cpane === 'comQuote' && !com.editing && !$('#cqModel').options.length) cqReset(true); // quem abre direto em Pedidos
  if (b.dataset.cpane === 'comPrices') renderPrices();
  if (b.dataset.cpane === 'comContracts') renderContracts();
  if (b.dataset.cpane === 'comDash') loadDash();
  if (b.dataset.cpane === 'comPricing') window.precificacaoOpen?.(); // M18: public/precificacao.js
});
async function refreshComBadge() {
  try {
    if (!state.me?.permissions?.includes('reservas.aprovar')) return;
    const r = await api('/api/lion/reservations?status=solicitada');
    const n = r.list.length;
    $('#comBadge').textContent = n; $('#comBadge').classList.toggle('hidden', !n);
    $('#comPend').textContent = n; $('#comPend').classList.toggle('hidden', !n);
  } catch {}
}
setInterval(refreshComBadge, 60000);
setTimeout(refreshComBadge, 1500);

// ----- painel executivo (só leitura) -----
const dashDur = (s) => { if (s == null) return '—'; const n1 = (v) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }); if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`; if (s < 86400 * 2) return `${n1(s / 3600)} h`; return `${n1(s / 86400)} dias`; };
/** Variação em relação ao período anterior. good = 'up' quando subir é bom. */
function dashDelta(cur, prev, good = 'up') {
  if (cur == null || prev == null) return '';
  if (!prev) return cur ? '<em class="dash-d">novo</em>' : '';
  const pct = Math.round(((cur - prev) / Math.abs(prev)) * 100);
  if (!pct) return '<em class="dash-d">= anterior</em>';
  const better = (pct > 0) === (good === 'up');
  return `<em class="dash-d ${better ? 'up' : 'down'}">${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}%</em>`;
}
const dashKpi = (label, value, extra = '', cls = '') => `<div class="kpi ${cls}"><b>${value}</b><span>${esc(label)}</span>${extra}</div>`;
function dashBars(serie, key, fmt) {
  const max = Math.max(1, ...serie.map((x) => x[key]));
  const step = Math.ceil(serie.length / 12);
  return `<div class="dash-bars" role="img" aria-label="Gráfico">${serie.map((x, i) => `<div class="dash-bar" title="${esc(x.rotulo)}: ${esc(fmt(x[key]))}">
      <i style="height:${Math.round((x[key] / max) * 100)}%"></i><small>${i % step === 0 ? esc(x.rotulo) : ''}</small></div>`).join('')}</div>`;
}
function dashTable(head, rows) {
  if (!rows.length) return '<p class="muted">Nada no período.</p>';
  return `<div class="table-wrap"><table class="table"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
async function loadDash() {
  const period = $('#dashPeriod').value;
  $$('.dash-custom').forEach((el) => el.classList.toggle('hidden', period !== 'custom'));
  if (period === 'custom' && (!$('#dashFrom').value || !$('#dashTo').value)) { $('#dashBody').innerHTML = '<p class="muted">Escolha as duas datas.</p>'; return; }
  const qs = new URLSearchParams({ period, from: $('#dashFrom').value, to: $('#dashTo').value });
  $('#dashBody').innerHTML = '<p class="muted">Carregando…</p>';
  let d;
  try { d = await api(`/api/lion/dashboard?${qs}`); } catch (err) { $('#dashBody').innerHTML = `<p style="color:var(--danger)">${esc(err.message)}</p>`; return; }
  const a = d.atual, p = d.anterior, n = d.agora;
  // M07: restrito às suas unidades — etiqueta com as unidades que os cartões de frota, OS, Financeiro, caixa, RH etc. estão contando
  const reg183 = window.regional183?.nome(window.regional183.atual('painel')); // 183: com o filtro de regional, a etiqueta diz a regional
  const suas = d.escopo ? ` · ${reg183 ? `🗺️ regional ${reg183}` : '🔒 suas unidades'}: ${d.escopo.unidades.map((u) => u.name).join(', ') || 'nenhuma'}` : '';
  $('#dashRange').textContent = `${d.periodo.label} · comparado com o período anterior de mesmo tamanho · atualizado ${fmtDT2(d.gerado_em)}${suas}`;
  $('#dashRange').title = d.escopo ? 'Os cartões com unidade (frota, multas, OS, sinistros, combustível, entregas, Financeiro, caixa, faturamento, RH, compras e patrimônio) contam só as suas unidades (ou as da regional escolhida). Reservas, vendas, site, conversas e tarefas continuam sendo da empresa toda.' : '';
  const at = d.atendimento;
  const o = d.operacao;
  $('#dashBody').innerHTML = `
    <h4 class="dash-h">Agora</h4>
    <div class="kpis">
      ${dashKpi('Pedidos esperando decisão', n.aguardando_decisao || 0, '', n.aguardando_decisao ? 'alert' : '')}
      ${dashKpi('Aprovados esperando pagamento', n.aguardando_pagamento_n || 0)}
      ${dashKpi('Valor a receber (aprovados)', money(n.a_receber))}
      ${dashKpi('Pagamentos a conciliar', n.pagamentos_a_conciliar || 0, '', n.pagamentos_a_conciliar ? 'alert' : '')}
      ${dashKpi('Contratos sem aceite', n.contratos_sem_aceite)}
      ${dashKpi('Documentos para conferir', n.docs_para_conferir, '', n.docs_para_conferir ? 'alert' : '')}
      ${at ? dashKpi('Clientes na fila do WhatsApp', at.agora.na_fila || 0, '', at.agora.esperando_demais ? 'alert' : '') : ''}
      ${o ? dashKpi('Solicitações do site sem resposta', o.site.sem_resposta, '', o.site.sem_resposta ? 'alert' : '') : ''}
      ${o ? dashKpi('Solicitações atrasadas', o.site.atrasadas, '', o.site.atrasadas ? 'alert' : '') : ''}
      ${o ? dashKpi('Fornecedores em análise', o.fornecedores.em_analise, '', o.fornecedores.em_analise ? 'alert' : '') : ''}
      ${o?.cadastros.acessos_pendentes ? dashKpi('Pedidos de acesso ao site', o.cadastros.acessos_pendentes, '', 'alert') : ''}
      ${o?.frota ? dashKpi('Frota: carros disponíveis', `${o.frota.disponivel} de ${o.frota.total}`, `<small class="kpi-sub">${o.frota.locado} locados · ${o.frota.manutencao} em manutenção</small>`) : ''}
      ${o?.licitacoes ? dashKpi('Licitações: pendências', o.licitacoes.pendencias, `<small class="kpi-sub">${o.licitacoes.sessoes_7_dias} sessões em 7 dias · ${o.licitacoes.certidoes_vencendo} certidões vencendo</small>`, o.licitacoes.urgentes ? 'alert' : '') : ''}
      ${o?.financeiro ? dashKpi('Clientes: a receber', money(o.financeiro.a_receber_cents), `<small class="kpi-sub">${o.financeiro.receber_vencido} vencido(s): ${money(o.financeiro.receber_vencido_cents)} · recebido no mês ${money(o.financeiro.recebido_mes_cents)}</small>`, o.financeiro.receber_vencido ? 'alert' : '') : ''}
      ${o?.caixa ? dashKpi('Caixa: saldo das contas', money(o.caixa.saldo_cents), `<small class="kpi-sub">${o.caixa.contas} conta(s) · menor saldo em 30 dias ${money(o.caixa.menor_saldo_30_cents)} em ${frD(o.caixa.menor_saldo_30_data)}${o.caixa.negativo_em ? ` · ⚠️ negativo em ${frD(o.caixa.negativo_em)}` : ''}${o.caixa.extrato_pendente ? ` · ${o.caixa.extrato_pendente} linha(s) de extrato a conciliar` : ''}</small>`, o.caixa.negativo_em ? 'alert' : '') : ''}
      ${o?.financeiro?.a_pagar ? dashKpi('Fornecedores: a pagar', money(o.financeiro.a_pagar_cents), `<small class="kpi-sub">${o.financeiro.pagar_vencido} vencido(s): ${money(o.financeiro.pagar_vencido_cents)}</small>`, o.financeiro.pagar_vencido ? 'alert' : '') : ''}
      ${o?.licitacoes?.atrasado_cents ? dashKpi('Órgãos públicos: pagamento atrasado', money(o.licitacoes.atrasado_cents), '', 'alert') : ''}
      ${o?.ordens_servico ? dashKpi('Manutenção: ordens de serviço abertas', o.ordens_servico.abertas, `<small class="kpi-sub">${o.ordens_servico.aguardando_aprovacao} aguardando aprovação (${money(o.ordens_servico.aguardando_aprovacao_cents)}) · ${o.ordens_servico.em_execucao} na oficina${o.ordens_servico.atrasadas ? ` · ⚠️ ${o.ordens_servico.atrasadas} passou(aram) da previsão de retorno` : ''} · ${money(o.ordens_servico.custo_mes_cents)} concluídas no mês · Frota › Ordens de serviço</small>`, o.ordens_servico.aguardando_aprovacao || o.ordens_servico.atrasadas ? 'alert' : '') : ''}
      ${o?.combustivel_logistica ? dashKpi('Combustível, pedágio e entregas', `${money(o.combustivel_logistica.combustivel_mes_cents)} de combustível no mês`, `<small class="kpi-sub">${o.combustivel_logistica.pedagios_repassar ? `⚠️ ${o.combustivel_logistica.pedagios_repassar} pedágio(s) a repassar (${money(o.combustivel_logistica.pedagios_repassar_cents)})` : 'nenhum pedágio a repassar'} · ${o.combustivel_logistica.entregas_hoje} entrega(s) e ${o.combustivel_logistica.retiradas_hoje} retirada(s) hoje${o.combustivel_logistica.atrasadas ? ` · ⚠️ ${o.combustivel_logistica.atrasadas} atrasada(s)` : ''}${o.combustivel_logistica.anomalias ? ` · ${o.combustivel_logistica.anomalias} alerta(s) de consumo` : ''} · Frota › Combustível e pedágio / Entregas e retiradas</small>`, o.combustivel_logistica.pedagios_repassar || o.combustivel_logistica.atrasadas ? 'alert' : '') : ''}
      ${o?.seguros ? dashKpi('Sinistros e seguros', `${o.seguros.sinistros_abertos} sinistro(s) aberto(s)`, `<small class="kpi-sub">${o.seguros.aguardando_seguradora} aguardando seguradora · ${o.seguros.carros_imobilizados} carro(s) sinistrado(s) · ${o.seguros.apolices_vigentes} apólice(s) vigente(s)${o.seguros.apolices_vencendo ? ` · ⚠️ ${o.seguros.apolices_vencendo} vencendo em 30 dias` : ''}${o.seguros.apolices_vencidas ? ` · ⚠️ ${o.seguros.apolices_vencidas} vencida(s) sem renovação` : ''} · Frota › Sinistros e seguros</small>`, o.seguros.apolices_vencendo || o.seguros.apolices_vencidas ? 'alert' : '') : ''}
      ${o?.rh ? dashKpi('RH', `${o.rh.colaboradores_ativos} colaborador(es) ativo(s)`, `<small class="kpi-sub">${o.rh.documentos_vencendo} documento(s) vencendo/vencido(s) (${o.rh.cnh_aso_vencendo} CNH/ASO) · férias: ${o.rh.ferias_vencendo} vencendo, ${o.rh.ferias_vencidas} vencida(s), ${o.rh.ferias_aguardando_aprovacao} aguardando aprovação · 👥 RH</small>`, o.rh.documentos_vencidos || o.rh.ferias_vencidas ? 'alert' : '') : ''}
      ${o?.juridico ? dashKpi('Jurídico', `${o.juridico.processos_ativos} processo(s) ativo(s)`, `<small class="kpi-sub">prazos: ${o.juridico.prazos_vencidos} vencido(s), ${o.juridico.prazos_7_dias} em 7 dias · ${o.juridico.audiencias_7_dias} audiência(s) em 7 dias${o.juridico.audiencias_sem_resultado ? ` · ⚠️ ${o.juridico.audiencias_sem_resultado} sem resultado registrado` : ''} · ${o.juridico.processos_suspensos} suspenso(s) · ⚖️ Jurídico</small>`, o.juridico.prazos_vencidos || o.juridico.audiencias_sem_resultado ? 'alert' : '') : ''}
      ${o?.contabilidade ? dashKpi('Contabilidade', `${o.contabilidade.rascunhos} rascunho(s) para revisar`, `<small class="kpi-sub">último mês fechado: ${o.contabilidade.ultimo_mes_fechado ? `${esc(o.contabilidade.ultimo_mes_fechado.split('-').reverse().join('/'))}${o.contabilidade.ultimo_mes_fechado_empresa ? ` (${esc(o.contabilidade.ultimo_mes_fechado_empresa)})` : ''}` : 'nenhum'} · ${o.contabilidade.lancados_mes} lançado(s) no mês · 📒 Contabilidade</small>`, o.contabilidade.rascunhos ? 'alert' : '') : ''}
      ${o?.orcamento ? dashKpi(`Orçamento ${o.orcamento.mes}/${o.orcamento.ano}: despesas × orçado`, `${o.orcamento.despesas.variacao_pct == null ? money(o.orcamento.despesas.realizado_cents) : `${o.orcamento.despesas.variacao_pct > 0 ? '+' : ''}${String(o.orcamento.despesas.variacao_pct).replace('.', ',')}%`}`, `<small class="kpi-sub">gasto ${money(o.orcamento.despesas.realizado_cents)} de ${money(o.orcamento.despesas.orcado_cents)} orçados no mês · receitas ${money(o.orcamento.receitas.realizado_cents)} de ${money(o.orcamento.receitas.orcado_cents)} · ${o.orcamento.categorias_estouradas} categoria(s) acima do orçado · regime de caixa · v${o.orcamento.versao} (${esc(o.orcamento.entity_name)}) · 📊 Orçamento e BI</small>`, o.orcamento.categorias_estouradas || o.orcamento.despesas.variacao_cents > 0 ? 'alert' : '') : ''}
      ${o?.compliance ? dashKpi('Compliance e segurança', `${o.compliance.riscos_criticos} risco(s) crítico(s) · ${o.compliance.riscos_altos} alto(s)`, `<small class="kpi-sub">${o.compliance.revisoes_vencidas ? `⚠️ ${o.compliance.revisoes_vencidas} revisão(ões) de risco vencida(s)` : 'nenhuma revisão de risco vencida'} · ${o.compliance.incidentes_abertos} incidente(s) aberto(s) · ${o.compliance.pct_2fa}% da equipe com verificação em duas etapas (${o.compliance.equipe_2fa} de ${o.compliance.equipe_total}) · ${o.compliance.politicas_definidas} de ${o.compliance.politicas_total} prazos de retenção definidos · 🛡️ Compliance</small>`, o.compliance.riscos_criticos || o.compliance.revisoes_vencidas ? 'alert' : '') : ''}
      ${o?.integracoes ? dashKpi('Integrações com erro nas últimas 24 h', o.integracoes.com_erro_24h, `<small class="kpi-sub">${o.integracoes.com_erro_24h ? `${o.integracoes.erros_24h} erro(s): ${esc(o.integracoes.integracoes_com_erro.slice(0, 3).join(', '))}${o.integracoes.integracoes_com_erro.length > 3 ? '…' : ''} · ` : ''}${o.integracoes.ativas} ativa(s) · ${o.integracoes.pendentes} pendente(s) · ${o.integracoes.bloqueadas} bloqueada(s) aguardando pendências · 🔌 Integrações</small>`, o.integracoes.com_erro_24h ? 'alert' : '') : ''}
      ${o?.qualidade ? dashKpi('Qualidade e treinamento', `${o.qualidade.treinamentos_vencendo_30} treinamento(s) vencendo em 30 dias`, `<small class="kpi-sub">${o.qualidade.treinamentos_vencidos ? `⚠️ ${o.qualidade.treinamentos_vencidos} vencido(s) · ` : ''}${o.qualidade.nc_atrasadas ? `⚠️ ${o.qualidade.nc_atrasadas} não conformidade(s) atrasada(s)` : 'nenhuma não conformidade atrasada'} · ${o.qualidade.nc_abertas} aberta(s)${o.qualidade.trilhas_pct_concluidas != null ? ` · ${o.qualidade.trilhas_pct_concluidas}% das trilhas obrigatórias concluídas` : ''} · 🏅 Qualidade</small>`, o.qualidade.nc_atrasadas || o.qualidade.treinamentos_vencidos || o.qualidade.treinamentos_vencendo_30 ? 'alert' : '') : ''}
      ${o?.patrimonio ? dashKpi('Patrimônio', `${o.patrimonio.bens_ativos} bem(ns) · valor contábil ${money(o.patrimonio.valor_contabil_cents)}`, `<small class="kpi-sub">custo ${money(o.patrimonio.valor_aquisicao_cents)}${o.patrimonio.em_manutencao ? ` · ${o.patrimonio.em_manutencao} em manutenção` : ''}${o.patrimonio.nao_encontrados ? ` · ⚠️ ${o.patrimonio.nao_encontrados} não encontrado(s) no inventário` : ''}${o.patrimonio.sem_lancamento_mes_anterior ? ` · ${o.patrimonio.sem_lancamento_mes_anterior} sem lançamento de depreciação no mês anterior` : ''} · 🗄️ Patrimônio</small>`, o.patrimonio.nao_encontrados ? 'alert' : '') : ''}
      ${o?.marketing ? dashKpi('Marketing', `${o.marketing.leads_30d} lead(s) com origem em 30 dias`, `<small class="kpi-sub">${o.marketing.campanhas_ativas} campanha(s) no ar · ${o.marketing.cupons_validos} cupom(ns) válido(s)${o.marketing.usos_sugeridos ? ` · ${o.marketing.usos_sugeridos} desconto(s) sugerido(s) aguardando a equipe` : ''} · 📣 Marketing</small>`) : ''}
      ${o?.precificacao ? dashKpi('Precificação: sugestões de preço pendentes', o.precificacao.sugestoes_pendentes, `<small class="kpi-sub">${o.precificacao.abaixo_piso} categoria(s) com diária abaixo do piso${o.precificacao.categorias_abaixo_piso.length ? ` (${o.precificacao.categorias_abaixo_piso.map(esc).join(', ')})` : ''} · nenhum preço muda sem aceite · 🦁 Comercial › 💡 Precificação</small>`, o.precificacao.abaixo_piso ? 'alert' : '') : ''}
      ${o?.fiscal ? dashKpi('Fiscal (estimativa)', `${o.fiscal.a_conferir} apuração(ões) a conferir`, `<small class="kpi-sub">${o.fiscal.obrigacoes_vencendo} obrigação(ões) vencendo em 7 dias${o.fiscal.proxima ? ` (próxima: ${esc(o.fiscal.proxima.name)} em ${esc(o.fiscal.proxima.due.split('-').reverse().join('/'))})` : ''}${o.fiscal.obrigacoes_atrasadas ? ` · ${o.fiscal.obrigacoes_atrasadas} atrasada(s)` : ''}${o.fiscal.retencoes_vencidas ? ` · ${o.fiscal.retencoes_vencidas} retenção(ões) vencida(s)` : ''} · ${o.fiscal.tabelas_a_conferir} tabela(s) a conferir com o contador · ${esc(o.fiscal.nfse)} · 🧾 Fiscal</small>`, o.fiscal.a_conferir || o.fiscal.obrigacoes_vencendo || o.fiscal.obrigacoes_atrasadas || o.fiscal.retencoes_vencidas ? 'alert' : '') : ''}
      ${o?.compras_estoque ? dashKpi('Compras e estoque', `${o.compras_estoque.abaixo_minimo} item(ns) abaixo do mínimo`, `<small class="kpi-sub">${o.compras_estoque.aguardando_aprovacao} compra(s) aguardando aprovação (${money(o.compras_estoque.aguardando_aprovacao_cents)}) · ${o.compras_estoque.pedidos_a_receber} pedido(s) a receber · ${money(o.compras_estoque.valor_estoque_cents)} em estoque · 📦 Compras</small>`, o.compras_estoque.abaixo_minimo || o.compras_estoque.aguardando_aprovacao ? 'alert' : '') : ''}
      ${o?.frota?.multas_prazo ? dashKpi('Multas com prazo de indicação em até 7 dias', o.frota.multas_prazo, '', 'alert') : ''}
      ${o?.tarefas ? dashKpi('Tarefas da equipe', o.tarefas.abertas, `<small class="kpi-sub">${o.tarefas.atrasadas} atrasada(s) · ${o.tarefas.sem_responsavel} sem responsável · ${o.tarefas.concluidas_periodo} concluída(s) no período</small>`, o.tarefas.atrasadas ? 'alert' : '') : ''}
      ${o?.empresas ? dashKpi('Documentos da empresa vencendo', o.empresas.documentos_vencendo, `<small class="kpi-sub">${o.empresas.documentos_vencidos} vencido(s) · em até 30 dias · ${o.empresas.empresas} CNPJ(s) · ${o.empresas.unidades} unidade(s)</small>`, o.empresas.documentos_vencendo ? 'alert' : '') : ''}
      ${o?.contratos_vencendo ? dashKpi('Contratos terminando em até 15 dias', o.contratos_vencendo.a_vencer, `<small class="kpi-sub">${o.contratos_vencendo.vencidos_sem_renovacao} vencido(s) sem renovação · ${o.contratos_vencendo.sem_pedido_renovacao} sem pedido de renovação · Comercial › Contratos › A vencer</small>`, o.contratos_vencendo.vencidos_sem_renovacao ? 'alert' : '') : ''}
      ${o?.faturamento ? dashKpi('Faturas a receber', o.faturamento.a_receber, `<small class="kpi-sub">${o.faturamento.vencidas} vencida(s) · ${(o.faturamento.a_receber_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} a receber · ${(o.faturamento.recebido_mes_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} recebido no mês</small>`, o.faturamento.vencidas ? 'alert' : '') : ''}
      ${o?.frota ? dashKpi('Frota: pendências', o.frota.pendencias, `<small class="kpi-sub">${o.frota.revisoes} revisões · ${o.frota.documentos} IPVA/licenc./seguro · ${o.frota.devolucoes_atrasadas} devoluções atrasadas</small>`, o.frota.pendencias ? 'alert' : '') : ''}
    </div>
    <h4 class="dash-h">Vendas no período</h4>
    <div class="kpis">
      ${dashKpi('Receita recebida', money(a.receita), dashDelta(a.receita, p.receita))}
      ${dashKpi('Reservas pagas', a.pagos, dashDelta(a.pagos, p.pagos))}
      ${dashKpi('Ticket médio', money(a.ticket_medio), dashDelta(a.ticket_medio, p.ticket_medio))}
      ${dashKpi('Pedidos de reserva', a.pedidos, dashDelta(a.pedidos, p.pedidos))}
      ${dashKpi('Valor cotado nos pedidos', money(a.valor_cotado), dashDelta(a.valor_cotado, p.valor_cotado))}
      ${dashKpi('Conversão (pedido → pago)', a.conversao == null ? '—' : `${a.conversao.toLocaleString('pt-BR')}%`, dashDelta(a.conversao, p.conversao))}
      ${dashKpi('Aprovados', a.aprovados, dashDelta(a.aprovados, p.aprovados))}
      ${dashKpi('Tempo médio até aprovar', dashDur(a.tempo_aprovacao), dashDelta(a.tempo_aprovacao, p.tempo_aprovacao, 'down'))}
      ${dashKpi('Perdidos (rejeitados, cancelados, expirados)', a.perdidos, dashDelta(a.perdidos, p.perdidos, 'down'))}
      ${a.reembolsado ? dashKpi('Reembolsado', money(a.reembolsado), '', 'alert') : ''}
    </div>
    <div class="dash-grid">
      <section class="bc-box"><h4>Receita por ${d.periodo.por_mes ? 'mês' : 'dia'}</h4>${dashBars(d.serie, 'receita', money)}</section>
      <section class="bc-box"><h4>Pedidos por ${d.periodo.por_mes ? 'mês' : 'dia'}</h4>${dashBars(d.serie, 'pedidos', (v) => `${v} pedido(s)`)}</section>
      <section class="bc-box"><h4>Por categoria</h4>${dashTable(['Categoria', 'Pedidos', 'Pagos', 'Vendido'], d.por_categoria.map((x) => [esc(x.nome), x.pedidos, x.confirmados || 0, money(x.vendido)]))}</section>
      <section class="bc-box"><h4>Veículos mais pedidos</h4>${dashTable(['Veículo', 'Pedidos', 'Pagos'], d.top_veiculos.map((x) => [esc(x.nome), x.pedidos, x.confirmados || 0]))}</section>
      <section class="bc-box"><h4>De onde vieram os pedidos</h4>${dashTable(['Origem', 'Pedidos', 'Pagos', 'Valor cotado'], d.por_origem.map((x) => [esc(x.nome), x.pedidos, x.confirmados || 0, money(x.valor)]))}</section>
      <section class="bc-box"><h4>Situação dos pedidos do período</h4>${dashTable(['Situação', 'Pedidos'], d.por_status.map((x) => [comStatusChip(x.status, x.nome), x.n]))}</section>
      <section class="bc-box"><h4>Contratos e clientes</h4><div class="kpis">
        ${dashKpi('Contratos emitidos', d.contratos.emitidos)}${dashKpi('Aceitos pelo link', d.contratos.aceitos)}${dashKpi('Assinados em papel', d.contratos.assinados)}${dashKpi('Cancelados', d.contratos.cancelados)}
        ${dashKpi('Clientes novos', d.crm.novos_clientes)}${dashKpi('Clientes cadastrados', d.crm.clientes)}${dashKpi('Oportunidades abertas', d.crm.oportunidades_abertas)}
      </div></section>
      ${at ? `<section class="bc-box"><h4>Atendimento no WhatsApp</h4><div class="kpis">
        ${dashKpi('Atendimentos abertos', at.abertos || 0)}${dashKpi('Finalizados', at.finalizados || 0)}
        ${dashKpi('1ª resposta (média)', dashDur(at.primeira_resposta))}${dashKpi('Duração (média)', dashDur(at.duracao))}
        ${dashKpi('Nota dos clientes', at.nota == null ? '—' : `${String(at.nota).replace('.', ',')} ⭐`)}${dashKpi('Avaliações', at.avaliacoes || 0)}
      </div></section>` : ''}
      ${o ? `<section class="bc-box"><h4>Site e operação</h4><div class="kpis">
        ${dashKpi('Solicitações novas', o.site.novas)}${dashKpi('Encerradas', o.site.encerradas)}${dashKpi('Abertas agora', o.site.abertas)}
        ${dashKpi('Pré-cadastros de clientes', o.cadastros.precad_clientes)}${dashKpi('Pré-cadastros de fornecedores', o.cadastros.precad_fornecedores)}
        ${dashKpi('Acessos liberados', o.cadastros.acessos_liberados)}${dashKpi('Contas que entraram no site', o.contas_que_entraram)}
        ${dashKpi('Fornecedores novos', o.fornecedores.novos)}${dashKpi('Fornecedores aprovados (total)', o.fornecedores.aprovados)}
        ${o.manutencao != null ? dashKpi('Agendamentos de manutenção', o.manutencao) : ''}
        ${o.google ? dashKpi('Convites para avaliar no Google', o.google.convites) : ''}
      </div></section>
      <section class="bc-box"><h4>O que mais pedem pelo site</h4>${dashTable(['Tipo', 'Solicitações'], o.tipos.map((x) => [esc(x.nome), x.n]))}</section>` : ''}
    </div>
    <p class="muted small">Receita = pagamentos confirmados pelo gateway e dinheiro conciliado com nota, pela data do pagamento. Conversão = pedidos feitos no período que já estão pagos. Horário de Cuiabá.</p>`;
}
$('#dashPeriod').onchange = loadDash;
$('#dashFrom').onchange = loadDash;
$('#dashTo').onchange = loadDash;
$('#dashRefresh').onclick = loadDash;
$('#dashPrint').onclick = () => { document.body.classList.add('print-dash'); window.print(); setTimeout(() => document.body.classList.remove('print-dash'), 500); };

// ----- cotar -----
function cqFillSelects() {
  const c = com.cat;
  const byCat = c.categories.filter((x) => x.active).map((cat) => {
    const ms = c.models.filter((m) => m.active && m.category_id === cat.id);
    return ms.length ? `<optgroup label="${esc(cat.name)}">${ms.map((m) => `<option value="${m.id}">${esc(`${m.brand} ${m.model}${m.year ? ` ${m.year}` : ''}${m.version ? ` ${m.version}` : ''}`)}</option>`).join('')}</optgroup>` : '';
  }).join('');
  $('#cqModel').innerHTML = byCat ? `<option value="">Escolha…</option>${byCat}` : '<option value="">Nenhum veículo cadastrado — veja "Tabela de preços"</option>';
  $('#cqKm').innerHTML = Object.entries(c.packages).map(([k, p]) => `<option value="${k}">${esc(p.label)}${k === 'livre' ? ' (mínimo 3 diárias)' : ''}</option>`).join('');
  $('#cqKm').value = '300';
  $('#cqProt').innerHTML = `<label class="bc-radio"><input type="radio" name="protection" value="" checked /> Sem proteção</label>`
    + c.protections.filter((p) => p.active).map((p) => `<label class="bc-radio"><input type="radio" name="protection" value="${esc(p.code)}" /> <b>${esc(p.name)}</b> <span class="muted">${(p.rate_ppm / 10000).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}% do valor do veículo por dia</span></label>`).join('');
  const fees = c.fees.filter((f) => f.active);
  $('#cqFeesBox').classList.toggle('hidden', !fees.length);
  $('#cqFees').innerHTML = fees.map((f) => `<label class="bc-check"><input type="checkbox" data-fee="${esc(f.code)}" /> ${esc(f.name)} <span class="muted">${money(f.cents)}${f.per_day ? ' por dia' : ''}</span></label>`).join('');
}
function cqReset(keep) {
  const f = $('#comQuote');
  if (!keep) f.reset();
  delete f.dataset.customerId; // 169
  com.editing = null;
  cqFillSelects();
  $('#cqEditing').classList.add('hidden'); $('#cqCancelEdit').classList.add('hidden');
  $('#cqSubmit').textContent = '📋 Gerar pedido de reserva';
  if (!f.elements.start.value) {
    const t = new Date(Date.now() + 86400000); const s = Math.floor(t.getTime() / 1000);
    const base = tsInput(s).slice(0, 11) + '09:00';
    f.elements.start.value = base;
    f.elements.end.value = tsInput(cuiabaTs(base) + 3 * 86400);
  }
  $('#cqChatNote').textContent = f.elements.chat_id.value ? '🔗 Ligado à conversa do WhatsApp deste cliente.' : '';
  $('#cqMsg').textContent = '';
  cqRecalc();
}
function cqFillChat(chat) {
  const f = $('#comQuote');
  if (chat.id?.endsWith('@g.us')) return; // grupo não é cliente
  f.elements.customer_name.value = chat.name || '';
  f.elements.customer_phone.value = chat.phone || '';
  f.elements.chat_id.value = chat.id && !chat.id.endsWith('@g.us') ? chat.id : '';
  $('#cqChatNote').textContent = f.elements.chat_id.value ? '🔗 Ligado à conversa do WhatsApp deste cliente.' : '';
}
function cqInput() {
  const f = $('#comQuote');
  return {
    model_id: Number(f.elements.model_id.value) || null,
    start_at: cuiabaTs(f.elements.start.value), end_at: cuiabaTs(f.elements.end.value),
    km_package: f.elements.km_package.value,
    protection: f.querySelector('[name=protection]:checked')?.value || null,
    fees: $$('#cqFees [data-fee]:checked').map((x) => ({ code: x.dataset.fee, qty: 1 })),
    ...(Number(f.dataset.customerId) > 0 ? { customer_id: Number(f.dataset.customerId) } : {}), // 169: Tarifa Acordo do cliente (cotação aberta pela ficha do CRM)
    ...(Number(f.elements.tariff_id?.value) > 0 ? { tariff_id: Number(f.elements.tariff_id.value) } : {}), // 187: tarifa de balcão nomeada (public/locavia-187.js preenche a lista)
  };
}
function quoteHtml(q, { title = 'Cotação' } = {}) {
  const v = q.vehicle;
  return `<div class="com-q-head">${v.photo ? `<img src="${esc(v.photo)}" alt="" data-sem-erro>` : ''}<div><b>${esc(`${v.brand} ${v.model}${v.year ? ` ${v.year}` : ''}`)}</b><br><span class="muted">${esc(v.category || '')} ou similar${v.passengers ? ` · ${v.passengers} lugares` : ''}</span></div></div>
    <table class="com-q">
      <tr><td colspan="2" class="muted">${q.period?.start_at ? `${fmtDT2(q.period.start_at)} → ${fmtDT2(q.period.end_at)} · ` : ''}<b>${q.days} diária${q.days > 1 ? 's' : ''}</b></td></tr>
      <tr><td>Locação <small class="muted">(${q.rental.calendar ? 'diária base ' : ''}${money(q.rental.dailyCents)} × ${q.days})</small></td><td class="num">${money(q.rental.cents - (q.rental.calendar?.cents || 0))}</td></tr>
      ${q.rental.calendar ? (window.calendarioLinhas193 ? calendarioLinhas193(q.rental.calendar) : `<tr><td>Acréscimo de calendário <small class="muted">(${esc(window.calendarioRotulo183 ? calendarioRotulo183(q.rental.calendar) : 'fim de semana, feriado ou data comemorativa')})</small></td><td class="num">${money(q.rental.calendar.cents)}</td></tr>`) : '' /* 193 (P-183h): uma linha por faixa, com as datas */}
      <tr><td>${esc(q.km.label)} <small class="muted">${q.km.franchiseKm != null ? `franquia ${q.km.franchiseKm.toLocaleString('pt-BR')} km` : 'sem limite (tarifa do pacote 1.000 km)'}</small></td><td class="num">${money(q.km.cents)}</td></tr>
      <tr class="disc"><td>Desconto progressivo ${q.discount.pct}% <small class="muted">(sobre locação + km)</small></td><td class="num">${q.discount.cents ? `−${money(q.discount.cents)}` : money(0)}</td></tr>
      <tr class="sub"><td>Subtotal locação + km</td><td class="num">${money(q.subtotalCents)}</td></tr>
      <tr><td>${q.protection ? `Proteção ${esc(q.protection.name)} <small class="muted">(sem desconto)</small>` : 'Proteção'}</td><td class="num">${q.protection ? money(q.protection.cents) : 'não incluída'}</td></tr>
      ${q.fees.map((x) => `<tr><td>${esc(x.name)} <small class="muted">(sem desconto)</small></td><td class="num">${money(x.cents)}</td></tr>`).join('')}
      <tr class="total"><td>Total</td><td class="num">${money(q.totalCents)}</td></tr>
    </table>
    ${q.km.extraKmCents != null && q.km.franchiseKm != null ? `<p class="muted small-note">Km excedente: ${money(q.km.extraKmCents)} por km.</p>` : ''}
    <p class="muted small-note">Validade da proposta: ${q.validity_hours} horas após a aprovação.</p>
    ${q.agreement ? `<p class="small-note"><span class="ds-badge">Tarifa Acordo ${esc(q.agreement.identifier)}</span> ${q.agreement.mode === 'percentual' ? `${String(q.agreement.discount_pct).replace('.', ',')}% sobre a diária de balcão${q.agreement.balcao_daily_cents ? ` (${money(q.agreement.balcao_daily_cents)})` : ''}` : 'diária fixa combinada com o cliente'}</p>` : ''}${q.tariff ? `<p class="small-note"><span class="ds-badge">Tarifa ${esc(q.tariff.name)}</span> diária de ${money(q.tariff.daily_cents)}${q.tariff.km_livre ? ' com km livre incluído' : ''}${q.tariff.channel ? ` · canal ${esc(q.tariff.channel)}` : ''}</p>` : ''}`; // 169 · 187
}
function cqRecalc() {
  clearTimeout(com.quoteTimer);
  com.quoteTimer = setTimeout(async () => {
    const inp = cqInput();
    if (!inp.model_id || !inp.start_at || !inp.end_at) { $('#cqResult').innerHTML = '<p class="muted">Escolha o veículo e o período para ver a cotação.</p>'; return; }
    try { $('#cqResult').innerHTML = quoteHtml(await api('/api/lion/quote', { method: 'POST', body: inp })); $('#cqMsg').textContent = ''; }
    catch (err) { $('#cqResult').innerHTML = `<p class="error">⚠️ ${esc(err.message)}</p>`; }
  }, 250);
}
$('#comQuote').addEventListener('change', (e) => { if (!e.target.closest('[name=customer_name],[name=customer_phone],[name=customer_doc],[name=customer_email],[name=notes]')) cqRecalc(); });
$('#comQuote').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const body = { ...cqInput(), customer_name: f.elements.customer_name.value, customer_phone: f.elements.customer_phone.value, customer_doc: f.elements.customer_doc.value, customer_email: f.elements.customer_email.value, chat_id: f.elements.chat_id.value || null, notes: f.elements.notes.value };
  $('#cqMsg').textContent = '';
  try {
    const r = com.editing ? await api(`/api/lion/reservations/${com.editing}`, { method: 'PUT', body }) : await api('/api/lion/reservations', { method: 'POST', body });
    toast(com.editing ? 'Proposta alterada (nova versão)' : `Pedido ${r.code} criado — aguardando aprovação`);
    com.editing = null; f.reset(); delete f.dataset.customerId; cqReset(true); // 169: o cliente da Tarifa Acordo não passa para o próximo pedido
    openComDetail(r.id); refreshComBadge();
  } catch (err) { $('#cqMsg').textContent = err.message; }
});
$('#cqCancelEdit').onclick = () => { const id = com.editing; $('#comQuote').reset(); cqReset(true); openComDetail(id); };

// ----- pedidos -----
async function loadComList() {
  const st = $('#clStatus').value; const q = $('#clSearch').value.trim();
  const r = await api(`/api/lion/reservations?status=${encodeURIComponent(st)}&q=${encodeURIComponent(q)}`);
  if ($('#clStatus').options.length <= 1) $('#clStatus').innerHTML = '<option value="">Todas</option>' + Object.entries(r.statuses).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('#clStatus').value = st;
  com.list = r.list; com.statuses = r.statuses;
  const conc = com.perms?.has('pagamentos.liberar') ? await api('/api/lion/payments/conciliacao').catch(() => []) : [];
  $('#clConc').innerHTML = conc.length ? `<div class="com-card com-warn"><b>⚠️ ${conc.length} pagamento(s) para conciliar</b> <span class="muted">chegaram sem pedido ativo. Nenhum deles confirmou reserva.</span>
    <ul class="com-hist">${conc.map((c) => `<li><a href="#" data-conc-resv="${c.request_id}">${esc(c.code)}</a> · ${esc(c.customer_name)} · ${money(c.amount_cents)} · ${fmtDT2(c.paid_at)} <small class="muted">(pedido: ${esc(r.statuses[c.request_status] || c.request_status)})</small></li>`).join('')}</ul></div>` : '';
  $('#clTable').innerHTML = '<tr><th>Pedido</th><th>Cliente</th><th>Veículo</th><th class="num">Diárias</th><th class="num">Total</th><th>Situação</th><th>Atualizado</th></tr>'
    + (r.list.map((x) => `<tr data-resv="${x.id}" class="clickable"><td><b>${esc(x.code)}</b>${x.origin === 'lion' ? ' <small title="Criado pelo Lion">🦁</small>' : ''}<br><small class="muted">v${x.version}</small></td>
      <td>${esc(x.customer_name)}<br><small class="muted">${esc(fmtTel(x.customer_phone))}</small></td><td>${esc(`${x.vehicle?.brand || ''} ${x.vehicle?.model || ''}`)}<br><small class="muted">${esc(x.km || '')}${x.protection ? ` · ${esc(x.protection)}` : ''}</small></td>
      <td class="num">${x.days}</td><td class="num">${money(x.total_cents)}</td><td>${comStatusChip(x.status, r.statuses[x.status])}</td><td><small>${fmtDT2(x.updated_at)}</small></td></tr>`).join('')
    || '<tr><td colspan="7" id="clEmpty"></td></tr>');
  avisoTeto('#clTable', r, 'pedidos', 'Os pedidos em análise vêm primeiro, depois os de atualização mais recente. Para achar os demais, escolha a situação ou procure pelo nome, código ou telefone — a procura olha todos.'); // 215
  if (!r.list.length) dsEmpty($('#clEmpty'), { icone: '📋', titulo: st || q ? 'Nenhum pedido com estes filtros' : 'Nenhum pedido ainda', texto: st || q ? 'Mude a situação ou a busca.' : 'Os pedidos de reserva criados em “Cotar” (ou pelo Lion) aparecem aqui para aprovação.' });
}
$('#clStatus').onchange = () => loadComList();
let clTimer; $('#clSearch').oninput = () => { clearTimeout(clTimer); clTimer = setTimeout(loadComList, 300); };
$('#clTable').addEventListener('click', (e) => { const tr = e.target.closest('[data-resv]'); if (tr) openComDetail(Number(tr.dataset.resv)); });
$('#clConc').addEventListener('click', (e) => { const a = e.target.closest('[data-conc-resv]'); if (a) { e.preventDefault(); openComDetail(Number(a.dataset.concResv)); } });

const DEC_BTNS = [['aprovar', '✅ Aprovar', 'primary'], ['pedir_documentos', '📄 Pedir documentos', ''], ['pedir_correcao', '✏️ Pedir correção', ''], ['devolver_revisao', '↩️ Devolver para revisão', ''], ['rejeitar', '✖️ Rejeitar', 'danger']];
const ACTION_LABEL = { criado: 'Pedido criado', proposta_alterada: 'Proposta alterada (nova versão)', dados_cliente_alterados: 'Dados do cliente alterados', decisao_aprovar: '✅ Aprovou', decisao_rejeitar: '✖️ Rejeitou', decisao_pedir_documentos: '📄 Pediu documentos', decisao_pedir_correcao: '✏️ Pediu correção', decisao_devolver_revisao: '↩️ Devolveu para revisão', cancelado: 'Cancelou', checkout_liberado: '💳 Liberou o pagamento', pagamento_confirmado: '💰 Pagamento confirmado pelo gateway', reembolsado: '↩️ Estorno recebido do gateway', expirada: '⌛ Aprovação venceu', pagamento_a_conciliar: '⚠️ Pagamento chegou sem pedido ativo', pagamento_conciliado: '💰 Pagamento conciliado (com nota)', local_alterado: '📍 Local de entrega/retirada' };
/** 200 (P-195c): registro do histórico sem nome cadastrado sai em palavras ("troca_de_carro" → "Troca de carro"), nunca como código interno. */
function acaoRotulo(a) { const s = ACTION_LABEL[a] || String(a || '').replace(/_/g, ' ').trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : '—'; }
async function openComDetail(id) {
  com.detail = id;
  const d = await api(`/api/lion/reservations/${id}`);
  comPane('comDetail');
  const open = ['solicitada', 'em_analise', 'docs_pendentes', 'correcao'].includes(d.status);
  const canDecide = open && com.perms.has('reservas.aprovar');
  const canEdit = !['confirmada', 'rejeitada', 'cancelada'].includes(d.status);
  const canPay = d.status === 'aprovada' && com.perms.has('pagamentos.liberar');
  const pend = d.payments.find((p) => p.status === 'pendente');
  const conc = (d.payments || []).filter((p) => p.status === 'pago_a_conciliar');
  const podeConciliar = com.perms.has('pagamentos.liberar');
  const concHtml = conc.map((p) => `<div class="com-card com-warn">
      <b>⚠️ ${money(p.amount_cents)} chegou sem pedido ativo</b> <span class="muted">em ${fmtDT2(p.paid_at)}</span>
      <p class="small-note">Esse pagamento não confirmou a reserva. Se a cobrança for devolvida pelo gateway, o estorno fecha esta pendência sozinho. Se foi devolvido por fora, ou o dinheiro ficou com a empresa, registre o que foi feito.</p>
      ${podeConciliar
        ? `<textarea id="concNota${p.id}" rows="2" placeholder="Ex.: devolvido por PIX em 07/12, comprovante no financeiro"></textarea>
           <div class="com-dec"><button type="button" class="btn small primary" data-conc="${p.id}">Marcar como conciliado</button></div>`
        : '<p class="muted small-note">Só quem libera pagamentos pode conciliar.</p>'}
    </div>`).join('');
  const dispHtml = d.disponibilidade
    ? `<div class="com-card${d.disponibilidade.ok ? '' : ' com-warn'}"><b>🚗 Vagas da categoria no período</b><br>${d.disponibilidade.free} livre(s) de ${d.disponibilidade.capacity} carro(s) · ${d.disponibilidade.occupied} já reservado(s)${d.disponibilidade.ok ? '' : `<br><small class="error">${d.disponibilidade.capacity === 0 ? 'Esta categoria não tem carro ativo cadastrado.' : 'Sem carro livre: a aprovação será recusada até liberar uma vaga ou mudar as datas.'}</small>`}</div>`
    : '';
  $('#comDetail').innerHTML = `
    <div class="com-d-head"><button type="button" class="btn small" id="cdBack">← Pedidos</button><h3>${esc(d.code)} ${comStatusChip(d.status, d.status_label)}</h3><span class="muted">versão ${d.version}${d.origin === 'lion' ? ' · criado pelo 🦁 Lion' : ''}</span></div>
    ${concHtml}
    ${(d.avisos_cliente || []).length ? `<div class="com-card com-warn"><b>⚠️ Atenção — cliente com aviso interno</b><ul>${d.avisos_cliente.map((a) => `<li>${esc(a.message)}</li>`).join('')}</ul><small class="muted">Só aviso: não impede aprovar nem emitir o contrato. Veja os detalhes na ficha do cliente (CRM). A decisão é de quem está atendendo.</small></div>` : ''}
    <div class="com-d-grid">
      <div>
        <div class="com-card"><b>${esc(d.customer_name)}</b><br><span class="muted">${esc(fmtTel(d.customer_phone) || 'sem telefone')}${d.customer_doc ? ` · ${esc(d.customer_doc)}` : ''}${d.customer_email ? ` · ${esc(d.customer_email)}` : ''}</span>
          ${d.chat_id ? `<br><button type="button" class="btn small" id="cdOpenChat">💬 Abrir conversa (${d.chat_messages} mensagens)</button>` : ''}
          ${d.notes ? `<p class="small-note"><b>Obs.:</b> ${esc(d.notes)}</p>` : ''}</div>
        <div class="com-card">${quoteHtml(d.quote)}</div>
        ${dispHtml}
        <div class="com-card" id="cdLocal"></div>
        <div class="com-card" id="cdVeic174"></div>
        <div class="com-card" id="cdMkt"></div>
        ${d.approved_version ? `<div class="com-card com-ok">✅ Aprovado por <b>${esc(d.approver_name || '?')}</b> em ${fmtDT2(d.approved_at)} — versão ${d.approved_version}, ${money(d.approved_total_cents)}.<br><small>Condições congeladas. Válido até ${fmtDT2(d.approval_expires_at)}.</small></div>` : ''}
      </div>
      <div>
        ${canDecide ? `<div class="com-card"><b>Decisão</b> <span class="muted">(fica registrada com seu nome)</span>
          <textarea id="cdJust" rows="3" placeholder="Justificativa (obrigatória): ex.: documentos conferidos, veículo disponível…"></textarea>
          <div class="com-dec">${DEC_BTNS.map(([k, l, c]) => `<button type="button" class="btn small ${c}" data-dec="${k}">${l}</button>`).join('')}</div></div>`
          : open ? '<div class="com-card muted">⏳ Aguardando a análise de um funcionário com permissão para aprovar.</div>' : ''}
        <div class="com-card"><b>Ações</b><div class="com-dec">
          ${canEdit ? '<button type="button" class="btn small" id="cdEdit">✏️ Alterar proposta</button>' : ''}
          ${d.chat_id && canEdit ? '<button type="button" class="btn small" id="cdSend">📲 Enviar proposta pelo WhatsApp</button>' : ''}
          ${canPay ? `<button type="button" class="btn small primary" id="cdPay" ${com.cat.payments.provider === 'desativado' ? 'disabled title="Nenhum gateway configurado"' : ''}>💳 Liberar pagamento</button>` : ''}
          ${canEdit ? '<button type="button" class="btn small danger" id="cdCancel">Cancelar pedido</button>' : ''}
        </div>
        ${canPay && com.cat.payments.provider === 'desativado' ? `<p class="muted small-note">💳 ${esc(com.cat.payments.aviso || 'Checkout desativado: nenhum gateway de pagamento configurado.')}</p>` : ''}
        ${pend ? `<p class="small-note">💳 Link de pagamento (${esc(pend.provider)}${pend.provider === 'demo' ? ' — DEMONSTRAÇÃO, não cobra' : ''}${pend.environment === 'sandbox' ? ' — SANDBOX, não vale' : ''}): <code>${esc(pend.checkout_url || '')}</code> · ${money(pend.amount_cents)}${pend.pix_payload ? `<br>Pix copia e cola: <code style="word-break:break-all">${esc(pend.pix_payload)}</code>` : ''}<br><span class="muted">O cliente também vê o botão "Pagar" na Minha conta do site (entrando com o CPF/CNPJ do pedido).</span></p>` : ''}
        ${['aprovada', 'aguardando_pagamento'].includes(d.status) && canEdit ? '<p class="muted small-note">Alterar a proposta agora cancela a aprovação e exige nova aprovação.</p>' : ''}
        </div>
        ${com.perms.has('contratos.ver') ? '<div class="com-card" id="cdContract"><b>📄 Contrato</b> <span class="muted">carregando…</span></div>' : ''}
        <div class="com-card"><b>Histórico</b><ul class="com-hist">${d.events.map((ev) => `<li><small class="muted">${fmtDT2(ev.at)} · v${ev.version}</small><br><b>${esc(ev.actor_name || ev.actor_type)}</b> — ${esc(acaoRotulo(ev.action))}${ev.justification ? `<br><i>“${esc(ev.justification)}”</i>` : ''}</li>`).join('')}</ul></div>
        <div class="com-card"><b>Versões da proposta</b><ul class="com-hist">${d.versions.map((v) => `<li>v${v.version} — ${money(v.total_cents)} <small class="muted">${fmtDT2(v.created_at)} · ${v.created_by_type === 'lion' ? 'Lion' : v.created_by_type === 'user' ? (state.users?.find((u) => String(u.id) === v.created_by_id)?.name || 'funcionário') : v.created_by_type}${v.version === d.approved_version ? ' · ✅ aprovada' : ''}</small></li>`).join('')}</ul></div>
      </div>
    </div>`;
  $('#cdBack').onclick = () => { comPane('comList'); loadComList(); };
  loadResvContract(d);
  window.resvLocalBox?.(d, () => openComDetail(d.id)); // local de entrega/retirada (public/reserva-local.js)
  window.resvVeic174?.(d, () => openComDetail(d.id)); // 174: tipo da reserva e veículo separado (public/frente174.js)
  window.resvDocs175?.(d, () => openComDetail(d.id)); // 175: anexos, PDF e e-mail da reserva (public/frente175.js)
  window.rentResvBox?.(d, () => openComDetail(d.id)); // 086 SAL RENT: prorrogação e fechamento da locação (public/rent.js)
  if (window.mktResvBox) window.mktResvBox(d); else $('#cdMkt')?.remove(); // 109: origem do lead e cupom (public/marketing.js)
  $('#cdOpenChat')?.addEventListener('click', () => { $('#comDlg').close(); openChat(d.chat_id); });
  $$('#comDetail [data-dec]').forEach((b) => b.onclick = async () => {
    const just = $('#cdJust').value.trim();
    if (just.length < 3) { $('#cdJust').focus(); return dsToast('Escreva a justificativa da decisão.', 'warn'); }
    if (b.dataset.dec === 'aprovar' && !(await dsConfirm({ titulo: `Aprovar o pedido ${d.code}`, texto: `Aprovar o pedido ${d.code} no valor de ${money(d.total_cents)}?\nAs condições ficam congeladas.${(d.avisos_cliente || []).length ? `\n\n⚠️ ${d.avisos_cliente.map((a) => a.message).join('\n⚠️ ')}\n(só aviso; fica registrado que você aprovou ciente)` : ''}`, confirmar: '✅ Aprovar' }))) return;
    try { await api(`/api/lion/reservations/${d.id}/decision`, { method: 'POST', body: { decision: b.dataset.dec, justification: just } }); toast('Decisão registrada'); openComDetail(d.id); refreshComBadge(); }
    catch (err) { dsToast(err.message, 'danger'); }
  });
  $('#cdEdit')?.addEventListener('click', () => {
    const f = $('#comQuote'); f.reset(); cqFillSelects();
    f.elements.customer_name.value = d.customer_name; f.elements.customer_phone.value = d.customer_phone || ''; f.elements.customer_doc.value = d.customer_doc || '';
    f.elements.customer_email.value = d.customer_email || ''; f.elements.chat_id.value = d.chat_id || ''; f.elements.notes.value = d.notes || '';
    f.elements.model_id.value = d.input.model_id; f.elements.start.value = tsInput(d.input.start_at); f.elements.end.value = tsInput(d.input.end_at);
    f.elements.km_package.value = d.input.km_package;
    if (f.elements.tariff_id) f.elements.tariff_id.value = d.input.tariff_id || ''; // 187
    const pr = f.querySelector(`[name=protection][value="${d.input.protection || ''}"]`); if (pr) pr.checked = true;
    (d.input.fees || []).forEach((x) => { const c = $(`#cqFees [data-fee="${x.code}"]`); if (c) c.checked = true; });
    com.editing = d.id;
    $('#cqEditing').innerHTML = `✏️ Alterando a proposta do pedido <b>${esc(d.code)}</b> (v${d.version}).${d.approved_version ? ' <b>A aprovação atual será cancelada</b> e o pedido volta para análise.' : ''}`;
    $('#cqEditing').classList.remove('hidden'); $('#cqCancelEdit').classList.remove('hidden');
    $('#cqSubmit').textContent = '💾 Salvar nova versão';
    comPane('comQuote'); cqRecalc();
  });
  $('#cdSend')?.addEventListener('click', async () => {
    if (!(await dsConfirm({ titulo: 'Enviar proposta', texto: 'Enviar o resumo desta proposta para o cliente pelo WhatsApp?', confirmar: '📲 Enviar' }))) return;
    try { await api(`/api/lion/reservations/${d.id}/send`, { method: 'POST' }); toast('Proposta enviada ao cliente'); } catch (err) { dsToast(err.message, 'danger'); }
  });
  $$('#comDetail [data-conc]').forEach((b) => b.addEventListener('click', async () => {
    const nota = ($(`#concNota${b.dataset.conc}`)?.value || '').trim();
    try { await api(`/api/lion/payments/${b.dataset.conc}/conciliar`, { method: 'POST', body: { justification: nota } }); toast('Pagamento marcado como conciliado'); openComDetail(d.id); }
    catch (err) { dsToast(err.message, 'danger'); }
  }));
  $('#cdPay')?.addEventListener('click', async () => {
    if (!(await dsConfirm({ titulo: 'Liberar pagamento', texto: `Liberar o pagamento de ${money(d.approved_total_cents)} para ${d.customer_name}?`, confirmar: '💳 Liberar pagamento' }))) return;
    try { await api(`/api/lion/reservations/${d.id}/checkout`, { method: 'POST' }); toast('Pagamento liberado'); openComDetail(d.id); } catch (err) { dsToast(err.message, 'danger'); }
  });
  $('#cdCancel')?.addEventListener('click', async () => {
    const just = await dsPrompt({ titulo: `Cancelar o pedido ${d.code}`, rotulo: 'Motivo do cancelamento', dica: 'Obrigatório. Fica no histórico do pedido com o seu nome.', confirmar: 'Cancelar pedido', cancelar: 'Voltar' }); if (!just) return;
    try { await api(`/api/lion/reservations/${d.id}/cancel`, { method: 'POST', body: { justification: just } }); openComDetail(d.id); } catch (err) { dsToast(err.message, 'danger'); }
  });
}

// ----- contratos (Missão 013) -----
const CT_ST = { emitido: 'st-sched', aceito: 'st-done', assinado: 'st-done', cancelado: 'st-cancel' };
const ctChip = (k) => `<span class="bc-st ${CT_ST[k.status] || ''}">${esc(k.status_label)}</span>${k.outdated ? ' <span class="bc-st st-pause" title="A reserva mudou depois da emissão">desatualizado</span>' : ''}`;
const CT_ACTION = { emitido: '📄 Emitiu', link_gerado: '🔗 Gerou link de aceite', aceito: '✅ Cliente aceitou pelo link', aceite_documento_errado: '⚠️ Tentativa de aceite com documento diferente', assinado_papel: '✍️ Registrou o contrato assinado em papel', cancelado: '✖️ Cancelou' };
const ctOpen = (id) => window.open(`/api/contracts/${id}/print`, '_blank', 'noopener');

/** Cartão "Contrato" no detalhe do pedido de reserva. */
async function loadResvContract(d) {
  const box = $('#cdContract'); if (!box) return;
  let list;
  try { list = (await api(`/api/contracts?reservation_id=${d.id}`)).list; } catch (err) { box.innerHTML = `<b>📄 Contrato</b><p class="muted">${esc(err.message)}</p>`; return; }
  const can = com.perms.has('contratos.emitir');
  const active = list.find((k) => k.status !== 'cancelado');
  const okStatus = ['aprovada', 'aguardando_pagamento', 'confirmada'].includes(d.status);
  box.innerHTML = `<b>📄 Contrato</b>
    ${list.map((k) => `<div class="ct-item${k.status === 'cancelado' ? ' ct-old' : ''}">
      <div><b>${esc(k.number)}</b> ${ctChip(k)} <small class="muted">${fmtDT2(k.created_at)}</small>${k.renewal_seq > 1 ? ` <small class="muted">· renovação nº ${k.renewal_seq - 1} do contrato ${esc(k.base_number)}</small>` : ''}${k.emissor_razao ? `<br><small class="muted">Emissor: ${esc(k.emissor_razao)}</small>` : ''}</div>
      ${k.pending?.length ? `<small class="muted">Emitido com pendências: ${esc(k.pending.join('; '))}</small>` : ''}
      ${k.status === 'aceito' ? `<small>Aceito em ${fmtDT2(k.accepted_at)} · ${esc(k.accepted_doc || '')}</small>` : ''}
      ${k.status === 'cancelado' ? `<small class="muted">Motivo: ${esc(k.cancel_reason || '')}</small>` : ''}
      ${k.outdated && k.status !== 'cancelado' ? '<small class="error">A reserva mudou depois da emissão: cancele este contrato e emita outro.</small>' : ''}
      ${k.intact === false ? '<small class="error">ATENÇÃO: o texto não confere com o código de verificação.</small>' : ''}
      <div class="com-dec">
        <button type="button" class="btn small" data-ct-open="${k.id}">👁️ Ver / imprimir</button>
        ${k.status !== 'cancelado' ? `<button type="button" class="btn small" data-email203="contrato:${k.id}">✉️ Enviar por e-mail</button>` : ''}
        <button type="button" class="btn small" data-tk-new data-tk-type="contrato" data-tk-ref="${esc(k.number)}" data-tk-title="Contrato ${esc(k.number)}: ">📋 Tarefa</button>
        ${can && k.status === 'emitido' && !k.outdated ? `${d.chat_id ? `<button type="button" class="btn small primary" data-ct-send="${k.id}">📲 Enviar para aceite</button>` : ''}
          <button type="button" class="btn small" data-ct-link="${k.id}">🔗 Copiar link de aceite</button>
          <label class="btn small">✍️ Assinado em papel<input type="file" accept="image/*,application/pdf" data-ct-signed="${k.id}" hidden></label>` : ''}
        ${can && k.status !== 'cancelado' ? `<button type="button" class="btn small danger" data-ct-cancel="${k.id}">Cancelar</button>` : ''}
      </div>
      ${k.link_active ? `<small class="muted">🔗 Link de aceite ativo até ${fmtDT2(k.link_expires_at)}</small>` : ''}
      ${k.status !== 'emitido' ? `<div data-ctx-adit="${k.id}"></div>` : ''}
      <div class="ctx226-faturas" data-ctx226="${k.id}"></div>
    </div>`).join('')}
    ${!active && can && okStatus ? '<div class="com-dec"><button type="button" class="btn small primary" id="ctIssue">📄 Emitir contrato</button></div>' : ''}
    ${!active && !okStatus ? '<p class="muted small-note">O contrato pode ser emitido depois que o pedido for aprovado.</p>' : ''}
    ${!active && okStatus && !can ? '<p class="muted small-note">Peça a um funcionário com permissão para emitir o contrato.</p>' : ''}`;
  $('#ctIssue')?.addEventListener('click', async () => {
    let pre;
    try { pre = await api(`/api/contracts/precheck/${d.id}`); } catch (err) { return dsToast(err.message, 'danger'); }
    if (pre.blockers.length) return dsAlert({ titulo: 'Ainda não dá para emitir', texto: `• ${pre.blockers.join('\n• ')}`, tipo: 'warn' });
    if ((pre.avisos_cliente || []).length && !(await dsConfirm({ titulo: 'Cliente com aviso interno', texto: `⚠️ ${pre.avisos_cliente.map((a) => a.message).join('\n⚠️ ')}\n\nSó aviso: não impede a emissão (fica registrado que você emitiu ciente). Continuar?`, confirmar: 'Continuar' }))) return;
    let override_reason = '';
    if (pre.pending.length) {
      override_reason = await dsPrompt({ titulo: 'Emitir com pendências', texto: `Pendências:\n• ${pre.pending.join('\n• ')}`, rotulo: 'Justificativa para emitir mesmo assim', dica: 'Fica registrada com o seu nome.', confirmar: 'Emitir mesmo assim' });
      if (!override_reason) return;
    } else if (!(await dsConfirm({ titulo: 'Emitir contrato', texto: `Emitir o contrato da reserva ${d.code}?\nO texto fica congelado depois de emitido.`, confirmar: '📄 Emitir' }))) return;
    // Renovação (não é aditivo): novo contrato com o mesmo número-base e o próximo sufixo (3218/1 → 3218/2)
    let renews_contract_id = null;
    try {
      const { list: ren } = await api(`/api/contracts/renewals/${d.id}`);
      if (ren.length) {
        const pick = await dsEscolher({ titulo: 'Contrato novo ou renovação?', texto: 'Este contrato é RENOVAÇÃO de um contrato anterior do cliente?', confirmar: 'Continuar',
          opcoes: [{ valor: 0, rotulo: 'Não, é um contrato novo' }, ...ren.map((x) => ({ valor: x.id, rotulo: `Renovar ${x.number}`, dica: `reserva ${x.reservation_code}, ${x.status_label.toLowerCase()}` }))],
          valor: ren.some((x) => x.id === d.renews_contract_id) ? d.renews_contract_id : 0 });
        if (pick === null) return;
        if (pick) renews_contract_id = pick;
      }
    } catch (err) { return dsToast(err.message, 'danger'); }
    // CNPJ emissor (contratos-extra.js): renovação herda o do contrato renovado; sem escolha = Ajustes do contrato
    let entity_id = null;
    if (!renews_contract_id) { entity_id = await window.ctxEscolherEmissor?.() ?? null; if (entity_id === false) return; }
    try { const k = await api('/api/contracts', { method: 'POST', body: { reservation_id: d.id, override_reason, renews_contract_id, entity_id } }); toast(`Contrato ${k.number} emitido`); if (k.issuer_warning) dsAlert({ titulo: 'Empresa emissora', texto: k.issuer_warning, tipo: 'warn' }); loadResvContract(d); }
    catch (err) { dsToast(err.message, 'danger'); }
  });
  box.querySelectorAll('[data-ctx-adit]').forEach((el) => window.ctxAditivos?.(el, list.find((k) => k.id === Number(el.dataset.ctxAdit)), d)); // aditivos (contratos-extra.js)
  box.querySelectorAll('[data-ctx226]').forEach((el) => window.ctxFaturas226?.(el, list.find((k) => k.id === Number(el.dataset.ctx226)))); // 226: faturas do contrato (contratos-extra.js)
  window.ctxCheckout?.(box, d); // retirada e devolução ligadas ao pedido (contratos-extra.js)
  box.querySelectorAll('[data-ct-open]').forEach((b) => b.onclick = () => ctOpen(b.dataset.ctOpen));
  box.querySelectorAll('[data-ct-send]').forEach((b) => b.onclick = async () => {
    if (!(await dsConfirm({ titulo: 'Enviar para aceite', texto: 'Enviar o link do contrato para o cliente pelo WhatsApp? Um link enviado antes deixa de valer.', confirmar: '📲 Enviar' }))) return;
    try { await api(`/api/contracts/${b.dataset.ctSend}/send`, { method: 'POST' }); toast('Link do contrato enviado'); loadResvContract(d); } catch (err) { dsToast(err.message, 'danger'); }
  });
  box.querySelectorAll('[data-ct-link]').forEach((b) => b.onclick = async () => {
    if (!(await dsConfirm({ titulo: 'Link de aceite', texto: 'Gerar um link de aceite novo? Um link enviado antes deixa de valer.', confirmar: '🔗 Gerar link' }))) return;
    try {
      const { url } = await api(`/api/contracts/${b.dataset.ctLink}/link`, { method: 'POST' });
      try { await navigator.clipboard.writeText(url); toast('Link copiado'); } catch { await dsPrompt({ titulo: 'Link de aceite', rotulo: 'Copie o link', valor: url, tipo: 'text', obrigatorio: false, confirmar: 'Fechar' }); }
      loadResvContract(d);
    } catch (err) { dsToast(err.message, 'danger'); }
  });
  box.querySelectorAll('[data-ct-signed]').forEach((inp) => inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    if (!(await dsConfirm({ titulo: 'Contrato assinado em papel', texto: `Registrar "${f.name}" como o contrato assinado em papel?`, confirmar: 'Registrar' }))) { inp.value = ''; return; }
    const fd = new FormData(); fd.append('file', f);
    try {
      const r = await fetch(`/api/contracts/${inp.dataset.ctSigned}/signed`, { method: 'POST', body: fd });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Erro');
      toast('Contrato assinado registrado'); loadResvContract(d);
    } catch (err) { dsToast(err.message, 'danger'); inp.value = ''; }
  });
  box.querySelectorAll('[data-ct-cancel]').forEach((b) => b.onclick = async () => {
    const reason = await dsPrompt({ titulo: 'Cancelar contrato', rotulo: 'Motivo do cancelamento do contrato', dica: 'Obrigatório. O contrato cancelado continua guardado.', confirmar: 'Cancelar contrato', cancelar: 'Voltar' }); if (!reason) return;
    try { await api(`/api/contracts/${b.dataset.ctCancel}/cancel`, { method: 'POST', body: { reason } }); toast('Contrato cancelado'); loadResvContract(d); } catch (err) { dsToast(err.message, 'danger'); }
  });
}

// Aba "Contratos" do Comercial
com.ct = 'list';
$('#ctTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-ct]'); if (!b) return; com.ct = b.dataset.ct; renderContracts(); });
async function renderContracts() {
  // 191 (P-185e): cada desenho tem um número; resposta que chega depois de outra aba/sub-aba ter sido aberta é descartada
  // (antes ela desenhava por cima da tela nova ou procurava um elemento que já não existia → erro de JS)
  const seq = (com.ctSeq = (com.ctSeq || 0) + 1);
  const velho = () => seq !== com.ctSeq || !$('#ctBody');
  const isAdmin = state.me?.role === 'admin';
  $$('#ctTabs .ct-admin').forEach((el) => el.classList.toggle('hidden', !isAdmin));
  if (!isAdmin && !['list', 'vencer'].includes(com.ct)) com.ct = 'list';
  $$('#ctTabs button').forEach((x) => x.classList.toggle('active', x.dataset.ct === com.ct));
  const body = $('#ctBody');
  if (com.ct === 'vencer') { window.ctxRenderVencer?.(body); return; } // contratos a vencer e renovação (contratos-extra.js)
  let meta;
  try { meta = await api('/api/contracts/meta'); } catch (err) { if (!velho()) body.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
  if (velho()) return;
  if (com.ct === 'list') {
    body.innerHTML = `<div class="rep-filters">
        <label>Situação <select id="ctStatus"><option value="">Todas</option>${Object.entries(meta.status).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
        <label>Procurar <input type="search" id="ctSearch" placeholder="Nº do contrato, cliente ou reserva" /></label></div>
      ${!meta.company.razao || !meta.company.cnpj ? `<p class="small-note error">Antes de emitir contratos, ${isAdmin ? 'preencha' : 'peça ao administrador para preencher'} os <b>Dados da empresa</b>.</p>` : ''}
      <div class="table-wrap"><table class="table com-table" id="ctTable"></table></div>`;
    const load = async () => {
      if (velho() || !$('#ctStatus')) return;
      let r;
      try { r = await api(`/api/contracts?status=${encodeURIComponent($('#ctStatus').value)}&q=${encodeURIComponent($('#ctSearch').value)}`); } catch (err) { if (!velho() && $('#ctTable')) $('#ctTable').innerHTML = `<tr><td class="error">${esc(err.message)}</td></tr>`; return; }
      if (velho() || !$('#ctTable')) return;
      $('#ctTable').innerHTML = '<tr><th>Contrato</th><th>Cliente</th><th>Reserva</th><th>Valor</th><th>Situação</th></tr>'
        + (r.list.map((k) => `<tr class="clickable" data-ct-row="${k.reservation_id}"><td><b>${esc(k.number)}</b><br><small class="muted">${fmtDT2(k.created_at)}</small></td>
          <td>${esc(k.customer_name)}</td><td>${esc(k.reservation_code)}</td><td>${money(k.total_cents)}</td><td>${ctChip(k)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum contrato.</td></tr>');
      avisoTeto('#ctTable', r, 'contratos', 'Aparecem os emitidos mais recentemente. Para achar os demais, escolha a situação ou procure pelo número, cliente ou reserva — a procura olha todos.'); // 215
    };
    let ctT; $('#ctStatus').onchange = load; $('#ctSearch').oninput = () => { clearTimeout(ctT); ctT = setTimeout(load, 300); };
    $('#ctTable').onclick = (e) => { const tr = e.target.closest('[data-ct-row]'); if (tr) openComDetail(Number(tr.dataset.ctRow)); };
    load();
  } else if (com.ct === 'company') {
    const c = meta.company;
    body.innerHTML = `<form id="ctCompany" class="com-col" style="max-width:640px">
      <p class="muted small-note">Estes dados aparecem como <b>LOCADORA</b> nos contratos. Ficam congelados em cada contrato emitido.</p>
      <label class="bc-field">Razão social <input name="razao" maxlength="300" value="${esc(c.razao)}" required></label>
      <label class="bc-field">CNPJ <input name="cnpj" maxlength="20" value="${esc(c.cnpj)}" required></label>
      <label class="bc-field">Endereço completo <input name="endereco" maxlength="300" value="${esc(c.endereco)}"></label>
      <label class="bc-field">Telefone <input name="telefone" maxlength="40" value="${esc(c.telefone)}"></label>
      <label class="bc-field">E-mail <input name="email" type="email" maxlength="120" value="${esc(c.email)}"></label>
      <label class="bc-field">Site <input name="site" maxlength="120" value="${esc(c.site)}"></label>
      <label class="bc-field">Foro (cidade/UF) <input name="foro" maxlength="80" value="${esc(c.foro)}" placeholder="Cuiabá/MT"></label>
      <div class="bc-actions"><button class="btn primary">💾 Salvar dados da empresa</button></div></form>
      <form id="ctNumbering" class="com-col" style="max-width:640px;margin-top:18px">
      <h4>Numeração dos contratos</h4>
      <p class="muted small-note">Padrão SAL: número-base com sufixo de renovação (<b>3218/1</b>, depois <b>3218/2</b>, <b>3218/3</b>…). A renovação é um contrato novo para um novo período — não é aditivo. Informe o próximo número para continuar a sequência do sistema anterior.</p>
      <label class="bc-field">Formato <select name="mode"><option value="ct">CT-AAAA-00001 (atual)</option><option value="base">Número-base/renovação (3218/1)</option></select></label>
      <label class="bc-field">Próximo número-base <input name="next_base" inputmode="numeric" maxlength="9" value="${esc(meta.numbering.next_base || meta.numbering.suggested_next || '')}" placeholder="ex.: 3219"></label>
      <div class="bc-actions"><button class="btn primary">💾 Salvar numeração</button></div></form>
      <form id="ctRules" class="com-col" style="max-width:640px;margin-top:18px">
      <h4>Regras e valores do contrato</h4>
      <p class="muted small-note">Estes valores entram no texto do contrato (caução, combustível, limpeza, multas…). Os sugeridos são comuns no mercado: ajuste para a realidade da empresa. Contratos já emitidos não mudam.</p>
      <div class="com-grid2">${Object.entries(meta.rule_defs).map(([key, r]) => `<label>${esc(r.label)}${r.kind === 'money' ? ' (R$)' : ''}
        <input name="${key}" ${r.kind === 'text' ? 'maxlength="200"' : 'inputmode="decimal"'} value="${esc(r.kind === 'money' ? (meta.rules[key] / 100).toFixed(2).replace('.', ',') : meta.rules[key])}" required></label>`).join('')}</div>
      <div class="bc-actions"><button class="btn primary">💾 Salvar regras e valores</button></div></form>`;
    $('#ctRules').onsubmit = async (e) => {
      e.preventDefault();
      const body = {};
      for (const [key, r] of Object.entries(meta.rule_defs)) {
        const v = e.target.elements[key].value.trim();
        body[key] = r.kind === 'money' ? Math.round(Number(v.replace(/\./g, '').replace(',', '.')) * 100) : v;
        if (r.kind === 'money' && !Number.isFinite(body[key])) return dsToast(`Valor inválido: ${r.label}`, 'warn');
      }
      try { await api('/api/contracts/rules', { method: 'PUT', body }); toast('Regras e valores salvos'); } catch (err) { dsToast(err.message, 'danger'); }
    };
    $('#ctNumbering').elements.mode.value = meta.numbering.mode;
    $('#ctNumbering').onsubmit = async (e) => {
      e.preventDefault();
      if (!isAdmin) return dsToast('Apenas administradores', 'warn');
      try { const n = await api('/api/contracts/numbering', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); toast(n.mode === 'base' ? `Próximo contrato: ${n.next_base}/1` : 'Numeração salva'); } catch (err) { dsToast(err.message, 'danger'); }
    };
    $('#ctCompany').onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/contracts/company', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); toast('Dados da empresa salvos'); } catch (err) { dsToast(err.message, 'danger'); }
    };
  } else {
    const t = meta.template;
    body.innerHTML = `<div class="ct-tpl">
      <div class="com-col">
        <p class="muted small-note">Versão em uso: <b>${t.version === 0 ? 'modelo padrão do sistema' : `v${t.version}`}</b>. <b>Revise o texto com o jurídico</b> antes de usar.
          Escreva em texto simples: <code># Título</code>, <code>## Seção</code>, <code>**negrito**</code>, linha em branco separa parágrafos. Contratos já emitidos não mudam.</p>
        <textarea id="ctTplBody" rows="22" spellcheck="true">${esc(t.body)}</textarea>
        <label class="bc-field">Descrição da alteração <input id="ctTplNote" maxlength="200" placeholder="ex.: cláusula de multa revisada pelo jurídico"></label>
        <p id="ctTplMsg" class="error"></p>
        <div class="bc-actions">
          <select id="ctTplVer"><option value="">Versões anteriores…</option><option value="0">Modelo padrão do sistema</option>${meta.versions.map((v) => `<option value="${v.version}">v${v.version} — ${fmtDT2(v.created_at)}${v.created_by_name ? ` · ${esc(v.created_by_name)}` : ''}${v.note ? ` · ${esc(v.note)}` : ''}</option>`).join('')}</select>
          <button type="button" class="btn" id="ctTplPrev">👁️ Pré-visualizar</button>
          <button type="button" class="btn primary" id="ctTplSave">💾 Salvar nova versão</button>
        </div>
        <details><summary>Campos disponíveis</summary><ul class="ct-fields">${Object.entries(meta.fields).map(([k, v]) => `<li><button type="button" class="btn small" data-ct-field="${k}">{{${k}}}</button> ${esc(v)}</li>`).join('')}</ul></details>
      </div>
      <div class="com-col"><div class="ct-preview" id="ctTplPreview"><p class="muted">Clique em “Pré-visualizar” para ver o contrato com dados de exemplo.</p></div></div>
    </div>`;
    const ta = $('#ctTplBody');
    $$('#ctBody [data-ct-field]').forEach((b) => b.onclick = () => {
      const ins = `{{${b.dataset.ctField}}}`; const s = ta.selectionStart;
      ta.setRangeText(ins, s, ta.selectionEnd, 'end'); ta.focus();
    });
    $('#ctTplPrev').onclick = async () => {
      try {
        const r = await api('/api/contracts/template/preview', { method: 'POST', body: { body: ta.value } });
        if (velho() || !$('#ctTplMsg')) return;
        $('#ctTplMsg').textContent = r.errors.join('. ');
        $('#ctTplPreview').innerHTML = `<div class="ct-paper">${r.html}</div>`; // HTML gerado no servidor com todo valor escapado
      } catch (err) { if ($('#ctTplMsg')) $('#ctTplMsg').textContent = err.message; }
    };
    $('#ctTplVer').onchange = async (e) => {
      if (e.target.value === '') return;
      if (!(await dsConfirm({ titulo: 'Versão anterior do modelo', texto: 'Carregar esta versão no editor? (só passa a valer se você salvar)', confirmar: 'Carregar' }))) { e.target.value = ''; return; }
      const v = await api(`/api/contracts/template/${e.target.value}`); if (velho()) return; ta.value = v.body; e.target.value = ''; $('#ctTplPrev')?.click();
    };
    $('#ctTplSave').onclick = async () => {
      if (!(await dsConfirm({ titulo: 'Salvar modelo', texto: 'Salvar como nova versão do modelo? Os próximos contratos usarão este texto.', confirmar: '💾 Salvar nova versão' }))) return;
      try { await api('/api/contracts/template', { method: 'PUT', body: { body: ta.value, note: $('#ctTplNote').value } }); toast('Modelo salvo'); renderContracts(); }
      catch (err) { if ($('#ctTplMsg')) $('#ctTplMsg').textContent = err.message; }
    };
  }
}

// ----- tabela de preços -----
$('#cpTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-cp]'); if (!b) return; com.cp = b.dataset.cp; $$('#cpTabs button').forEach((x) => x.classList.toggle('active', x === b)); renderPrices(); });
const kmOf = (catId, modelId) => Object.fromEntries(com.cat.kmPrices.filter((k) => k.category_id === catId && k.model_id === (modelId || 0)).map((k) => [k.package, k.price_cents]));
async function renderPrices() {
  if (!com.perms.has('precos.gerenciar')) return;
  await loadCom();
  const c = com.cat; const b = $('#cpBody');
  if (com.cp === 'cats') {
    b.innerHTML = `<p class="muted small-note">Valores em reais. Os pacotes de km são <b>por dia</b> e valem para todos os veículos da categoria (cada veículo pode ter preço próprio). Km livre usa o preço do pacote de 1.000 km.</p>
      <div class="table-wrap"><table class="table cp-table"><tr><th>Categoria</th><th>Diária padrão</th><th>Km excedente</th><th>1 km/dia</th><th>100 km/dia</th><th>300 km/dia</th><th>1.000 km/dia</th><th>Ativa</th><th></th></tr>
      ${c.categories.map((cat) => { const k = kmOf(cat.id); return `<tr data-cat="${cat.id}"><td>${esc(cat.name)}</td>
        <td><input class="cp-m" data-f="daily_cents" value="${centsIn(cat.daily_cents)}"></td><td><input class="cp-m" data-f="extra_km_cents" value="${centsIn(cat.extra_km_cents)}"></td>
        ${['1', '100', '300', '1000'].map((p) => `<td><input class="cp-m" data-km="${p}" value="${centsIn(k[p])}"></td>`).join('')}
        <td><input type="checkbox" data-f="active" ${cat.active ? 'checked' : ''}></td><td><button type="button" class="btn small" data-savecat>Salvar</button></td></tr>`; }).join('')}</table></div>`;
  } else if (com.cp === 'models') {
    b.innerHTML = `<div class="bc-actions" style="justify-content:flex-start"><button type="button" class="btn small primary" id="cpNewModel">➕ Novo veículo</button></div><div id="cpModelForm"></div>
      <div class="table-wrap"><table class="table"><tr><th>Veículo</th><th>Categoria</th><th class="num">Diária</th><th class="num">Valor de mercado</th><th class="num">Unid.</th><th>Situação</th><th></th></tr>
      ${c.models.map((m) => `<tr><td>${esc(`${m.brand} ${m.model}${m.year ? ` ${m.year}` : ''}${m.version ? ` ${m.version}` : ''}`)}${m.photo && !m.photo_at ? ' <small class="muted" title="Envie a foto como arquivo na edição">· foto por endereço</small>' : ''}</td><td>${esc(c.categories.find((x) => x.id === m.category_id)?.name || '')}</td>
        <td class="num">${m.daily_cents ? money(m.daily_cents) : '<small class="muted">da categoria</small>'}</td><td class="num">${money(m.market_value_cents)}</td><td class="num">${m.units}</td><td>${m.active ? 'Ativo' : 'Inativo'}</td>
        <td><button type="button" class="btn small" data-editmodel="${m.id}">Editar</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhum veículo. Clique em ➕ Novo veículo.</td></tr>'}</table></div>`;
    $('#cpNewModel').onclick = () => modelForm(null);
  } else if (com.cp === 'prot') {
    b.innerHTML = `<p class="muted small-note">Proteção = valor médio de mercado do veículo × taxa diária × diárias. <b>Não recebe desconto.</b> Faixa permitida: ${(c.settings.protection_min_ppm / 10000).toFixed(3).replace('.', ',')}% a ${(c.settings.protection_max_ppm / 10000).toFixed(3).replace('.', ',')}% ao dia.
      <br>⚖️ As coberturas, franquias e exclusões precisam de validação jurídica e regulatória antes de ir para o cliente. Esta proteção não é classificada como seguro.</p>
      ${c.protections.map((p) => `<fieldset class="bc-box" data-prot="${esc(p.code)}"><legend>${esc(p.name)}</legend>
        <div class="com-grid2"><label>Taxa (% ao dia) <input class="cp-rate" value="${(p.rate_ppm / 10000).toFixed(3).replace('.', ',')}"></label><label class="bc-check"><input type="checkbox" data-f="active" ${p.active ? 'checked' : ''}> Ativa</label></div>
        <label class="bc-field">Coberturas <textarea data-f="coverages" rows="2">${esc(p.coverages || '')}</textarea></label>
        <label class="bc-field">Franquia / participação <textarea data-f="deductible" rows="1">${esc(p.deductible || '')}</textarea></label>
        <label class="bc-field">Exclusões <textarea data-f="exclusions" rows="2">${esc(p.exclusions || '')}</textarea></label>
        <label class="bc-field">Condições contratuais <textarea data-f="conditions" rows="2">${esc(p.conditions || '')}</textarea></label>
        <div class="bc-actions"><button type="button" class="btn small" data-saveprot>Salvar ${esc(p.name)}</button></div></fieldset>`).join('')}`;
  } else if (com.cp === 'fees') {
    b.innerHTML = `<p class="muted small-note">Taxas e serviços adicionais. <b>Não recebem desconto.</b> Só os ativos aparecem na cotação.</p>
      <div class="table-wrap"><table class="table cp-table"><tr><th>Nome</th><th>Valor (R$)</th><th>Cobrar por dia</th><th>Ativo</th><th></th></tr>
      ${c.fees.map((f) => `<tr data-fee="${esc(f.code)}"><td><input data-f="name" value="${esc(f.name)}"></td><td><input class="cp-m" data-f="cents" value="${centsIn(f.cents)}"></td>
        <td><input type="checkbox" data-f="per_day" ${f.per_day ? 'checked' : ''}></td><td><input type="checkbox" data-f="active" ${f.active ? 'checked' : ''}></td><td><button type="button" class="btn small" data-savefee>Salvar</button></td></tr>`).join('')}
      <tr data-fee="" class="cp-new"><td><input data-f="name" placeholder="Novo adicional"></td><td><input class="cp-m" data-f="cents" placeholder="0,00"></td><td><input type="checkbox" data-f="per_day"></td><td><input type="checkbox" data-f="active" checked></td><td><button type="button" class="btn small primary" data-savefee>Adicionar</button></td></tr></table></div>`;
  } else {
    const ps = c.payments;
    b.innerHTML = `<fieldset class="bc-box"><legend>Propostas</legend><label class="bc-radio">Validade da proposta aprovada: <input type="number" id="cpValid" class="bc-num" min="1" max="720" value="${c.settings.proposal_validity_hours}"> horas</label>
      <p class="muted small-note">Desconto progressivo: 2% por diária a partir da 2ª, até ${c.settings.max_discount_pct}% (regra fixa do sistema).</p></fieldset>
      <fieldset class="bc-box"><legend>💳 Pagamentos</legend><p>Situação: <b>${esc(ps.label)}</b></p>
      ${state.me.role === 'admin' ? `<label class="bc-radio">Gateway: <select id="cpGateway"><option value="desativado">Desativado</option>${(ps.available || []).map((a) => `<option value="${esc(a.name)}">${esc(a.label)}</option>`).join('')}${ps.configured === 'asaas' && !(ps.available || []).some((a) => a.name === 'asaas') ? '<option value="asaas">Asaas — pagamento online aguardando a chave do Asaas</option>' : ''}</select></label>` : ''}
      <p class="muted small-note">Mercado Pago, Asaas e Pagar.me serão ligados quando a empresa contratar o serviço e informar as credenciais. O pagamento só é liberado depois da aprovação de um funcionário, e só é confirmado pelo aviso assinado do gateway (comprovante do cliente não confirma).</p></fieldset>
      ${state.me.role === 'admin' ? `<fieldset class="bc-box"><legend>🦁 Lion — cotação automática no WhatsApp</legend>
        <label class="bc-radio"><input type="checkbox" id="cpLionOn" ${c.lion.enabled ? 'checked' : ''} ${c.lion.ai ? '' : 'disabled'}> Ligar o Lion</label>
        ${c.lion.ai ? '' : '<p class="error small-note">Para ligar, configure antes a chave da IA em Ajustes › IA.</p>'}
        <div class="com-grid2">
          <label>Setor em que o Lion cota <select id="cpLionDept"><option value="0">— escolha —</option></select></label>
          <label>Quilometragem padrão da cotação <select id="cpLionKm">${Object.entries(c.packages).filter(([k]) => k !== '1').map(([k, p]) => `<option value="${k}" ${c.lion.default_km === k ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></label>
        </div>
        <p class="muted small-note">Quando o cliente escolhe esse setor no menu, o Lion pergunta as datas, mostra as opções de carro com os preços da <b>sua tabela</b> e, se o cliente confirmar, cria o <b>pedido de reserva</b> — que continua aguardando a aprovação de um funcionário. O Lion nunca confirma disponibilidade, não aprova e não libera pagamento. Se o cliente digitar ATENDENTE, ou se alguém da equipe responder ou assumir a conversa, o Lion para na hora.</p>
      </fieldset>` : ''}
      <div class="bc-actions"><button type="button" class="btn primary" id="cpSaveCfg">Salvar configurações</button></div>`;
    if ($('#cpGateway')) $('#cpGateway').value = ps.provider === 'desativado' && ps.configured === 'asaas' ? 'asaas' : ps.provider;
    if ($('#cpLionDept')) api('/api/departments').then((deps) => {
      $('#cpLionDept').insertAdjacentHTML('beforeend', deps.filter((d) => d.active).map((d) => `<option value="${d.id}">${d.position} - ${esc(d.name)}</option>`).join(''));
      const def = c.lion.department_id || deps.find((d) => /comercial/i.test(d.name))?.id || 0;
      $('#cpLionDept').value = String(def);
    }).catch(() => {});
  }
}
function modelForm(m) {
  const c = com.cat; const k = m ? kmOf(m.category_id, m.id) : {};
  $('#cpModelForm').innerHTML = `<form class="bc-box" id="cpMF"><legend>${m ? 'Editar veículo' : 'Novo veículo'}</legend>
    <div class="com-grid3">
      <label>Categoria <select name="category_id" required>${c.categories.map((x) => `<option value="${x.id}" ${m?.category_id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label>Marca <input name="brand" required value="${esc(m?.brand || '')}"></label><label>Modelo <input name="model" required value="${esc(m?.model || '')}"></label>
      <label>Ano <input name="year" type="number" min="1980" max="2100" value="${m?.year || ''}"></label><label>Versão <input name="version" value="${esc(m?.version || '')}"></label>
      <label>Passageiros <input name="passengers" type="number" min="1" max="99" value="${m?.passengers || ''}"></label>
      <label>Valor médio de mercado (R$) <input name="market_value_cents" class="cp-m" value="${centsIn(m?.market_value_cents)}"></label>
      <label>Valor de aquisição (R$) <input name="acquisition_cents" class="cp-m" value="${centsIn(m?.acquisition_cents)}"></label>
      <label>Custo operacional mensal (R$) <input name="monthly_cost_cents" class="cp-m" value="${centsIn(m?.monthly_cost_cents)}"></label>
      <label>Diária (R$) <small class="muted">vazio = da categoria</small><input name="daily_cents" class="cp-m" value="${centsIn(m?.daily_cents)}"></label>
      <label>Tarifa semanal (R$) <small class="muted">referência</small><input name="weekly_cents" class="cp-m" value="${centsIn(m?.weekly_cents)}"></label>
      <label>Tarifa mensal (R$) <small class="muted">referência</small><input name="monthly_cents" class="cp-m" value="${centsIn(m?.monthly_cents)}"></label>
      <label>Unidades na frota <input name="units" type="number" min="0" max="999" value="${m?.units ?? 1}"></label>
      ${m?.photo ? `<label>Endereço antigo da foto <small class="muted">a foto enviada tem prioridade; apague para deixar de usar</small><input name="photo" type="url" value="${esc(m.photo)}" placeholder="https://…"></label>` : ''}
      <label class="bc-check"><input type="checkbox" name="active" ${!m || m.active ? 'checked' : ''}> Ativo</label>
    </div>
    <label class="bc-field">Características <textarea name="features" rows="2">${esc(m?.features || '')}</textarea></label>
    <div class="cp-foto" data-cp-foto><!-- 148: foto do modelo por arquivo (JPG/PNG/WEBP até 5 MB, guardada cifrada no servidor) -->
      ${m?.photo_url ? `<img src="${esc(m.photo_url)}" alt="Foto atual do modelo" class="cp-foto-img" data-sem-erro>` : '<span class="cp-foto-vazia" aria-hidden="true">🚗</span>'}
      <label class="ds-field">Foto do modelo <input type="file" name="foto_arquivo" accept="image/jpeg,image/png,image/webp" data-cp-foto-file><span class="ds-hint">JPG, PNG ou WEBP até 5 MB — foto real do veículo. Enviada ao salvar.</span></label>
      ${m?.photo_at ? '<button type="button" class="btn small" data-cp-foto-del>Remover foto enviada</button>' : ''}
    </div>
    <p class="small-note"><b>Preço próprio dos pacotes de km (por dia)</b> <span class="muted">— vazio usa o da categoria</span></p>
    <div class="com-grid3">${['1', '100', '300', '1000'].map((p) => `<label>${p === '1000' ? '1.000' : p} km/dia <input class="cp-m" data-km="${p}" value="${centsIn(k[p])}"></label>`).join('')}</div>
    <p id="cpMFMsg" class="error"></p>
    <div class="bc-actions"><button type="button" class="btn" id="cpMFCancel">Fechar</button><button class="btn primary">Salvar veículo</button></div></form>`;
  $('#cpMFCancel').onclick = () => { $('#cpModelForm').innerHTML = ''; };
  const fotoDel = $('#cpMF [data-cp-foto-del]'); // 148
  if (fotoDel) fotoDel.onclick = async () => {
    if (!await dsConfirm({ titulo: 'Remover a foto do modelo', texto: m.photo ? 'A cotação volta a usar o endereço antigo da foto.' : 'A cotação fica sem foto até você enviar outra.', confirmar: 'Remover', perigo: true })) return;
    try { await api(`/api/lion/models/${m.id}/foto`, { method: 'DELETE' }); dsToast('Foto removida'); await renderPrices(); modelForm(com.cat.models.find((x) => x.id === m.id)); } catch (err) { dsToast(err.message, 'danger'); }
  };
  $('#cpMF').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target; const body = {};
    const foto = f.elements.foto_arquivo?.files?.[0] || null; // 148
    if (foto && (!['image/jpeg', 'image/png', 'image/webp'].includes(foto.type) || foto.size > 5 * 1024 * 1024)) return void ($('#cpMFMsg').textContent = 'A foto precisa ser JPG, PNG ou WEBP de até 5 MB.');
    for (const el of f.elements) if (el.name && el.type !== 'file') body[el.name] = el.type === 'checkbox' ? el.checked : el.classList.contains('cp-m') ? toCents(el.value) : el.value;
    if (Object.values(body).some((v) => Number.isNaN(v))) return void ($('#cpMFMsg').textContent = 'Confira os valores em reais (ex.: 1.234,56).');
    try {
      const id = m ? (await api(`/api/lion/models/${m.id}`, { method: 'PUT', body }), m.id) : (await api('/api/lion/models', { method: 'POST', body })).id;
      const prices = Object.fromEntries($$('#cpMF [data-km]').map((x) => [x.dataset.km, toCents(x.value)]));
      await api('/api/lion/km-prices', { method: 'PUT', body: { category_id: Number(body.category_id), model_id: id, prices } });
      if (foto) { const fd = new FormData(); fd.append('file', foto, foto.name || 'foto.jpg'); await api(`/api/lion/models/${id}/foto`, { method: 'POST', body: fd }); } // 148
      toast('Veículo salvo'); renderPrices();
    } catch (err) { $('#cpMFMsg').textContent = err.message; }
  };
}
$('#cpBody').addEventListener('click', async (e) => {
  const t = e.target;
  try {
    if (t.closest('[data-editmodel]')) return modelForm(com.cat.models.find((m) => m.id === Number(t.closest('[data-editmodel]').dataset.editmodel)));
    if (t.matches('[data-savecat]')) {
      const tr = t.closest('tr'); const id = Number(tr.dataset.cat);
      const v = (f) => toCents(tr.querySelector(`[data-f="${f}"]`).value);
      const body = { daily_cents: v('daily_cents'), extra_km_cents: v('extra_km_cents'), active: tr.querySelector('[data-f="active"]').checked };
      const prices = Object.fromEntries([...tr.querySelectorAll('[data-km]')].map((x) => [x.dataset.km, toCents(x.value)]));
      if ([...Object.values(body), ...Object.values(prices)].some((x) => Number.isNaN(x))) return dsToast('Confira os valores (ex.: 150,00).', 'warn');
      await api(`/api/lion/categories/${id}`, { method: 'PUT', body });
      await api('/api/lion/km-prices', { method: 'PUT', body: { category_id: id, model_id: 0, prices } });
      toast('Categoria salva');
    }
    if (t.matches('[data-saveprot]')) {
      const fs = t.closest('[data-prot]'); const pct = Number(fs.querySelector('.cp-rate').value.replace(',', '.'));
      const body = { rate_ppm: Math.round(pct * 10000), active: fs.querySelector('[data-f="active"]').checked };
      fs.querySelectorAll('textarea[data-f]').forEach((x) => { body[x.dataset.f] = x.value; });
      await api(`/api/lion/protections/${fs.dataset.prot}`, { method: 'PUT', body }); toast('Proteção salva');
    }
    if (t.matches('[data-savefee]')) {
      const tr = t.closest('tr'); const g = (f) => tr.querySelector(`[data-f="${f}"]`);
      const name = g('name').value.trim(); const cents = toCents(g('cents').value) ?? 0;
      if (Number.isNaN(cents)) return dsToast('Valor inválido', 'warn');
      const code = tr.dataset.fee || name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30);
      await api(`/api/lion/fees/${encodeURIComponent(code)}`, { method: 'PUT', body: { name, cents, per_day: g('per_day').checked, active: g('active').checked } });
      toast('Adicional salvo'); if (!tr.dataset.fee) renderPrices();
    }
    if (t.id === 'cpSaveCfg') {
      const body = { proposal_validity_hours: Number($('#cpValid').value) };
      if ($('#cpGateway')) body.payment_provider = $('#cpGateway').value;
      if ($('#cpLionDept')) Object.assign(body, { lion_department_id: Number($('#cpLionDept').value), lion_default_km: $('#cpLionKm').value, lion_enabled: $('#cpLionOn').checked });
      await api('/api/lion/settings', { method: 'PUT', body }); toast('Configurações salvas'); renderPrices();
    }
  } catch (err) { dsToast(err.message, 'danger'); }
});

// ===================== CRM: clientes, funil e lembretes =====================
const crm = { meta: null, cur: null };
const fmtDocJs = (d) => { d = String(d || '').replace(/\D/g, ''); return d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d; };
const fmtPhoneJs = (p) => { const d = String(p || ''); const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : d ? `+${d}` : ''; };
const crmDate = (s) => (s ? s.split('-').reverse().join('/') : '');
const CRM_ST = { lead: 'st-sched', cliente: 'st-run', inativo: 'st-cancel' };

function crmPane(id) {
  $$('#crmTabs button').forEach((b) => b.classList.toggle('active', b.dataset.rpane === id || (['crmDetail', 'crmForm'].includes(id) && b.dataset.rpane === 'crmList')));
  $$('#crmDlg .crm-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
  $('#crmDlg').scrollTop = 0;
}
async function openCrm(opts = {}) {
  try { crm.meta ||= await api('/api/crm/meta'); } catch (err) { return dsToast(err.message, 'danger'); }
  if (!$('#crmStage').options.length || $('#crmStage').options.length === 1) $('#crmStage').insertAdjacentHTML('beforeend', Object.entries(crm.meta.stages).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join(''));
  if (!$('#crmDlg').open) $('#crmDlg').showModal();
  if (opts.id) return openCrmDetail(opts.id);
  if (opts.pane === 'crmRem') { crmPane('crmRem'); return loadCrmRem(); }
  crmPane('crmList'); loadCrmList();
}
$('#btnCrm').onclick = () => openCrm();
$('#crmTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rpane]'); if (!b) return;
  crmPane(b.dataset.rpane);
  ({ crmList: loadCrmList, crmFunnel: loadCrmFunnel, crmRem: loadCrmRem })[b.dataset.rpane]?.();
});
document.addEventListener('click', (e) => { if (e.target.closest('[data-more="crm"]')) { $('#moreDlg').close(); openCrm(); } });
$('#btnChatCrm').onclick = async () => {
  const id = state.current?.id || state.current;
  if (!id) return;
  if (String(id).endsWith('@g.us')) return dsToast('Grupos não têm cadastro de cliente.', 'warn');
  try { const c = await api('/api/crm/from-chat', { method: 'POST', body: { chat_id: id } }); $('#profileDlg').close(); openCrm({ id: c.id }); }
  catch (err) { dsToast(err.message, 'danger'); }
};

let crmSearchT;
$('#crmSearch').addEventListener('input', () => { clearTimeout(crmSearchT); crmSearchT = setTimeout(loadCrmList, 300); });
$('#crmStage').onchange = () => loadCrmList();
$('#crmType').onchange = () => loadCrmList();
$('#crmNew').onclick = () => crmEdit(null);
$('#crmImport').onclick = async () => {
  if (!await dsConfirm({ titulo: 'Importar das conversas', texto: 'Criar um cadastro de cliente para cada conversa do WhatsApp que ainda não tem? Grupos ficam de fora. Ninguém é duplicado.', confirmar: 'Importar' })) return;
  try { const r = await api('/api/crm/import-chats', { method: 'POST' }); toast(`${r.created} cliente(s) importado(s)`); loadCrmList(); } catch (err) { dsToast(err.message, 'danger'); }
};

// 214 (P-209e): a lista vem de 200 em 200 ("Carregar mais") e a exportação leva TODOS os clientes do filtro
const crmLista = { itens: [], total: 0, filtro: '' };
function crmExportar(formato) {
  const qs = new URLSearchParams({ q: $('#crmSearch').value, stage: $('#crmStage').value, type: $('#crmType').value, formato });
  const a = document.createElement('a'); a.href = `/api/crm/clientes-exportar?${qs}`; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
}
async function loadCrmList(mais = false) {
  const filtro = new URLSearchParams({ q: $('#crmSearch').value, stage: $('#crmStage').value, type: $('#crmType').value });
  const continua = mais === true && crmLista.filtro === String(filtro);
  const qs = new URLSearchParams(filtro); if (continua) qs.set('offset', String(crmLista.itens.length));
  try {
    const r = await api(`/api/crm/customers?${qs}`);
    crmLista.itens = continua ? crmLista.itens.concat(r.list) : r.list; crmLista.total = r.total; crmLista.filtro = String(filtro);
    const list = crmLista.itens; const total = r.total;
    const podeExportar = (state.me?.role === 'admin') || (state.me?.permissions || []).includes('relatorios.ver');
    $('#crmTable').innerHTML = `<thead><tr><th>Cliente</th><th>CPF/CNPJ</th><th>WhatsApp</th><th>Cidade</th><th>Situação</th><th>Negócios</th></tr></thead><tbody>${
      list.map((c) => `<tr class="clickable" data-cid="${c.id}"><td><b>${esc(c.name)}</b>${c.type === 'pj' ? ' <small class="muted">PJ</small>' : ''}${c.trade_name ? `<br><small class="muted">${esc(c.trade_name)}</small>` : ''}</td>
        <td>${esc(fmtDocJs(c.doc))}</td><td>${esc(fmtPhoneJs(c.phone))}</td><td>${esc([c.city, c.state].filter(Boolean).join('/'))}</td>
        <td><span class="bc-st ${CRM_ST[c.stage] || ''}">${esc(crm.meta.stages[c.stage] || c.stage)}</span></td>
        <td>${c.open_opps ? `${c.open_opps} aberto(s)` : ''}${c.reservations ? ` · ${c.reservations} reserva(s)` : ''}</td></tr>`).join('')
      || '<tr><td colspan="6" id="crmEmpty"></td></tr>'}</tbody>${
      list.length ? `<tfoot><tr><td colspan="6" class="ds-hint" id="crmRodape">${total > list.length
        ? `Mostrando os ${list.length.toLocaleString('pt-BR')} mais recentes de ${Number(total).toLocaleString('pt-BR')} clientes. <button type="button" class="btn small" data-crm-mais>⬇️ Carregar mais ${Math.min(200, total - list.length)}</button> Para achar um cliente, procure por nome, CPF/CNPJ, telefone ou e-mail.`
        : `${Number(total).toLocaleString('pt-BR')} cliente(s) neste filtro.`}
        ${podeExportar ? `<br>Exportar os ${Number(total).toLocaleString('pt-BR')} clientes deste filtro (todos, não só os da tela): <button type="button" class="btn small" data-crm-exp="xlsx">📊 Excel</button> <button type="button" class="btn small" data-crm-exp="csv">📄 CSV</button>` : '<br><small class="muted">Exportar a lista exige a permissão "Relatórios".</small>'}</td></tr></tfoot>` : ''}`; // 209, 214
    window.cxKpisClientes?.(list, crm.meta.stages); // 143: faixa de indicadores (public/comercial-ux.js)
    if (!list.length) dsEmpty($('#crmEmpty'), { icone: '📇', titulo: 'Nenhum cliente encontrado', texto: 'Mude a busca ou os filtros, use “Novo cliente” ou, na conversa, 🪪 Ficha → “Abrir cadastro no CRM”.', acao: { rotulo: '➕ Novo cliente', onClick: () => crmEdit(null) } });
  } catch (err) { $('#crmTable').innerHTML = '<tbody><tr><td id="crmErr"></td></tr></tbody>'; dsError($('#crmErr'), err, loadCrmList); }
}
$('#crmTable').addEventListener('click', (e) => {
  if (e.target.closest('[data-crm-mais]')) return loadCrmList(true); // 214
  const exp = e.target.closest('[data-crm-exp]'); if (exp) return crmExportar(exp.dataset.crmExp);
  const tr = e.target.closest('[data-cid]'); if (tr) openCrmDetail(tr.dataset.cid);
});

function crmEdit(c) {
  const v = (k) => esc(c?.[k] ?? '');
  const isPj = c?.type === 'pj';
  const f = $('#crmForm');
  f.innerHTML = `
    <div class="com-d-head"><button type="button" class="btn small" id="crmFormBack">← Voltar</button><h3>${c ? 'Editar cadastro' : 'Novo cliente'}</h3></div>
    <div class="com-d-grid">
      <div>
        <fieldset class="bc-box"><legend>Identificação</legend>
          <div class="row wrap"><label class="bc-radio"><input type="radio" name="type" value="pf" ${isPj ? '' : 'checked'}> Pessoa física</label><label class="bc-radio"><input type="radio" name="type" value="pj" ${isPj ? 'checked' : ''}> Empresa (PJ)</label></div>
          <div class="com-grid2">
            <label><span class="pf-only">Nome completo</span><span class="pj-only">Razão social</span> <input name="name" required maxlength="160" value="${v('name')}"></label>
            <label><span class="pf-only">CPF</span><span class="pj-only">CNPJ</span> <input name="doc" inputmode="numeric" maxlength="18" value="${esc(fmtDocJs(c?.doc))}"></label>
            <label class="pj-only">Nome fantasia <input name="trade_name" maxlength="160" value="${v('trade_name')}"></label>
            <label class="pf-only">Nascimento <input name="birth_date" type="date" value="${v('birth_date')}"></label>
            <label>WhatsApp <input name="phone" inputmode="tel" placeholder="65 99999-0000" value="${esc(c?.phone ? fmtPhoneJs(c.phone) : '')}"></label>
            <label>E-mail <input name="email" type="email" maxlength="120" value="${v('email')}"></label>
            <label>Situação <select name="stage">${Object.entries(crm.meta.stages).map(([k, l]) => `<option value="${k}" ${(c?.stage || 'lead') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
          </div>
        </fieldset>
        <fieldset class="bc-box pf-only"><legend>CNH</legend><div class="com-grid3">
          <label>Número <input name="cnh_number" inputmode="numeric" maxlength="15" value="${v('cnh_number')}"></label>
          <label>Categoria <input name="cnh_category" maxlength="5" value="${v('cnh_category')}"></label>
          <label>Validade <input name="cnh_expires" type="date" value="${v('cnh_expires')}"></label></div></fieldset>
        <fieldset class="bc-box pj-only"><legend>Representante legal</legend><div class="com-grid2">
          <label>Nome <input name="legal_rep_name" maxlength="160" value="${v('legal_rep_name')}"></label>
          <label>CPF <input name="legal_rep_doc" inputmode="numeric" maxlength="14" value="${esc(fmtDocJs(c?.legal_rep_doc))}"></label></div></fieldset>
      </div>
      <div>
        <fieldset class="bc-box"><legend>Endereço</legend><div class="com-grid3">
          <label>CEP <input name="cep" inputmode="numeric" maxlength="9" value="${v('cep')}"></label>
          <label style="grid-column: span 2">Rua <input name="street" maxlength="160" value="${v('street')}"></label>
          <label>Número <input name="number" maxlength="20" value="${v('number')}"></label>
          <label>Complemento <input name="complement" maxlength="80" value="${v('complement')}"></label>
          <label>Bairro <input name="district" maxlength="80" value="${v('district')}"></label>
          <label style="grid-column: span 2">Cidade <input name="city" maxlength="80" value="${v('city')}"></label>
          <label>UF <input name="state" maxlength="2" style="text-transform:uppercase" value="${v('state')}"></label></div></fieldset>
        <label class="bc-field">Observações <textarea name="notes" rows="3" maxlength="4000">${v('notes')}</textarea></label>
        <label class="bc-radio"><input type="checkbox" name="consent_marketing" ${c?.consent_marketing ? 'checked' : ''}> Cliente autorizou receber promoções e mensagens de marketing (LGPD)</label>
        <label class="ds-field hidden" id="crmConsEv"><span data-cons-rot>Como o cliente autorizou?</span>
          <textarea name="consent_evidence" rows="2" maxlength="500" placeholder="Ex.: pediu pelo WhatsApp em 10/12 para receber promoções"></textarea>
          <span class="ds-hint" data-cons-dica>Fica no histórico de consentimento (📣 Marketing › Consentimento) com o seu nome e a data.</span></label>
        <p id="crmFormMsg" class="error"></p>
        <div class="bc-actions"><button class="btn primary">💾 Salvar</button></div>
      </div>
    </div>`;
  const syncType = () => { const pj = f.elements.type.value === 'pj'; $$('.pj-only', f).forEach((e) => e.classList.toggle('hidden', !pj)); $$('.pf-only', f).forEach((e) => e.classList.toggle('hidden', pj)); };
  $$('input[name=type]', f).forEach((r) => r.onchange = syncType); syncType();
  // 143: mudar a autorização de marketing passa pelo histórico de consentimento (com evidência ao conceder)
  const consAntes = !!c?.consent_marketing;
  const syncCons = () => {
    const mudou = f.elements.consent_marketing.checked !== consAntes; const concede = f.elements.consent_marketing.checked;
    $('#crmConsEv').classList.toggle('hidden', !mudou);
    $('[data-cons-rot]', f).textContent = concede ? 'Como o cliente autorizou? (obrigatório)' : 'Como o cliente pediu para sair? (opcional)';
    $('[data-cons-rot]', f).classList.toggle('ds-req', concede);
  };
  f.elements.consent_marketing.onchange = syncCons; syncCons();
  $('#crmFormBack').onclick = () => (c ? openCrmDetail(c.id) : crmPane('crmList'));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(f));
    body.consent_marketing = f.elements.consent_marketing.checked;
    if (body.consent_marketing === !!c?.consent_marketing) delete body.consent_evidence;
    else if (body.consent_marketing && String(body.consent_evidence || '').trim().length < 8) { $('#crmFormMsg').textContent = 'Escreva como o cliente autorizou (pelo menos 8 letras): fica como evidência do consentimento.'; f.elements.consent_evidence.focus(); return; }
    const pj = body.type === 'pj';
    for (const k of pj ? ['birth_date', 'cnh_number', 'cnh_category', 'cnh_expires'] : ['trade_name', 'legal_rep_name', 'legal_rep_doc']) delete body[k];
    try {
      const saved = await api(c ? `/api/crm/customers/${c.id}` : '/api/crm/customers', { method: c ? 'PUT' : 'POST', body });
      toast('Cadastro salvo'); openCrmDetail(saved.id);
    } catch (err) { $('#crmFormMsg').textContent = err.message; }
  };
  crmPane('crmForm');
}

async function openCrmDetail(id) {
  let d;
  try { d = await api(`/api/crm/customers/${id}`); } catch (err) { return dsToast(err.message, 'danger'); }
  crm.cur = d;
  const anon = !!d.anonymized_at;
  const addr = [d.street && `${d.street}${d.number ? `, ${d.number}` : ''}`, d.complement, d.district, [d.city, d.state].filter(Boolean).join('/'), d.cep && `CEP ${d.cep}`].filter(Boolean).join(' · ');
  const today = new Date().toISOString().slice(0, 10);
  const cnhWarn = d.cnh_expires && d.cnh_expires < today ? ' <span class="bc-st st-cancel">vencida</span>' : '';
  const iniciais = String(d.name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const campo = (rot, val) => (val ? `<dt>${rot}</dt><dd>${val}</dd>` : '');
  $('#crmDetail').innerHTML = `
    <div class="com-d-head cx-ficha-head"><button type="button" class="btn small" id="cdcBack">← Clientes</button>
      <span class="cx-avatar" aria-hidden="true">${esc(iniciais)}</span>
      <div class="cx-ficha-id"><h3>${esc(d.name)} <span class="bc-st ${CRM_ST[d.stage] || ''}">${esc(crm.meta.stages[d.stage] || d.stage)}</span></h3>
      <span class="muted">${d.type === 'pj' ? 'Empresa' : 'Pessoa física'} · cliente desde ${new Date(d.created_at * 1000).toLocaleDateString('pt-BR')}${d.source ? ` · origem: ${esc(d.source)}` : ''}</span></div>
      <div class="cx-ficha-actions">
        ${anon ? '' : '<button type="button" class="btn small" id="cdcEdit">✏️ Editar</button>'}
        ${d.chats.map((ch) => `<button type="button" class="btn small" data-chat="${esc(ch.id)}">💬 Conversa${d.chats.length > 1 ? ` (${esc(ch.name || ch.id.split('@')[0])})` : ''}</button>`).join('')}
        ${anon ? '' : '<button type="button" class="btn small primary" id="cdcQuote">💰 Cotar</button>'}
        <button type="button" class="btn small" data-tk-new data-tk-type="cliente" data-tk-ref="${esc(d.doc ? fmtDocJs(d.doc) : d.name)}" data-tk-title="${esc(d.name)}: ">📋 Criar tarefa</button>
        ${state.me?.role === 'admin' ? '<button type="button" class="btn small" id="cdcLgpd" title="LGPD: tudo o que a empresa guarda sobre este cliente, para entregar a ele">📄 Relatório LGPD</button>' : ''}
        ${state.me?.role === 'admin' && !anon ? '<button type="button" class="btn small danger" id="cdcAnon" title="LGPD: apagar os dados pessoais a pedido do titular">🗑️ Anonimizar (LGPD)</button>' : ''}
      </div></div>
    <div class="ds-kpis cx-kpis"></div>
    ${d.duplicates.length && !anon ? `<div class="com-edit-banner">⚠️ Possível cadastro repetido: ${d.duplicates.map((x) => `<b>${esc(x.name)}</b> ${esc(fmtDocJs(x.doc) || fmtPhoneJs(x.phone) || x.email || '')} <button type="button" class="btn small" data-merge="${x.id}">Unir a este</button>`).join(' · ')}</div>` : ''}
    <div class="com-d-grid">
      <div>
        <div class="com-card cx-dados" data-cx-aba="dados"><b>Cadastro</b>
          <dl>
          ${campo('Nome fantasia', d.trade_name ? esc(d.trade_name) : '')}
          <dt>${d.type === 'pj' ? 'CNPJ' : 'CPF'}</dt><dd>${esc(fmtDocJs(d.doc)) || '<span class="muted">não informado</span>'}</dd>
          ${campo('Nascimento', d.birth_date ? crmDate(d.birth_date) : '')}
          <dt>WhatsApp</dt><dd>${esc(fmtPhoneJs(d.phone)) || '—'}</dd>
          <dt>E-mail</dt><dd>${esc(d.email || '—')}</dd>
          ${campo('CNH', d.cnh_number || d.cnh_expires ? `${esc([d.cnh_number, d.cnh_category].filter(Boolean).join(' '))} ${d.cnh_expires ? `${d.cnh_number ? '· ' : ''}validade ${crmDate(d.cnh_expires)}` : ''}${cnhWarn}` : '')}
          ${campo('Representante', d.legal_rep_name ? `${esc(d.legal_rep_name)} ${esc(fmtDocJs(d.legal_rep_doc))}` : '')}
          ${campo('Endereço', addr ? esc(addr) : '')}
          ${campo('Observações', d.notes ? esc(d.notes) : '')}
          <dt>Marketing</dt><dd>${d.consent_marketing ? `<span class="bc-st st-run">autorizado</span> em ${new Date(d.consent_at * 1000).toLocaleDateString('pt-BR')}` : '<span class="bc-st">sem autorização</span>'}</dd>
          </dl>
        </div>
        <div class="com-card"><b>Contatos</b> <small class="muted">(cada contato só pode pertencer a um cliente)</small>
          <ul class="com-hist">${d.identities.map((i) => `<li>${{ whatsapp: '📱', email: '✉️' }[i.channel] || '🔗'} ${esc(i.channel === 'whatsapp' ? fmtPhoneJs(i.value) : i.value)}</li>`).join('') || '<li class="muted">Nenhum</li>'}</ul></div>
        <div class="com-card" id="cdcDocs"><b>🪪 Documentos</b> <span class="muted">carregando…</span></div>
        ${anon ? '' : '<div class="com-card" id="cdcPortais"><b>🌐 Portais do site</b> <span class="muted">carregando…</span></div>'}
        ${d.type === 'pj' ? `<div class="com-card"><b>Condutores autorizados</b>
          <ul class="com-hist">${d.drivers.map((dr) => `<li>${dr.active ? '' : '<s>'}<b>${esc(dr.name)}</b> ${esc(fmtDocJs(dr.cpf))} ${dr.cnh_number ? `· CNH ${esc(dr.cnh_number)} ${esc(dr.cnh_category || '')}` : ''} ${dr.cnh_expires ? `· val. ${crmDate(dr.cnh_expires)}${dr.cnh_expires < today ? ' ⚠️' : ''}` : ''}${dr.active ? '' : '</s>'}
            ${anon ? '' : `<button type="button" class="btn small" data-drv-toggle="${dr.id}">${dr.active ? 'Desativar' : 'Reativar'}</button>`}</li>`).join('') || '<li class="muted">Nenhum condutor cadastrado</li>'}</ul>
          ${anon ? '' : `<form id="cdcDrv" class="com-grid3 crm-inline"><input name="name" placeholder="Nome" required><input name="cpf" placeholder="CPF" inputmode="numeric"><input name="cnh_number" placeholder="Nº CNH" inputmode="numeric"><input name="cnh_category" placeholder="Cat." maxlength="5"><input name="cnh_expires" type="date" title="Validade da CNH"><button class="btn small">➕ Adicionar</button></form>`}</div>` : ''}
        <div class="com-card" data-cx-card="reservas"><b>Reservas</b><ul class="com-hist">${d.reservations.map((r) => `<li><a href="#" data-res="${r.id}">${esc(r.code)}</a> · ${money(r.total_cents)} · ${comStatusChip(r.status, com.statuses?.[r.status])} <small class="muted">${new Date(r.created_at * 1000).toLocaleDateString('pt-BR')}</small></li>`).join('') || '<li class="muted">Nenhuma</li>'}</ul></div>
      </div>
      <div>
        <div class="com-card"><b>Oportunidades</b>
          <ul class="com-hist">${d.opportunities.map((o) => `<li><b>${esc(o.title)}</b> · ${money(o.value_cents)}<br>${crmOppSelect(o)} <small class="muted">${esc(o.owner_name || '')}${o.lost_reason ? ` · motivo: ${esc(o.lost_reason)}` : ''}</small></li>`).join('') || '<li class="muted">Nenhuma</li>'}</ul>
          ${anon ? '' : '<form id="cdcOpp" class="row wrap crm-inline"><input name="title" placeholder="Ex.: SUV para férias de julho" required style="flex:2"><input name="value" placeholder="Valor R$" inputmode="decimal" style="flex:1"><button class="btn small">➕ Oportunidade</button></form>'}</div>
        <div class="com-card"><b>Lembretes</b>
          <ul class="com-hist">${d.reminders.map((r) => `<li>${r.due_at < Date.now() / 1000 ? '🔴' : '⏰'} ${fmtDT2(r.due_at)} — ${esc(r.text)} <small class="muted">${esc(r.user_name || '')}</small></li>`).join('') || '<li class="muted">Nenhum</li>'}</ul>
          ${anon ? '' : '<form id="cdcRem" class="row wrap crm-inline"><input name="text" placeholder="Ex.: ligar para confirmar a viagem" required style="flex:2"><input name="due" type="datetime-local" required style="flex:1"><button class="btn small">⏰ Lembrar-me</button></form>'}</div>
        <div class="com-card"><b>Histórico e notas</b>
          ${anon ? '' : '<form id="cdcNote" class="crm-inline"><textarea name="text" rows="2" placeholder="Anotação interna (o cliente não vê)" required></textarea><button class="btn small">Adicionar nota</button></form>'}
          <ul class="com-hist">${d.history.map((n) => `<li><small class="muted">${fmtDT2(n.at)} · ${esc(n.user_name || 'sistema')}${n.kind !== 'nota' ? ` · ${esc(n.kind)}` : ''}</small><br>${esc(n.text)}</li>`).join('') || '<li class="muted">Sem anotações</li>'}</ul></div>
      </div>
    </div>`;
  const reload = () => openCrmDetail(d.id);
  const post = async (url, body, method = 'POST') => { try { await api(url, { method, body }); reload(); } catch (err) { dsToast(err.message, 'danger'); } };
  $('#cdcBack').onclick = () => { crmPane('crmList'); loadCrmList(); };
  $('#cdcEdit')?.addEventListener('click', () => crmEdit(d));
  $('#cdcQuote')?.addEventListener('click', () => { $('#crmDlg').close(); openCom({ chat: { id: d.chats[0]?.id || '', name: d.name, phone: d.phone || '' } }).then(() => { const f = $('#comQuote'); if (d.doc) f.elements.customer_doc.value = fmtDocJs(d.doc); if (d.email) f.elements.customer_email.value = d.email; f.dataset.customerId = String(d.id); cqRecalc(); }); }); // 169: customer_id → Tarifa Acordo
  $$('#crmDetail [data-chat]').forEach((b) => b.onclick = () => { $('#crmDlg').close(); openChat(b.dataset.chat); });
  $$('#crmDetail [data-res]').forEach((a) => a.onclick = async (e) => { e.preventDefault(); $('#crmDlg').close(); await openCom({ pane: 'comList' }); openComDetail(a.dataset.res); });
  $$('#crmDetail [data-merge]').forEach((b) => b.onclick = async () => { if (await dsConfirm({ titulo: 'Unir cadastros', texto: 'Unir o outro cadastro a este? Contatos, notas, oportunidades e reservas vêm para cá e o outro cadastro deixa de existir.', confirmar: 'Unir' })) post(`/api/crm/customers/${d.id}/merge`, { from_id: Number(b.dataset.merge) }); });
  $$('#crmDetail [data-drv-toggle]').forEach((b) => b.onclick = () => { const dr = d.drivers.find((x) => String(x.id) === b.dataset.drvToggle); post(`/api/crm/customers/${d.id}/drivers/${dr.id}`, { ...dr, active: !dr.active }, 'PUT'); });
  $('#cdcLgpd')?.addEventListener('click', () => window.open(`/api/crm/customers/${d.id}/lgpd-report`, '_blank', 'noopener'));
  $('#cdcAnon')?.addEventListener('click', async () => {
    const reason = await dsPrompt({ titulo: 'Anonimizar (LGPD)', texto: 'Anonimizar apaga nome, documentos, contatos, endereço, notas e condutores deste cliente. Reservas e pagamentos ficam, mas sem dados pessoais. NÃO tem volta.', rotulo: 'Motivo (ex.: pedido do titular em 05/12)', confirmar: 'Anonimizar', perigo: true });
    if (reason && reason.trim()) post(`/api/crm/customers/${d.id}/anonymize`, { reason });
  });
  $('#cdcDrv')?.addEventListener('submit', (e) => { e.preventDefault(); post(`/api/crm/customers/${d.id}/drivers`, Object.fromEntries(new FormData(e.target))); });
  $('#cdcNote')?.addEventListener('submit', (e) => { e.preventDefault(); post(`/api/crm/customers/${d.id}/notes`, { text: e.target.elements.text.value }); });
  $('#cdcOpp')?.addEventListener('submit', (e) => {
    e.preventDefault(); const v = toCents(e.target.elements.value.value);
    if (Number.isNaN(v)) return dsToast('Valor inválido: use só números, ex.: 1.500,00', 'warn');
    post('/api/crm/opportunities', { customer_id: d.id, title: e.target.elements.title.value, value_cents: v });
  });
  $('#cdcRem')?.addEventListener('submit', (e) => { e.preventDefault(); post('/api/crm/reminders', { customer_id: d.id, text: e.target.elements.text.value, due_at: cuiabaTs(e.target.elements.due.value) }).then(refreshCrmBadge); });
  bindOppSelects($('#crmDetail'), reload);
  crmPane('crmDetail');
  window.cxFichaAbas?.(d); // 135: ficha em abas (public/comercial-ux.js)
  loadCrmDocs(d);
  window.ptCrmBox?.(d, $('#cdcPortais'), reload); // perfis do portal: cliente de frota, motoristas, proprietário (public/portais.js)
  window.crm360Box?.(d); // visão 360º do cliente (public/crm360.js)
}

function crmOppSelect(o) {
  return `<select class="crm-opp-st" data-opp="${o.id}">${Object.entries(crm.meta.opp_stages).map(([k, l]) => `<option value="${k}" ${o.stage === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}
function bindOppSelects(root, after) {
  $$('[data-opp]', root).forEach((s) => { const antes = s.value; s.onchange = async () => { // 146: etapa anterior para o "Desfazer" do funil
    const body = { stage: s.value };
    if (s.value === 'perdido') { const why = await dsPrompt({ titulo: 'Oportunidade perdida', rotulo: 'Motivo da perda (ex.: preço, sem carro na data, desistiu)' }); if (!why || !why.trim()) { after(); return; } body.lost_reason = why; }
    try { await api(`/api/crm/opportunities/${s.dataset.opp}`, { method: 'PUT', body }); if (!window.cxFunilDesfazer?.(s, antes, after)) toast('Etapa atualizada'); } catch (err) { dsToast(err.message, 'danger'); }
    after();
  }; });
}

async function loadCrmFunnel() {
  try {
    const { list, stages } = await api(`/api/crm/pipeline${$('#crmMine').checked ? '?mine=1' : ''}`);
    $('#crmKanban').innerHTML = Object.entries(stages).map(([k, l]) => {
      const items = list.filter((o) => o.stage === k);
      const sum = items.reduce((a, o) => a + (o.value_cents || 0), 0);
      return `<div class="crm-col" data-stage="${k}" aria-label="${esc(l)}"><div class="crm-col-h"><b>${esc(l)}</b> <span class="muted">${items.length}${sum ? ` · ${money(sum)}` : ''}</span></div>
        ${items.map((o) => `<div class="crm-card" draggable="true" tabindex="0" data-opp-card="${o.id}" aria-describedby="cxFunilAjuda"><a href="#" data-cust="${o.customer_id}"><b>${esc(o.customer_name)}</b></a><div>${esc(o.title)}</div>
          <div class="muted small-note"><b class="ds-num">${money(o.value_cents)}</b>${o.owner_name ? ` · ${esc(o.owner_name)}` : ''}</div>${crmOppSelect(o)}</div>`).join('') || '<p class="muted small-note crm-col-vazia" style="text-align:center;margin:12px 0">Nenhuma oportunidade nesta etapa</p>'}</div>`;
    }).join('');
    $$('#crmKanban [data-cust]').forEach((a) => a.onclick = (e) => { e.preventDefault(); openCrmDetail(a.dataset.cust); });
    bindOppSelects($('#crmKanban'), loadCrmFunnel);
    window.cxFunil?.($('#crmKanban'), stages); // 143: arrastar e soltar, "Mover para…" e atalho de teclado (public/comercial-ux.js)
  } catch (err) { dsError($('#crmKanban'), err, loadCrmFunnel); }
}
$('#crmMine').onchange = loadCrmFunnel;

async function loadCrmRem() {
  try {
    const { list } = await api('/api/crm/reminders');
    const nowS = Date.now() / 1000;
    $('#crmRemList').innerHTML = list.length ? `<ul class="com-hist crm-rem">${list.map((r) => `<li class="${r.due_at < nowS ? 'late' : ''}">${r.due_at < nowS ? '🔴' : '⏰'} <b>${fmtDT2(r.due_at)}</b> — ${esc(r.text)}
      ${r.customer_name ? `· <a href="#" data-cust="${r.customer_id}">${esc(r.customer_name)}</a>` : ''} <button type="button" class="btn small" data-done="${r.id}">✔ Feito</button></li>`).join('')}</ul>`
      : '';
    if (!list.length) dsEmpty($('#crmRemList'), { icone: '⏰', titulo: 'Nenhum lembrete pendente', texto: 'Crie lembretes na ficha de cada cliente (aba Atendimento).' });
    $$('#crmRemList [data-cust]').forEach((a) => a.onclick = (e) => { e.preventDefault(); openCrmDetail(a.dataset.cust); });
    $$('#crmRemList [data-done]').forEach((b) => b.onclick = async () => { await api(`/api/crm/reminders/${b.dataset.done}/done`, { method: 'POST' }).catch((err) => dsToast(err.message, 'danger')); loadCrmRem(); refreshCrmBadge(); });
  } catch (err) { dsError($('#crmRemList'), err, loadCrmRem); }
}

// Bolinha no botão 📇 com os lembretes vencidos
async function refreshCrmBadge() {
  try {
    if (!state.me) return;
    const { list } = await api('/api/crm/reminders');
    const late = list.filter((r) => r.due_at <= Date.now() / 1000).length;
    $('#crmBadge').textContent = late; $('#crmBadge').classList.toggle('hidden', !late);
    $('#crmRemCount').textContent = list.length; $('#crmRemCount').classList.toggle('hidden', !list.length);
  } catch {}
}
setInterval(refreshCrmBadge, 60000);
setTimeout(refreshCrmBadge, 2000);

// ===================== LION DOCS: documentos do cliente =====================
const DOC_ST = { recebido: 'st-sched', em_validacao: 'st-pause', aprovado: 'st-run', recusado: 'st-cancel', vencido: 'st-cancel', substituido: '' };
let docMeta = null;
async function loadDocMeta() { docMeta ||= await api('/api/crm/doc-meta'); return docMeta; }
const myPerm = (p) => state.me?.role === 'admin' || state.me?.permissions?.includes(p);

async function loadCrmDocs(c) {
  const box = $('#cdcDocs'); if (!box) return;
  if (!myPerm('docs.ver')) { box.remove(); return; }
  let data;
  try { await loadDocMeta(); data = await api(`/api/crm/customers/${c.id}/documents`); } catch (err) { box.innerHTML = `<b>🪪 Documentos</b> <span class="error">${esc(err.message)}</span>`; return; }
  const anon = !!c.anonymized_at;
  const canCheck = myPerm('docs.validar');
  const today = new Date().toISOString().slice(0, 10);
  const approvedTypes = new Set(data.docs.filter((x) => x.status === 'aprovado').map((x) => x.type));
  const visible = data.docs.filter((x) => x.status !== 'substituido' && !(x.status === 'recusado' && approvedTypes.has(x.type)));
  const old = data.docs.length - visible.length;
  box.innerHTML = `<b>🪪 Documentos</b>
    ${data.missing.length && !anon ? `<div class="doc-missing">Faltam: ${data.missing.map((t) => esc(docMeta.types[t])).join(', ')}
      ${c.chats.length ? '<button type="button" class="btn small" id="docAsk">📲 Pedir pelo WhatsApp</button>' : ''}</div>` : (anon ? '' : '<div class="doc-ok">✅ Documentos obrigatórios em dia</div>')}
    <ul class="com-hist">${visible.map((x) => `<li class="doc-row">
      <div><b>${esc(docMeta.types[x.type] || x.type)}</b> <span class="bc-st ${DOC_ST[x.status] || ''}">${esc(docMeta.statuses[x.status] || x.status)}</span>
        ${x.expires_at ? `<small class="${x.expires_at < today ? 'error' : 'muted'}">validade ${crmDate(x.expires_at)}</small>` : ''}
        <br><small class="muted">${fmtDT2(x.created_at)} · ${x.source === 'whatsapp' ? 'pelo WhatsApp' : 'enviado'}${x.uploader_name ? ` por ${esc(x.uploader_name)}` : ''}${x.reviewer_name ? ` · conferido por ${esc(x.reviewer_name)}` : ''}</small>
        ${x.review_note ? `<br><small><i>“${esc(x.review_note)}”</i></small>` : ''}
        ${x.divergences.length ? `<div class="doc-div">⚠️ ${x.divergences.map(esc).join('<br>⚠️ ')}</div>` : ''}
      </div>
      <div class="com-dec">
        ${x.has_file ? `<a class="btn small" href="/api/crm/documents/${x.id}/file" target="_blank" rel="noopener">👁️ Ver</a>` : '<small class="muted">arquivo apagado</small>'}
        ${x.has_file && docMeta.ai && !anon ? `<button type="button" class="btn small" data-docai="${x.id}" title="A IA lê os dados para ajudar a conferir. Não prova que o documento é verdadeiro.">✨ Ler com IA</button>` : ''}
        ${canCheck && x.has_file && ['recebido', 'em_validacao', 'vencido'].includes(x.status) ? `<button type="button" class="btn small primary" data-doccheck="${x.id}">✔ Conferir</button>` : ''}
        ${state.me?.role === 'admin' && x.has_file ? `<button type="button" class="btn small danger" data-docdel="${x.id}" title="Apagar o arquivo">🗑️</button>` : ''}
      </div>
      <div class="doc-review hidden" id="docRev${x.id}"></div></li>`).join('') || '<li class="muted">Nenhum documento</li>'}</ul>
    ${old ? `<small class="muted">${old} versão(ões) antiga(s) (substituídas ou recusadas) ocultas</small>` : ''}
    ${anon ? '' : `<form id="docUp" class="com-grid3 crm-inline">
      <select name="type" required><option value="">Tipo…</option>${Object.entries(docMeta.types).map(([k, l]) => `<option value="${k}" ${data.missing[0] === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf" required>
      <input type="date" name="expires_at" title="Validade (se houver)">
      <button class="btn small">⬆️ Enviar documento</button></form>
      <p class="muted small-note">Fotos (JPG, PNG) ou PDF até 15 MB. Guardados criptografados. Arquivos que chegam pelo WhatsApp: na conversa, 🪪 Ficha › 📁 arquivos › botão 🪪.</p>`}`;
  const again = () => loadCrmDocs(crm.cur || c);
  $('#docUp')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try { await api(`/api/crm/customers/${c.id}/documents`, { method: 'POST', body: fd }); toast('Documento salvo'); again(); }
    catch (err) { dsToast(err.message, 'danger'); btn.disabled = false; }
  });
  $('#docAsk')?.addEventListener('click', async () => {
    if (!(await dsConfirm({ titulo: 'Pedir documentos', texto: `Enviar mensagem no WhatsApp pedindo: ${data.missing.map((t) => docMeta.types[t]).join(', ')}?`, confirmar: 'Enviar' }))) return;
    try { await api(`/api/crm/customers/${c.id}/request-docs`, { method: 'POST' }); toast('Pedido enviado ao cliente'); } catch (err) { dsToast(err.message, 'danger'); }
  });
  $$('#cdcDocs [data-docai]').forEach((b) => b.onclick = async () => {
    b.disabled = true; b.textContent = '⏳ Lendo…';
    try { await api(`/api/crm/documents/${b.dataset.docai}/extract`, { method: 'POST' }); toast('Leitura concluída — confira as divergências'); again(); }
    catch (err) { dsToast(err.message, 'danger'); b.disabled = false; b.textContent = '✨ Ler com IA'; }
  });
  $$('#cdcDocs [data-docdel]').forEach((b) => b.onclick = async () => {
    const reason = (await dsPrompt({ titulo: 'Apagar arquivo do documento', texto: 'O registro de que ele existiu continua.', rotulo: 'Motivo', confirmar: 'Apagar arquivo', perigo: true }));
    if (!reason || !reason.trim()) return;
    try { await api(`/api/crm/documents/${b.dataset.docdel}/delete-file`, { method: 'POST', body: { reason } }); again(); } catch (err) { dsToast(err.message, 'danger'); }
  });
  $$('#cdcDocs [data-doccheck]').forEach((b) => b.onclick = () => {
    const x = data.docs.find((d) => String(d.id) === b.dataset.doccheck);
    const box2 = $(`#docRev${x.id}`);
    const ex = x.extracted;
    box2.innerHTML = `
      ${ex ? `<div class="doc-ex"><b>Lido pela IA</b> <small class="muted">(ajuda — não prova autenticidade)</small><br>
        ${[['Tipo', ex.tipo_identificado], ['Nome', ex.nome], ['CPF/CNPJ', fmtDocJs(ex.cpf_cnpj)], ['Nº', ex.numero_documento], ['Categoria', ex.categoria_cnh], ['Validade', crmDate(ex.validade)], ['Emissão', crmDate(ex.data_emissao)], ['Endereço', ex.endereco], ['Legibilidade', ex.legibilidade], ['Atenção', ex.observacoes]].filter(([, v]) => v).map(([k, v]) => `${k}: <b>${esc(v)}</b>`).join('<br>')}</div>` : ''}
      <p class="small-note">Confira com o documento aberto: foto nítida, dados iguais ao cadastro, dentro da validade e sem sinais de edição.</p>
      <label>Validade <input type="date" class="doc-exp" value="${esc(x.expires_at || (ex?.validade && /^\d{4}-\d{2}-\d{2}$/.test(ex.validade) ? ex.validade : ''))}"></label>
      <textarea class="doc-note" rows="2" placeholder="Observação (obrigatória para recusar: ex.: foto ilegível)"></textarea>
      <div class="com-dec"><button type="button" class="btn small primary" data-rv="aprovado">✅ Aprovar</button><button type="button" class="btn small danger" data-rv="recusado">❌ Recusar</button><button type="button" class="btn small" data-rv="cancel">Fechar</button></div>`;
    box2.classList.remove('hidden');
    $$('[data-rv]', box2).forEach((rb) => rb.onclick = async () => {
      if (rb.dataset.rv === 'cancel') { box2.classList.add('hidden'); return; }
      try {
        await api(`/api/crm/documents/${x.id}/review`, { method: 'POST', body: { status: rb.dataset.rv, note: $('.doc-note', box2).value, expires_at: $('.doc-exp', box2).value || null } });
        toast(rb.dataset.rv === 'aprovado' ? 'Documento aprovado' : 'Documento recusado'); again();
      } catch (err) { dsToast(err.message, 'danger'); }
    });
  });
}

// Arquivo da conversa → documento do cliente
let docSaveMsgId = null; let docSaveCustomer = null;
$('#mdList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-savedoc]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  try {
    await loadDocMeta();
    docSaveCustomer = await api('/api/crm/from-chat', { method: 'POST', body: { chat_id: state.current.id } });
  } catch (err) { return dsToast(err.message, 'danger'); }
  docSaveMsgId = b.dataset.savedoc;
  $('#docSaveType').innerHTML = Object.entries(docMeta.types).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('');
  $('#docSaveWho').textContent = `Cliente: ${docSaveCustomer.name}`;
  $('#docSaveMsg').textContent = '';
  $('#docSaveForm').reset();
  $('#docSaveDlg').showModal();
}, true);
$('#docSaveForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api(`/api/crm/customers/${docSaveCustomer.id}/documents/from-message`, { method: 'POST', body: { message_id: docSaveMsgId, type: f.elements.type.value, expires_at: f.elements.expires_at.value || null } });
    $('#docSaveDlg').close(); toast('Documento salvo no cadastro do cliente');
  } catch (err) { $('#docSaveMsg').textContent = err.message; }
};


// ===================== Portal: solicitações do site (clientes e fornecedores) =====================
// Formulários do site → aba 📥 Solicitações. Responder ao cliente vai para o site e por WhatsApp; nota interna fica só aqui.
const pt = { meta: null, cur: null, sup: null };
const PT_ST = { nova: 'st-sched', em_andamento: 'st-pause', aguardando_cliente: 'st-pause', resolvida: 'st-run', cancelada: 'st-cancel' };
const PT_PR = { urgente: 'pt-pr-urg', alta: 'pt-pr-alta', normal: '', baixa: 'pt-pr-baixa' };
const PS_ST = { em_analise: 'st-sched', aprovado: 'st-run', reprovado: 'st-cancel', bloqueado: 'st-cancel' };
const ptWhen = (s) => (s ? new Date(s * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const ptDue = (r) => {
  if (!r.due_at || !pt.meta.open_statuses.includes(r.status)) return '';
  const min = Math.round((r.due_at - Date.now() / 1000) / 60);
  const txt = Math.abs(min) < 60 ? `${Math.abs(min)} min` : Math.abs(min) < 48 * 60 ? `${Math.round(Math.abs(min) / 60)} h` : `${Math.round(Math.abs(min) / 1440)} dias`;
  return min < 0 ? `<span class="pt-late">⏰ atrasada ${txt}</span>` : `<span class="muted">vence em ${txt}</span>`;
};
const ptSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);

function portalPane(id) {
  const tab = { portalDetail: 'portalList', portalSupDetail: 'portalSup' }[id] || id;
  $$('#portalTabs button').forEach((b) => b.classList.toggle('active', b.dataset.ppane === tab));
  $$('#portalDlg .portal-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
  $('#portalDlg').scrollTop = 0;
}
async function portalMeta() {
  if (pt.meta) return pt.meta;
  pt.meta = await api('/api/portal/meta');
  const m = pt.meta;
  $('#ptStatus').insertAdjacentHTML('beforeend', `<option value="todas">Todas</option>${Object.entries(m.statuses).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}`);
  const group = (aud, label) => `<optgroup label="${label}">${Object.entries(m.types).filter(([, t]) => t.audience === aud).map(([k, t]) => `<option value="${k}">${t.icon} ${esc(t.label)}</option>`).join('')}</optgroup>`;
  $('#ptType').insertAdjacentHTML('beforeend', group('cliente', 'Clientes') + group('fornecedor', 'Fornecedores'));
  $('#ptAssigned').insertAdjacentHTML('beforeend', m.users.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join(''));
  $('#psStatus').insertAdjacentHTML('beforeend', Object.entries(m.supplier_statuses).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join(''));
  $('#psCategory').insertAdjacentHTML('beforeend', m.supplier_categories.map((c) => `<option>${esc(c)}</option>`).join(''));
  return m;
}
async function openPortal(opts = {}) {
  try { await portalMeta(); } catch (err) { return dsToast(err.message, 'danger'); }
  $('#ptNewBar').classList.toggle('hidden', !pt.meta.can_attend);
  if (!$('#portalDlg').open) $('#portalDlg').showModal();
  if (opts.id) return openPortalDetail(opts.id);
  portalPane('portalList'); loadPortalList();
}
$('#btnPortal').onclick = () => openPortal();
$('#portalTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ppane]'); if (!b) return;
  portalPane(b.dataset.ppane);
  ({ portalList: loadPortalList, portalSup: loadPortalSup, portalAcc: loadPortalAcc, portalCfg: loadPortalCfg })[b.dataset.ppane]?.();
});
let ptT;
$('#ptSearch').addEventListener('input', () => { clearTimeout(ptT); ptT = setTimeout(loadPortalList, 300); });
['#ptAudience', '#ptStatus', '#ptType', '#ptAssigned', '#ptOverdue'].forEach((s) => { $(s).onchange = () => loadPortalList(); });
$('#portalCards').addEventListener('click', (e) => {
  const c = e.target.closest('[data-card]'); if (!c) return;
  const f = c.dataset.card;
  $('#ptStatus').value = f === 'novas' ? 'nova' : 'abertas';
  $('#ptAssigned').value = f === 'minhas' ? 'me' : f === 'sem_responsavel' ? 'none' : '';
  $('#ptOverdue').checked = f === 'atrasadas';
  loadPortalList();
});

function renderPortalSummary(s) {
  const cards = [['abertas', '📋', 'Em aberto'], ['novas', '🆕', 'Novas'], ['minhas', '🙋', 'Comigo'], ['sem_responsavel', '❔', 'Sem responsável'], ['atrasadas', '⏰', 'Atrasadas']];
  $('#portalCards').innerHTML = cards.map(([k, i, l]) => `<button type="button" class="pt-card ${k === 'atrasadas' && s[k] ? 'pt-card-late' : ''}" data-card="${k}"><b>${s[k]}</b><span>${i} ${l}</span></button>`).join('');
  $('#portalOpenCount').textContent = s.abertas; $('#portalOpenCount').classList.toggle('hidden', !s.abertas);
  $('#portalSupCount').textContent = s.fornecedores_em_analise; $('#portalSupCount').classList.toggle('hidden', !s.fornecedores_em_analise);
  $('#portalAccCount').textContent = s.acessos_pendentes || 0; $('#portalAccCount').classList.toggle('hidden', !s.acessos_pendentes);
  const badge = s.atrasadas + s.nao_lidas ? s.nao_lidas || s.atrasadas : 0;
  $('#portalBadge').textContent = badge; $('#portalBadge').classList.toggle('hidden', !badge);
}

async function loadPortalList() {
  const qs = new URLSearchParams({ q: $('#ptSearch').value, audience: $('#ptAudience').value, status: $('#ptStatus').value, type: $('#ptType').value, assigned: $('#ptAssigned').value, overdue: $('#ptOverdue').checked ? '1' : '' });
  try {
    const r221 = await api(`/api/portal/requests?${qs}`); const { list, summary } = r221;
    avisoTeto('#portalTable', r221, 'solicitações', 'As em aberto vêm primeiro. Para achar as demais, escolha a situação ou o tipo, ou procure pelo protocolo ou nome — a procura olha todas.'); // 221 (P-219a)
    renderPortalSummary(summary);
    $('#portalTable').innerHTML = `<thead><tr><th>Protocolo</th><th>Solicitação</th><th>Quem enviou</th><th>Situação</th><th>Prazo</th><th>Responsável</th></tr></thead><tbody>${
      list.map((r) => `<tr class="clickable ${r.unread ? 'pt-unread' : ''}" data-pid="${r.id}">
        <td><b>${esc(r.protocol)}</b><br><small class="muted">${ptWhen(r.created_at)}</small></td>
        <td>${r.icon} <b>${esc(r.type_label)}</b> ${r.priority !== 'normal' ? `<span class="pt-pr ${PT_PR[r.priority]}">${esc(pt.meta.priorities[r.priority])}</span>` : ''}<br><small class="muted">${esc((r.summary || '').replace(r.type_label, '').replace(/^:\s*/, '').slice(0, 110))}</small></td>
        <td>${esc(r.name || '')}${r.audience === 'fornecedor' ? ' <small class="muted">fornecedor</small>' : ''}<br><small class="muted">${esc(fmtPhoneJs(r.phone))}${r.plate ? ` · ${esc(r.plate)}` : ''}</small></td>
        <td><span class="bc-st ${PT_ST[r.status] || ''}">${esc(pt.meta.statuses[r.status])}</span></td>
        <td>${ptDue(r)}</td><td>${r.assigned_name ? esc(r.assigned_name) : '<span class="muted">—</span>'}</td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">Nenhuma solicitação aqui. As que chegam pelo site aparecem nesta lista na hora.</td></tr>'}</tbody>`;
  } catch (err) { $('#portalTable').innerHTML = `<tr><td class="error">${esc(err.message)}</td></tr>`; }
}
$('#portalTable').addEventListener('click', (e) => { const tr = e.target.closest('[data-pid]'); if (tr) openPortalDetail(tr.dataset.pid); });

function ptAttachments(list) {
  if (!list?.length) return '';
  return `<div class="pt-atts">${list.map((a) => (a.available
    ? `<a class="pt-att" href="/api/portal/files/${a.id}${/^image\/(jpeg|png|webp)|pdf/.test(a.mime) ? '?view=1' : ''}" target="_blank" rel="noopener">${a.mime.startsWith('image/') ? '🖼️' : '📄'} ${esc(a.name)} <small>${ptSize(a.size)}</small>${a.internal ? ' <small>🔒</small>' : ''}</a>`
    : `<span class="pt-att muted">🗑️ ${esc(a.name)} (apagado)</span>`)).join('')}</div>`;
}

// Acesso ao site (Minha conta) e pasta de documentos no Dropbox — detalhe da solicitação e do fornecedor
function ptAccessBox(pa, { supplier = false } = {}) {
  if (!pa) return '';
  const can = pt.meta.can_attend;
  const acc = (a) => `<p>${a.active ? '✅' : '⛔'} <b>${esc(a.name || fmtPhoneJs(a.phone) || 'Acesso')}</b>${a.doc ? ` · ${esc(fmtDocJs(a.doc))}` : ' · <span class="muted">sem CPF/CNPJ</span>'} · ${a.active ? (a.last_login_at ? `último acesso ${ptWhen(a.last_login_at)}` : 'ainda não entrou') : 'acesso bloqueado'}${a.has_password ? ' · tem senha' : ''}
    ${can ? `<button type="button" class="btn small" data-acc="${a.id}" data-active="${a.active ? 0 : 1}">${a.active ? '⛔ Bloquear acesso' : '✅ Liberar acesso'}</button>` : ''}</p>`;
  const accounts = pa.accounts || (pa.account ? [pa.account] : []);
  const folder = pa.folder
    ? `<p>📁 Pasta no Dropbox: <code class="pt-path">${esc(pa.folder)}</code> <button type="button" class="btn small" data-copy="${esc(pa.folder)}">Copiar</button></p>
       <p class="muted small-note">Ponha em <b>Documentos da SAL</b> o que ${supplier ? 'o fornecedor' : 'o cliente'} deve receber. O que ele envia chega em <b>Enviados pelo ${supplier ? 'fornecedor' : 'cliente'}</b>. Pelo site ele só baixa e envia; não apaga.</p>`
    : pa.docs_available
      ? `<p class="muted">Sem pasta de documentos ainda (é criada quando ${supplier ? 'o fornecedor' : 'o cliente'} entra no site). ${can ? '<button type="button" class="btn small" data-folder>📁 Criar pasta agora</button>' : ''}</p>`
      : '<p class="muted small-note">Pasta de documentos indisponível: ligue o Dropbox em Ajustes › Backup e a pasta em Solicitações › Ajustes.</p>';
  return `<fieldset class="bc-box"><legend>Minha conta no site e documentos</legend>
    ${accounts.length ? accounts.map(acc).join('') : `<p class="muted">Ainda não entrou na <b>Minha conta</b> do site. Pode entrar a qualquer hora com ${supplier ? 'o CNPJ da empresa' : 'o CPF ou CNPJ informado'}, pelo código enviado ao WhatsApp ou e-mail do cadastro.</p>`}
    ${folder}</fieldset>`;
}
function ptAccessWire(box, reload, folderUrl) {
  box.querySelectorAll('[data-acc]').forEach((b) => b.onclick = async () => {
    const active = b.dataset.active === '1';
    if (!active && !(await dsConfirm({ titulo: 'Bloquear acesso', texto: 'Bloquear o acesso ao site? A pessoa sai na hora e não consegue entrar de novo até você liberar.', confirmar: 'Bloquear', perigo: true }))) return;
    try { await api(`/api/portal/accounts/${b.dataset.acc}`, { method: 'PUT', body: { active } }); toast(active ? 'Acesso liberado' : 'Acesso bloqueado'); reload(); } catch (err) { dsToast(err.message, 'danger'); }
  });
  box.querySelectorAll('[data-copy]').forEach((b) => b.onclick = () => { navigator.clipboard?.writeText(b.dataset.copy); toast('Caminho copiado'); });
  box.querySelectorAll('[data-folder]').forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try { await api(folderUrl, { method: 'POST' }); toast('Pasta criada no Dropbox'); reload(); } catch (err) { dsToast(err.message, 'danger'); b.disabled = false; }
  });
}

// ----- equipe abre solicitação em nome do cliente/fornecedor -----
const pn = { forms: null, prefill: {} };
function pnField(f) {
  const id = `pn-${f.k}`;
  const req = f.req ? ' required' : '';
  const lab = `${esc(f.label)}${f.req ? ' <em class="pn-req">*</em>' : ''}`;
  let inp;
  switch (f.type) {
    case 'textarea': inp = `<textarea id="${id}" name="${f.k}" rows="3" maxlength="${f.max || 2000}"${req}></textarea>`; break;
    case 'select': inp = `<select id="${id}" name="${f.k}"${req}><option value="">Escolha…</option>${f.opts.map((o) => `<option>${esc(o)}</option>`).join('')}</select>`; break;
    case 'multi': inp = `<span class="pn-multi">${f.opts.map((o) => `<label class="bc-radio"><input type="checkbox" name="${f.k}" value="${esc(o)}" /> ${esc(o)}</label>`).join('')}</span>`; break;
    case 'yesno': inp = `<select id="${id}" name="${f.k}"${req}><option value="">Escolha…</option><option value="sim">Sim</option><option value="nao">Não</option></select>`; break;
    case 'date': inp = `<input id="${id}" type="date" name="${f.k}"${req} />`; break;
    case 'datetime': inp = `<input id="${id}" type="datetime-local" name="${f.k}"${req} />`; break;
    case 'phone': inp = `<input id="${id}" type="tel" name="${f.k}" placeholder="(65) 99999-9999"${req} />`; break;
    case 'email': inp = `<input id="${id}" type="email" name="${f.k}"${req} />`; break;
    case 'doc': inp = `<span class="pn-doc"><input id="${id}" type="text" inputmode="numeric" name="${f.k}" placeholder="CPF ou CNPJ"${req} /><button type="button" class="btn" data-pn-lookup>🔎 Buscar cadastro</button></span><small class="muted" data-pn-found></small>`; break;
    case 'plate': inp = `<input id="${id}" type="text" name="${f.k}" placeholder="ABC1D23" style="text-transform:uppercase"${req} />`; break;
    default: inp = `<input id="${id}" type="text" name="${f.k}" maxlength="${f.max || 300}"${req} />`;
  }
  const wide = ['textarea', 'multi'].includes(f.type) || ['name', 'location', 'doc'].includes(f.k);
  return `<label class="pn-f${wide ? ' pn-wide' : ''}"><div class="pn-lab">${lab}</div>${inp}${f.help ? `<small class="muted">${esc(f.help)}</small>` : ''}</label>`;
}
function pnRender() {
  const f = $('#portalNew');
  const aud = f.audience.value;
  const forms = pn.forms.filter((x) => x.audience === aud);
  const cur = forms.some((x) => x.id === f.type.value) ? f.type.value : forms[0]?.id;
  f.type.innerHTML = forms.map((x) => `<option value="${x.id}"${x.id === cur ? ' selected' : ''}>${x.icon} ${esc(x.label)}</option>`).join('');
  const form = forms.find((x) => x.id === cur);
  const keep = Object.fromEntries([...f.querySelectorAll('[data-pn-fields] [name]')].filter((i) => i.type !== 'checkbox').map((i) => [i.name, i.value]));
  $('[data-pn-desc]', f).textContent = [form?.desc, form?.note].filter(Boolean).join(' ');
  $('[data-pn-fields]', f).innerHTML = (form?.fields || []).map(pnField).join('');
  for (const [k, v] of Object.entries({ ...pn.prefill, ...keep })) { const i = f.querySelector(`[data-pn-fields] [name="${k}"]`); if (i && v && i.type !== 'checkbox') i.value = v; }
  const lk = $('[data-pn-lookup]', f);
  if (lk) { lk.onclick = pnLookup; f.doc.addEventListener('change', pnLookup); }
}
async function pnLookup() {
  const f = $('#portalNew');
  const out = $('[data-pn-found]', f);
  const doc = (f.doc?.value || '').replace(/\D/g, '');
  if (doc.length !== 11 && doc.length !== 14) { out.textContent = 'Digite o CPF (11 dígitos) ou CNPJ (14 dígitos).'; return; }
  out.textContent = 'Procurando…';
  try {
    const r = await api(`/api/portal/lookup?audience=${f.audience.value}&doc=${doc}`);
    if (!r.found) { out.textContent = `Sem cadastro de ${f.audience.value} com este documento: preencha os dados abaixo.`; return; }
    const set = (k, v) => { const i = f.querySelector(`[data-pn-fields] [name="${k}"]`); if (i && v && !i.value) i.value = k === 'phone' ? fmtPhone(v) : v; };
    set('name', r.name); set('phone', r.phone); set('email', r.email);
    out.textContent = `✅ Cadastro encontrado${r.name ? `: ${r.name}` : ''}. Confira o WhatsApp e o e-mail.`;
  } catch (err) { out.textContent = err.message; }
}
async function openPortalNew(prefill = {}) {
  try { await portalMeta(); if (!pn.forms) pn.forms = (await api('/api/portal/forms')).forms; } catch (err) { return dsToast(err.message, 'danger'); }
  if (!$('#portalDlg').open) $('#portalDlg').showModal();
  const f = $('#portalNew');
  f.reset();
  pn.prefill = prefill;
  if (prefill.audience) f.audience.value = prefill.audience;
  f.notify.checked = !!pt.meta.settings.notify_whatsapp;
  f.notify.disabled = !pt.meta.settings.notify_whatsapp;
  $('[data-pn-msg]', f).textContent = '';
  $('[data-pn-fields]', f).innerHTML = '';
  pnRender();
  portalPane('portalNew');
  $('#portalTabs [data-ppane="portalList"]').classList.add('active');
}
$('#ptNew').onclick = () => openPortalNew();
$('#portalNew').audience.onchange = () => { pn.prefill = {}; $('[data-pn-fields]', $('#portalNew')).innerHTML = ''; pnRender(); };
$('#portalNew').type.onchange = pnRender;
$('[data-pn-back]', $('#portalNew')).onclick = () => { portalPane('portalList'); loadPortalList(); };
$('#portalNew').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const msg = $('[data-pn-msg]', f);
  const missing = [...f.querySelectorAll('[data-pn-fields] [required]')].filter((i) => !String(i.value).trim()).map((i) => i.closest('label')?.querySelector('.pn-lab')?.textContent.replace('*', '').trim());
  if (missing.length) { msg.textContent = `Preencha: ${missing.join(', ')}`; return; }
  const fd = new FormData();
  fd.append('type', f.type.value);
  for (const i of f.querySelectorAll('[data-pn-fields] [name]')) {
    if (i.type === 'checkbox') { if (i.checked) fd.append(i.name, i.value); } else if (String(i.value).trim()) fd.append(i.name, i.value);
  }
  for (const file of f.files.files) fd.append('files', file, file.name);
  fd.append('assign_me', f.assign_me.checked ? '1' : '0');
  fd.append('notify', f.notify.checked && !f.notify.disabled ? '1' : '0');
  const btn = f.querySelector('button.primary');
  btn.disabled = true; msg.textContent = 'Abrindo…';
  try {
    const r = await api('/api/portal/requests', { method: 'POST', body: fd });
    toast(`📥 Solicitação ${r.protocol} aberta${r.notified ? ' e enviada no WhatsApp do cliente' : ''}`);
    if (!r.notified) await dsAlert({ titulo: `Solicitação ${r.protocol} aberta`, texto: `Chave de acompanhamento: ${r.key}\n\nPasse o protocolo e a chave ao cliente: com eles ele acompanha e responde pelo site. A chave só aparece agora.`, tipo: 'warn', botao: 'Anotei a chave' });
    refreshPortalBadge();
    openPortalDetail(r.id);
  } catch (err) { msg.textContent = err.message; } finally { btn.disabled = false; }
});

async function openPortalDetail(id) {
  try { await portalMeta(); } catch (err) { return dsToast(err.message, 'danger'); }
  if (!$('#portalDlg').open) $('#portalDlg').showModal();
  portalPane('portalDetail');
  const box = $('#portalDetail');
  box.innerHTML = '<p class="muted">Carregando…</p>';
  let r;
  try { r = pt.cur = await api(`/api/portal/requests/${id}`); } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
  const m = pt.meta;
  const can = m.can_attend;
  const open = m.open_statuses.includes(r.status);
  const dueVal = r.due_at ? new Date((r.due_at - new Date().getTimezoneOffset() * 60) * 1000).toISOString().slice(0, 16) : '';
  const ev = (e) => {
    const cls = e.author === 'cliente' ? 'pt-ev-cli' : e.internal ? 'pt-ev-int' : e.author === 'equipe' && e.kind === 'mensagem' ? 'pt-ev-team' : 'pt-ev-sys';
    const who = e.author === 'cliente' ? (r.audience === 'fornecedor' ? '🤝 Fornecedor' : '👤 Cliente') : e.author === 'sistema' ? '⚙️ Sistema' : `🧑‍💼 ${esc(e.user_name || 'Equipe')}`;
    const label = { criada: 'abriu a solicitação', mensagem: e.author === 'equipe' ? 'respondeu ao cliente' : 'escreveu', nota: 'nota interna 🔒', status: 'mudou a situação', responsavel: '', prioridade: '', prazo: '', sistema: '' }[e.kind] || '';
    return `<div class="pt-ev ${cls}"><div class="pt-ev-h"><b>${who}</b> ${label ? `<span class="muted">${label}</span>` : ''} <small class="muted">${ptWhen(e.at)}</small></div>${e.text ? `<div class="pt-ev-t">${fmt(e.text)}</div>` : ''}${ptAttachments(e.attachments)}</div>`;
  };
  box.innerHTML = `
    <div class="com-d-head"><button type="button" class="btn small" id="ptBack">← Voltar</button>
      <h3>${r.icon} ${esc(r.type_label)} <small class="muted">${esc(r.protocol)}</small></h3>
      <span class="bc-st ${PT_ST[r.status] || ''}">${esc(m.statuses[r.status])}</span> ${ptDue(r)}</div>
    ${r.note ? `<p class="small-note pt-note">ℹ️ ${esc(r.note)}</p>` : ''}
    <div class="com-d-grid">
      <div>
        <fieldset class="bc-box"><legend>${r.audience === 'fornecedor' ? 'Empresa' : 'Cliente'}</legend>
          <p><b>${esc(r.name || '')}</b>${r.doc ? ` · ${esc(fmtDocJs(r.doc))}` : ''}</p>
          <p>${r.phone ? `📱 ${esc(fmtPhoneJs(r.phone))} <a class="btn small" href="#" data-wa="${esc(r.phone)}">Abrir conversa</a>` : ''}${r.email ? `<br>✉️ <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''}${r.plate ? `<br>🚗 Placa <b>${esc(r.plate)}</b>` : ''}</p>
          ${r.audience === 'cliente' ? (r.customer ? `<p>📇 CRM: <a href="#" data-crm="${r.customer.id}">${esc(r.customer.name)}</a></p>` : `<p class="muted">Ainda não ligado a um cadastro do CRM. ${can ? '<button type="button" class="btn small" id="ptLink">📇 Ligar / cadastrar no CRM</button>' : ''}</p>`) : ''}
          ${r.supplier ? `<p>🤝 Fornecedor: <a href="#" data-sup="${r.supplier.id}">${esc(r.supplier.name)}</a> <span class="bc-st ${PS_ST[r.supplier.status] || ''}">${esc(r.supplier.status_label)}</span></p>` : ''}
        </fieldset>
        <fieldset class="bc-box"><legend>O que foi enviado</legend>
          <dl class="pt-dl">${r.fields.map((f) => `<dt>${esc(f.label)}</dt><dd>${fmt(String(f.value))}</dd>`).join('') || '<dd class="muted">—</dd>'}</dl>
          <p class="muted small-note">${r.page === 'equipe' ? `Aberta pela equipe em ${ptWhen(r.created_at)}` : `Enviado em ${ptWhen(r.created_at)}${r.consent_at ? ' · aceitou o uso dos dados (LGPD)' : ''}${r.page ? ` · página: ${esc(r.page)}` : ''}`}</p>
        </fieldset>
        ${ptAccessBox(r.portal_access, { supplier: !!r.supplier })}
        ${r.history.length ? `<fieldset class="bc-box"><legend>Outras solicitações desta pessoa</legend>${r.history.map((h) => `<p><a href="#" data-pid="${h.id}">${esc(h.protocol)}</a> · ${esc(h.type_label)} · <span class="bc-st ${PT_ST[h.status] || ''}">${esc(m.statuses[h.status])}</span> <small class="muted">${ptWhen(h.created_at)}</small></p>`).join('')}</fieldset>` : ''}
      </div>
      <div>
        ${can ? `<fieldset class="bc-box"><legend>Atendimento</legend><div class="com-grid2">
          <label>Situação <select id="ptSetStatus">${Object.entries(m.statuses).map(([k, v]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
          <label>Prioridade <select id="ptSetPriority">${Object.entries(m.priorities).map(([k, v]) => `<option value="${k}" ${k === r.priority ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
          <label>Responsável <select id="ptSetUser"><option value="">— ninguém —</option>${m.users.map((u) => `<option value="${u.id}" ${u.id === r.assigned_user_id ? 'selected' : ''}>${esc(u.name)}${u.id === state.me.id ? ' (eu)' : ''}</option>`).join('')}</select></label>
          <label>Prazo <input type="datetime-local" id="ptSetDue" value="${dueVal}"></label></div>
          <label class="bc-radio"><input type="checkbox" id="ptNotify" checked> Avisar o cliente por WhatsApp quando mudar a situação</label>
          <div class="row wrap"><button type="button" class="btn primary small" id="ptSave">Salvar</button>
            ${r.assigned_user_id !== state.me.id ? '<button type="button" class="btn small" id="ptTake">🙋 Assumir</button>' : ''}
            <button type="button" class="btn small" id="ptKey" title="Gera uma nova chave de acompanhamento e envia por WhatsApp">🔑 Nova chave</button></div>
        </fieldset>` : ''}
        <fieldset class="bc-box"><legend>Conversa e histórico</legend>
          <div class="pt-events">${r.events.map(ev).join('')}</div>
          ${can ? `<form id="ptMsgForm" class="pt-msg">
            <div class="row wrap pt-mode"><label class="bc-radio"><input type="radio" name="internal" value="0" ${open ? 'checked' : ''}> 💬 Responder ao ${r.audience === 'fornecedor' ? 'fornecedor' : 'cliente'} <small class="muted">(site + WhatsApp)</small></label>
              <label class="bc-radio"><input type="radio" name="internal" value="1" ${open ? '' : 'checked'}> 🔒 Nota interna <small class="muted">(só a equipe)</small></label></div>
            <textarea name="text" rows="3" maxlength="4000" placeholder="Escreva aqui…"></textarea>
            <div class="row wrap"><input type="file" name="files" multiple accept="image/*,application/pdf">
              <label>Depois de enviar <select name="status"><option value="">manter a situação</option><option value="aguardando_cliente">Aguardando o cliente</option><option value="resolvida">Concluída</option></select></label>
              <button class="btn primary">Enviar</button></div>
            <p class="muted small-note" id="ptMsgInfo"></p>
          </form>` : ''}
        </fieldset>
      </div>
    </div>`;
  $('#ptBack').onclick = () => { portalPane('portalList'); loadPortalList(); };
  ptAccessWire(box, () => openPortalDetail(r.id), `/api/portal/requests/${r.id}/folder`);
  box.querySelectorAll('[data-pid]').forEach((a) => a.onclick = (e) => { e.preventDefault(); openPortalDetail(a.dataset.pid); });
  box.querySelectorAll('[data-crm]').forEach((a) => a.onclick = (e) => { e.preventDefault(); $('#portalDlg').close(); openCrm({ id: a.dataset.crm }); });
  box.querySelectorAll('[data-sup]').forEach((a) => a.onclick = (e) => { e.preventDefault(); openPortalSup(a.dataset.sup); });
  box.querySelectorAll('[data-wa]').forEach((a) => a.onclick = async (e) => {
    e.preventDefault();
    try { const c = await api('/api/chats/new', { method: 'POST', body: { phone: a.dataset.wa, name: r.name || '' } }); $('#portalDlg').close(); openChat(c.id); } catch (err) { dsToast(err.message, 'danger'); }
  });
  if (!can) return;
  const put = async (body) => { try { await api(`/api/portal/requests/${r.id}`, { method: 'PUT', body }); toast('Salvo'); openPortalDetail(r.id); refreshPortalBadge(); } catch (err) { dsToast(err.message, 'danger'); } };
  $('#ptSave').onclick = () => {
    const due = $('#ptSetDue').value ? Math.floor(new Date($('#ptSetDue').value).getTime() / 1000) : null;
    put({ status: $('#ptSetStatus').value, priority: $('#ptSetPriority').value, assigned_user_id: $('#ptSetUser').value || null, due_at: due, notify: $('#ptNotify').checked });
  };
  if ($('#ptTake')) $('#ptTake').onclick = () => put({ assigned_user_id: state.me.id, ...(r.status === 'nova' ? { status: 'em_andamento', notify: $('#ptNotify').checked } : {}) });
  $('#ptKey').onclick = async () => {
    if (!(await dsConfirm({ titulo: 'Nova chave de acompanhamento', texto: 'Gerar uma nova chave de acompanhamento? A chave antiga deixa de funcionar.', confirmar: 'Gerar nova chave' }))) return;
    try { const k = await api(`/api/portal/requests/${r.id}/new-key`, { method: 'POST' }); await dsAlert({ titulo: 'Nova chave', texto: `Nova chave: ${k.key}\n${k.sent ? 'Enviada ao cliente por WhatsApp.' : 'Não foi enviada por WhatsApp: passe ao cliente por telefone.'}`, tipo: k.sent ? 'ok' : 'warn', botao: 'Anotei a chave' }); openPortalDetail(r.id); } catch (err) { dsToast(err.message, 'danger'); }
  };
  if ($('#ptLink')) $('#ptLink').onclick = async () => { try { await api(`/api/portal/requests/${r.id}/link-customer`, { method: 'POST' }); toast('Ligado ao CRM'); openPortalDetail(r.id); } catch (err) { dsToast(err.message, 'danger'); } };
  const f = $('#ptMsgForm');
  const info = () => { $('#ptMsgInfo').textContent = f.elements.internal.value === '1' ? 'Nota interna: o cliente não vê.' : 'O cliente vê no site e recebe por WhatsApp.'; f.classList.toggle('pt-msg-int', f.elements.internal.value === '1'); };
  f.addEventListener('change', info); info();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    if (!String(fd.get('text') || '').trim() && !f.elements.files.files.length) return dsToast('Escreva a mensagem ou anexe um arquivo', 'warn');
    if (!fd.get('status')) fd.delete('status');
    const btn = f.querySelector('button'); btn.disabled = true;
    try { await api(`/api/portal/requests/${r.id}/messages`, { method: 'POST', body: fd }); toast(fd.get('internal') === '1' ? 'Nota salva' : 'Resposta enviada'); openPortalDetail(r.id); refreshPortalBadge(); }
    catch (err) { dsToast(err.message, 'danger'); btn.disabled = false; }
  };
}

// ---------- fornecedores
let psT;
$('#psSearch').addEventListener('input', () => { clearTimeout(psT); psT = setTimeout(loadPortalSup, 300); });
$('#psStatus').onchange = () => loadPortalSup();
$('#psCategory').onchange = () => loadPortalSup();
async function loadPortalSup() {
  const qs = new URLSearchParams({ q: $('#psSearch').value, status: $('#psStatus').value, category: $('#psCategory').value });
  try {
    const r221 = await api(`/api/portal/suppliers?${qs}`); const { list } = r221;
    avisoTeto('#portalSupTable', r221, 'fornecedores', 'Os em análise vêm primeiro, depois por nome. Para achar os demais, escolha a situação ou procure — a procura olha todos.'); // 221 (P-219a)
    $('#portalSupTable').innerHTML = `<thead><tr><th>Empresa</th><th>Áreas</th><th>Cidades</th><th>Contato</th><th>Situação</th></tr></thead><tbody>${
      list.map((s) => `<tr class="clickable" data-sid="${s.id}"><td><b>${esc(s.name)}</b><br><small class="muted">${esc(fmtDocJs(s.cnpj))}</small></td>
        <td>${esc(s.categories.join(', '))}</td><td>${esc(s.cities || '')}</td>
        <td>${esc(s.contact_name || '')}<br><small class="muted">${esc(fmtPhoneJs(s.phone))}</small></td>
        <td><span class="bc-st ${PS_ST[s.status] || ''}">${esc(s.status_label)}</span></td></tr>`).join('')
      || '<tr><td colspan="5" class="muted">Nenhum fornecedor. Eles se cadastram pelo site, na página Fornecedores.</td></tr>'}</tbody>`;
    // média da avaliação (📦 Compras), se quem está vendo tem acesso a compras/manutenção
    api('/api/compras/fornecedores').then(({ list: rs }) => {
      const by = new Map(rs.filter((r) => r.supplier_id && r.avaliacoes).map((r) => [String(r.supplier_id), r]));
      document.querySelectorAll('#portalSupTable [data-sid]').forEach((tr) => { const r = by.get(tr.dataset.sid); if (r) tr.cells[0].insertAdjacentHTML('beforeend', `<br><small title="Média das avaliações (compras e OS)">⭐ ${String(r.media).replace('.', ',')} (${r.avaliacoes})</small>`); });
    }).catch(() => {});
  } catch (err) { $('#portalSupTable').innerHTML = `<tr><td class="error">${esc(err.message)}</td></tr>`; }
}
$('#portalSupTable').addEventListener('click', (e) => { const tr = e.target.closest('[data-sid]'); if (tr) openPortalSup(tr.dataset.sid); });

async function openPortalSup(id) {
  portalPane('portalSupDetail');
  const box = $('#portalSupDetail');
  let s;
  try { s = pt.sup = await api(`/api/portal/suppliers/${id}`); } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
  const m = pt.meta;
  box.innerHTML = `
    <div class="com-d-head"><button type="button" class="btn small" id="psBack">← Voltar</button><h3>🤝 ${esc(s.name)}</h3><span class="bc-st ${PS_ST[s.status] || ''}">${esc(s.status_label)}</span></div>
    <div class="com-d-grid">
      <fieldset class="bc-box"><legend>Cadastro</legend>
        <dl class="pt-dl"><dt>CNPJ</dt><dd>${esc(fmtDocJs(s.cnpj))}</dd><dt>Contato</dt><dd>${esc(s.contact_name || '—')}</dd>
          <dt>WhatsApp</dt><dd>${esc(fmtPhoneJs(s.phone))}</dd><dt>E-mail</dt><dd>${s.email ? `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>` : '—'}</dd>
          <dt>Endereço</dt><dd>${esc(s.address || '—')}</dd><dt>Site</dt><dd>${esc(s.website || '—')}</dd><dt>Apresentação</dt><dd>${fmt(s.description || '—')}</dd></dl>
        <p class="muted small-note">Cadastrado em ${ptWhen(s.created_at)}${s.reviewed_at ? ` · analisado por ${esc(s.reviewed_name || '?')} em ${ptWhen(s.reviewed_at)}` : ''}</p>
      </fieldset>
      <form id="psForm"><fieldset class="bc-box grid"><legend>Análise</legend>
        <label>Situação <select name="status" ${m.can_approve ? '' : 'disabled title="Só quem tem a permissão Aprovar fornecedores"'}>${Object.entries(m.supplier_statuses).map(([k, v]) => `<option value="${k}" ${k === s.status ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <div class="pt-cats">${m.supplier_categories.map((c) => `<label class="bc-radio"><input type="checkbox" name="cat" value="${esc(c)}" ${s.categories.includes(c) ? 'checked' : ''}> ${esc(c)}</label>`).join('')}</div>
        <label>Cidades atendidas <input name="cities" maxlength="300" value="${esc(s.cities || '')}"></label>
        <label>Observação interna <textarea name="notes" rows="3" maxlength="4000">${esc(s.notes || '')}</textarea></label>
        ${m.can_approve ? '<p class="muted small-note">Ao aprovar ou reprovar, o fornecedor recebe um aviso por WhatsApp.</p>' : ''}
        <div><button class="btn primary" ${m.can_attend ? '' : 'disabled'}>Salvar</button></div>
      </fieldset></form>
    </div>
    ${ptAccessBox(s.portal_access, { supplier: true })}
    <fieldset class="bc-box"><legend>Solicitações deste fornecedor</legend>${s.requests.map((r) => `<p><a href="#" data-pid="${r.id}">${esc(r.protocol)}</a> · ${esc(r.type_label)} · <span class="bc-st ${PT_ST[r.status] || ''}">${esc(r.status_label)}</span> <small class="muted">${ptWhen(r.created_at)}</small></p>`).join('') || '<p class="muted">Nenhuma.</p>'}</fieldset>`;
  $('#psBack').onclick = () => { portalPane('portalSup'); loadPortalSup(); };
  ptAccessWire(box, () => openPortalSup(s.id), `/api/portal/suppliers/${s.id}/folder`);
  // avaliação do fornecedor (📦 Compras: notas ao receber pedidos e concluir OS) — só aparece para quem vê compras/manutenção
  api(`/api/compras/fornecedores/avaliacoes?key=s:${s.id}`).then((d) => {
    const sm = d.summary;
    const st = (v) => (v == null ? '—' : String(v).replace('.', ','));
    box.querySelector('.com-d-grid')?.insertAdjacentHTML('beforeend', `<fieldset class="bc-box"><legend>⭐ Avaliação (compras e OS)</legend>
      ${sm.avaliacoes ? `<p><b>${st(sm.media)}</b> de 5 · ${sm.avaliacoes} avaliação(ões)<br><small>prazo ${st(sm.prazo)} · qualidade ${st(sm.qualidade)} · preço ${st(sm.preco)} · atendimento ${st(sm.atendimento)}</small></p>
        ${d.history.slice(0, 10).map((h) => `<p class="${h.voided ? 'muted' : ''}"><small>${ptWhen(h.created_at)} · ${esc(h.source_code || '')} · média ${st(h.media)}${h.comment ? ` · ${esc(h.comment)}` : ''}${h.voided ? ' · anulada' : ''}</small></p>`).join('')}` : '<p class="muted">Ainda não avaliado.</p>'}</fieldset>`);
  }).catch(() => { /* sem permissão de compras: não mostra */ });
  box.querySelectorAll('[data-pid]').forEach((a) => a.onclick = (e) => { e.preventDefault(); openPortalDetail(a.dataset.pid); });
  $('#psForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = { categories: $$('input[name=cat]:checked', f).map((i) => i.value), cities: f.elements.cities.value, notes: f.elements.notes.value };
    if (m.can_approve) body.status = f.elements.status.value;
    try { await api(`/api/portal/suppliers/${s.id}`, { method: 'PUT', body }); toast('Fornecedor salvo'); openPortalSup(s.id); refreshPortalBadge(); } catch (err) { dsToast(err.message, 'danger'); }
  };
}

// ---------- ajustes (administrador)
async function loadPortalCfg() {
  const f = $('#portalCfg');
  try { pt.meta = null; await portalMeta(); } catch (err) { return dsToast(err.message, 'danger'); }
  const s = pt.meta.settings;
  // 144: site, e-mail e Dropbox são da instalação: fora da empresa principal a tela fica só de leitura (o servidor já recusa salvar)
  $('#portalCfgSo')?.remove();
  [...f.elements].forEach((el) => { el.disabled = s.pode_configurar === false; });
  if (s.pode_configurar === false) f.insertAdjacentHTML('afterbegin', '<div class="ds-alert warn" id="portalCfgSo"><strong>Só na empresa principal.</strong> O site, o e-mail de envio e o Dropbox do portal são configurados pelo administrador da empresa principal.</div>');
  f.elements.enabled.checked = s.enabled; f.elements.notify_whatsapp.checked = s.notify_whatsapp; f.elements.track_url.value = s.track_url || '';
  f.elements.login_enabled.checked = s.login_enabled; f.elements.docs_enabled.checked = s.docs_enabled; f.elements.docs_root.value = s.docs_root || '/Portal SAL';
  f.elements.docs_root_clientes.value = s.docs_root_clientes || ''; f.elements.docs_root_fornecedores.value = s.docs_root_fornecedores || '';
  f.elements.docs_show.value = s.docs_show || 'portal';
  portalMailFill(s); portalDbxFill(s.dbx_company);
}
function portalDbxFill(st) {
  st = st || {};
  if (st.app_key && !$('#portalDbxKey').value) $('#portalDbxKey').value = st.app_key;
  const who = st.account ? [st.account.name, st.account.email].filter(Boolean).join(' · ') : '';
  $('#portalDbxState').innerHTML = st.connected ? `<span class="ok-txt">✔ Conectado${who ? ` (${esc(who)})` : ''}.</span>` : 'Ainda não conectado.';
  $('#portalDbxOff').classList.toggle('hidden', !st.connected);
}
function portalDocsTestText(r) {
  if (!r.ok) return `✖ ${r.error}`;
  if (r.mode === 'empresa') return '✔ Pastas da empresa: ' + r.roots.map((x) => `${x.label}: ${x.folders} pastas, ${x.with_doc} com CPF/CNPJ no nome`).join(' · ');
  return `✔ Dropbox funcionando: pasta ${r.root} pronta (com Clientes, Fornecedores e um LEIA-ME).`;
}
$('#portalDbxStart').onclick = async () => {
  const out = $('#portalDbxMsg');
  try {
    const r = await api('/api/portal/dbx/start', { method: 'POST', body: { app_key: $('#portalDbxKey').value } });
    window.open(r.url, '_blank', 'noopener');
    out.textContent = 'Autorize na janela do Dropbox, copie o código e cole ao lado.'; out.className = 'muted';
  } catch (err) { out.textContent = err.message; out.className = 'error'; }
};
$('#portalDbxFinish').onclick = async () => {
  const out = $('#portalDbxMsg');
  out.textContent = 'Conectando…'; out.className = 'muted';
  try {
    const r = await api('/api/portal/dbx/finish', { method: 'POST', body: { code: $('#portalDbxCode').value } });
    $('#portalDbxCode').value = ''; pt.meta = null;
    portalDbxFill(r);
    out.textContent = portalDocsTestText(r.test || { ok: true, mode: 'empresa', roots: [] }); out.className = r.test && !r.test.ok ? 'error' : 'ok-txt';
  } catch (err) { out.textContent = err.message; out.className = 'error'; }
};
$('#portalDbxOff').onclick = async () => {
  if (!(await dsConfirm({ titulo: 'Desconectar o Dropbox', texto: 'Desconectar o Dropbox da empresa? O portal volta a usar a pasta do Dropbox do backup. Nenhum arquivo é apagado.', confirmar: 'Desconectar' }))) return;
  try { portalDbxFill(await api('/api/portal/dbx/disconnect', { method: 'POST' })); pt.meta = null; $('#portalDbxMsg').textContent = 'Desconectado.'; } catch (err) { dsToast(err.message, 'danger'); }
};
$('#portalImpGo').onclick = async () => {
  const out = $('#portalImpMsg'); const file = $('#portalImpFile').files[0];
  if (!file) { out.textContent = 'Escolha a planilha .xlsx.'; out.className = 'error'; return; }
  const kind = $('#portalImpKind').value;
  if (!(await dsConfirm({ titulo: 'Importar planilha', texto: `Importar ${kind} de "${file.name}"? Quem já existe só ganha os dados que faltam.`, confirmar: 'Importar' }))) return;
  const fd = new FormData(); fd.append('kind', kind); fd.append('file', file);
  out.textContent = 'Importando… (pode levar alguns segundos)'; out.className = 'muted';
  try {
    const r = await api('/api/portal/import', { method: 'POST', body: fd });
    out.textContent = `✔ ${r.linhas_validas} cadastros com CPF/CNPJ válido: ${r.novos} novos, ${r.atualizados} completados, ${r.sem_mudanca} sem mudança. ${r.com_whatsapp} com WhatsApp, ${r.com_email} com e-mail. Ignorados: ${r.sem_documento_valido} sem CPF/CNPJ válido, ${r.repetidos_na_planilha} repetidos.`;
    out.className = 'ok-txt'; $('#portalImpFile').value = '';
  } catch (err) { out.textContent = err.message; out.className = 'error'; }
};
function portalMailFill(s) {
  const f = $('#portalCfg'); const m = s.mail || {};
  f.elements.smtp_host.value = m.host || ''; f.elements.smtp_port.value = m.port || 465; f.elements.smtp_user.value = m.user || '';
  f.elements.smtp_pass.value = ''; f.elements.smtp_pass.placeholder = m.has_password ? '•••••• (guardada; deixe vazio para manter)' : 'senha da caixa de e-mail';
  f.elements.smtp_from.value = m.from || ''; f.elements.smtp_from_name.value = m.from_name || '';
  if (f.elements.smtp_html_marca) f.elements.smtp_html_marca.checked = m.html_marca !== false; // 173
  $('#portalMailState').innerHTML = s.mail_ready ? '<span class="ok-txt">✔ Envio por e-mail configurado.</span>' : 'Envio por e-mail ainda não configurado (o código vai só pelo WhatsApp).';
}
$('#portalMailTest').onclick = async () => {
  const out = $('#portalMailTestMsg');
  out.textContent = 'Enviando…'; out.className = 'muted';
  try {
    const r = await api('/api/portal/mail/test', { method: 'POST', body: { to: $('#portalMailTo').value } });
    out.textContent = r.ok ? '✔ Enviado. Confira a caixa de entrada (e o spam).' : `✖ ${r.error}`;
    out.className = r.ok ? 'ok-txt' : 'error';
  } catch (err) { out.textContent = err.message; out.className = 'error'; }
};
$('#portalDocsTest').onclick = async () => {
  const out = $('#portalDocsTestMsg');
  out.textContent = 'Testando…'; out.className = 'muted';
  try {
    const r = await api('/api/portal/docs/test', { method: 'POST' });
    out.textContent = portalDocsTestText(r);
    out.className = r.ok ? 'ok-txt' : 'error';
  } catch (err) { out.textContent = err.message; out.className = 'error'; }
};
$('#portalCfg').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const saved = await api('/api/portal/settings', { method: 'PUT', body: {
      enabled: f.elements.enabled.checked, notify_whatsapp: f.elements.notify_whatsapp.checked, track_url: f.elements.track_url.value,
      login_enabled: f.elements.login_enabled.checked, docs_enabled: f.elements.docs_enabled.checked, docs_root: f.elements.docs_root.value,
      docs_root_clientes: f.elements.docs_root_clientes.value, docs_root_fornecedores: f.elements.docs_root_fornecedores.value, docs_show: f.elements.docs_show.value,
      mail: {
        host: f.elements.smtp_host.value, port: Number(f.elements.smtp_port.value || 465), secure: Number(f.elements.smtp_port.value || 465) === 465,
        user: f.elements.smtp_user.value, from: f.elements.smtp_from.value, from_name: f.elements.smtp_from_name.value,
        ...(f.elements.smtp_html_marca ? { html_marca: f.elements.smtp_html_marca.checked } : {}), // 173
        ...(f.elements.smtp_pass.value ? { password: f.elements.smtp_pass.value } : {}),
      },
    } });
    pt.meta = null;
    portalMailFill(saved); portalDbxFill(saved.dbx_company);
    $('#portalCfgMsg').textContent = 'Salvo ✔'; setTimeout(() => { $('#portalCfgMsg').textContent = ''; }, 2500);
  } catch (err) { $('#portalCfgMsg').textContent = err.message; }
};

// ---------- tempo real e selo do botão 📥
// ---------- pedidos de acesso à Minha conta (administradores liberam)
const ptPhone = (p) => { const d = String(p || '').replace(/^55/, ''); return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : (p || ''); };
const ptDoc = (d) => (String(d).length === 14 ? String(d).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : String(d).replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4'));
async function loadPortalAcc() {
  const box = $('#portalAccList');
  box.innerHTML = '<p class="muted">Carregando…</p>';
  let r;
  try { r = await api(`/api/portal/access?status=${$('#paStatus').value}`); } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
  $('#portalAccCount').textContent = r.pending; $('#portalAccCount').classList.toggle('hidden', !r.pending);
  if (!r.list.length) { box.innerHTML = `<p class="muted">${$('#paStatus').value === 'pendente' ? 'Nenhum pedido aguardando liberação.' : 'Nada por aqui.'}</p>`; return; }
  const ok = (v) => (v === true ? ' <span class="ok-txt">✔ confirmado</span>' : v === false ? ' <span class="muted">(da planilha antiga, não confirmado)</span>' : '');
  box.innerHTML = avisoTetoHtml(r, 'pedidos de acesso', 'Os que esperam há mais tempo vêm primeiro. Decida os que aparecem para os demais entrarem na lista.') + r.list.map((a) => `
    <div class="card pa-card" data-id="${a.id}" style="margin:10px 0;padding:12px;border:1px solid var(--line,#ddd);border-radius:10px">
      <div><b>${a.audience === 'fornecedor' ? '🤝 Fornecedor' : '👤 Cliente'} · ${esc(ptDoc(a.doc))}</b> <span class="muted">· pedido em ${fmtDT(a.verified_at || a.created_at)}</span>${a.status !== 'pendente' ? ` · <b>${esc(a.status_label)}</b> ${a.decided_by_name ? `por ${esc(a.decided_by_name)}` : ''} em ${fmtDT(a.decided_at)}${a.reason ? ` — ${esc(a.reason)}` : ''}` : ''}</div>
      <div class="grid two" style="margin-top:8px">
        <div><div class="muted small-note">NO CADASTRO DA SAL</div>
          <div>${esc(a.record.name || '—')}</div>
          <div>WhatsApp: ${a.record.phone ? esc(ptPhone(a.record.phone)) + ok(a.record.phone_ok) : '<span class="muted">nenhum</span>'}</div>
          <div>E-mail: ${a.record.email ? esc(a.record.email) + ok(a.record.email_ok) : '<span class="muted">nenhum</span>'}</div>
          <div class="muted small-note">${a.record.customer ? `Cliente no CRM${a.record.customer.imported ? ' (importado do sistema)' : ''}${a.record.customer.city ? ` · ${esc(a.record.customer.city)}/${esc(a.record.customer.state || '')}` : ''}` : a.record.supplier ? `Fornecedor (${esc(a.record.supplier.status)})` : 'Sem cadastro no CRM'} · ${a.record.requests} solicitação(ões) pelo site</div>
        </div>
        <div><div class="muted small-note">INFORMADO AGORA</div>
          <div>${esc(a.name || '—')}</div>
          <div>WhatsApp: ${a.phone ? esc(ptPhone(a.phone)) + (a.channel === 'whatsapp' ? ' <span class="ok-txt">✔ código confirmado</span>' : '') : '<span class="muted">não informou</span>'}${a.same_phone ? ' <small>(o mesmo do cadastro)</small>' : ''}</div>
          <div>E-mail: ${a.email ? esc(a.email) + (a.channel === 'email' ? ' <span class="ok-txt">✔ código confirmado</span>' : '') : '<span class="muted">não informou</span>'}</div>
          ${a.note ? `<div class="muted small-note">Obs.: ${esc(a.note)}</div>` : ''}
          <div>${a.files.length ? a.files.map((f) => `<a class="pt-att" href="/api/portal/access/${a.id}/file/${f.n}" target="_blank" rel="noopener">${f.mime.startsWith('image/') ? '🖼️' : '📄'} ${esc(f.name)} <small>${ptSize(f.size)}</small></a>`).join(' ') : '<span class="muted small-note">Sem foto do documento</span>'}</div>
        </div>
      </div>
      ${a.status === 'pendente' ? `<div style="margin-top:10px"><button class="btn primary small" data-pa-ok>✅ Liberar acesso</button> <button class="btn small" data-pa-no>Recusar</button> <span class="muted" data-pa-msg></span></div>` : ''}
    </div>`).join('');
  box.querySelectorAll('[data-pa-ok]').forEach((b) => (b.onclick = async () => {
    const card = b.closest('[data-id]');
    if (!(await dsConfirm({ titulo: 'Liberar acesso', texto: 'Liberar o acesso? O WhatsApp/e-mail informado passa a valer no cadastro e a pessoa recebe o aviso.', confirmar: '✅ Liberar acesso' }))) return;
    try { const x = await api(`/api/portal/access/${card.dataset.id}/approve`, { method: 'POST' }); toast(x.notified ? '✅ Acesso liberado e pessoa avisada' : '✅ Acesso liberado (não foi possível enviar o aviso; avise a pessoa)'); loadPortalAcc(); refreshPortalBadge(); } catch (err) { $('[data-pa-msg]', card).textContent = err.message; }
  }));
  box.querySelectorAll('[data-pa-no]').forEach((b) => (b.onclick = async () => {
    const card = b.closest('[data-id]');
    const reason = await dsPrompt({ titulo: 'Recusar acesso', rotulo: 'Motivo da recusa', dica: 'Vai na mensagem para a pessoa; pode deixar em branco.', obrigatorio: false, confirmar: 'Recusar' });
    if (reason === null) return;
    try { await api(`/api/portal/access/${card.dataset.id}/reject`, { method: 'POST', body: { reason } }); toast('Pedido recusado'); loadPortalAcc(); refreshPortalBadge(); } catch (err) { $('[data-pa-msg]', card).textContent = err.message; }
  }));
}
$('#paStatus').onchange = loadPortalAcc;

function portalLive({ event, request, doc, access, signup }) {
  if (event === 'precadastro') { toast(`🆕 Pré-cadastro pelo site: ${signup?.name || ''} (${signup?.audience === 'fornecedor' ? 'fornecedor — aprove em Fornecedores' : 'cliente — está no CRM'})`); if (signup?.audience === 'fornecedor') refreshPortalBadge(); return; }
  if (event === 'acesso') {
    toast(`🔑 Pedido de acesso ao site: ${access?.name || ''}`);
    refreshPortalBadge();
    if ($('#portalDlg').open && !$('#portalAcc').classList.contains('hidden')) loadPortalAcc();
    return;
  }
  if (event === 'documento') { toast(`📎 ${doc?.name || (doc?.audience === 'fornecedor' ? 'Fornecedor' : 'Cliente')} enviou ${(doc?.files || []).length} documento(s) para a pasta no Dropbox`); return; }
  refreshPortalBadge();
  if (event === 'nova') toast(`📥 Nova solicitação do site: ${request.type_label}`);
  if (!$('#portalDlg').open) return;
  if (pt.cur && pt.cur.id === request.id && !$('#portalDetail').classList.contains('hidden')) {
    if (event === 'resposta') openPortalDetail(request.id);
  } else if (!$('#portalList').classList.contains('hidden')) loadPortalList();
}
async function refreshPortalBadge() {
  try {
    if (!state.me) return;
    const s = await api('/api/portal/summary');
    const n = s.nao_lidas || s.atrasadas || s.acessos_pendentes;
    $('#portalBadge').textContent = n; $('#portalBadge').classList.toggle('hidden', !n);
    $('#portalBadge').classList.toggle('pt-badge-late', !!s.atrasadas && !s.nao_lidas);
  } catch { $('#btnPortal').classList.add('hidden'); } // sem permissão: esconde o botão
}
setInterval(refreshPortalBadge, 60000);
setTimeout(refreshPortalBadge, 2500);

// ============================================================== 🚗 Frota
// Veículos, manutenções, com quem está cada carro, revisões e vencimentos. docs/FROTA.md
const fr = { meta: null, cur: null };
const frD = (s) => (s ? s.split('-').reverse().join('/') : '—');
const frKm = (n) => (n == null ? '—' : `${Number(n).toLocaleString('pt-BR')} km`);
const frLevel = { vencido: 'fr-al-late', proximo: 'fr-al-soon', info: 'fr-al-info' };
const frAlerts = (list) => (list || []).map((a) => `<span class="fr-al ${frLevel[a.level] || ''}">${esc(a.text)}</span>`).join(' ');
const frCar = (v) => `<b>${esc(v.plate)}</b> <span class="muted">${esc([v.brand, v.model, v.year].filter(Boolean).join(' '))}</span>`;

function frPane(id) {
  const tab = { frDetail: 'frList', frForm: 'frList', fmDetail: 'frMultas', fmForm: 'frMultas', viForm: 'frList', viDetail: 'frList' }[id] || id;
  $$('#frotaTabs button').forEach((b) => b.classList.toggle('active', b.dataset.fpane === tab));
  $$('#frotaDlg .fr-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
  $('#frotaDlg').scrollTop = 0;
}
async function frotaMeta() {
  if (fr.meta) return fr.meta;
  fr.meta = await api('/api/frota/meta');
  $$('#frotaDlg .fr-profit-only').forEach((el) => el.classList.toggle('hidden', !fr.meta.can_profit));
  $$('#frotaDlg .fr-os-only').forEach((el) => el.classList.toggle('hidden', !fr.meta.can_os)); // 🔧 Ordens de serviço (public/manutencao.js)
  $$('#frotaDlg .fr-sin-only').forEach((el) => el.classList.toggle('hidden', !fr.meta.can_sin)); // 🛡️ Sinistros e seguros (public/sinistros.js)
  $$('#frotaDlg .fr-log-only').forEach((el) => el.classList.toggle('hidden', !fr.meta.can_log)); // 🚚 Entregas e retiradas (public/combustivel.js)
  $$('#frotaDlg .fr-ass-only').forEach((el) => el.classList.toggle('hidden', !fr.meta.can_ass)); // 🆘 Assistência 24h (public/assistencia.js)
  $('#frStatus').insertAdjacentHTML('beforeend', Object.entries(fr.meta.status).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join(''));
  $$('#frotaDlg .fr-edit-only').forEach((el) => el.classList.toggle('hidden', !fr.meta.can_edit));
  if (fr.meta.restricted) $$('#frotaTabs [data-fpane="frImport"]').forEach((el) => el.classList.add('hidden')); // M07: restrito não importa a planilha da frota (o servidor recusa)
  return fr.meta;
}
async function openFrota() {
  try { await frotaMeta(); } catch (err) { return dsToast(err.message, 'danger'); }
  if (!$('#frotaDlg').open) $('#frotaDlg').showModal();
  frPane('frList'); loadFrotaList();
}
$('#btnFrota').onclick = () => openFrota();
$('#frotaTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fpane]'); if (!b) return;
  frPane(b.dataset.fpane);
  ({ frList: loadFrotaList, frPend: loadFrotaPend, frAgenda: loadFrotaAgenda, frMultas: loadMultas, frRent: loadRent, frOS: () => window.osOnPane?.(), frSin: () => window.sinOnPane?.(), frComb: () => window.clOnPane?.(), frLog: () => window.logOnPane?.(), frAss: () => window.assOnPane?.() })[b.dataset.fpane]?.();
});
let frT;
$('#frSearch').addEventListener('input', () => { clearTimeout(frT); frT = setTimeout(loadFrotaList, 300); });
$('#frStatus').addEventListener('change', () => loadFrotaList());
$('#frAlert').addEventListener('change', () => loadFrotaList());
$('#frAgFrom').addEventListener('change', () => loadFrotaAgenda());
$('#frAgDays').addEventListener('change', () => loadFrotaAgenda());

async function loadFrotaList() {
  try {
    const [s, { list }] = await Promise.all([
      api('/api/frota/resumo'),
      api(`/api/frota/veiculos?q=${encodeURIComponent($('#frSearch').value)}&status=${$('#frStatus').value}&alert=${$('#frAlert').checked ? 'sim' : ''}`),
    ]);
    frBadge(s);
    // 134: indicadores no padrão .ds-kpi (clicar filtra a lista pela situação)
    const card = (n, label, st, extra = '') => `<button type="button" class="ds-kpi fr-kpi fr-kpi-${st || 'total'} ${extra}" data-fr-st="${st}"><span class="ds-kpi-label">${label}</span><strong class="ds-kpi-value ds-num">${n}</strong></button>`;
    $('#frCards').className = 'ds-kpis fr-kpis';
    $('#frCards').innerHTML = card(s.total, 'Na frota', '') + card(s.disponivel, 'Disponíveis', 'disponivel') + card(s.locado, 'Locados', 'locado')
      + card(s.reservado, 'Reservados', 'reservado') + card(s.manutencao, 'Em manutenção', 'manutencao') + (s.sinistrado ? card(s.sinistrado, 'Sinistrados', 'sinistrado', 'fr-card-alert') : '') + card(s.pendencias, 'Pendências', 'alert', s.pendencias ? 'fr-card-alert' : '');
    const wrap = $('#frTable').parentElement; wrap.classList.add('ds-table-wrap'); $('#frTable').className = 'ds-table fr-mcards';
    if (!list.length) {
      const filtro = $('#frSearch').value || $('#frStatus').value || $('#frAlert').checked;
      $('#frTable').innerHTML = '<tbody><tr><td data-fr-empty></td></tr></tbody>';
      return dsEmpty($('[data-fr-empty]', $('#frTable')), filtro ? { icone: '🔎', titulo: 'Nenhum veículo com esse filtro', texto: 'Limpe a busca ou escolha outra situação.' }
        : fr.meta?.restricted ? { icone: '🚗', titulo: 'Nenhum carro das suas unidades ainda' }
          : { icone: '🚗', titulo: 'Nenhum veículo cadastrado ainda', texto: 'Cadastre um a um ou importe a planilha do sistema de locação na aba 📤 Importar planilha.', acao: fr.meta?.can_edit ? { rotulo: '➕ Cadastrar veículo', onClick: () => frotaForm(null) } : null });
    }
    $('#frTable').innerHTML = `<thead><tr><th>Placa</th><th>Veículo</th><th>Situação</th><th>Com quem</th><th class="ds-num">Km</th><th>Próxima revisão</th><th>Pendências</th></tr></thead><tbody>` + list.map((v) => `
      <tr class="fr-row" data-id="${v.id}" tabindex="0">
        <td data-l="Placa"><b class="fr-plate">${esc(v.plate)}</b></td>
        <td data-l="Veículo">${esc([v.brand, v.model, v.version].filter(Boolean).join(' '))} ${v.year ? `<small class="muted">${v.year}</small>` : ''}${v.unit_name || v.unit ? `<br><small class="muted">📍 ${esc(v.unit_name || v.unit)}</small>` : ''}</td>
        <td data-l="Situação"><span class="fr-st fr-st-${v.status}">${esc(v.status_label)}</span></td>
        <td data-l="Com quem">${v.with ? `${esc(v.with.customer_name || '—')}<br><small class="muted">${frD(v.with.start_date)}${v.with.end_date ? ` → ${frD(v.with.end_date)}` : ''}</small>` : '<span class="muted">—</span>'}</td>
        <td data-l="Km" class="ds-num">${frKm(v.km)}</td>
        <td data-l="Próxima revisão">${v.next_revision ? `${v.next_revision.km != null ? frKm(v.next_revision.km) : ''}${v.next_revision.date ? `<br><small class="muted">até ${frD(v.next_revision.date)}</small>` : ''}` : '<span class="muted">—</span>'}</td>
        <td data-l="Pendências">${frAlerts(v.alerts.filter((a) => a.level !== 'info')) || '<span class="muted">—</span>'}</td>
      </tr>`).join('') + '</tbody>';
    window.frListAfter?.(list); // 141: seleção para ações em lote e exportação CSV (public/frota-r2.js)
  } catch (err) { $('#frTable').innerHTML = '<tbody><tr><td data-fr-err></td></tr></tbody>'; dsError($('[data-fr-err]', $('#frTable')), err, loadFrotaList); }
}
$('#frCards').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fr-st]'); if (!b) return;
  const st = b.dataset.frSt;
  $('#frAlert').checked = st === 'alert';
  $('#frStatus').value = st === 'alert' ? '' : st;
  loadFrotaList();
});
$('#frTable').addEventListener('click', (e) => { const tr = e.target.closest('.fr-row'); if (tr) openFrotaVehicle(Number(tr.dataset.id)); });
$('#frTable').addEventListener('keydown', (e) => { const tr = e.target.closest('.fr-row'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openFrotaVehicle(Number(tr.dataset.id)); } }); // 134: teclado

function frBadge(s) {
  const n = s.pendencias + (s.multas_prazo || 0);
  $('#fmCount').textContent = s.multas_prazo || 0; $('#fmCount').classList.toggle('hidden', !s.multas_prazo);
  $('#frotaBadge').textContent = n; $('#frotaBadge').classList.toggle('hidden', !n);
  $('#frPendCount').textContent = s.pendencias; $('#frPendCount').classList.toggle('hidden', !s.pendencias);
}
async function refreshFrotaBadge() {
  try { if (state.me) frBadge(await api('/api/frota/resumo')); } catch { $('#btnFrota').classList.add('hidden'); } // sem permissão: esconde o botão
}
setTimeout(refreshFrotaBadge, 3000);
setInterval(refreshFrotaBadge, 300000);

async function loadFrotaPend() {
  try {
    const { list } = await api('/api/frota/veiculos?alert=sim');
    const order = { vencido: 0, proximo: 1 };
    const items = list.flatMap((v) => v.alerts.filter((a) => a.level !== 'info').map((a) => ({ v, a }))).sort((x, y) => order[x.a.level] - order[y.a.level] || (x.v.plate < y.v.plate ? -1 : 1));
    if (!items.length) return dsEmpty($('#frPendList'), { icone: '✅', titulo: 'Nenhuma pendência na frota', texto: 'Revisões, documentos e devoluções estão em dia.' });
    $('#frPendList').innerHTML = `<div class="ds-table-wrap"><table class="ds-table fr-mcards"><thead><tr><th>Veículo</th><th>Pendência</th><th>Situação</th></tr></thead><tbody>${items.map(({ v, a }) => `
      <tr class="fr-row" data-id="${v.id}"><td data-l="Veículo">${frCar(v)}</td><td data-l="Pendência">${frAlerts([a])}</td><td data-l="Situação"><span class="fr-st fr-st-${v.status}">${esc(v.status_label)}</span>${v.with ? ` <small class="muted">${esc(v.with.customer_name || '')}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  } catch (err) { dsError($('#frPendList'), err, loadFrotaPend); }
}
$('#frPendList').addEventListener('click', (e) => { const tr = e.target.closest('.fr-row'); if (tr) openFrotaVehicle(Number(tr.dataset.id)); });

async function loadFrotaAgenda() {
  try {
    const a = await api(`/api/frota/agenda?from=${$('#frAgFrom').value}&days=${$('#frAgDays').value}`);
    const icon = { saida: '🔑 Saída', devolucao: '↩️ Devolução', manutencao: '🔧 Manutenção' };
    if (!a.items.length) return dsEmpty($('#frAgList'), { icone: '📅', titulo: 'Nada agendado', texto: `Sem saídas, devoluções ou manutenções de ${frD(a.from)} a ${frD(a.to)}.` });
    $('#frAgList').innerHTML = `<div class="ds-table-wrap"><table class="ds-table fr-mcards"><thead><tr><th>Data</th><th>O quê</th><th>Veículo</th><th>Quem / onde</th></tr></thead><tbody>${a.items.map((x) => `
      <tr class="fr-row" data-id="${x.vehicle_id}"><td data-l="Data">${frD(x.date)}${x.late ? ' <span class="ds-badge danger">⏰ atrasada</span>' : ''}</td><td data-l="O quê">${icon[x.kind]}<br><small class="muted">${esc(x.label || '')}</small></td><td data-l="Veículo">${frCar(x)}</td><td data-l="Quem / onde">${esc(x.who || '—')}</td></tr>`).join('')}</tbody></table></div>`;
  } catch (err) { dsError($('#frAgList'), err, loadFrotaAgenda); }
}
$('#frAgList').addEventListener('click', (e) => { const tr = e.target.closest('.fr-row'); if (tr) openFrotaVehicle(Number(tr.dataset.id)); });

$('#frImportForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const dry = e.submitter?.value === '1';
  fd.append('dry_run', dry ? '1' : '0');
  $('#frImportRes').innerHTML = '<p class="muted">Lendo a planilha…</p>';
  try {
    const r = await api('/api/frota/importar', { method: 'POST', body: fd });
    $('#frImportRes').innerHTML = `<div class="kpis">${dashKpi('Linhas lidas', r.lidas)}${dashKpi(dry ? 'Seriam cadastrados' : 'Cadastrados', r.novos)}${dashKpi(dry ? 'Seriam completados' : 'Completados', r.atualizados)}${dashKpi('Sem placa válida', r.sem_placa, '', r.sem_placa ? 'alert' : '')}</div>
      <p class="muted small-note">Colunas reconhecidas: ${esc(r.colunas.join(', '))}.${r.ignorados.length ? ` Placas não reconhecidas: ${esc(r.ignorados.join(', '))}.` : ''}</p>
      ${r.limite_plano ? `<p class="pt-late">${esc(r.limite_plano)}</p>` : ''}${dry ? '<p>Se estiver certo, clique em <b>📤 Importar</b>.</p>' : '<p>✅ Importação concluída.</p>'}`; // 127: limite do plano do licenciado
    if (!dry) refreshFrotaBadge();
  } catch (err) { $('#frImportRes').innerHTML = `<p class="pt-late">${esc(err.message)}</p>`; }
});

// ---------------------------------------------------------------- detalhe do veículo
async function openFrotaVehicle(id) {
  try { await frotaMeta(); if (!$('#frotaDlg').open) $('#frotaDlg').showModal(); fr.cur = await api(`/api/frota/veiculos/${id}`); } catch (err) { return dsToast(err.message, 'danger'); }
  renderFrotaVehicle();
}
function renderFrotaVehicle() {
  const v = fr.cur; const m = fr.meta; const ed = m.can_edit;
  const open = v.uses.find((u) => !u.returned_at && u.kind !== 'reserva') || v.uses.find((u) => !u.returned_at);
  const opt = (o, sel) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const info = (l, x) => `<div class="fr-info-i"><small class="muted">${l}</small><span>${x ?? '—'}</span></div>`;
  // 134: ficha organizada — topo com foto e dados principais; seções em abas (o conteúdo continua todo na página, as caixas dos outros módulos seguem nos mesmos lugares)
  const lastRev = [v.last_rev_date ? frD(v.last_rev_date) : '', v.last_rev_km != null ? frKm(v.last_rev_km) : ''].filter(Boolean).join(' · ') || '—';
  const tab = (k, l) => `<button type="button" class="ds-tab ${fr.vtab === k ? 'active' : ''}" data-fr-vtab="${k}" role="tab" aria-selected="${fr.vtab === k}">${l}</button>`;
  const panel = (k, html) => `<section class="ds-tabpanel fr-vpanel ${fr.vtab === k ? '' : 'hidden'}" data-fr-vpanel="${k}" role="tabpanel">${html}</section>`;
  if (!fr.vtab || fr.vtabFor !== v.id) { fr.vtab = 'resumo'; fr.vtabFor = v.id; }
  $('#frDetail').innerHTML = `
    <p class="fr-back"><button type="button" class="btn small" data-fr-back>← Voltar à lista</button></p>
    <header class="ds-card fr-hero">
      <div class="fr-hero-photo" data-fr-photo aria-hidden="true"><span>🚗</span></div>
      <div class="fr-hero-main">
        <div class="fr-hero-title"><span class="fr-plate fr-plate-big">${esc(v.plate)}</span> <span class="fr-st fr-st-${v.status}">${esc(v.status_label)}</span></div>
        <h3 class="ds-h2">${esc([v.brand, v.model, v.version].filter(Boolean).join(' ') || 'Veículo')} ${v.year ? `<span class="muted">${v.year}</span>` : ''}</h3>
        <p class="fr-hero-meta muted">${[v.unit_name ? `📍 ${esc(v.unit_name)}` : '', v.category ? esc(v.category) : '', v.color ? esc(v.color) : ''].filter(Boolean).join(' · ') || '—'}</p>
        <div class="fr-hero-alerts">${frAlerts(v.alerts) || '<span class="ds-badge ok">✓ Sem pendências</span>'}</div>
        <p class="fr-actions">${ed ? '<button type="button" class="btn" data-fr-edit>✏️ Editar dados</button> ' : ''}<button type="button" class="btn" data-tk-new data-tk-type="placa" data-tk-ref="${esc(v.plate)}" data-tk-title="${esc(v.plate)}: ">📋 Criar tarefa</button>${ed ? ' <button type="button" class="btn" data-fr-insp>📸 Fazer vistoria</button>' : ''}</p>
      </div>
      <div class="ds-kpis fr-hero-kpis">
        <div class="ds-kpi"><span class="ds-kpi-label">Km atual</span><strong class="ds-kpi-value ds-num">${frKm(v.km)}</strong>${v.km_at ? `<span class="ds-kpi-delta muted">em ${fmtDT2(v.km_at)}</span>` : ''}</div>
        <div class="ds-kpi"><span class="ds-kpi-label">Próxima revisão</span><strong class="ds-kpi-value ds-num">${v.next_revision?.km != null ? frKm(v.next_revision.km) : v.next_revision?.date ? frD(v.next_revision.date) : '—'}</strong>${v.next_revision?.km != null && v.next_revision?.date ? `<span class="ds-kpi-delta muted">ou ${frD(v.next_revision.date)}</span>` : ''}</div>
        <div class="ds-kpi"><span class="ds-kpi-label">${open ? (open.kind === 'reserva' ? 'Reservado para' : 'Está com') : 'Onde está'}</span><strong class="ds-kpi-value fr-kpi-txt">${open ? esc(open.customer_name || '—') : 'Na locadora'}</strong>${open?.end_date ? `<span class="ds-kpi-delta muted">volta ${frD(open.end_date)}</span>` : ''}</div>
        <div class="ds-kpi"><span class="ds-kpi-label">Gasto com manutenção</span><strong class="ds-kpi-value ds-num">${money(v.cost_total_cents)}</strong></div>
      </div>
    </header>
    <nav class="ds-tabs fr-vtabs" role="tablist" aria-label="Seções da ficha do veículo">
      ${tab('resumo', '📋 Dados')}${tab('uso', '🔑 Locação e uso')}${tab('vist', '📸 Vistorias')}${tab('manut', '🔧 Manutenção')}${tab('docs', '📄 Documentos e custos')}${tab('hist', '🗂️ Histórico')}
    </nav>
    ${panel('resumo', `
    <div class="ds-section"><h4 class="ds-section-title">Dados do veículo</h4>
    <div class="fr-info">
      ${info('Km atual', `${frKm(v.km)}${v.km_at ? ` <small class="muted">em ${fmtDT2(v.km_at)}</small>` : ''}`)}
      ${info('Última revisão', lastRev)}
      ${info('Próxima revisão', v.next_revision ? `${v.next_revision.km != null ? frKm(v.next_revision.km) : ''} ${v.next_revision.date ? `${v.next_revision.km != null ? 'ou ' : ''}${frD(v.next_revision.date)}` : ''}` : '—')}
      ${info('Revisão a cada', `${frKm(v.rev_every_km || m.default_rev.km)} ou ${v.rev_every_months || m.default_rev.months} meses`)}
      ${info('IPVA', frD(v.ipva_due))}${info('Licenciamento', frD(v.licensing_due))}${info('Seguro', frD(v.insurance_due))}
      ${info('Cor', esc(v.color || '—'))}${info('Categoria', esc(v.category || '—'))}${info('Unidade', esc(v.unit_name || '—'))}${v.unit ? info('Filial (planilha)', esc(v.unit)) : ''}
      ${info('Renavam', esc(v.renavam || '—'))}${info('Chassi', esc(v.chassis || '—'))}
      ${info('Gasto com manutenção', money(v.cost_total_cents))}
    </div>
    ${v.notes ? `<p class="small-note" style="white-space:pre-wrap">${esc(v.notes)}</p>` : ''}</div>`)}
    ${panel('uso', `
    <div class="ds-section"><h4 class="ds-section-title">Com quem está</h4>
    ${open ? `<p>${open.kind === 'reserva' ? '📌 Reservado para' : '🔑 Está com'} <b>${esc(open.customer_name || '—')}</b> (${esc(open.kind_label)}) desde ${frD(open.start_date)}${open.end_date ? `, devolução prevista ${frD(open.end_date)}` : ''}${open.km_out != null ? ` · saiu com ${frKm(open.km_out)}` : ''}${open.contract_ref ? ` · contrato ${esc(open.contract_ref)}` : ''}</p>` : '<p class="muted">Está na locadora.</p>'}
    ${ed && open ? `<form class="rep-filters fr-form" data-fr-ret="${open.id}">
        <strong>${open.kind === 'reserva' ? 'Cancelar / encerrar reserva' : 'Registrar devolução'}</strong>
        <label>Data <input type="date" name="returned_at" value="${m.today}" /></label>
        <label>Km na devolução <input name="km_in" inputmode="numeric" placeholder="${open.km_out ?? ''}" /></label>
        <label>Volta para <select name="set_status"><option value="disponivel">Disponível</option><option value="manutencao">Manutenção</option></select></label>
        <label>Observação <input name="notes" placeholder="Avaria, combustível, limpeza…" /></label>
        <label title="Total da locação (para a rentabilidade por carro)">Valor da locação (R$) <input name="amount" inputmode="decimal" placeholder="${open.amount_cents != null ? (open.amount_cents / 100).toFixed(2).replace('.', ',') : '0,00'}" /></label>
        <button class="btn primary">Registrar</button></form>` : ''}
    <div data-fr-caucao></div>
    ${ed && (!open || open.kind === 'reserva') ? `<details class="fr-box"><summary>🔑 Registrar saída ou reserva</summary><form class="pt-new fr-form" data-fr-use>
        <div class="rep-filters">
          <label>Tipo <select name="kind">${opt(m.use_kinds, 'locacao')}</select></label>
          <label>Saída <input type="date" name="start_date" value="${m.today}" /></label>
          <label>Devolução prevista <input type="date" name="end_date" /></label>
          <label>Km na saída <input name="km_out" inputmode="numeric" placeholder="${v.km ?? ''}" /></label>
        </div>
        <div class="rep-filters">
          <label>Cliente / responsável <input name="customer_name" ${open ? `value="${esc(open.customer_name || '')}"` : ''} /></label>
          <label>CPF/CNPJ <input name="doc" inputmode="numeric" /></label>
          <label>WhatsApp <input name="phone" inputmode="tel" /></label>
          <label>Contrato / reserva nº <input name="contract_ref" /></label>
          <label title="Total da locação (para a rentabilidade por carro)">Valor da locação (R$) <input name="amount" inputmode="decimal" placeholder="0,00" /></label>
        </div>
        <div data-fr-ck></div>
        <label>Observação <input name="notes" /></label>
        <p><button class="btn primary">Registrar</button></p></form></details>` : ''}</div>
    <div class="ds-section"><h4 class="ds-section-title">Histórico de uso</h4>
    ${v.uses.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Tipo</th><th>Quem</th><th>Saída</th><th>Devolução</th><th>Km</th><th>Valor</th></tr>${v.uses.map((u) => `
      <tr><td>${esc(u.kind_label)}</td><td>${esc(u.customer_name || '—')}${u.contract_ref ? `<br><small class="muted">${esc(u.contract_ref)}</small>` : ''}${u.reservation_code ? `<br><small class="muted">🔗 ${esc(u.reservation_code)}</small>` : ''}${u.link_justification ? `<br><small class="muted" title="Saída sem pedido de reserva">⚠️ ${esc(u.link_justification)}</small>` : ''}</td><td>${frD(u.start_date)}</td>
      <td>${u.returned_at ? frD(u.returned_at) : `<span class="muted">prevista ${frD(u.end_date)}</span>`}</td><td>${frKm(u.km_out)}${u.km_in != null ? ` → ${frKm(u.km_in)}` : ''}</td><td>${u.amount_cents != null ? money(u.amount_cents) : '—'}</td></tr>`).join('')}</table></div>` : '<p class="muted">Sem registros.</p>'}</div>`)}
    ${panel('vist', `
    <div class="ds-section"><h4 class="ds-section-title">📸 Vistorias</h4>
    ${ed ? '<p><button type="button" class="btn primary" data-fr-insp>📸 Fazer vistoria</button></p>' : ''}
    <div data-fr-insps><div class="ds-skeleton" style="height:48px"></div></div></div>`)}
    ${panel('manut', `
    <div data-fr-os></div>
    <div class="ds-section"><h4 class="ds-section-title">Manutenções</h4>
    ${ed ? `<details class="fr-box"><summary>🔧 Lançar manutenção</summary><form class="pt-new fr-form" data-fr-serv>
        <div class="rep-filters">
          <label>Tipo <select name="kind">${opt(m.service_kinds, 'revisao')}</select></label>
          <label>Situação <select name="status">${opt(m.service_status, 'feita')}</select></label>
          <label>Data <input type="date" name="date" value="${m.today}" /></label>
          <label>Km <input name="km" inputmode="numeric" placeholder="${v.km ?? ''}" /></label>
          <label>Valor (R$) <input name="cost" inputmode="decimal" placeholder="0,00" /></label>
        </div>
        <div class="rep-filters"><label>Oficina / fornecedor <input name="supplier_name" /></label>
          <label>Carro fica <select name="set_status"><option value="">Como está (${esc(v.status_label)})</option><option value="manutencao">Em manutenção</option><option value="disponivel">Disponível</option></select></label></div>
        <label>O que foi feito <textarea name="description" rows="2"></textarea></label>
        <p class="muted small-note">Revisão feita passa a ser a "última revisão" e o sistema calcula a próxima.</p>
        <p><button class="btn primary">Lançar</button></p></form></details>` : ''}
    ${v.services.length ? `<div class="ds-table-wrap"><table class="ds-table"><tr><th>Data</th><th>Tipo</th><th>Km</th><th>O que / onde</th><th class="ds-num">Valor</th><th>Situação</th></tr>${v.services.map((s) => `
      <tr><td>${frD(s.date)}</td><td>${esc(s.kind_label)}</td><td>${frKm(s.km)}</td><td>${esc(s.description || '')}${s.supplier_name ? `<br><small class="muted">${esc(s.supplier_name)}</small>` : ''}</td><td class="ds-num">${money(s.cost_cents)}</td>
      <td>${esc(s.status_label)}${ed && s.status === 'agendada' ? ` <button type="button" class="link" data-fr-done="${s.id}">marcar feita</button> · <button type="button" class="link" data-fr-cancel="${s.id}">cancelar</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma manutenção lançada.</p>'}</div>
    <div data-fr-cuidados></div>`)}
    ${panel('docs', `
    <div data-fr-gestao></div>
    <div data-fr-comb></div>
    <div data-fr-sin></div>
    <div data-fr-owner></div>`)}
    ${panel('hist', `
    ${v.fines?.length ? `<h4 class="dash-h">Multas</h4><ul class="fr-links">${v.fines.map((x) => `<li><button type="button" class="link" data-fr-fine="${x.id}">🧾 ${frD(x.infraction_date)}</button> ${esc(x.description || x.ait || '')} · ${money(x.amount_cents)} <small class="muted">${esc((fm.meta?.status || {})[x.status] || x.status)}</small></li>`).join('')}</ul>` : ''}
    ${v.requests.length || v.maintenance_requests.length ? `<h4 class="dash-h">Pedidos com esta placa</h4><ul class="fr-links">
      ${v.requests.map((r) => `<li><button type="button" class="link" data-fr-req="${r.id}">📥 ${esc(r.protocol)}</button> ${esc(r.summary || '')} <small class="muted">${fmtDT2(r.created_at)}</small></li>`).join('')}
      ${v.maintenance_requests.map((r) => `<li>🔧 ${esc(r.protocol || '')} ${esc(r.category || '')}: ${esc(r.problem || '')} ${r.km ? `<small class="muted">(${frKm(r.km)})</small>` : ''} <small class="muted">${fmtDT2(r.created_at)}</small></li>`).join('')}</ul>` : ''}
    ${!v.fines?.length && !v.requests.length && !v.maintenance_requests.length ? '<div data-fr-hist-empty></div>' : ''}`)}`;
  frPane('frDetail');
  if (fr.meta.can_os) window.osVehicleBox?.(v, $('[data-fr-os]', $('#frDetail'))); // histórico de OS do carro (public/manutencao.js)
  if (fr.meta.can_sin) window.sinVehicleBox?.(v, $('[data-fr-sin]', $('#frDetail'))); // sinistros e apólices do carro (public/sinistros.js)
  window.ptOwnerBox?.(v, $('[data-fr-owner]', $('#frDetail')), fr.meta.can_edit); // proprietário/investidor do carro (public/portais.js)
  window.clVehicleBox?.(v, $('[data-fr-comb]', $('#frDetail'))); // últimos abastecimentos e consumo (public/combustivel.js)
  window.fgVehicleBox?.(v, $('[data-fr-gestao]', $('#frDetail'))); // 087: plano preventivo, documentos, chaves, TCO e linha do tempo (public/frota-gestao.js)
  window.fcVehicleBox?.(v, $('[data-fr-cuidados]', $('#frDetail'))); // 101: pneus, recall e garantias do carro (public/frota-cuidados.js)
  window.ckSaidaBox?.(v, $('[data-fr-use]', $('#frDetail'))); // saída ligada ao pedido de reserva/contrato (public/contratos-extra.js)
  window.caucaoBox?.(v, open, $('[data-fr-caucao]', $('#frDetail'))); // 085: caução no cartão / manual da saída (public/contratos-extra.js)
  window.frFichaAfter?.(v, $('#frDetail')); // 141: foto própria, imprimir ficha (public/frota-r2.js)
  const he = $('[data-fr-hist-empty]', $('#frDetail')); if (he) dsEmpty(he, { icone: '🗂️', titulo: 'Sem multas nem pedidos com esta placa' });
  api(`/api/frota/veiculos/${v.id}/vistorias`).then(({ list }) => {
    const box = $('[data-fr-insps]', $('#frDetail')); if (!box) return;
    frHeroPhoto(v, list); // 134: foto da última vistoria no topo da ficha
    // 184: no celular cada vistoria vira um cartão (fr-mcards), sem rolagem lateral; ✍️ = assinada pelo cliente
    box.innerHTML = list.length ? `<div class="ds-table-wrap"><table class="ds-table fr-mcards vi184-insps"><thead><tr><th>Quando</th><th>Tipo</th><th>Km</th><th>Combustível</th><th>Fotos</th><th>Checklist</th></tr></thead><tbody>${list.map((i) => `
      <tr class="fr-row" data-insp="${i.id}"><td data-l="Quando">${fmtDT2(i.created_at)}</td><td data-l="Tipo">${esc(i.kind_label)}${i.sent_at ? ' <small title="Enviada ao cliente">📲</small>' : ''}${i.signature === 'assinada' ? ' <small title="Assinada pelo cliente">✍️</small>' : ''}</td><td data-l="Km">${frKm(i.km)}</td><td data-l="Combustível">${esc(i.fuel_label || '—')}</td><td data-l="Fotos">${i.photos}</td><td data-l="Checklist">${i.problems ? `<span class="fr-al fr-al-soon">${i.problems} observação(ões)</span>` : 'OK'}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="ds-empty"><div class="ds-empty-icon" aria-hidden="true">📸</div><div class="ds-empty-title">Nenhuma vistoria</div><div>Faça na saída e na devolução: o sistema compara as duas.</div></div>';
  }).catch((err) => { const box = $('[data-fr-insps]', $('#frDetail')); if (box) dsError(box, err); });
}
/** 134: foto do carro no topo da ficha = foto lateral/frente da vistoria mais recente que tenha fotos (nada novo no servidor). */
async function frHeroPhoto(v, list) {
  if (v.photo_at) return; // 141: o carro tem foto própria (public/frota-r2.js)
  const last = (list || []).find((i) => i.photos > 0); if (!last) return;
  try {
    const insp = await api(`/api/frota/vistorias/${last.id}`);
    const ph = ['lateral_esq', 'lateral_dir', 'frente', 'traseira'].map((p) => insp.photos.find((x) => x.position === p)).find(Boolean) || insp.photos[0];
    const box = $('[data-fr-photo]', $('#frDetail')); if (!ph || !box || fr.cur?.id !== v.id) return;
    box.innerHTML = `<img src="/api/frota/fotos/${ph.id}" alt="Foto do veículo ${esc(v.plate)} (${esc(ph.position_label || '')})" loading="lazy" />`;
    box.title = `Vistoria de ${fmtDT2(insp.created_at)}`;
  } catch { /* sem foto: fica o ícone */ }
}
const frSend = async (fn) => { try { fr.cur = await fn(); toast('Salvo'); renderFrotaVehicle(); refreshFrotaBadge(); } catch (err) { dsToast(err.message, 'danger'); } };
$('#frDetail').addEventListener('click', (e) => {
  const t = e.target;
  const vt = t.closest('[data-fr-vtab]');
  if (vt) { fr.vtab = vt.dataset.frVtab; $$('#frDetail [data-fr-vtab]').forEach((b) => { b.classList.toggle('active', b === vt); b.setAttribute('aria-selected', b === vt); }); $$('#frDetail [data-fr-vpanel]').forEach((p) => p.classList.toggle('hidden', p.dataset.frVpanel !== fr.vtab)); return; }
  if (t.closest('[data-fr-back]')) { frPane('frList'); return loadFrotaList(); }
  if (t.closest('[data-fr-edit]')) return frotaForm(fr.cur);
  if (t.closest('[data-fr-insp]')) return vistoriaForm(fr.cur);
  const insp = t.closest('[data-insp]'); if (insp) return openVistoria(Number(insp.dataset.insp));
  const done = t.closest('[data-fr-done]'); if (done) return frSend(() => api(`/api/frota/servicos/${done.dataset.frDone}`, { method: 'PUT', body: { status: 'feita' } }));
  const can = t.closest('[data-fr-cancel]'); if (can) return dsConfirm({ titulo: 'Cancelar manutenção', texto: 'Cancelar esta manutenção agendada?', confirmar: 'Cancelar manutenção', perigo: true }).then((ok) => ok && frSend(() => api(`/api/frota/servicos/${can.dataset.frCancel}`, { method: 'PUT', body: { status: 'cancelada' } })));
  const req = t.closest('[data-fr-req]'); if (req) { $('#frotaDlg').close(); return openPortal({ id: Number(req.dataset.frReq) }); }
  const fine = t.closest('[data-fr-fine]'); if (fine) return openMulta(Number(fine.dataset.frFine));
});
$('#frDetail').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target; const body = Object.fromEntries(new FormData(f));
  const id = fr.cur.id;
  if (f.matches('[data-fr-serv]')) return frSend(() => api(`/api/frota/veiculos/${id}/servicos`, { method: 'POST', body }));
  if (f.matches('[data-fr-use]')) return frSend(() => api(`/api/frota/veiculos/${id}/saida`, { method: 'POST', body }));
  if (f.matches('[data-fr-ret]')) return frSend(() => api(`/api/frota/usos/${f.dataset.frRet}/devolucao`, { method: 'POST', body }));
});

// ---------------------------------------------------------------- cadastrar / editar veículo
/** Campo Unidade (M07): restrito escolhe só entre as suas unidades; os demais podem deixar sem unidade. */
function frUnitSelect(m, x) {
  const units = [...(m.units || [])];
  if (x.unit_id && !units.some((u) => u.id === x.unit_id)) units.push({ id: x.unit_id, name: x.unit_name || `Unidade ${x.unit_id}` });
  if (!units.length) return '';
  return dsFormCampo('Unidade', `<select name="unit_id"${m.restricted ? ' required' : ''}>${m.restricted ? '' : '<option value="">— sem unidade —</option>'}${units.map((u) => `<option value="${u.id}" ${u.id === x.unit_id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>`, { obrigatorio: !!m.restricted, chave: 'unidade' });
}
$('#frNew').onclick = () => frotaForm(null);
// 144: cadastro do veículo no padrão .ds-form/.ds-field (public/form-campos.js): obrigatórios marcados e erro embaixo do campo
function frotaForm(v) {
  const m = fr.meta; const x = v || {};
  const F = dsFormCampo; const S = dsFormSecao;
  const inp = (name, label, extra = '', o = {}) => F(label, `<input name="${name}" value="${esc(x[name] ?? '')}" ${extra} />`, o);
  const dt = (name, label, o = {}) => F(label, `<input type="date" name="${name}" value="${x[name] || ''}" />`, o);
  const reais = (c) => (c != null ? (c / 100).toFixed(2).replace('.', ',') : '');
  $('#frForm').classList.add('fc-form');
  $('#frForm').innerHTML = `
    <div class="fc-topo"><button type="button" class="link" data-fr-cancelform>← Voltar</button>
    <h3 class="ds-h2">${v ? `✏️ Editar ${esc(v.plate)}` : '➕ Cadastrar veículo'}</h3><p class="ds-hint">Os campos com * são obrigatórios.</p></div>
    <div class="ds-form">
      ${S('Identificação')}
      ${inp('plate', 'Placa', 'required maxlength="8" autocapitalize="characters" placeholder="ABC1D23" style="text-transform:uppercase"', { obrigatorio: true, chave: 'placa', dica: 'Padrão antigo ou Mercosul.' })}
      ${inp('brand', 'Marca', 'maxlength="60"', { chave: 'marca' })}${inp('model', 'Modelo', 'maxlength="80"', { chave: 'modelo' })}${inp('version', 'Versão', 'maxlength="80"')}
      ${inp('year', 'Ano', 'inputmode="numeric" maxlength="4"', { chave: 'ano' })}${inp('color', 'Cor', 'maxlength="40"')}
      ${inp('renavam', 'Renavam', 'inputmode="numeric"', { chave: 'renavam' })}${inp('chassis', 'Chassi', 'autocapitalize="characters"', { chave: 'chassi' })}
      ${S('Categoria e lotação')}
      ${inp('category', 'Categoria', '', { chave: 'categoria' })}${frUnitSelect(m, x)}${inp('unit', 'Filial (texto da planilha)')}
      ${F('Situação', `<select name="status">${Object.entries(m.status).map(([k, l]) => `<option value="${k}" ${k === (x.status || 'disponivel') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`, { chave: 'situa' })}
      ${S('Quilometragem e revisão')}
      ${inp('km', 'Km atual', 'inputmode="numeric"', { chave: 'km atual|quilometragem' })}${inp('tank_liters', 'Tanque (litros)', 'inputmode="numeric"', { dica: 'Capacidade: alerta de abastecimento acima do tanque.', chave: 'tanque' })}
      ${inp('last_rev_km', 'Km da última revisão', 'inputmode="numeric"')}${dt('last_rev_date', 'Data da última revisão')}
      ${inp('rev_every_km', 'Revisão a cada (km)', `inputmode="numeric" placeholder="${m.default_rev.km}"`)}${inp('rev_every_months', 'ou a cada (meses)', `inputmode="numeric" placeholder="${m.default_rev.months}"`)}
      ${S('Vencimentos')}
      ${dt('ipva_due', 'IPVA', { chave: 'ipva' })}${dt('licensing_due', 'Licenciamento', { chave: 'licenciamento' })}${dt('insurance_due', 'Seguro', { chave: 'seguro' })}
      ${S('Custos (para a rentabilidade)')}
      ${F('Valor de compra (R$)', `<input name="purchase" inputmode="decimal" placeholder="0,00" value="${reais(x.purchase_cents)}" />`, { chave: 'valor de compra' })}
      ${dt('purchase_date', 'Data de compra')}
      ${F('Custo fixo mensal (R$)', `<input name="fixed_monthly" inputmode="decimal" placeholder="0,00" value="${reais(x.fixed_monthly_cents)}" />`, { dica: 'Parcela do financiamento + rastreador + outros custos fixos. Seguro e IPVA NÃO entram aqui: vêm dos documentos do carro (149).', chave: 'custo fixo' })}
      ${F('Observações', `<textarea name="notes" rows="3">${esc(x.notes || '')}</textarea>`, { cheio: true })}
      <div class="ds-form-actions"><span data-fr-msg></span><button type="button" class="btn" data-fr-cancelform>Cancelar</button><button class="btn primary">Salvar</button></div>
    </div>`;
  fr.editing = v ? v.id : null;
  window.frFormAfter?.(v, $('#frForm')); // 141: campo da foto do carro (public/frota-r2.js)
  dsFormLigar($('#frForm'), $('#frForm [data-fr-msg]'));
  frPane('frForm');
}
$('#frForm').addEventListener('click', (e) => { if (e.target.closest('[data-fr-cancelform]')) return fr.editing ? renderFrotaVehicle() : (frPane('frList'), loadFrotaList()); });
$('#frForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!dsFormValidar(e.target)) return;
  const body = Object.fromEntries(new FormData(e.target));
  try {
    fr.cur = fr.editing ? await api(`/api/frota/veiculos/${fr.editing}`, { method: 'PUT', body }) : await api('/api/frota/veiculos', { method: 'POST', body });
    if (window.frFotoAposSalvar) fr.cur = await window.frFotoAposSalvar(e.target, fr.cur); // 141: envia a foto escolhida no formulário
    toast('Veículo salvo'); renderFrotaVehicle(); refreshFrotaBadge();
  } catch (err) { dsFormErroServidor(e.target, err, $('[data-fr-msg]', e.target)); }
});

// ============================================================== 🔔 Avisos automáticos (Ajustes) — docs/AVISOS.md
async function loadAvisos() {
  const d = await api('/api/avisos');
  const s = d.settings; const f = $('#avisosForm');
  f.enabled.checked = s.enabled;
  const hours = (from, to, sel) => Array.from({ length: to - from + 1 }, (_, i) => from + i).map((h) => `<option value="${h}" ${h === sel ? 'selected' : ''}>${h}h</option>`).join('');
  f.hour_start.innerHTML = hours(6, 21, s.hour_start); f.hour_end.innerHTML = hours(7, 22, s.hour_end);
  $('#avisosKinds').innerHTML = Object.entries(s.kinds).map(([k, x]) => `
    <fieldset class="av-kind" data-kind="${k}">
      <label class="check"><input type="checkbox" data-av="enabled" ${x.enabled ? 'checked' : ''} /> ${x.icon} <b>${esc(x.label)}</b></label>
      <p class="muted small-note">${esc(x.help)}</p>
      ${x.days != null ? `<label>${esc(x.daysLabel)} <input type="number" min="1" max="90" data-av="days" value="${x.days}" style="width:80px" /></label>` : ''}
      <label>Mensagem <textarea rows="3" data-av="message" placeholder="${esc(x.default_message)}">${x.message === x.default_message ? '' : esc(x.message)}</textarea></label>
    </fieldset>`).join('');
  const off = !s.enabled ? '<p class="muted">Os avisos estão desligados: nada será enviado. A lista mostra o que iria se estivessem ligados.</p>' : d.whatsapp !== 'conectado' ? '<p class="pt-late">O WhatsApp não está conectado: os avisos saem quando ele voltar.</p>' : '';
  $('#avisosPending').innerHTML = off + (d.pending.length ? `<div class="table-wrap"><table class="table"><tr><th>Aviso</th><th>Para</th><th>Mensagem</th></tr>${d.pending.map((p) => `
    <tr><td>${p.icon} ${esc(p.label)}</td><td>${esc(p.name || '')}<br><small class="muted">${esc(fmtPhone(p.phone))}</small></td><td style="white-space:pre-wrap;font-size:13px">${esc(p.body)}</td></tr>`).join('')}</table></div>
    ${s.enabled ? `<p><button type="button" class="btn" id="avisosNow">📤 Enviar agora (${d.pending.length})</button> <small class="muted">Sem isso, saem sozinhos no horário, a cada 10 minutos.</small></p>` : ''}` : '<p class="muted">Nenhum aviso para enviar agora.</p>');
  const st = { enviado: '✅ Enviado', falhou: '❌ Falhou', pulado: '⏭️ Não enviado', enviando: '⏳ Enviando' };
  $('#avisosLog').innerHTML = d.recent.length ? `<tr><th>Quando</th><th>Aviso</th><th>Para</th><th>Situação</th></tr>${d.recent.map((r) => `
    <tr title="${esc(r.body || '')}"><td>${fmtDT2(r.created_at)}</td><td>${r.icon} ${esc(r.label)}</td><td>${esc(r.name || '')} <small class="muted">${esc(fmtPhone(r.phone))}</small></td><td>${st[r.status] || r.status}${r.error ? `<br><small class="muted">${esc(r.error)}</small>` : ''}</td></tr>`).join('')}` : '<tr><td class="muted">Nenhum aviso enviado ainda.</td></tr>';
}
$('#avisosForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target; const kinds = {};
  $$('#avisosKinds .av-kind').forEach((fs) => {
    const k = fs.dataset.kind; kinds[k] = { enabled: $('[data-av=enabled]', fs).checked, message: $('[data-av=message]', fs).value };
    const dd = $('[data-av=days]', fs); if (dd) kinds[k].days = Number(dd.value);
  });
  try {
    await api('/api/avisos', { method: 'PUT', body: { enabled: f.enabled.checked, hour_start: Number(f.hour_start.value), hour_end: Number(f.hour_end.value), kinds } });
    $('#avisosMsg').textContent = 'Salvo'; toast('Avisos salvos'); loadAvisos();
  } catch (err) { $('#avisosMsg').textContent = err.message; }
});
$('#avisosPending').addEventListener('click', async (e) => {
  const b = e.target.closest('#avisosNow'); if (!b) return;
  if (!(await dsConfirm({ titulo: 'Enviar avisos', texto: 'Enviar agora os avisos da lista no WhatsApp dos clientes?', confirmar: 'Enviar' }))) return;
  b.disabled = true; b.textContent = 'Enviando… (alguns segundos entre cada um)';
  try {
    const r = await api('/api/avisos/enviar', { method: 'POST' });
    const why = { desligado: 'os avisos estão desligados', whatsapp: 'o WhatsApp não está conectado', ocupado: 'já está enviando' }[r.skipped];
    toast(why ? `Não enviado: ${why}` : `✅ ${r.enviados} enviado(s)${r.pulados ? `, ${r.pulados} não enviado(s)` : ''}${r.falhas ? `, ${r.falhas} falha(s)` : ''}`);
  } catch (err) { dsToast(err.message, 'danger'); }
  loadAvisos();
});

// ---------------------------------------------------------------- 🧾 Multas (dentro da Frota) — docs/MULTAS.md
const fm = { meta: null, cur: null };
const fmMoney = (c) => (c == null ? '—' : money(c));
async function loadMultas() {
  try {
    const d = await api(`/api/frota/multas?q=${encodeURIComponent($('#fmSearch').value)}&status=${$('#fmStatus').value}&alert=${$('#fmAlert').checked ? 'sim' : ''}`);
    if (!fm.meta) {
      fm.meta = d;
      $('#fmStatus').insertAdjacentHTML('beforeend', Object.entries(d.status).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('') + '<option value="cobrar">Com valor a cobrar do cliente</option>');
    }
    const s = d.summary;
    const card = (n, label, st, alert) => `<button type="button" class="pt-card ${alert && n ? 'fr-card-alert' : ''}" data-fm-st="${st}"><b>${n}</b><span>${label}</span></button>`;
    $('#fmCards').innerHTML = card(s.abertas, 'Em aberto', 'abertas') + card(s.falta_avisar, 'Falta avisar o cliente', 'recebida', true) + card(s.aguardando_cliente, 'Aguardando o cliente', 'aguardando_condutor')
      + card(s.falta_indicar, 'Falta indicar ao órgão', 'condutor_informado', true) + card(s.prazo_vencendo + s.prazo_vencido, 'Prazo em até 7 dias', 'alert', true)
      + card(s.a_cobrar, `A cobrar (${fmMoney(s.a_cobrar_cents)})`, 'cobrar');
    $('#fmTable').innerHTML = d.list.length ? `<tr><th>Placa</th><th>Infração</th><th>Quem estava com o carro</th><th>Valor</th><th>Prazo p/ indicar</th><th>Situação</th></tr>${d.list.map((x) => `
      <tr class="fr-row" data-fm="${x.id}">
        <td><b>${esc(x.plate)}</b>${x.ait ? `<br><small class="muted">${esc(x.ait)}</small>` : ''}</td>
        <td>${frD(x.infraction_date)}${x.infraction_time ? ` ${esc(x.infraction_time)}` : ''}<br><small class="muted">${esc(x.description || '')}</small></td>
        <td>${esc(x.customer_name || '—')}${x.driver_name ? `<br><small class="muted">Condutor: ${esc(x.driver_name)}</small>` : ''}</td>
        <td>${fmMoney(x.amount_cents)}</td>
        <td>${frD(x.indication_due)}${x.alert ? `<br>${frAlerts([x.alert])}` : ''}</td>
        <td>${esc(x.status_label)}${['cobrar', 'cobrada', 'recebida'].includes(x.charge) ? `<br><small class="muted">${esc(x.charge_label)}</small>` : ''}</td>
      </tr>`).join('')}` : '<tr><td class="muted">Nenhuma multa com esse filtro.</td></tr>';
    avisoTeto('#fmTable', d, 'multas', 'As em aberto vêm primeiro, pelo prazo de indicação. Para achar as demais, escolha a situação ou procure pela placa, auto de infração, cliente ou condutor — a procura olha todas.'); // 215
  } catch (err) { $('#fmTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
}
let fmT;
$('#fmSearch').addEventListener('input', () => { clearTimeout(fmT); fmT = setTimeout(loadMultas, 300); });
$('#fmStatus').addEventListener('change', () => loadMultas());
$('#fmAlert').addEventListener('change', () => loadMultas());
$('#fmCards').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fm-st]'); if (!b) return;
  $('#fmAlert').checked = b.dataset.fmSt === 'alert';
  $('#fmStatus').value = b.dataset.fmSt === 'alert' ? '' : b.dataset.fmSt;
  loadMultas();
});
$('#fmTable').addEventListener('click', (e) => { const tr = e.target.closest('[data-fm]'); if (tr) openMulta(Number(tr.dataset.fm)); });
$('#fmNew').onclick = () => multaForm(null);

function multaForm(x0) {
  const x = x0 || {};
  const inp = (name, label, extra = '') => `<label>${label} <input name="${name}" value="${esc(x[name] ?? '')}" ${extra} /></label>`;
  const dt = (name, label) => `<label>${label} <input type="date" name="${name}" value="${x[name] || ''}" /></label>`;
  const opts = (o, sel) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
  $('#fmForm').innerHTML = `
    <p><button type="button" class="link" data-fm-back>← Voltar</button></p>
    <h3 style="margin:4px 0">${x0 ? `✏️ Multa ${esc(x.plate)} de ${frD(x.infraction_date)}` : '➕ Lançar multa'}</h3>
    ${x0 ? '' : '<p class="muted small-note">Pela placa e pela data, o sistema procura quem estava com o carro nas saídas registradas na Frota.</p>'}
    <div class="rep-filters">
      ${x0 ? '' : inp('plate', 'Placa *', 'required style="text-transform:uppercase"')}
      ${x0 ? '' : dt('infraction_date', 'Data da infração *')}
      ${inp('infraction_time', 'Hora', 'placeholder="14:30" style="width:80px"')}${inp('ait', 'Nº do auto (AIT)')}${inp('organ', 'Órgão', 'placeholder="DETRAN-MT, PRF…"')}
    </div>
    <div class="rep-filters">${inp('place', 'Local')}${inp('description', 'Infração')}${inp('code', 'Código')}${inp('points', 'Pontos', 'inputmode="numeric" style="width:70px"')}
      <label>Valor (R$) <input name="amount" inputmode="decimal" value="${x.amount_cents != null ? (x.amount_cents / 100).toFixed(2).replace('.', ',') : ''}" /></label></div>
    <div class="rep-filters">${dt('notified_at', 'Notificação recebida em')}${dt('indication_due', `Prazo para indicar <small class="muted">(vazio = ${fm.meta?.default_days || 30} dias após a notificação)</small>`)}${dt('payment_due', 'Vencimento do boleto')}</div>
    <p class="muted small-note" data-fm-who></p>
    <h4 class="dash-h">Quem estava com o carro</h4>
    <div class="rep-filters">${inp('customer_name', 'Cliente')}${inp('doc', 'CPF/CNPJ', 'inputmode="numeric"')}${inp('phone', 'WhatsApp', 'inputmode="tel"')}</div>
    ${x0 ? `<h4 class="dash-h">Condutor indicado</h4>
    <div class="rep-filters">${inp('driver_name', 'Nome')}${inp('driver_cpf', 'CPF', 'inputmode="numeric"')}${inp('driver_cnh', 'CNH', 'inputmode="numeric"')}${dt('indicated_at', 'Indicado ao órgão em')}</div>
    <div class="rep-filters"><label>Situação <select name="status">${opts(fm.meta.status, x.status)}</select></label>
      <label>Cobrança do cliente <select name="charge">${opts(fm.meta.charge, x.charge)}</select></label>
      <label>Valor a cobrar (R$) <input name="charged" inputmode="decimal" value="${x.charged_cents != null ? (x.charged_cents / 100).toFixed(2).replace('.', ',') : ''}" placeholder="igual à multa" /></label>
      ${dt('paid_at', 'Multa paga ao órgão em')}</div>` : ''}
    <label>Observações <textarea name="notes" rows="2">${esc(x.notes || '')}</textarea></label>
    <div class="pt-new-actions"><button class="btn primary">Salvar</button> <span class="muted" data-fm-msg></span></div>`;
  fm.editing = x0 ? x0.id : null;
  frPane('fmForm');
}
$('#fmForm').addEventListener('click', (e) => { if (e.target.closest('[data-fm-back]')) return fm.editing ? openMulta(fm.editing) : (frPane('frMultas'), loadMultas()); });
// ao preencher placa e data, mostra quem estava com o carro e preenche o cliente
$('#fmForm').addEventListener('change', async (e) => {
  if (fm.editing || !['plate', 'infraction_date'].includes(e.target.name)) return;
  const f = e.currentTarget; const plate = f.plate.value; const date = f.infraction_date.value;
  if (!plate || !date) return;
  try {
    const { use } = await api(`/api/frota/multas/quem?plate=${encodeURIComponent(plate)}&date=${date}`);
    $('[data-fm-who]', f).innerHTML = use ? `🔑 Nessa data o carro estava com <b>${esc(use.customer_name || '—')}</b> (${frD(use.start_date)} a ${frD(use.returned_at || use.end_date)}).` : 'Nenhuma saída registrada na Frota para essa placa nessa data: preencha o cliente à mão, se souber.';
    if (use) { f.customer_name.value ||= use.customer_name || ''; f.doc.value ||= use.doc || ''; f.phone.value ||= use.phone || ''; }
  } catch { /* sem frota: segue */ }
});
$('#fmForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  try {
    const x = fm.editing ? await api(`/api/frota/multas/${fm.editing}`, { method: 'PUT', body }) : await api('/api/frota/multas', { method: 'POST', body });
    toast('Multa salva'); fm.cur = x; renderMulta(); refreshFrotaBadge();
  } catch (err) { $('[data-fm-msg]', e.target).textContent = err.message; }
});

async function openMulta(id) {
  try { await frotaMeta(); if (!fm.meta) await loadMultas(); if (!$('#frotaDlg').open) $('#frotaDlg').showModal(); fm.cur = await api(`/api/frota/multas/${id}`); } catch (err) { return dsToast(err.message, 'danger'); }
  renderMulta();
}
function renderMulta() {
  const x = fm.cur; const ed = fr.meta.can_edit;
  const info = (l, v) => `<div><small class="muted">${l}</small><br>${v || '—'}</div>`;
  $('#fmDetail').innerHTML = `
    <p><button type="button" class="link" data-fm-list>← Voltar às multas</button></p>
    <h3 style="margin:4px 0">🧾 ${esc(x.plate)}${x.vehicle ? ` · ${esc([x.vehicle.brand, x.vehicle.model].filter(Boolean).join(' '))}` : ''} — ${frD(x.infraction_date)}${x.infraction_time ? ` ${esc(x.infraction_time)}` : ''}</h3>
    <p><b>${esc(x.status_label)}</b> ${x.alert ? frAlerts([x.alert]) : ''}</p>
    <div class="fr-info">
      ${info('Infração', esc(x.description))}${info('Local', esc(x.place))}${info('Auto / órgão', esc([x.ait, x.organ].filter(Boolean).join(' · ')))}
      ${info('Pontos', x.points ?? '—')}${info('Valor', fmMoney(x.amount_cents))}${info('Vencimento do boleto', frD(x.payment_due))}
      ${info('Notificação recebida', frD(x.notified_at))}${info('Prazo para indicar', frD(x.indication_due))}${info('Indicado ao órgão', frD(x.indicated_at))}
      ${info('Cliente', `${esc(x.customer_name || '—')}${x.phone ? `<br><small class="muted">${esc(fmtPhone(x.phone))}</small>` : ''}`)}
      ${info('Condutor', `${esc(x.driver_name || '—')}${x.driver_cnh ? `<br><small class="muted">CNH ${esc(x.driver_cnh)}</small>` : ''}`)}
      ${info('Cobrança', `${esc(x.charge_label)}${x.charged_cents != null || x.amount_cents != null ? ` · ${fmMoney(x.charged_cents ?? x.amount_cents)}` : ''}`)}
    </div>
    ${x.notes ? `<p class="small-note" style="white-space:pre-wrap">${esc(x.notes)}</p>` : ''}
    ${x.request ? `<p>📥 Solicitação <button type="button" class="link" data-fm-req="${x.request.id}">${esc(x.request.protocol)}</button> aberta para o cliente indicar o condutor.${x.request.driver_name && !x.driver_name ? ` O cliente informou: <b>${esc(x.request.driver_name)}</b>${x.request.driver_cnh ? ` (CNH ${esc(x.request.driver_cnh)})` : ''} <button type="button" class="btn" data-fm-usedriver>Usar estes dados</button>` : ''}</p>` : ''}
    ${ed ? `<p class="fr-actions">
      ${!x.request && ['recebida', 'aguardando_condutor'].includes(x.status) ? '<button type="button" class="btn primary" data-fm-ask>📲 Avisar o cliente e pedir o condutor</button>' : ''}
      ${x.status === 'condutor_informado' ? '<button type="button" class="btn primary" data-fm-st="indicada">✅ Marcar como indicada ao órgão</button>' : ''}
      <button type="button" class="btn" data-fm-edit>✏️ Editar</button></p>
      ${!x.request && ['recebida', 'aguardando_condutor'].includes(x.status) ? '<p class="muted small-note">Abre a solicitação "Multa e indicação de condutor" para o cliente, com os dados da multa, e manda o protocolo e a chave no WhatsApp dele. Ele responde pelo site com nome, CPF e foto da CNH do condutor.</p>' : ''}` : ''}
    <div id="fmLig"></div>`;
  frPane('fmDetail');
  window.ligMultaBox?.(x, $('#fmLig')); // 107: defesa/recurso com o modelo do Jurídico (public/ligacoes.js)
  window.fmFichaAfter?.(x, $('#fmDetail')); // 204: cartas desta multa enviadas por e-mail (public/frente-203.js)
}
$('#fmDetail').addEventListener('click', async (e) => {
  const t = e.target; const x = fm.cur;
  if (t.closest('[data-fm-list]')) { frPane('frMultas'); return loadMultas(); }
  if (t.closest('[data-fm-edit]')) return multaForm(x);
  const req = t.closest('[data-fm-req]'); if (req) { $('#frotaDlg').close(); return openPortal({ id: Number(req.dataset.fmReq) }); }
  const save = async (body) => { try { fm.cur = await api(`/api/frota/multas/${x.id}`, { method: 'PUT', body }); toast('Salvo'); renderMulta(); refreshFrotaBadge(); } catch (err) { dsToast(err.message, 'danger'); } };
  if (t.closest('[data-fm-usedriver]')) return save({ driver_name: x.request.driver_name, driver_cnh: x.request.driver_cnh || '' });
  const st = t.closest('[data-fm-st]'); if (st) return save({ status: st.dataset.fmSt });
  if (t.closest('[data-fm-ask]')) {
    if (!x.customer_name || !x.phone || !x.doc) { dsToast('Preencha nome, WhatsApp e CPF/CNPJ do cliente (botão ✏️ Editar) antes de avisar.', 'warn'); return; }
    if (!(await dsConfirm({ titulo: 'Avisar o cliente', texto: `Abrir a solicitação e avisar ${x.customer_name} no WhatsApp ${fmtPhone(x.phone)}?`, confirmar: 'Avisar' }))) return;
    try {
      const r = await api(`/api/frota/multas/${x.id}/avisar`, { method: 'POST', body: {} });
      toast(r.notified ? `📲 Cliente avisado (${r.protocol})` : `Solicitação ${r.protocol} aberta`);
      if (!r.notified) dsAlert({ titulo: 'Guarde a chave', tipo: 'warn', texto: `Solicitação ${r.protocol} aberta, mas o WhatsApp não foi enviado.\n\nChave de acompanhamento: ${r.key}\n\nPasse o protocolo e a chave ao cliente. A chave só aparece agora.` });
      fm.cur = r.fine; renderMulta(); refreshFrotaBadge();
    } catch (err) { dsToast(err.message, 'danger'); }
  }
});

// ---------------------------------------------------------------- 📸 Vistoria com fotos (dentro da Frota) — docs/VISTORIA.md
const vi = { meta: null, cur: null, photos: [] };
async function viMeta() { return vi.meta || (vi.meta = await api('/api/frota/vistoria/meta')); }
const viImg = (p, cls = '') => `<a href="/api/frota/fotos/${p.id}" target="_blank" rel="noopener" class="vi-ph ${cls}"><img src="/api/frota/fotos/${p.id}" alt="" loading="lazy"><span>${esc(p.position_label)}${p.note ? ` · ${esc(p.note)}` : ''}${p.after_signature ? ' · após a assinatura' : ''}</span></a>`;

/** Diminui a foto no aparelho antes de enviar (lado maior 1600 px, JPEG). */
async function viShrink(file) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
    return blob ? new File([blob], (file.name || 'foto').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; } // formato que o navegador não abre (ex.: HEIC no Chrome): manda como está
}

async function vistoriaForm(v) {
  const m = await viMeta();
  const open = v.uses.find((u) => !u.returned_at && u.kind !== 'reserva');
  const kind = open ? 'devolucao' : 'saida';
  vi.photos = [];
  vi.vehicle = v;
  $('#viForm').innerHTML = `
    <p><button type="button" class="link" data-vi-back>← Voltar ao veículo</button></p>
    <h3 style="margin:4px 0">📸 Vistoria · ${esc(v.plate)} ${esc([v.brand, v.model].filter(Boolean).join(' '))}</h3>
    <div class="rep-filters">
      <label>Tipo <select name="kind">${Object.entries(m.kinds).map(([k, l]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <label>Km <input name="km" inputmode="numeric" placeholder="${v.km ?? ''}" /></label>
      <label>Combustível <select name="fuel"><option value="">—</option>${m.fuel.map((l, i) => `<option value="${i}">${l}</option>`).join('')}</select></label>
      <label>Cliente que acompanhou <input name="customer_name" value="${esc(open?.customer_name || '')}" /></label>
    </div>
    <h4 class="dash-h">Checklist <button type="button" class="link" data-vi-allok>marcar tudo OK</button></h4>
    <div class="vi-items">${Object.entries(m.items).map(([k, l]) => `
      <div class="vi-item" data-item="${k}"><span>${esc(l)}</span>
        <span class="vi-seg">${Object.entries(m.item_status).map(([s, sl]) => `<button type="button" data-s="${s}" class="vi-s-${s}">${sl}</button>`).join('')}</span>
        <input class="vi-note hidden" placeholder="Onde / como" /></div>`).join('')}</div>
    <h4 class="dash-h">Fotos <small class="muted">(no celular abre a câmera; até ${m.max_photos})</small></h4>
    <div class="vi-shots">${Object.entries(m.positions).map(([k, l]) => `
      <label class="vi-shot"><input type="file" accept="image/*" capture="environment" ${['avaria', 'outro', 'pneus'].includes(k) ? 'multiple' : ''} data-pos="${k}" hidden />📷 ${esc(l)}</label>`).join('')}</div>
    <div class="vi-thumbs" data-vi-thumbs></div>
    <label>Observações <textarea name="notes" rows="2"></textarea></label>
    <div class="pt-new-actions"><button class="btn primary">Salvar vistoria</button> <span class="muted" data-vi-msg></span></div>`;
  frPane('viForm');
}
function viThumbs() {
  $('[data-vi-thumbs]', $('#viForm')).innerHTML = vi.photos.map((p, i) => `<div class="vi-ph"><img src="${p.url}" alt=""><span>${esc(vi.meta.positions[p.pos])}</span><button type="button" class="icon" data-vi-rm="${i}" title="Tirar">✕</button></div>`).join('');
}
$('#viForm').addEventListener('click', (e) => {
  const t = e.target;
  if (t.closest('[data-vi-back]')) return renderFrotaVehicle();
  if (t.closest('[data-vi-allok]')) { $$('#viForm .vi-item').forEach((it) => { if (!it.dataset.s) { it.dataset.s = 'ok'; $$('[data-s]', it).forEach((b) => b.classList.toggle('on', b.dataset.s === 'ok')); } }); return; }
  const seg = t.closest('.vi-seg [data-s]');
  if (seg) {
    const it = seg.closest('.vi-item'); const s = it.dataset.s === seg.dataset.s ? '' : seg.dataset.s;
    it.dataset.s = s; $$('[data-s]', it).forEach((b) => b.classList.toggle('on', b.dataset.s === s));
    $('.vi-note', it).classList.toggle('hidden', !s || s === 'ok'); if (s && s !== 'ok') $('.vi-note', it).focus();
    return;
  }
  const rm = t.closest('[data-vi-rm]'); if (rm) { URL.revokeObjectURL(vi.photos[rm.dataset.viRm].url); vi.photos.splice(Number(rm.dataset.viRm), 1); viThumbs(); }
});
$('#viForm').addEventListener('change', async (e) => {
  const inp = e.target.closest('input[type=file][data-pos]'); if (!inp) return;
  for (const file of inp.files) {
    if (vi.photos.length >= vi.meta.max_photos) { dsToast(`No máximo ${vi.meta.max_photos} fotos`, 'warn'); break; }
    const small = await viShrink(file);
    vi.photos.push({ file: small, pos: inp.dataset.pos, url: URL.createObjectURL(small) });
  }
  inp.value = ''; viThumbs();
});
$('#viForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target; const items = {};
  $$('#viForm .vi-item').forEach((it) => { if (it.dataset.s) items[it.dataset.item] = { s: it.dataset.s, n: $('.vi-note', it).value }; });
  const fd = new FormData();
  for (const k of ['kind', 'km', 'fuel', 'customer_name', 'notes']) fd.append(k, f[k].value);
  fd.append('items', JSON.stringify(items));
  fd.append('positions', JSON.stringify(vi.photos.map((p) => p.pos)));
  vi.photos.forEach((p) => fd.append('photos', p.file));
  const btn = $('button.primary', f); btn.disabled = true; $('[data-vi-msg]', f).textContent = `Enviando${vi.photos.length ? ` ${vi.photos.length} foto(s)` : ''}…`;
  try {
    vi.cur = await api(`/api/frota/veiculos/${vi.vehicle.id}/vistorias`, { method: 'POST', body: fd });
    vi.photos.forEach((p) => URL.revokeObjectURL(p.url)); vi.photos = [];
    toast('📸 Vistoria salva'); renderVistoria();
  } catch (err) { $('[data-vi-msg]', f).textContent = err.message; } finally { btn.disabled = false; }
});

async function openVistoria(id) {
  try { await viMeta(); vi.cur = await api(`/api/frota/vistorias/${id}`); } catch (err) { return dsToast(err.message, 'danger'); }
  renderVistoria();
}
function renderVistoria() {
  const x = vi.cur; const c = x.comparison; const ed = fr.meta.can_edit;
  const bad = x.items.filter((i) => i.s !== 'ok');
  const byPos = (list) => Object.fromEntries(list.map((p) => [p.position, p]));
  const prevPos = c ? byPos(c.previous.photos) : {};
  $('#viDetail').innerHTML = `
    <p><button type="button" class="link" data-vi-car="${x.vehicle_id}">← Voltar ao veículo</button></p>
    <h3 style="margin:4px 0">📸 Vistoria de ${esc(x.kind_label.toLowerCase())} · ${esc(x.vehicle.plate)} ${esc([x.vehicle.brand, x.vehicle.model].filter(Boolean).join(' '))}</h3>
    <p class="muted">${fmtDT2(x.created_at)}${x.created_by_name ? ` · por ${esc(x.created_by_name)}` : ''}${x.customer_name ? ` · acompanhada por ${esc(x.customer_name)}` : ''}${x.sent_at ? ` · ✅ enviada ao cliente em ${fmtDT2(x.sent_at)}` : ''}</p>
    <div data-vi-review></div>
    <div class="fr-info">
      <div><small class="muted">Km</small><br>${frKm(x.km)}</div>
      <div><small class="muted">Combustível</small><br>${esc(x.fuel_label || '—')}</div>
      <div><small class="muted">Checklist</small><br>${x.items.length ? (bad.length ? `${bad.length} item(ns) com observação` : 'Tudo OK') : '—'}</div>
      ${c ? `<div><small class="muted">Comparada com</small><br>${esc(c.previous.kind_label)} de ${fmtDT2(c.previous.created_at)}</div>` : ''}
    </div>
    ${c ? `<div class="vi-cmp ${c.new_damages ? 'vi-cmp-bad' : ''}">
      ${c.new_damages ? `<b>⚠️ ${c.new_damages} diferença(s) desde a ${esc(c.previous.kind_label.toLowerCase())}:</b><ul>${c.changes.filter((k) => k.worse).map((k) => `<li>${esc(k.label)}: ${esc(k.before)} → <b>${esc(k.after)}</b>${k.note ? ` (${esc(k.note)})` : ''}</li>`).join('')}</ul>` : '<b>✅ Nenhuma avaria nova no checklist.</b>'}
      ${c.km_driven != null ? `<div>Km rodados: <b>${c.km_driven.toLocaleString('pt-BR')}</b></div>` : ''}
      ${c.fuel_diff != null && c.fuel_diff !== 0 ? `<div>Combustível: ${esc(c.previous.fuel_label)} → <b>${esc(x.fuel_label)}</b> (${c.fuel_diff > 0 ? '+' : ''}${c.fuel_diff}/8)</div>` : ''}
    </div>` : ''}
    ${x.items.length ? `<h4 class="dash-h">Checklist</h4><div class="vi-list">${x.items.map((i) => `<div><span class="vi-badge vi-s-${i.s} on">${esc(i.s_label)}</span> ${esc(i.label)}${i.n ? ` <small class="muted">— ${esc(i.n)}</small>` : ''}</div>`).join('')}</div>` : ''}
    ${x.notes ? `<p class="small-note" style="white-space:pre-wrap">${esc(x.notes)}</p>` : ''}
    <h4 class="dash-h">Fotos (${x.photos.length})</h4>
    ${x.photos.length ? `<div class="vi-thumbs">${x.photos.map((p) => c && prevPos[p.position] && p.position !== 'avaria' && p.position !== 'outro'
      ? `<div class="vi-pair">${viImg(prevPos[p.position], 'vi-old')}${viImg(p)}<small class="muted">${esc(c.previous.kind_label)} × ${esc(x.kind_label)}</small></div>` : viImg(p)).join('')}</div>` : '<p class="muted">Sem fotos.</p>'}
    ${ed ? `<p class="fr-actions">
      <label class="btn">📷 Adicionar fotos<input type="file" accept="image/*" capture="environment" multiple data-vi-add hidden /></label>
      <button type="button" class="btn primary" data-vi-send>📲 Enviar ao cliente no WhatsApp</button></p>
      <p class="muted small-note">Manda o resumo e até 10 fotos no WhatsApp ${x.use?.phone ? `de ${esc(x.use.customer_name || '')} (${esc(fmtPhone(x.use.phone))})` : 'do cliente (pergunta o número)'}. Fica guardado na conversa.</p>` : ''}
    <div data-vi-184 class="vi184"></div>`;
  window.vi184?.(x, $('[data-vi-184]', $('#viDetail')), (nx) => { vi.cur = nx; renderVistoria(); }); // 184: assinatura do cliente, laudo em PDF e rascunho de cobrança de avaria (public/vistoria-184.js)
  window.fcVistoriaReview?.(x, $('[data-vi-review]', $('#viDetail')), ed, (nx) => { vi.cur = nx; renderVistoria(); }); // 101: checklist enviado pelo motorista → conferência (public/frota-cuidados.js)
  frPane('viDetail');
}
$('#viDetail').addEventListener('click', async (e) => {
  const t = e.target; const x = vi.cur;
  const car = t.closest('[data-vi-car]'); if (car) return openFrotaVehicle(Number(car.dataset.viCar));
  if (t.closest('[data-vi-send]')) {
    let phone = x.use?.phone || '';
    if (!phone) { phone = (await dsPrompt({ titulo: 'Enviar vistoria', rotulo: 'WhatsApp do cliente (com DDD)', tipo: 'tel', placeholder: '65 99999-1234', confirmar: 'Enviar' })) || ''; if (!phone) return; }
    else if (!(await dsConfirm({ titulo: 'Enviar vistoria', texto: `Enviar a vistoria para ${x.use.customer_name || ''} no WhatsApp ${fmtPhone(phone)}?`, confirmar: 'Enviar' }))) return;
    const b = t.closest('[data-vi-send]'); b.disabled = true; b.textContent = 'Enviando…';
    try { const r = await api(`/api/frota/vistorias/${x.id}/enviar`, { method: 'POST', body: { phone } }); toast(`📲 Vistoria enviada (${r.photos} foto(s))`); vi.cur = r.inspection; renderVistoria(); } catch (err) { dsToast(err.message, 'danger'); b.disabled = false; b.textContent = '📲 Enviar ao cliente no WhatsApp'; }
  }
});
$('#viDetail').addEventListener('change', async (e) => {
  const inp = e.target.closest('[data-vi-add]'); if (!inp) return;
  const pos = (await dsEscolher({ titulo: 'Fotos de quê?', texto: 'Escolha a parte do carro destas fotos.', valor: 'avaria', confirmar: 'Enviar fotos', opcoes: [['frente', 'Frente'], ['traseira', 'Traseira'], ['lateral_esq', 'Lateral esquerda'], ['lateral_dir', 'Lateral direita'], ['painel', 'Painel'], ['interno', 'Interno'], ['pneus', 'Pneus'], ['porta_malas', 'Porta-malas'], ['avaria', 'Avaria'], ['outro', 'Outro']].map(([valor, rotulo]) => ({ valor, rotulo })) })) || 'outro';
  const fd = new FormData(); const files = [...inp.files];
  for (const f of files) fd.append('photos', await viShrink(f));
  fd.append('positions', JSON.stringify(files.map(() => pos.trim())));
  try { vi.cur = await api(`/api/frota/vistorias/${vi.cur.id}/fotos`, { method: 'POST', body: fd }); toast('Fotos adicionadas'); renderVistoria(); } catch (err) { dsToast(err.message, 'danger'); }
  inp.value = '';
});

// ============================================================== 🏛️ Licitações e contratos públicos — docs/LICITACOES.md
const lc = { meta: null, cur: null };
const lcMoney = (c) => (c == null ? '—' : money(c));
const lcCents = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
const lcDT = (v) => (v ? `${frD(v.slice(0, 10))}${v.length > 10 ? ` ${v.slice(11, 16)}` : ''}` : '—');
function lcPane(id) {
  const tab = { lcBidForm: 'lcBids', lcBidDetail: 'lcBids', lcConForm: 'lcCons', lcConDetail: 'lcCons', lcCertForm: 'lcCerts' }[id] || id;
  $$('#lcTabs button').forEach((b) => b.classList.toggle('active', b.dataset.lpane === tab));
  $$('#lcDlg .lc-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
  $('#lcDlg').scrollTop = 0;
}
async function lcMeta() {
  if (lc.meta) return lc.meta;
  lc.meta = await api('/api/licitacoes/meta');
  $('#lcBidStatus').insertAdjacentHTML('beforeend', Object.entries(lc.meta.bid_status).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join(''));
  $('#lcConStatus').insertAdjacentHTML('beforeend', Object.entries(lc.meta.contract_status).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join(''));
  $('#lcConStatus').value = 'vigente';
  $('#lcModalities').innerHTML = lc.meta.modalities.map((x) => `<option value="${esc(x)}">`).join('');
  $$('#lcDlg .lc-edit-only').forEach((el) => el.classList.toggle('hidden', !lc.meta.can_edit));
  return lc.meta;
}
async function openLicitacoes() {
  try { await lcMeta(); } catch (err) { return dsToast(err.message, 'danger'); }
  if (!$('#lcDlg').open) $('#lcDlg').showModal();
  lcPane('lcPend'); loadLcPend();
}
$('#btnLic').onclick = () => openLicitacoes();
$('#lcTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-lpane]'); if (!b) return;
  lcPane(b.dataset.lpane);
  ({ lcPend: loadLcPend, lcBids: loadLcBids, lcCons: loadLcCons, lcCerts: loadLcCerts })[b.dataset.lpane]?.();
});
async function refreshLcBadge() {
  try {
    if (!state.me) return;
    const s = await api('/api/licitacoes/resumo');
    $('#btnLic').classList.remove('hidden');
    $('#lcBadge').textContent = s.urgentes; $('#lcBadge').classList.toggle('hidden', !s.urgentes);
    $('#lcPendCount').textContent = s.pendencias; $('#lcPendCount').classList.toggle('hidden', !s.pendencias);
    return s;
  } catch { $('#btnLic').classList.add('hidden'); } // sem permissão: esconde o botão
}
setTimeout(refreshLcBadge, 3500);
setInterval(refreshLcBadge, 600000);

async function loadLcPend() {
  try {
    const [s, { list }] = await Promise.all([refreshLcBadge(), api('/api/licitacoes/pendencias')]);
    if (s) $('#lcCards').innerHTML = [
      [s.licitacoes_abertas, 'Licitações em andamento'], [s.sessoes_7_dias, 'Sessões nos próximos 7 dias'], [s.contratos_vigentes, 'Contratos vigentes'],
      [lcMoney(s.receita_mensal_cents), 'Receita mensal dos contratos'], [s.veiculos_em_contrato, 'Veículos em contrato'],
      [lcMoney(s.a_receber_cents), 'A receber (notas em aberto)'], [lcMoney(s.atrasado_cents), 'Pagamento atrasado', s.atrasado_cents], [s.certidoes_vencendo, 'Certidões vencendo', s.certidoes_vencendo],
    ].map(([n, l, alert]) => `<div class="pt-card ${alert ? 'fr-card-alert' : ''}"><b>${n}</b><span>${l}</span></div>`).join('');
    const area = { licitacao: '📑 Licitação', contrato: '📄 Contrato', certidao: '🗂️ Certidão' };
    $('#lcPendList').innerHTML = list.length ? `<table class="table com-table"><tr><th>Onde</th><th>O quê</th><th>Pendência</th></tr>${list.map((x) => `
      <tr class="fr-row" data-lc-open="${x.area}:${x.id}"><td>${area[x.area]}</td><td>${esc(x.title)}</td><td>${frAlerts([x])}</td></tr>`).join('')}</table>` : '<p class="muted">✅ Nada vencendo.</p>';
  } catch (err) { $('#lcPendList').textContent = err.message; }
}
$('#lcPendList').addEventListener('click', (e) => {
  const r = e.target.closest('[data-lc-open]'); if (!r) return;
  const [area, id] = r.dataset.lcOpen.split(':');
  if (area === 'licitacao') openLcBid(Number(id)); else if (area === 'contrato') openLcCon(Number(id)); else { lcPane('lcCerts'); loadLcCerts(); }
});

// ---------------------------------------------------------------- formulário genérico
function lcField(f, x) {
  const v = x[f.k] ?? '';
  const lab = (inner) => `<label class="${f.wide ? 'lc-wide' : ''}">${esc(f.label)}${f.req ? ' *' : ''} ${inner}</label>`;
  if (f.type === 'select') return lab(`<select name="${f.k}">${f.blank ? '<option value=""></option>' : ''}${f.opts.map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`);
  if (f.type === 'textarea') return lab(`<textarea name="${f.k}" rows="${f.rows || 3}">${esc(v)}</textarea>`);
  if (f.type === 'date') return lab(`<input type="date" name="${f.k}" value="${esc(String(v).slice(0, 10))}" />`);
  if (f.type === 'datetime') return lab(`<input type="datetime-local" name="${f.k}" value="${esc(v && v.length > 10 ? v.slice(0, 16) : v ? `${v}T09:00` : '')}" />`);
  if (f.type === 'money') return lab(`<input name="${f.k}" inputmode="decimal" placeholder="0,00" value="${esc(lcCents(x[`${f.k}_cents`]))}" />`);
  return lab(`<input name="${f.k}" value="${esc(v)}" ${f.type === 'number' ? 'inputmode="numeric"' : ''} ${f.ph ? `placeholder="${esc(f.ph)}"` : ''} ${f.list ? `list="${f.list}"` : ''} />`);
}
function lcForm(el, title, fields, x, onSave, back) {
  el.innerHTML = `<p><button type="button" class="link" data-lc-back>← Voltar</button></p><h3 style="margin:4px 0">${title}</h3>
    <div class="lc-grid">${fields.map((f) => lcField(f, x)).join('')}</div>
    <div class="pt-new-actions"><button class="btn primary">Salvar</button> <span class="muted" data-lc-msg></span></div>`;
  el.onclick = (e) => { if (e.target.closest('[data-lc-back]')) back(); };
  el.onsubmit = async (e) => {
    e.preventDefault();
    try { await onSave(Object.fromEntries(new FormData(el))); } catch (err) { $('[data-lc-msg]', el).textContent = err.message; }
  };
  lcPane(el.id);
}
const lcInfo = (l, v) => `<div><small class="muted">${l}</small><br>${v || '—'}</div>`;

// ---------------------------------------------------------------- licitações
let lcT;
$('#lcBidSearch').addEventListener('input', () => { clearTimeout(lcT); lcT = setTimeout(loadLcBids, 300); });
$('#lcBidStatus').addEventListener('change', () => loadLcBids());
async function loadLcBids() {
  try {
    const r221 = await api(`/api/licitacoes/licitacoes?q=${encodeURIComponent($('#lcBidSearch').value)}&status=${$('#lcBidStatus').value}`); const { list } = r221;
    avisoTeto('#lcBidTable', r221, 'licitações', 'As em andamento vêm primeiro, pela data da sessão. Para achar as demais, escolha a situação ou procure — a procura olha todas.'); // 221 (P-219a)
    $('#lcBidTable').innerHTML = list.length ? `<tr><th>Órgão</th><th>Modalidade / nº</th><th>Objeto</th><th>Sessão</th><th>Valores</th><th>Situação</th></tr>${list.map((x) => `
      <tr class="fr-row" data-lc-bid="${x.id}"><td><b>${esc(x.organ)}</b>${x.customer ? ' <small title="Órgão ligado ao cadastro do CRM">🔗</small>' : ''}${x.platform ? `<br><small class="muted">${esc(x.platform)}</small>` : ''}</td>
      <td>${esc(x.modality || '')}<br><small class="muted">${esc(x.number || '')}</small></td><td><small>${esc((x.object || '').slice(0, 140))}</small></td>
      <td>${lcDT(x.session_at)}${x.alerts.length ? `<br>${frAlerts(x.alerts.slice(0, 1))}` : ''}</td>
      <td><small>Estimado ${lcMoney(x.estimated_cents)}<br>Nosso ${lcMoney(x.our_cents)}</small></td><td>${window.cxLcBadge ? cxLcBadge(x) : esc(x.status_label)}</td></tr>`).join('')}`
      : '<tr><td class="muted">Nenhuma licitação com esse filtro.</td></tr>';
    window.cxKpisLicitacoes?.(list); // 143: faixa de indicadores (public/comercial-ux.js)
  } catch (err) { $('#lcBidTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
}
$('#lcBidTable').addEventListener('click', (e) => { const r = e.target.closest('[data-lc-bid]'); if (r) openLcBid(Number(r.dataset.lcBid)); });
$('#lcBidNew').onclick = () => lcBidForm(null);
function lcBidForm(x0) {
  const m = lc.meta; const x = x0 || { status: 'prospeccao' };
  const users = (state.users || []).map((u) => [u.id, u.name]);
  lcForm($('#lcBidForm'), x0 ? `✏️ ${esc(x.organ)}` : '➕ Nova licitação', [
    { k: 'organ', label: 'Órgão', req: true, wide: true }, { k: 'modality', label: 'Modalidade', list: 'lcModalities' }, { k: 'number', label: 'Nº do edital', ph: '45/2027' },
    { k: 'process', label: 'Processo' }, { k: 'platform', label: 'Plataforma', ph: 'Compras.gov, BLL, Licitanet…' }, { k: 'link', label: 'Link do edital', wide: true, ph: 'https://' },
    { k: 'object', label: 'Objeto', type: 'textarea', wide: true }, { k: 'vehicles', label: 'Qtde. de veículos', type: 'number' },
    { k: 'impugnation_due', label: 'Prazo de impugnação', type: 'date' }, { k: 'proposal_due', label: 'Prazo da proposta', type: 'datetime' }, { k: 'session_at', label: 'Sessão (abertura)', type: 'datetime' },
    { k: 'clarification_due', label: 'Prazo de esclarecimento', type: 'date' }, { k: 'result_at', label: 'Resultado / ata', type: 'date' }, { k: 'appeal_due', label: 'Prazo do recurso', type: 'date' }, { k: 'counter_appeal_due', label: 'Prazo das contrarrazões', type: 'date' },
    { k: 'months', label: 'Duração do contrato (meses)', type: 'number' }, ...(m.entities?.length ? [{ k: 'entity_id', label: 'CNPJ que participa', type: 'select', blank: true, opts: m.entities.map((e) => [e.id, e.name]) }] : []),
    { k: 'estimated', label: 'Valor estimado (R$)', type: 'money' }, { k: 'our', label: 'Nosso valor (R$)', type: 'money' }, { k: 'winner', label: 'Valor vencedor (R$)', type: 'money' }, { k: 'winner_name', label: 'Vencedor' },
    { k: 'status', label: 'Situação', type: 'select', opts: Object.entries(m.bid_status) }, ...(users.length ? [{ k: 'owner_id', label: 'Responsável', type: 'select', blank: true, opts: users }] : []),
    { k: 'notes', label: 'Observações (documentos exigidos, estratégia…)', type: 'textarea', wide: true, rows: 4 },
  ], x, async (body) => {
    lc.cur = x0 ? await api(`/api/licitacoes/licitacoes/${x0.id}`, { method: 'PUT', body }) : await api('/api/licitacoes/licitacoes', { method: 'POST', body });
    toast('Licitação salva'); renderLcBid(); refreshLcBadge();
  }, () => (x0 ? renderLcBid() : (lcPane('lcBids'), loadLcBids())));
  window.cxOrgaoPicker?.($('#lcBidForm'), x); // 143: órgão = cliente PJ do CRM
}
async function openLcBid(id) { try { await lcMeta(); if (!$('#lcDlg').open) $('#lcDlg').showModal(); lc.cur = await api(`/api/licitacoes/licitacoes/${id}`); renderLcBid(); } catch (err) { dsToast(err.message, 'danger'); } }
function renderLcBid() {
  const x = lc.cur; const ed = lc.meta.can_edit;
  $('#lcBidDetail').innerHTML = `<p><button type="button" class="link" data-lc-list>← Voltar às licitações</button></p>
    <h3 style="margin:4px 0">📑 ${esc(x.organ)} · ${esc([x.modality, x.number].filter(Boolean).join(' '))}</h3>
    <p><b>${esc(x.status_label)}</b> ${frAlerts(x.alerts)}</p>
    <div class="fr-info">${lcInfo('Plataforma', esc(x.platform))}${lcInfo('Processo', esc(x.process))}${lcInfo('Link', x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">abrir edital ↗</a>` : '')}
      ${lcInfo('Impugnação até', frD(x.impugnation_due))}${lcInfo('Proposta até', lcDT(x.proposal_due))}${lcInfo('Sessão', lcDT(x.session_at))}
      ${lcInfo('Veículos', x.vehicles)}${lcInfo('Estimado', lcMoney(x.estimated_cents))}${lcInfo('Nosso valor', lcMoney(x.our_cents))}${lcInfo('Vencedor', `${lcMoney(x.winner_cents)}${x.winner_name ? `<br><small class="muted">${esc(x.winner_name)}</small>` : ''}`)}
      ${lcInfo('Responsável', esc(x.owner_name))}${x.entity_name ? lcInfo('CNPJ que participa', esc(x.entity_name)) : ''}${x.customer ? lcInfo('Órgão no CRM', `<button type="button" class="link" data-lc-cli="${x.customer.id}">🔗 ${esc(x.customer.name)}</button>`) : ''}
      ${x.clarification_due ? lcInfo('Esclarecimento até', frD(x.clarification_due)) : ''}${x.result_at ? lcInfo('Resultado / ata', frD(x.result_at)) : ''}${x.appeal_due ? lcInfo('Recurso até', frD(x.appeal_due)) : ''}${x.counter_appeal_due ? lcInfo('Contrarrazões até', frD(x.counter_appeal_due)) : ''}${x.months ? lcInfo('Duração', `${x.months} meses`) : ''}</div>
    ${x.object ? `<p style="white-space:pre-wrap"><b>Objeto:</b> ${esc(x.object)}</p>` : ''}${x.notes ? `<p class="small-note" style="white-space:pre-wrap">${esc(x.notes)}</p>` : ''}
    ${x.contract ? `<p>📄 Contrato: <button type="button" class="link" data-lc-con="${x.contract.id}">${esc(x.contract.number || 'abrir')}</button></p>` : ''}
    ${ed ? `<p class="fr-actions"><button type="button" class="btn" data-lc-edit>✏️ Editar</button>
      ${!x.contract && !['perdida', 'desistida', 'cancelada'].includes(x.status) ? '<button type="button" class="btn primary" data-lc-win>🏆 Ganhamos: criar o contrato</button>' : ''}</p>` : ''}
    <div id="lcBidExtra"></div>`;
  lcPane('lcBidDetail');
  window.lcTender?.bid(x); // SAL TENDER: prazos sugeridos, habilitação e composição de preço (public/licitacoes-tender.js)
}
$('#lcBidDetail').addEventListener('click', (e) => {
  const t = e.target;
  if (t.closest('[data-lc-list]')) { lcPane('lcBids'); return loadLcBids(); }
  if (t.closest('[data-lc-edit]')) return lcBidForm(lc.cur);
  const con = t.closest('[data-lc-con]'); if (con) return openLcCon(Number(con.dataset.lcCon));
  if (t.closest('[data-lc-win]')) return lcConForm(null, lc.cur);
  const cli = t.closest('[data-lc-cli]'); if (cli) { $('#lcDlg').close(); return openCrm({ id: Number(cli.dataset.lcCli) }); }
});

// ---------------------------------------------------------------- contratos
let lcT2;
$('#lcConSearch').addEventListener('input', () => { clearTimeout(lcT2); lcT2 = setTimeout(loadLcCons, 300); });
$('#lcConStatus').addEventListener('change', () => loadLcCons());
async function loadLcCons() {
  try {
    const r221 = await api(`/api/licitacoes/contratos?q=${encodeURIComponent($('#lcConSearch').value)}&status=${$('#lcConStatus').value}`); const { list } = r221;
    avisoTeto('#lcConTable', r221, 'contratos públicos', 'Os vigentes vêm primeiro, pelo fim da vigência. Para achar os demais, escolha a situação ou procure — a procura olha todos.'); // 221 (P-219a)
    $('#lcConTable').innerHTML = list.length ? `<tr><th>Órgão / contrato</th><th>Vigência</th><th>Mensal</th><th>Veículos</th><th>A receber</th><th>Pendências</th></tr>${list.map((c) => `
      <tr class="fr-row" data-lc-con="${c.id}"><td><b>${esc(c.organ)}</b><br><small class="muted">${esc(c.number || '')} · ${esc(c.status_label)}</small></td>
      <td>${frD(c.start_date)} → ${frD(c.end_date)}</td><td>${lcMoney(c.monthly_cents)}</td><td>${c.vehicles ?? '—'}</td>
      <td>${lcMoney(c.open_cents)}${c.late_cents ? `<br><span class="pt-late">atrasado ${lcMoney(c.late_cents)}</span>` : ''}</td><td>${frAlerts(c.alerts) || '—'}</td></tr>`).join('')}`
      : '<tr><td class="muted">Nenhum contrato com esse filtro.</td></tr>';
  } catch (err) { $('#lcConTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
}
$('#lcConTable').addEventListener('click', (e) => { const r = e.target.closest('[data-lc-con]'); if (r) openLcCon(Number(r.dataset.lcCon)); });
$('#lcConNew').onclick = () => lcConForm(null);
function lcConForm(c0, fromBid = null) {
  const m = lc.meta; const x = c0 || (fromBid ? { organ: fromBid.organ, customer_id: fromBid.customer_id, customer: fromBid.customer, object: fromBid.object, vehicles: fromBid.vehicles, total_cents: fromBid.our_cents, status: 'vigente', payment_days: m.default_payment_days } : { status: 'vigente', payment_days: m.default_payment_days });
  lcForm($('#lcConForm'), c0 ? `✏️ Contrato ${esc(x.number || '')}` : fromBid ? `🏆 Contrato da licitação ${esc(fromBid.number || '')}` : '➕ Novo contrato público', [
    { k: 'organ', label: 'Órgão', req: true, wide: true }, { k: 'number', label: 'Nº do contrato' }, { k: 'commitment', label: 'Empenho / ata' },
    { k: 'object', label: 'Objeto', type: 'textarea', wide: true }, { k: 'start_date', label: 'Início da vigência', type: 'date' }, { k: 'end_date', label: 'Fim da vigência', type: 'date' },
    { k: 'total', label: 'Valor total (R$)', type: 'money' }, { k: 'monthly', label: 'Valor mensal (R$)', type: 'money' }, { k: 'vehicles', label: 'Qtde. de veículos', type: 'number' },
    { k: 'daily', label: 'Diária contratada por veículo (R$) — usada no pedido de reserva', type: 'money' }, // 172 (P-61)
    { k: 'base_date', label: 'Data-base do reajuste (vazio = início)', type: 'date' }, { k: 'guarantee_due', label: 'Vencimento da garantia', type: 'date' }, { k: 'payment_days', label: 'Prazo de pagamento (dias)', type: 'number' },
    { k: 'inspector_name', label: 'Fiscal do contrato' }, { k: 'inspector_contact', label: 'Contato do fiscal' },
    { k: 'status', label: 'Situação', type: 'select', opts: Object.entries(m.contract_status) }, { k: 'notes', label: 'Observações', type: 'textarea', wide: true },
  ], x, async (body) => {
    if (fromBid) body.bid_id = fromBid.id;
    lc.cur = c0 ? await api(`/api/licitacoes/contratos/${c0.id}`, { method: 'PUT', body }) : await api('/api/licitacoes/contratos', { method: 'POST', body });
    toast('Contrato salvo'); renderLcCon(); refreshLcBadge();
  }, () => (c0 ? renderLcCon() : fromBid ? renderLcBid() : (lcPane('lcCons'), loadLcCons())));
  window.cxOrgaoPicker?.($('#lcConForm'), x); // 143: órgão = cliente PJ do CRM
}
async function openLcCon(id) { try { await lcMeta(); if (!$('#lcDlg').open) $('#lcDlg').showModal(); lc.cur = await api(`/api/licitacoes/contratos/${id}`); renderLcCon(); } catch (err) { dsToast(err.message, 'danger'); } }
function renderLcCon() {
  const c = lc.cur; const m = lc.meta; const ed = m.can_edit;
  $('#lcConDetail').innerHTML = `<p><button type="button" class="link" data-lc-list>← Voltar aos contratos</button></p>
    <h3 style="margin:4px 0">📄 ${esc(c.organ)}${c.number ? ` · contrato ${esc(c.number)}` : ''} <span class="fr-st ${c.status === 'vigente' ? 'fr-st-disponivel' : ''}">${esc(c.status_label)}</span></h3>
    <p>${frAlerts(c.alerts)}</p>
    <div class="fr-info">${lcInfo('Vigência', `${frD(c.start_date)} → ${frD(c.end_date)}`)}${lcInfo('Valor mensal', lcMoney(c.monthly_cents))}${lcInfo('Valor total', lcMoney(c.total_cents))}
      ${lcInfo('Veículos', c.vehicles)}${lcInfo('Próximo reajuste', frD(c.next_readjust))}${lcInfo('Garantia até', frD(c.guarantee_due))}
      ${lcInfo('Empenho / ata', esc(c.commitment))}${lcInfo('Fiscal', `${esc(c.inspector_name || '—')}${c.inspector_contact ? `<br><small class="muted">${esc(c.inspector_contact)}</small>` : ''}`)}
      ${lcInfo('Pagamento', `${c.payment_days ?? m.default_payment_days} dias após a nota`)}${lcInfo('Faturado', lcMoney(c.billed_cents))}${lcInfo('A receber', `${lcMoney(c.open_cents)}${c.late_cents ? `<br><span class="pt-late">atrasado ${lcMoney(c.late_cents)}</span>` : ''}`)}
      ${c.bid ? lcInfo('Licitação', `<button type="button" class="link" data-lc-bid="${c.bid.id}">${esc([c.bid.modality, c.bid.number].filter(Boolean).join(' ') || 'abrir')}</button>`) : ''}${c.customer ? lcInfo('Órgão no CRM', `<button type="button" class="link" data-lc-cli="${c.customer.id}">🔗 ${esc(c.customer.name)}</button>`) : ''}</div>
    ${c.object ? `<p style="white-space:pre-wrap"><b>Objeto:</b> ${esc(c.object)}</p>` : ''}${c.notes ? `<p class="small-note" style="white-space:pre-wrap">${esc(c.notes)}</p>` : ''}
    ${ed ? '<p class="fr-actions"><button type="button" class="btn" data-lc-edit>✏️ Editar contrato</button></p>' : ''}

    <h4 class="dash-h">Notas fiscais e pagamentos</h4>
    ${ed ? `<form class="rep-filters fr-form" data-lc-inv><label>Competência <input name="period" placeholder="MM/AAAA" required style="width:100px" /></label><label>Nº da nota <input name="number" /></label>
      <label>Valor (R$) <input name="amount" inputmode="decimal" value="${esc(lcCents(c.monthly_cents))}" /></label><label>Emitida em <input type="date" name="issued_at" value="${m.today}" /></label><button class="btn primary">Lançar nota</button></form>` : ''}
    ${c.invoices.length ? `<div class="table-wrap"><table class="table com-table"><tr><th>Competência</th><th>Nota</th><th>Valor</th><th>Emitida</th><th>Vence</th><th>Pagamento</th></tr>${c.invoices.map((i) => `
      <tr><td>${esc(i.period.split('-').reverse().join('/'))}</td><td>${esc(i.number || '—')}</td><td>${lcMoney(i.amount_cents)}</td><td>${frD(i.issued_at)}</td><td>${frD(i.due)}</td>
      <td>${i.paid_at ? `✅ ${frD(i.paid_at)}${i.paid_cents != null && i.paid_cents !== i.amount_cents ? ` <small>(${lcMoney(i.paid_cents)})</small>` : ''}` : `${i.late_days ? `<span class="pt-late">⏰ ${i.late_days} dia(s) de atraso</span>` : '<span class="muted">em aberto</span>'}${ed ? ` <button type="button" class="link" data-lc-paid="${i.id}">recebido</button>` : ''}`}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nenhuma nota lançada.</p>'}

    <h4 class="dash-h">Aditivos, reajustes e ocorrências</h4>
    ${ed ? `<details class="fr-box"><summary>➕ Registrar</summary><form class="pt-new fr-form" data-lc-ev><div class="rep-filters">
      <label>Tipo <select name="kind">${Object.entries(m.event_kinds).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
      <label>Data <input type="date" name="date" value="${m.today}" /></label><label>Nova vigência até <input type="date" name="new_end_date" /></label>
      <label>Valor (R$) <input name="value" inputmode="decimal" placeholder="novo mensal (reajuste) ou novo total (aditivo de valor)" /></label></div>
      <label>Descrição <textarea name="description" rows="2"></textarea></label><p class="muted small-note">Aditivo de prazo muda o fim da vigência. Reajuste muda o valor mensal e conta 12 meses para o próximo. Aditivo de valor muda o valor total.</p>
      <p><button class="btn primary">Registrar</button></p></form></details>` : ''}
    ${c.events.length ? `<ul class="fr-links">${c.events.map((e) => `<li><b>${frD(e.date)}</b> · ${esc(e.kind_label)}${e.new_end_date ? ` → vigência até ${frD(e.new_end_date)}` : ''}${e.value_cents != null ? ` · ${lcMoney(e.value_cents)}` : ''}${e.description ? ` <small class="muted">— ${esc(e.description)}</small>` : ''}</li>`).join('')}</ul>` : '<p class="muted">Nenhum registro.</p>'}
    <div id="lcConExtra"></div><div id="lcConLig"></div><div id="lcConRes"></div>`;
  lcPane('lcConDetail');
  window.lcTender?.con(c); // SAL TENDER: saldo, empenhos, medições e atestados (public/licitacoes-tender.js)
  window.ligLcCon?.(c, $('#lcConLig')); // 107: carros do contrato (Frota) e notas → fatura (public/ligacoes.js)
  window.lcReserva?.(c, $('#lcConRes')); // 146: gerar pedido de reserva do contrato vigente (public/licitacoes-tender.js)
}
$('#lcConDetail').addEventListener('click', async (e) => {
  const t = e.target; const c = lc.cur;
  if (t.closest('[data-lc-list]')) { lcPane('lcCons'); return loadLcCons(); }
  if (t.closest('[data-lc-edit]')) return lcConForm(c);
  const bid = t.closest('[data-lc-bid]'); if (bid) return openLcBid(Number(bid.dataset.lcBid));
  const cli = t.closest('[data-lc-cli]'); if (cli) { $('#lcDlg').close(); return openCrm({ id: Number(cli.dataset.lcCli) }); }
  const paid = t.closest('[data-lc-paid]');
  if (paid) {
    const d = await dsPrompt({ titulo: 'Pagamento recebido', rotulo: 'Data do recebimento', tipo: 'date', valor: new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cuiaba' }), confirmar: 'Registrar' }); if (!d) return;
    try { lc.cur = await api(`/api/licitacoes/notas/${paid.dataset.lcPaid}`, { method: 'PUT', body: { paid_now: true, paid_at: d } }); toast('Pagamento registrado'); renderLcCon(); refreshLcBadge(); } catch (err) { dsToast(err.message, 'danger'); }
  }
});
$('#lcConDetail').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target; const body = Object.fromEntries(new FormData(f));
  const url = f.matches('[data-lc-inv]') ? `/api/licitacoes/contratos/${lc.cur.id}/notas` : `/api/licitacoes/contratos/${lc.cur.id}/eventos`;
  try { lc.cur = await api(url, { method: 'POST', body }); toast('Salvo'); renderLcCon(); refreshLcBadge(); } catch (err) { dsToast(err.message, 'danger'); }
});

// ---------------------------------------------------------------- certidões
async function loadLcCerts() {
  try {
    const { list } = await api('/api/licitacoes/certidoes');
    $('#lcCertTable').innerHTML = list.length ? `<tr><th>Certidão</th><th>Nº / emissor</th><th>Emitida</th><th>Validade</th><th>Arquivo</th></tr>${list.map((c) => `
      <tr class="fr-row" data-lc-cert="${c.id}"><td><b>${esc(c.name || c.kind_label)}</b>${c.name ? `<br><small class="muted">${esc(c.kind_label)}</small>` : ''}</td><td>${esc([c.number, c.issuer].filter(Boolean).join(' · ') || '—')}</td>
      <td>${frD(c.issued_at)}</td><td>${frD(c.valid_until)}${c.alert ? `<br>${frAlerts([c.alert])}` : ''}</td>
      <td>${c.has_file ? `<a href="/api/licitacoes/certidoes/${c.id}/arquivo?view=1" target="_blank" rel="noopener" data-stop>📄 abrir</a>` : '—'}</td></tr>`).join('')}`
      : '<tr><td class="muted">Nenhuma certidão cadastrada. Cadastre as de habilitação (CND federal, estadual, municipal, FGTS, CNDT…) com a validade: o sistema avisa 15 dias antes de vencer.</td></tr>';
  } catch (err) { $('#lcCertTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
}
$('#lcCertTable').addEventListener('click', async (e) => {
  if (e.target.closest('[data-stop]')) return;
  const r = e.target.closest('[data-lc-cert]'); if (!r || !lc.meta.can_edit) return;
  const { list } = await api('/api/licitacoes/certidoes');
  lcCertForm(list.find((c) => c.id === Number(r.dataset.lcCert)));
});
$('#lcCertNew').onclick = () => lcCertForm(null);
function lcCertForm(c0) {
  const m = lc.meta; const x = c0 || { kind: 'federal' };
  const el = $('#lcCertForm');
  el.innerHTML = `<p><button type="button" class="link" data-lc-back>← Voltar</button></p><h3 style="margin:4px 0">${c0 ? '🔄 Atualizar certidão' : '➕ Nova certidão'}</h3>
    <div class="lc-grid">${lcField({ k: 'kind', label: 'Tipo', type: 'select', opts: Object.entries(m.cert_kinds) }, x)}${lcField({ k: 'name', label: 'Nome (se quiser outro)' }, x)}
      ${lcField({ k: 'number', label: 'Número / código de controle' }, x)}${lcField({ k: 'issuer', label: 'Emissor' }, x)}
      ${lcField({ k: 'issued_at', label: 'Emitida em', type: 'date' }, x)}${lcField({ k: 'valid_until', label: 'Válida até', type: 'date' }, x)}
      ${m.entities?.length ? lcField({ k: 'entity_id', label: 'De qual CNPJ (vazio = vale para todos)', type: 'select', blank: true, opts: m.entities.map((e) => [e.id, e.name]) }, x) : ''}
      <label class="lc-wide">Arquivo (PDF ou foto)${x.has_file ? ' <small class="muted">— já tem um; enviar outro substitui</small>' : ''} <input type="file" name="file" accept="application/pdf,image/*" /></label>
      ${lcField({ k: 'notes', label: 'Observações', type: 'textarea', wide: true, rows: 2 }, x)}</div>
    <div class="pt-new-actions"><button class="btn primary">Salvar</button> <span class="muted" data-lc-msg></span></div>`;
  el.onclick = (e) => { if (e.target.closest('[data-lc-back]')) { lcPane('lcCerts'); loadLcCerts(); } };
  el.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(el); if (!fd.get('file')?.size) fd.delete('file');
    try { await api(c0 ? `/api/licitacoes/certidoes/${c0.id}` : '/api/licitacoes/certidoes', { method: c0 ? 'PUT' : 'POST', body: fd }); toast('Certidão salva'); lcPane('lcCerts'); loadLcCerts(); refreshLcBadge(); } catch (err) { $('[data-lc-msg]', el).textContent = err.message; }
  };
  lcPane('lcCertForm');
}

// =============================================================== 💰 Financeiro (etapa 7)
const fin = { meta: null };
function finPane(id) {
  const tab = { finForm: 'finList' }[id] || id;
  $$('#finTabs button').forEach((b) => b.classList.toggle('active', b.dataset.fpane === tab));
  $$('#finDlg .fin-pane').forEach((p) => p.classList.toggle('hidden', p.id !== id));
  $('#finDlg').scrollTop = 0;
}
async function finMeta() {
  if (fin.meta) return fin.meta;
  fin.meta = await api('/api/financeiro/meta');
  $$('#finDlg .fin-edit-only').forEach((el) => el.classList.toggle('hidden', !fin.meta.can_edit));
  if (fin.meta.restricted) $$('#finTabs [data-fpane="finImport"]').forEach((el) => el.classList.add('hidden')); // M07: restrito não importa planilha (o servidor recusa)
  return fin.meta;
}
async function openFinanceiro() {
  try { await finMeta(); } catch (err) { return dsToast(err.message, 'danger'); }
  if (!$('#finDlg').open) $('#finDlg').showModal();
  finPane('finList'); loadFin();
}
$('#btnFin').onclick = () => openFinanceiro();
$('#finTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fpane]'); if (!b) return;
  finPane(b.dataset.fpane);
  if (b.dataset.fpane === 'finList') loadFin();
  else window.cxOnPane?.(b.dataset.fpane); // abas de contas, conciliação, fluxo e categorias (public/caixa.js)
});
async function refreshFinBadge() {
  try {
    if (!state.me) return;
    const s = await api('/api/financeiro/resumo');
    $('#btnFin').classList.remove('hidden');
    const late = s.receber_vencido + s.pagar_vencido;
    $('#finBadge').textContent = late; $('#finBadge').classList.toggle('hidden', !late);
    $('#finLateCount').textContent = late; $('#finLateCount').classList.toggle('hidden', !late);
    return s;
  } catch { $('#btnFin').classList.add('hidden'); } // sem permissão: esconde o botão
}
setTimeout(refreshFinBadge, 3800);
setInterval(refreshFinBadge, 600000);

let finT;
$('#finSearch').addEventListener('input', () => { clearTimeout(finT); finT = setTimeout(loadFin, 300); });
$('#finAudience').addEventListener('change', () => loadFin());
$('#finStatus').addEventListener('change', () => loadFin());
const finDoc = (d) => (d?.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d?.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d || '');
/**
 * 215 (P-212c): aviso "Mostrando X de Y" das listas com teto — só aparece quando a lista foi cortada. `r` é a resposta
 * da lista ({ list, total, limite, cortada }); `oque` é o nome no plural ("faturas"); `dica` diz como ver as demais.
 * total nulo (pessoa restrita às suas unidades): diz só que a lista foi cortada. Todo texto passa por esc().
 */
function avisoTetoHtml(r, oque, dica = '') {
  if (!r?.cortada) return '';
  const n = (v) => Number(v).toLocaleString('pt-BR');
  const x = n((r.list || r.lista || []).length);
  return `<div class="ds-hint aviso-teto" style="margin:6px 0"><span class="ds-badge warn">Lista cortada</span> ${r.total != null
    ? `Mostrando <b>${x}</b> de <b>${n(r.total)}</b> ${esc(oque)}.`
    : `Mostrando os primeiros <b>${x}</b> ${esc(oque)} — existem mais.`} ${esc(dica)}</div>`;
}
/** Põe (ou tira) o aviso logo acima da tabela. `tabela` = seletor ou elemento da tabela. */
function avisoTeto(tabela, r, oque, dica = '') {
  const el = typeof tabela === 'string' ? document.querySelector(tabela) : tabela;
  if (!el) return;
  const alvo = el.closest('.ds-table-wrap, .table-wrap') || el;
  if (alvo.previousElementSibling?.classList.contains('aviso-teto')) alvo.previousElementSibling.remove();
  alvo.insertAdjacentHTML('beforebegin', avisoTetoHtml(r, oque, dica));
}
window.avisoTeto = avisoTeto; window.avisoTetoHtml = avisoTetoHtml;
/** 214 (P-209e): faixa acima da tabela do Financeiro — quantos lançamentos o filtro tem, o aviso de corte e a exportação completa. */
function finAvisoCorte(r, q) {
  let box = $('#finCorte');
  if (!box) { box = document.createElement('div'); box.id = 'finCorte'; box.className = 'ds-hint'; box.style.margin = '6px 0'; const tw = $('#finTable').closest('.ds-table-wrap, .table-wrap') || $('#finTable'); tw.before(box); }
  const total = Number(r.total ?? r.list.length);
  if (!total) { box.innerHTML = ''; return; }
  const n = (v) => Number(v).toLocaleString('pt-BR');
  const exp = (f) => `/api/financeiro/lancamentos-exportar?${new URLSearchParams([...q, ['formato', f]])}`;
  box.innerHTML = `${r.cortada
    ? `<span class="ds-badge warn">Lista cortada</span> A tela mostra os primeiros <b>${n(r.list.length)}</b> de <b>${n(total)}</b> lançamentos deste filtro (os mais próximos do vencimento primeiro). Para ver os demais, <b>filtre</b> por situação, tipo ou busque pelo nome ou CPF/CNPJ — a busca procura em todos — ou exporte a lista completa: `
    : `${n(total)} lançamento(s) neste filtro. Exportar: `}<a class="btn small" href="${esc(exp('xlsx'))}" download>📊 Excel</a> <a class="btn small" href="${esc(exp('csv'))}" download>📄 CSV</a>`;
}
async function loadFin() {
  try {
    const q = new URLSearchParams({ q: $('#finSearch').value, audience: $('#finAudience').value, status: $('#finStatus').value });
    const [s, lanc] = await Promise.all([refreshFinBadge(), api(`/api/financeiro/lancamentos?${q}`)]);
    const { list } = lanc;
    finAvisoCorte(lanc, q); // 214 (P-209e): avisa quando a lista foi cortada e oferece a exportação completa
    // 144: indicadores, tabela, situação e estados vazio/erro já no padrão (.ds-kpi/.ds-table/.ds-badge/dsEmpty)
    if (s) $('#finCards').innerHTML = [
      [money(s.a_receber_cents), `A receber (${s.a_receber})`], [money(s.receber_vencido_cents), `Clientes vencidos (${s.receber_vencido})`, s.receber_vencido],
      [money(s.recebido_mes_cents), 'Recebido no mês'], [money(s.a_pagar_cents), `A pagar (${s.a_pagar})`], [money(s.pagar_vencido_cents), `Fornecedores vencidos (${s.pagar_vencido})`, s.pagar_vencido],
      [money(s.pago_mes_cents), 'Pago no mês'],
    ].map(([n, l, alert]) => `<div class="ds-kpi${alert ? ' fin-kpi-alert' : ''}"><span class="ds-kpi-label">${l}</span><strong class="ds-kpi-value ds-num">${n}</strong></div>`).join('');
    const ed = fin.meta.can_edit;
    fin.list = list;
    if (!list.length) {
      $('#finTable').innerHTML = '<tr><td colspan="6"></td></tr>';
      window.dsEmpty($('#finTable td'), { icone: '📒', titulo: 'Nenhum lançamento', texto: 'Nada com esse filtro. Mude a situação ou o tipo, ou procure por outro nome.', acao: ed ? { rotulo: '➕ Novo lançamento', onClick: () => $('#finNew').click() } : undefined });
      return;
    }
    const finSit = (x) => (x.status === 'pago' ? 'ok' : x.status === 'cancelado' ? 'muted' : x.status !== 'aberto' ? 'info' : x.alert?.level === 'vencido' ? 'danger' : 'warn');
    $('#finTable').innerHTML = `<thead><tr><th>Quem</th><th>Descrição</th><th class="ds-num">Valor</th><th>Vencimento</th><th>Situação</th><th><span class="ds-sr">Ações</span></th></tr></thead><tbody>${list.map((x) => `
      <tr data-fin="${x.id}"><td>${x.audience === 'cliente' ? '👤' : '🏭'} <b>${esc(x.name || '—')}</b><br><small class="muted">${esc(finDoc(x.doc))}</small></td>
      <td>${esc(x.description)}${x.ref ? ` <small class="muted">· ${esc(x.ref)}</small>` : ''}${x.plate ? ` <small class="muted">· 🚗 ${esc(x.plate)}</small>` : ''}${x.insurance_policy_id ? ` ${window.dsBadge('🛡️ parcela da apólice', 'info')}` : ''}${x.visible ? '' : '<br><small class="muted">🔒 não aparece no site</small>'}${x.notes ? `<br><small class="muted">📝 ${esc(x.notes.slice(0, 80))}</small>` : ''}</td>
      <td class="ds-num">${money(x.amount_cents)}${x.method_label ? `<br><small class="muted">${esc(x.method_label)}</small>` : ''}</td>
      <td>${frD(x.due_date)}${x.alert ? `<br>${frAlerts([x.alert])}` : ''}</td>
      <td>${window.dsBadge(x.status_label, finSit(x))}${x.paid_at ? `<br><small class="muted">em ${frD(x.paid_at)}</small>` : ''}</td>
      <td class="row">${x.has_file ? `<a class="btn small" href="/api/financeiro/lancamentos/${x.id}/arquivo?view=1" target="_blank" rel="noopener" aria-label="Abrir o arquivo">📄</a>` : ''}
        ${ed && x.status === 'aberto' && x.audience === 'cliente' && x.source !== 'faturamento' && window.mktBenefitDialog ? '<button class="btn small" data-fin-act="beneficio" title="Benefício do Marketing (cupom/indicação aprovados)">🎁</button> ' : ''}${ed && x.status === 'aberto' ? `<button class="btn small" data-fin-act="pago">✅ ${x.audience === 'cliente' ? 'Recebido' : 'Pago'}</button> <button class="btn small" data-fin-act="avisar" title="Manda no WhatsApp com o boleto/nota">📲 Avisar</button>${!['faturamento', 'acordo'].includes(x.source) && window.finParcialDialog ? ' <button class="btn small" data-fin-act="parcial" title="Recebeu/pagou só uma parte: o saldo vira uma cobrança nova">💵 Parcial</button>' : ''}` : ''}
        ${ed ? `<button class="btn small" data-fin-act="editar" aria-label="Editar lançamento">✏️</button>` : ''}</td></tr>`).join('')}</tbody>`; // o aviso de lista cortada e a exportação completa ficam em finAvisoCorte (214)
  } catch (err) {
    $('#finTable').innerHTML = '<tr><td colspan="6"></td></tr>';
    window.dsError($('#finTable td'), err, () => loadFin());
  }
}
$('#finTable').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-fin-act]'); if (!b) return;
  const x = fin.list.find((i) => i.id === Number(b.closest('[data-fin]').dataset.fin));
  try {
    if (b.dataset.finAct === 'editar') return finForm(x);
    if (b.dataset.finAct === 'parcial') { if (await window.finParcialDialog(x)) loadFin(); return; } // 114 (public/fin-rotinas.js)
    if (b.dataset.finAct === 'beneficio') { if (await window.mktBenefitDialog(x)) loadFin(); return; } // 114 (public/marketing.js)
    if (b.dataset.finAct === 'pago') {
      if (window.cxBaixaDialog) { // escolhe a conta (opcional): baixa + movimentação no caixa
        const r = await window.cxBaixaDialog(x); if (!r) return;
        await api(`/api/financeiro/lancamentos/${x.id}`, { method: 'PUT', body: { status: 'pago', ...r } });
        toast('Baixa registrada'); return loadFin();
      }
      const d = (await dsPrompt({ titulo: 'Dar baixa', rotulo: `Data do ${x.audience === 'cliente' ? 'recebimento' : 'pagamento'}`, dica: 'DD/MM/AAAA', valor: new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }), tipo: 'text', obrigatorio: false, confirmar: 'Dar baixa' }));
      if (d === null) return;
      await api(`/api/financeiro/lancamentos/${x.id}`, { method: 'PUT', body: { status: 'pago', paid_at: d } });
      toast('Baixa registrada'); return loadFin();
    }
    if (b.dataset.finAct === 'avisar') {
      if (!(await dsConfirm({ titulo: 'Avisar no WhatsApp', texto: `Enviar "${x.description}" (${money(x.amount_cents)}) no WhatsApp de ${x.name || finDoc(x.doc)}${x.has_file ? ', com o arquivo anexado' : ''}?`, confirmar: 'Enviar' }))) return;
      b.disabled = true;
      try { await api(`/api/financeiro/lancamentos/${x.id}/avisar`, { method: 'POST', body: {} }); toast('Enviado no WhatsApp'); }
      catch (err) {
        if (err.message.includes('Informe o número') || err.message.includes('não tem WhatsApp')) {
          const phone = (await dsPrompt({ titulo: 'WhatsApp do destinatário', texto: err.message, rotulo: 'WhatsApp (com DDD)', tipo: 'tel', placeholder: '65 99999-1234', confirmar: 'Enviar' })); if (!phone) return;
          await api(`/api/financeiro/lancamentos/${x.id}/avisar`, { method: 'POST', body: { phone } }); toast('Enviado no WhatsApp');
        } else throw err;
      } finally { b.disabled = false; }
    }
  } catch (err) { dsToast(err.message, 'danger'); }
});
$('#finNew').onclick = () => finForm(null);
function finForm(x0) {
  const m = fin.meta; const x = x0 ? { ...x0, amount_cents: x0.amount_cents } : { audience: $('#finAudience').value || 'cliente', visible: 1 };
  const el = $('#finForm');
  const f = (spec) => lcField(spec, x);
  el.innerHTML = `<p><button type="button" class="link" data-fin-back>← Voltar</button></p><h3 style="margin:4px 0">${x0 ? '✏️ Lançamento' : '➕ Novo lançamento'}</h3>
    <div class="lc-grid">
      ${x0 ? `<div><small class="muted">${esc(x.audience_label)}</small><br><b>${esc(x.name || '—')}</b> · ${esc(finDoc(x.doc))}</div>` : `${f({ k: 'audience', label: 'Tipo', type: 'select', opts: Object.entries(m.audiences) })}
      <label>CPF/CNPJ * <input name="doc" inputmode="numeric" placeholder="000.000.000-00" /></label>
      <label>Nome <input name="name" placeholder="vem do cadastro" /><small class="muted" data-fin-who></small></label>`}
      ${f({ k: 'description', label: 'Descrição', req: true, wide: true, ph: 'Locação de março · Franquia de avaria · Revisão do ABC1D23' })}
      ${f({ k: 'ref', label: 'Nº (nota, fatura, contrato)' })}
      ${f({ k: 'plate', label: 'Placa (para a rentabilidade por carro)', ph: 'ABC1D23' })}
      ${(m.units || []).length || m.restricted ? `<label>Unidade <select name="unit_id">${m.restricted ? '' : '<option value="">— a do carro da placa —</option>'}${m.units.map((u) => `<option value="${u.id}"${Number(x.unit_id) === u.id ? ' selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>` : ''}
      ${f({ k: 'amount', label: 'Valor (R$)', type: 'money', req: true })}
      ${f({ k: 'due_date', label: 'Vencimento', type: 'date' })}
      ${f({ k: 'method', label: 'Forma', type: 'select', blank: true, opts: Object.entries(m.methods) })}
      ${f({ k: 'pix_code', label: 'Pix copia e cola', wide: true })}
      ${f({ k: 'pay_link', label: 'Link de pagamento', wide: true, ph: 'https://' })}
      <label class="lc-wide">Boleto, nota ou recibo (PDF ou foto)${x.has_file ? ' <small class="muted">— já tem um; enviar outro substitui</small>' : ''} <input type="file" name="file" accept="application/pdf,image/*" /></label>
      <label class="lc-wide"><input type="checkbox" name="visible" value="1" ${x.visible ? 'checked' : ''} /> Aparece na Minha conta do site</label>
      ${x0 ? f({ k: 'status', label: 'Situação', type: 'select', opts: Object.entries(m.status) }) : ''}
      ${f({ k: 'notes', label: 'Observações internas (não aparecem no site)', type: 'textarea', wide: true, rows: 2 })}
    </div>
    <div class="pt-new-actions"><button class="btn primary">Salvar</button> <span class="muted" data-fin-msg></span></div>`;
  el.onclick = (e) => { if (e.target.closest('[data-fin-back]')) { finPane('finList'); loadFin(); } };
  const docIn = $('[name=doc]', el);
  if (docIn) docIn.onchange = async () => {
    try {
      const r = await api(`/api/financeiro/busca?audience=${$('[name=audience]', el).value}&doc=${encodeURIComponent(docIn.value)}`);
      $('[data-fin-who]', el).textContent = !r.doc ? '⚠️ CPF/CNPJ inválido' : r.found ? `✅ ${r.name}` : 'Não está no cadastro (pode lançar assim mesmo)';
      if (r.found && !$('[name=name]', el).value) $('[name=name]', el).value = r.name;
    } catch { /* segue */ }
  };
  el.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(el); if (!fd.get('file')?.size) fd.delete('file');
    if (!fd.get('visible')) fd.set('visible', '0');
    try {
      await api(x0 ? `/api/financeiro/lancamentos/${x0.id}` : '/api/financeiro/lancamentos', { method: x0 ? 'PUT' : 'POST', body: fd });
      toast('Lançamento salvo'); finPane('finList'); loadFin();
    } catch (err) { $('[data-fin-msg]', el).textContent = err.message; }
  };
  finPane('finForm');
}
async function finImport(dry) {
  const form = $('#finImportForm'); const fd = new FormData(form);
  if (!fd.get('file')?.size) return ($('#finImportMsg').textContent = 'Escolha a planilha.');
  if (dry) fd.set('dry_run', '1');
  $('#finImportMsg').textContent = dry ? 'Conferindo…' : 'Importando…';
  try {
    const r = await api('/api/financeiro/importar', { method: 'POST', body: fd });
    $('#finImportMsg').textContent = '';
    $('#finImportResult').innerHTML = `<p>${dry ? '🔎 <b>Conferência (nada foi gravado):</b>' : '✅ <b>Importado:</b>'} ${r.lidas} linha(s) lida(s) · <b>${r.novos}</b> nova(s) · <b>${r.atualizados}</b> com situação atualizada · ${r.ignorados.length} ignorada(s).</p>
      <p class="muted">Colunas reconhecidas: ${r.colunas.join(', ')}</p>${r.ignorados.length ? `<ul class="muted">${r.ignorados.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}`;
    if (!dry) refreshFinBadge();
  } catch (err) { $('#finImportMsg').textContent = err.message; }
}
$('#finImportCheck').onclick = () => finImport(true);
$('#finImportForm').onsubmit = (e) => { e.preventDefault(); finImport(false); };

// =============================================================== 📈 Rentabilidade por carro (Frota) — docs/RENTABILIDADE.md
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
$('#frRentPer').addEventListener('change', () => { $$('[data-rent-dates]').forEach((el) => el.classList.toggle('hidden', $('#frRentPer').value !== 'datas')); if ($('#frRentPer').value !== 'datas') loadRent(); });
$('#frRentFrom').addEventListener('change', () => loadRent());
$('#frRentTo').addEventListener('change', () => loadRent());
$('#frRentSort').addEventListener('change', () => renderRent());
async function loadRent() {
  const per = $('#frRentPer').value;
  const q = per === 'datas' ? `de=${$('#frRentFrom').value}&ate=${$('#frRentTo').value}` : `periodo=${per}`;
  if (per === 'datas' && !$('#frRentFrom').value) return;
  try { fr.rent = await api(`/api/frota/rentabilidade?${q}`); renderRent(); }
  catch (err) { $('#frRentTable').innerHTML = `<tr><td>${esc(err.message)}</td></tr>`; }
}
function renderRent() {
  const d = fr.rent; if (!d) return;
  const t = d.totals;
  $('#frRentCards').innerHTML = [
    [money(t.revenue_cents), 'Receita'], [money(t.costs_cents), 'Custos'], [money(t.result_cents), 'Resultado', t.result_cents < 0],
    [pct(t.occupancy), 'Ocupação média'], [money(t.maintenance_cents), 'Manutenção'], [t.prejuizo, 'Carros com prejuízo', t.prejuizo],
    ...(t.adiantamento_clientes_cents ? [[money(t.adiantamento_clientes_cents), 'Adiantamento de clientes (fora da receita)']] : []), // 183 (P-54)
  ].map(([n, l, alert]) => `<div class="pt-card ${alert ? 'fr-card-alert' : ''}"><b>${n}</b><span>${l}</span></div>`).join('');
  const hints = [];
  if (t.sem_receita) hints.push(`${t.sem_receita} carro(s) ficaram locados no período sem valor de locação lançado: informe o <b>Valor da locação</b> na saída/devolução ou lance a cobrança no 💰 Financeiro com a placa.`);
  if (t.sem_custo_fixo) hints.push(`${t.sem_custo_fixo} carro(s) sem <b>custo fixo mensal</b> (parcela, rastreador e outros): preencha em Editar dados do veículo para o resultado ficar real. Seguro e IPVA vêm dos documentos do carro.`);
  if (t.fines_pending_cents) hints.push(`Multas ainda a cobrar dos clientes no período: <b>${money(t.fines_pending_cents)}</b> (não entram no resultado).`);
  if (t.adiantamento_clientes_cents) hints.push(`<b>Adiantamento de clientes: ${money(t.adiantamento_clientes_cents)}</b> em ${t.adiantamento_clientes_n} pagamento(s) online de reserva ainda <b>sem carro retirado</b>. Não conta como receita de nenhum carro; passa para o carro utilizado quando a saída for feita.`); // 183 (P-54)
  if (t.revenue_reserva_online_cents) hints.push(`Reservas pagas online já com carro retirado: <b>${money(t.revenue_reserva_online_cents)}</b> entraram na receita do carro utilizado.`);
  $('#frRentHint').innerHTML = hints.length ? `<ul class="muted">${hints.map((h) => `<li>${h}</li>`).join('')}</ul>` : '';
  const key = { result: 'result_cents', result_month: 'result_month_cents', occupancy: 'occupancy', revenue: 'revenue_cents', maintenance: 'maintenance_cents' }[$('#frRentSort').value];
  const list = [...d.list].sort((a, b) => (b[key] ?? -Infinity) - (a[key] ?? -Infinity));
  $('#frRentTable').innerHTML = list.length ? `<tr><th>Carro</th><th>Ocupação</th><th>Receita</th><th>Manutenção</th><th>Outros custos</th><th>Resultado</th><th>Por mês</th></tr>${list.map((x) => `
    <tr class="fr-row" data-fr-open="${x.id}"><td><b>${esc(x.plate)}</b> ${esc(x.model || '')}${x.year ? ` <small class="muted">${x.year}</small>` : ''}<br><small class="muted">${esc((fr.meta.status || {})[x.status] || x.status)}${x.km ? ` · ${frKm(x.km)} rodados` : ''}</small>${x.flags.length ? `<br>${frAlerts(x.flags)}` : ''}</td>
    <td>${pct(x.occupancy)}<br><small class="muted">${x.rented_days} de ${x.active_days} dias</small></td>
    <td>${money(x.revenue_cents)}${x.revenue_per_rented_day_cents ? `<br><small class="muted">${money(x.revenue_per_rented_day_cents)}/dia locado</small>` : ''}${x.missing.revenue ? '<br><small class="error">sem valor lançado</small>' : ''}</td>
    <td>${money(x.maintenance_cents)}${x.cost_per_km_cents ? `<br><small class="muted">${money(x.cost_per_km_cents)}/km</small>` : ''}</td>
    <td><small>${[x.fixed_cents ? `Fixo ${money(x.fixed_cents)}` : '', x.docs_cents ? `Seguro/IPVA ${money(x.docs_cents)}` : '', x.supplier_cents ? `Fornec. ${money(x.supplier_cents)}` : '', x.fines_cents ? `Multas ${money(x.fines_cents)}` : '', x.fuel_cents ? `Combustível ${money(x.fuel_cents)}` : '', x.tolls_cents ? `Pedágios ${money(x.tolls_cents)}${x.tolls_pending_cents ? ` (a repassar ${money(x.tolls_pending_cents)})` : ''}` : ''].filter(Boolean).join('<br>') || '—'}</small></td>
    <td><b class="${x.result_cents < 0 ? 'error' : ''}">${money(x.result_cents)}</b>${x.margin != null ? `<br><small class="muted">margem ${pct(x.margin)}</small>` : ''}</td>
    <td>${x.result_month_cents != null ? money(x.result_month_cents) : '—'}</td></tr>`).join('')}`
    : '<tr><td class="muted">Nenhum veículo no período.</td></tr>';
}
$('#frRentTable').addEventListener('click', (e) => { const r = e.target.closest('[data-fr-open]'); if (r) openFrotaVehicle(Number(r.dataset.frOpen)); });
