// The page works without a connection: what was loaded once is served from the phone.
const CACHE = 'emergency-v10';
const FILES = ['./', 'index.html', 'app.js', 'jsqr.js', 'style.css', 'manifest.webmanifest', 'icon.png', 'icon-maskable.png', 'apple-touch-icon.png', 'logo.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && /^(nuke|emergency)-/.test(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method === 'GET' && e.request.cache !== 'no-store' && e.request.cache !== 'reload') e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
// A push says that an agent asks; it carries a title and a line of text, nothing that approves anything.
self.addEventListener('push', (e) => {
  let message = {};
  try { message = e.data.json(); } catch { /* a push without a text is still shown: the browser asks for it */ }
  e.waitUntil(self.registration.showNotification(message.title || 'Emergency Access', { body: message.body || 'An agent asks for Emergency Access.', tag: message.tag || 'emergency', renotify: true, icon: 'icon.png' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => (open[0] ? open[0].focus() : self.clients.openWindow('./'))));
});
