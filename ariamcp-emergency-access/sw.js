// The page works without a connection: what was loaded once is served from the phone.
const CACHE = 'emergency-v2';
const FILES = ['./', 'index.html', 'app.js', 'jsqr.js', 'style.css', 'manifest.webmanifest', 'icon.png', 'icon-maskable.png', 'apple-touch-icon.png', 'splash.webp'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && /^(nuke|emergency)-/.test(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method === 'GET' && e.request.cache !== 'no-store' && e.request.cache !== 'reload') e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
