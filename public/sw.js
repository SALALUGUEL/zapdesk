// Service worker do ZapDesk: permite instalar como app.
// Tudo vem sempre do servidor (as conversas precisam estar atualizadas).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
