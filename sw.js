const scope = self.registration.scope;
const cachePrefix = 'fontologo:' + scope + ':';
const cacheName = cachePrefix + 'v180';
const indexUrl = new URL('index.html', scope).href;
const appFiles = new Set([
  'app.js?v=118',
  'fonts.js?v=3',
  'font-picker.js?v=11',
  'settings.js',
  'slider.js?v=10',
  'render.js?v=42',
  'paint-editor.js?v=63',
  'paint.js?v=18',
  'styles.css?v=93',
  'manifest.webmanifest',
  'icon.svg',
  'icons/app-icon.svg',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
].map((path) => new URL(path, scope).href));

self.addEventListener('install', (event) => {
  const requests = [indexUrl, ...appFiles].map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(requests);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    const oldCaches = names.filter((name) => name.startsWith(cachePrefix) && name !== cacheName);
    await Promise.all(oldCaches.map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  if (request.mode === 'navigate') {
    const url = new URL(request.url);
    url.search = '';
    if (url.href === scope || url.href === indexUrl) {
      event.respondWith(fetchWithOfflineFallback(request, indexUrl));
    }
  } else if (appFiles.has(request.url)) {
    event.respondWith(fetchWithOfflineFallback(request, request.url));
  }
});

async function fetchWithOfflineFallback(request, cacheKey) {
  let response;
  try {
    response = await fetch(request);
  } catch {
    return (await caches.match(cacheKey, { cacheName })) ?? Response.error();
  }

  if (response.ok && !response.redirected) {
    try {
      const cache = await caches.open(cacheName);
      await cache.put(cacheKey, response.clone());
    } catch (error) {
      console.warn('Could not cache app resource', error);
    }
  }
  return response;
}
