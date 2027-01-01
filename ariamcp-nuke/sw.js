// The page moved: drop what was kept on the phone and step aside.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((k) => k.startsWith('nuke-')).map((k) => caches.delete(k))))
  .then(() => self.registration.unregister())
  .then(() => self.clients.matchAll({ type: 'window' }))
  .then((pages) => pages.forEach((page) => page.navigate(page.url)))));
