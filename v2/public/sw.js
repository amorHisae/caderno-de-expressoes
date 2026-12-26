// Keeps the app itself available offline. Expressions and MP3s live in IndexedDB, not here.
const PREFIX = "caderno-v2-";
const CACHE = PREFIX + "shell-1";
const SHELL = ["./", "./manifest.webmanifest", "./icon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((p) => new Request(p, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;

  if (req.mode === "navigate") {
    // Network first, so a new version shows up; the saved page when offline.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const fresh = await fetch(req);
        if (fresh.ok) cache.put("./", fresh.clone());
        return fresh;
      } catch {
        return (await cache.match("./")) || Response.error();
      }
    })());
    return;
  }

  // Built files have content hashes in their names: cache first, then keep a copy.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req);
    if (hit) return hit;
    const fresh = await fetch(req);
    if (fresh.ok) cache.put(req, fresh.clone());
    return fresh;
  })());
});
