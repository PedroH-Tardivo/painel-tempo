/* Service worker mínimo: permite instalar como app e mostrar notificações. Não guarda cache (dados sempre ao vivo). */
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then(c => c.length ? c[0].focus() : self.clients.openWindow('./'))); });
