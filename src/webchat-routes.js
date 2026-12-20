// Rotas públicas do chat do site. Ver src/webchat.js.
//  GET  /webchat.js            script para colar no site (cria o botão e a janelinha)
//  GET  /webchat               janela do chat (também funciona como link direto)
//  GET  /webchat/api/config    título, cor e saudação
//  POST /webchat/api/start     { name, phone?, email?, consent, page? } → { token }
//  POST /webchat/api/send      { text }                 (cabeçalho X-Webchat-Token)
//  GET  /webchat/api/messages?after=<cursor>            (cabeçalho X-Webchat-Token)
//  GET  /webchat/api/media/:id?t=<token>
import crypto from 'node:crypto';
import express from 'express';
import * as wc from './webchat.js';

const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
const tokenOf = (req) => req.get('x-webchat-token') || '';

export function mountWebchat(app) {
  const r = express.Router();
  const send = (fn) => (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(fn(req, res));
    } catch (err) {
      if (!(err instanceof wc.WebchatError)) console.error('Chat do site:', err);
      res.status(err.status || 500).json({ error: err instanceof wc.WebchatError ? err.message : 'Erro no servidor. Tente de novo.', code: err.code || null });
    }
  };

  // configuração pública (lida pelo script dentro do site da empresa, que é outro endereço)
  r.get('/api/config', (req, res, next) => { res.set('Access-Control-Allow-Origin', '*'); next(); }, send(() => { const s = wc.webchatSettings(); return { enabled: s.enabled, title: s.title, greeting: s.greeting, color: s.color, max: wc.MAX_TEXT }; }));
  r.post('/api/start', send((req) => wc.startSession({ ...(req.body || {}), ip: clientIp(req), ua: req.get('user-agent') })));
  r.post('/api/send', send((req) => wc.visitorSend(tokenOf(req), req.body?.text)));
  r.get('/api/messages', send((req) => wc.visitorMessages(tokenOf(req), req.query.after)));
  r.get('/api/media/:id', (req, res) => {
    try {
      const f = wc.visitorMedia(String(req.query.t || ''), req.params.id);
      res.set('Cache-Control', 'private, max-age=3600');
      res.download(f.full, f.name, { dotfiles: 'deny' });
    } catch (err) { res.status(err.status || 500).type('text').send(err.message || 'Erro'); }
  });

  // janela do chat: pode ficar dentro dos sites autorizados
  r.get('/', (req, res) => {
    const s = wc.webchatSettings();
    const nonce = crypto.randomBytes(16).toString('base64'); // 147: script da janela só com nonce (nada de 'unsafe-inline')
    res.removeHeader('X-Frame-Options');
    res.set({
      'Content-Security-Policy': `frame-ancestors 'self' ${s.origins.join(' ')}; default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'nonce-${nonce}'; script-src-attr 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; connect-src 'self'`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    res.type('html').send(framePage(s, nonce));
  });
  app.use('/webchat', r);

  // script para colar no site
  app.get('/webchat.js', (req, res) => {
    res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Cross-Origin-Resource-Policy': 'cross-origin' });
    res.send(LOADER);
  });
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Script que o site carrega: botão redondo no canto + janelinha (iframe) do ZapDesk
const LOADER = `(function () {
  if (window.__zapdeskChat) return; window.__zapdeskChat = true;
  var me = document.currentScript; if (!me || !me.src || !window.fetch) return; var base = new URL(me.src).origin;
  var side = (me.getAttribute('data-position') || 'right') === 'left' ? 'left' : 'right';
  // data-bottom: distância do botão até a base da tela, em px (para não cobrir outro botão flutuante, como o do WhatsApp)
  var bottom = Math.min(400, Math.max(0, parseInt(me.getAttribute('data-bottom'), 10) || 20));
  // ZapDesk fora do ar ou chat desligado em Ajustes: não mostra nada e não gera erro no site
  fetch(base + '/webchat/api/config').then(function (r) { return r.ok ? r.json() : null; }).then(function (cfg) {
    if (!cfg || !cfg.enabled || !document.body) return;
    var color = cfg.color || '#b8312b';
    var btn = document.createElement('button');
    btn.type = 'button'; btn.setAttribute('aria-label', cfg.title || 'Abrir chat');
    btn.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2z"/></svg><span style="display:none;position:absolute;top:-4px;right:-4px;background:#fbc52b;color:#3a2a00;border-radius:10px;min-width:20px;height:20px;font:bold 12px/20px system-ui,sans-serif;text-align:center"></span>';
    btn.style.cssText = 'position:fixed;bottom:' + bottom + 'px;' + side + ':20px;width:60px;height:60px;border-radius:50%;border:0;background:' + color + ';box-shadow:0 4px 14px rgba(0,0,0,.25);cursor:pointer;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:0';
    var badge = btn.querySelector('span');
    var frame = document.createElement('iframe');
    frame.title = cfg.title || 'Chat'; frame.src = base + '/webchat?embed=1&page=' + encodeURIComponent(location.href.slice(0, 300));
    // computador: janelinha acima do botão; celular (até 520px): tela inteira, fechando pelo ✕ do cabeçalho
    var cssBig = 'position:fixed;bottom:' + (bottom + 70) + 'px;' + side + ':20px;width:370px;height:560px;max-width:calc(100vw - 32px);max-height:calc(100vh - ' + (bottom + 90) + 'px);border:0;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.25);z-index:2147483000;background:#fff;display:';
    var cssSmall = 'position:fixed;top:0;left:0;width:100%;height:100%;border:0;border-radius:0;z-index:2147483001;background:#fff;display:';
    var small = function () { return window.matchMedia && window.matchMedia('(max-width: 520px)').matches; };
    frame.style.cssText = cssBig + 'none';
    var open = false;
    function toggle(v) {
      open = v === undefined ? !open : v;
      var sm = small();
      frame.style.cssText = (sm ? cssSmall : cssBig) + (open ? 'block' : 'none');
      btn.style.visibility = open && sm ? 'hidden' : 'visible';
      if (open) { badge.style.display = 'none'; frame.contentWindow && frame.contentWindow.postMessage({ zdw: 'open' }, base); }
    }
    btn.onclick = function () { toggle(); };
    window.addEventListener('message', function (e) {
      if (e.origin !== base || !e.data || !e.data.zdw) return;
      if (e.data.zdw === 'close') toggle(false);
      if (e.data.zdw === 'unread' && !open && e.data.n > 0) { badge.textContent = e.data.n > 9 ? '9+' : e.data.n; badge.style.display = 'block'; }
    });
    document.body.appendChild(frame); document.body.appendChild(btn);
  }).catch(function () {});
})();`;

function framePage(s, nonce) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${esc(s.title)}</title>
<style>
  :root { --c: ${s.color}; }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body { font: 15px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2933; background: #fff; display: flex; flex-direction: column; }
  header { background: var(--c); color: #fff; padding: 12px 14px; display: flex; align-items: center; gap: 10px; }
  header b { flex: 1; font-size: 16px; }
  header button { background: transparent; border: 0; color: #fff; font-size: 22px; cursor: pointer; line-height: 1; padding: 2px 6px; }
  main { flex: 1; overflow-y: auto; padding: 12px; background: #f3efe9; }
  .greet { background: #fff; border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; box-shadow: 0 1px 1px rgba(0,0,0,.06); }
  form.start { background: #fff; border-radius: 10px; padding: 12px; display: grid; gap: 10px; }
  label { display: grid; gap: 4px; font-size: 13px; color: #4a5562; }
  input, textarea { font: inherit; padding: 9px 10px; border: 1px solid #c9ced4; border-radius: 8px; width: 100%; }
  input:focus, textarea:focus { outline: 2px solid var(--c); outline-offset: -1px; border-color: transparent; }
  .consent { display: flex; gap: 8px; align-items: flex-start; font-size: 12px; color: #4a5562; }
  .consent input { width: auto; margin-top: 2px; }
  .btn { background: var(--c); color: #fff; border: 0; border-radius: 8px; padding: 10px 14px; font: inherit; font-weight: 600; cursor: pointer; }
  .btn:disabled { opacity: .6; cursor: default; }
  .msg { max-width: 82%; margin: 4px 0; padding: 7px 10px; border-radius: 10px; white-space: pre-wrap; overflow-wrap: anywhere; box-shadow: 0 1px 1px rgba(0,0,0,.06); }
  .msg.me { margin-left: auto; background: #dcf8c6; border-top-right-radius: 2px; }
  .msg.them { background: #fff; border-top-left-radius: 2px; }
  .msg small { display: block; font-size: 11px; color: #6b7785; margin-top: 2px; text-align: right; }
  .msg .who { font-size: 12px; font-weight: 600; color: var(--c); display: block; margin-bottom: 2px; }
  .msg.del { font-style: italic; color: #6b7785; }
  .msg a { color: inherit; }
  .msg img { max-width: 100%; border-radius: 6px; display: block; margin-bottom: 4px; }
  footer { display: flex; gap: 8px; padding: 8px; border-top: 1px solid #e3e6ea; background: #fff; padding-bottom: max(8px, env(safe-area-inset-bottom)); }
  footer textarea { resize: none; height: 42px; max-height: 120px; }
  .err { color: #c0392b; font-size: 13px; padding: 6px 12px; background: #fff; }
  .hidden { display: none !important; }
  .closed { text-align: center; font-size: 12px; color: #6b7785; margin: 8px 0; }
  .off { padding: 30px 20px; text-align: center; color: #4a5562; }
</style></head><body>
<header><b>${esc(s.title)}</b><button type="button" id="x" class="hidden" aria-label="Fechar">✕</button></header>
${s.enabled ? `
<main id="main">
  <div class="greet">${esc(s.greeting)}</div>
  <form class="start hidden" id="start" autocomplete="on">
    <label>Seu nome *<input name="name" required maxlength="80" autocomplete="name"></label>
    <label>WhatsApp (opcional)<input name="phone" inputmode="tel" maxlength="20" placeholder="65 99999-0000" autocomplete="tel"></label>
    <label>E-mail (opcional)<input name="email" type="email" maxlength="120" autocomplete="email"></label>
    <label class="consent"><input type="checkbox" name="consent" required> <span>Concordo que meus dados e mensagens sejam usados para este atendimento, conforme a Lei Geral de Proteção de Dados (LGPD).</span></label>
    <button class="btn">Começar conversa</button>
  </form>
  <div id="list"></div>
</main>
<div class="err hidden" id="err" role="alert"></div>
<footer class="hidden" id="composer">
  <textarea id="text" placeholder="Escreva sua mensagem…" maxlength="${wc.MAX_TEXT}" aria-label="Mensagem"></textarea>
  <button class="btn" id="send" type="button" aria-label="Enviar">➤</button>
</footer>` : '<div class="off">O chat está indisponível no momento. 🙏</div>'}
<script nonce="${nonce}">
(function () {
  var params = new URLSearchParams(location.search);
  var embed = params.get('embed') === '1';
  var page = params.get('page') || (embed ? '' : document.referrer || '');
  var x = document.getElementById('x');
  if (embed) { x.classList.remove('hidden'); x.onclick = function () { parent.postMessage({ zdw: 'close' }, '*'); }; }
  if (!${s.enabled ? 'true' : 'false'}) return;
  var KEY = 'zapdesk_webchat';
  var token = null; try { token = localStorage.getItem(KEY); } catch (e) {}
  var cursor = 0, seen = {}, unread = 0, visible = !embed, timer = null;
  var $ = function (id) { return document.getElementById(id); };
  function err(m) { $('err').textContent = m || ''; $('err').classList.toggle('hidden', !m); }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(t) { return esc(t).replace(/\\*([^*\\n]+)\\*/g, '<b>$1</b>').replace(/(https?:\\/\\/[^\\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'); }
  function hhmm(ts) { var d = new Date(ts * 1000); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  function api(path, opts) {
    opts = opts || {}; opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (token) opts.headers['X-Webchat-Token'] = token;
    return fetch('/webchat/api/' + path, opts).then(function (r) { return r.json().then(function (j) { if (!r.ok) { var e = new Error(j.error || 'Erro'); e.code = j.code; throw e; } return j; }); });
  }
  function showChat() { $('start').classList.add('hidden'); $('composer').classList.remove('hidden'); }
  function showStart() { $('start').classList.remove('hidden'); $('composer').classList.add('hidden'); }
  function add(m) {
    if (seen[m.id]) return; seen[m.id] = 1;
    var el = document.createElement('div');
    el.className = 'msg ' + (m.mine ? 'me' : 'them') + (m.deleted ? ' del' : '');
    var h = '';
    if (!m.mine && m.from) h += '<span class="who">' + esc(m.from) + '</span>';
    if (m.deleted) h += 'Mensagem apagada';
    else {
      if (m.media) {
        var url = m.media.url + '?t=' + encodeURIComponent(token);
        h += m.type === 'image' ? '<a href="' + url + '" target="_blank" rel="noopener"><img src="' + url + '" alt="Imagem"></a>' : '<a href="' + url + '" target="_blank" rel="noopener">📎 ' + esc(m.media.name || 'Arquivo') + '</a><br>';
      }
      if (m.body) h += fmt(m.body);
    }
    h += '<small>' + hhmm(m.ts) + '</small>';
    el.innerHTML = h; $('list').appendChild(el);
    if (!m.mine && !visible) { unread++; parent.postMessage({ zdw: 'unread', n: unread }, '*'); }
  }
  function scroll() { var mn = $('main'); mn.scrollTop = mn.scrollHeight; }
  function poll() {
    clearTimeout(timer);
    if (!token) return;
    api('messages?after=' + cursor).then(function (r) {
      var had = r.messages.length; r.messages.forEach(function (m) { add(m); cursor = Math.max(cursor, m.cursor); });
      if (had) scroll(); err('');
    }).catch(function (e) {
      if (e.code === 'SESSAO') { try { localStorage.removeItem(KEY); } catch (x) {} token = null; $('list').innerHTML = ''; seen = {}; cursor = 0; showStart(); return; }
      if (e.code === 'DESLIGADO') { err(e.message); return; }
    }).then(function () { if (token) timer = setTimeout(poll, visible && document.visibilityState === 'visible' ? 3000 : 20000); });
  }
  window.addEventListener('message', function (e) { if (e.data && e.data.zdw === 'open') { visible = true; unread = 0; scroll(); poll(); setTimeout(function () { (token ? $('text') : $('start').elements.name).focus(); }, 50); } });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') poll(); });
  $('start').addEventListener('submit', function (e) {
    e.preventDefault(); var f = e.target; var b = f.querySelector('button'); b.disabled = true; err('');
    api('start', { method: 'POST', body: JSON.stringify({ name: f.elements.name.value, phone: f.elements.phone.value, email: f.elements.email.value, consent: f.elements.consent.checked, page: page }) })
      .then(function (r) { token = r.token; try { localStorage.setItem(KEY, token); } catch (x) {} showChat(); $('text').focus(); poll(); })
      .catch(function (e) { err(e.message); }).then(function () { b.disabled = false; });
  });
  function sendNow() {
    var t = $('text').value.trim(); if (!t) return;
    $('send').disabled = true; err('');
    api('send', { method: 'POST', body: JSON.stringify({ text: t }) })
      .then(function () { $('text').value = ''; poll(); })
      .catch(function (e) { err(e.message); if (e.code === 'SESSAO') poll(); }).then(function () { $('send').disabled = false; $('text').focus(); });
  }
  $('send').onclick = sendNow;
  $('text').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendNow(); } });
  if (token) { showChat(); poll(); } else showStart();
})();
</script></body></html>`;
}
