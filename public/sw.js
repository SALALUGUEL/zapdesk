// Service worker do ZapDesk: app instalável + notificações com o app fechado.
// As conversas vêm sempre do servidor (nada é guardado offline).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data?.text() }; }
  event.waitUntil(self.registration.showNotification(data.title || 'ZapDesk', {
    body: data.body || 'Nova mensagem',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.chatId || (data.team ? `team-${data.team}` : 'zapdesk'), // agrupa por conversa
    renotify: true,
    data: { chatId: data.chatId, team: data.team },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { chatId, team } = event.notification.data || {};
  const url = chatId ? `/?chat=${encodeURIComponent(chatId)}` : team ? `/?team=${encodeURIComponent(team)}` : '/';
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus();
        w.postMessage(team ? { type: 'open-team', team } : { type: 'open-chat', chatId });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
