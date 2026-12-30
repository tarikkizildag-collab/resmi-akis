// Basit çevrimdışı kabuk (önce ağ, olmazsa önbellek) + bildirime tıklayınca haberi açma.
const C = 'ra-v10';
const SHELL = ['./', 'index.html', 'style.css', 'match.js', 'auth.js', 'app.js', 'desk.js', 'map-tr.js', 'icon.svg', 'icon-192.png', 'manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(C).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // no-cache: tarayıcı eski sürümü saklasa da her açılışta sunucuya sorulur; yeni sürüm için elle yenileme gerekmez
  const req = e.request.mode === 'navigate' ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : new Request(e.request, { cache: 'no-cache' });
  e.respondWith(fetch(req).then((r) => {
    if (r.ok && !u.search && !u.pathname.endsWith('surum.json')) { const cp = r.clone(); caches.open(C).then((c) => c.put(e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || self.registration.scope;
  e.waitUntil((async () => {
    if (url.startsWith(self.registration.scope)) {
      const cs = await clients.matchAll({ type: 'window', includeUncontrolled: true });
      const c = cs.find((w) => w.url.startsWith(self.registration.scope));
      if (c) return c.focus();
    }
    return clients.openWindow(url);
  })());
});
