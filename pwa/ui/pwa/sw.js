// VERSION and SHELL are generated from the production build. Only public, allowlisted
// build files get cached; diary data stays in IndexedDB and barcode traffic passes through.
const prefix = 'macrolog-shell:' + self.registration.scope + ':';
const cacheName = prefix + VERSION;
const assets = SHELL.map((path) => new URL(path, self.registration.scope).href);
const allowlist = new Set(assets);
const home = new URL('./', self.registration.scope);
const documentURL = new URL('index.html', home).href;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) =>
    cache.addAll(assets.map((url) => new Request(url, { cache: 'reload' })))));
  // No skipWaiting: an open page keeps its matching bundle and database code.
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || event.request.headers.has('Range')) return;
  const url = new URL(event.request.url);
  const isDocument = event.request.mode === 'navigate' && url.origin === home.origin &&
    (url.pathname === home.pathname || url.pathname === new URL(documentURL).pathname);
  if (!isDocument && !allowlist.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(isDocument ? documentURL : url.href) ?? await fetch(event.request);
  })());
});
