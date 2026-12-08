const cachePrefix = 'caderno-app-';
const cacheName = cachePrefix + 'v7';
const shell = ['./', './index.html', './style.css', './app.js?v=7', './data.js', './player.js?v=6', './manifest.json', './icon.png'];
const shellURLs = new Set(shell.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  const requests = [...shellURLs].map(url => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(requests)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name.startsWith(cachePrefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !shellURLs.has(event.request.url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(event.request)) || fetch(event.request);
  })());
});
