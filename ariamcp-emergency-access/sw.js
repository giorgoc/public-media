// The page works without a connection: what was loaded once is served from the phone.
const CACHE = 'emergency-v13';
const FILES = ['./', 'index.html', 'app.js', 'jsqr.js', 'style.css', 'manifest.webmanifest', 'icon.png', 'icon-maskable.png', 'apple-touch-icon.png', 'logo.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && /^(nuke|emergency)-/.test(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method === 'GET' && e.request.cache !== 'no-store' && e.request.cache !== 'reload') e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
// A push says that an agent asks, or that a session is active or has ended; it carries a title, a line of text and for a session its end. Nothing in it approves anything.
self.addEventListener('push', (e) => {
  let message = {};
  try { message = e.data.json(); } catch { /* a push without a text is still shown: the browser asks for it */ }
  // a request for more time: a tap opens the session, where the person allows it or not
  if (message.more) { e.waitUntil(self.registration.showNotification(message.title, { body: message.body, tag: message.tag, renotify: true, requireInteraction: true, icon: 'icon.png', data: { server: message.server, agent: message.agent } })); return; }
  e.waitUntil(message.session ? showSession(message) : self.registration.showNotification(message.title || 'Emergency Access', { body: message.body || 'An agent asks for Emergency Access.', tag: message.tag || 'emergency', renotify: true, icon: 'icon.png' }));
});
// The session: a quiet entry that stays in the list of the phone while it is active. A web app cannot pin it, so it is shown again when it is swiped away.
function showSession(m) {
  const active = m.session === 'active';
  const until = new Date(m.until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return self.registration.showNotification(m.title, { body: active ? `${m.body}, until ${until}` : m.body, tag: m.tag, silent: true, requireInteraction: active, icon: 'icon.png', data: active ? m : { server: m.server, agent: m.agent } });
}
const stillActive = (data) => data?.session === 'active' && Date.now() < data.until;
self.addEventListener('notificationclose', (e) => { if (stillActive(e.notification.data)) e.waitUntil(showSession(e.notification.data)); });
self.addEventListener('notificationclick', (e) => {
  const data = e.notification.data;
  e.notification.close();
  const target = data?.agent ? `./#session=${encodeURIComponent(data.server)}:${encodeURIComponent(data.agent)}` : './';
  e.waitUntil(Promise.all([
    stillActive(data) ? showSession(data) : null,
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => {
      if (!open[0]) return self.clients.openWindow(target);
      if (data?.agent) open[0].postMessage({ server: data.server, agent: data.agent });
      return open[0].focus();
    }),
  ]));
});
