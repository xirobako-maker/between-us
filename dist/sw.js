/* Service worker: notifications only, nothing is cached.
   iPhones (iOS 18.4+) get a declarative push: the system has already prepared event.notification from the
   push itself and does not hand the content here. Showing another one would replace it with an empty one,
   so this returns. Other browsers get the outer fields and this shows the notification. */
const HOME = '/#talk';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  if (event.notification) return;
  let p = {};
  try { p = event.data ? event.data.json() : {}; } catch { p = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(p.title || 'リュウジ', {
    body: p.body || '新消息',
    icon: new URL(p.icon || '/icons/icon-192.png', self.location.origin).href,
    badge: new URL(p.badge || '/icons/icon-192.png', self.location.origin).href,
    tag: p.tag || `between-${Date.now()}`,
    data: { url: p.url || HOME },
    timestamp: p.timestamp || Date.now(),
    renotify: true,
  }));
});

// Where a tap goes: data.url from a notification shown here; a declarative one may carry JSON text and `navigate`.
function target(notification) {
  const data = notification.data;
  let url = data && typeof data === 'object' ? data.url : undefined;
  if (!url && typeof data === 'string') { try { url = JSON.parse(data).url; } catch { url = undefined; } }
  return new URL(url || notification.navigate || HOME, self.location.origin).href;
}

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = target(event.notification);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows[0];
    if (open) { if ('navigate' in open) await open.navigate(url).catch(() => {}); return open.focus(); }
    return self.clients.openWindow(url);
  })());
});
