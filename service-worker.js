const BASE = new URL(self.registration.scope).pathname.replace(/\/?$/, '/');
const VERSION = 'frahoosh-pwa-v7';
const CORE = [
  BASE,
  BASE + 'portal.html',
  BASE + 'manifest.webmanifest',
  BASE + 'icons/frahoosh-192.svg',
  BASE + 'icons/frahoosh-512.svg',
  BASE + 'icons/frahoosh-192.png',
  BASE + 'icons/frahoosh-512.png'
];
const STATIC_DESTINATIONS = new Set(['script', 'style', 'image', 'font']);
const STATIC_FILE = /\.(?:css|js|mjs|svg|png|jpe?g|webp|avif|ico|woff2?)$/i;
const MAX_STATIC_ENTRIES = 120;

function isPublicStaticAsset(request, url) {
  if (!STATIC_DESTINATIONS.has(request.destination)) return false;
  if (!STATIC_FILE.test(url.pathname)) return false;
  if (request.headers.has('authorization')) return false;
  if (/\/(?:api|functions|rest|storage|auth)(?:\/|$)/i.test(url.pathname)) return false;
  return true;
}

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('frahoosh-pwa-') && key !== VERSION).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  if (request.mode === 'navigate' && url.pathname === BASE + 'exam-planner.html') {
    // The exam planner generates a downloadable poster from the page's JavaScript.
    // Always fetch the current deployed HTML so users cannot generate an old poster
    // from a stale navigation cached by the PWA service worker.
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cached = await caches.match(request) || (url.pathname === BASE + 'portal.html' ? await caches.match(BASE + 'portal.html') : null);
      const network = fetch(request).then(async response => {
        const cacheControl = response.headers.get('cache-control') || '';
        const vary = response.headers.get('vary') || '';
        if (response && response.ok && response.type === 'basic' &&
            !/\b(?:no-store|private)\b/i.test(cacheControl) && vary.trim() !== '*') {
          try {
            const cache = await caches.open(VERSION);
            await cache.put(request, response.clone());
          } catch (_) {
            // A navigation must still succeed if the browser cannot update its cache.
          }
        }
        return response;
      });

      if (!cached) {
        try { return await network; }
        catch (_) { return (await caches.match(BASE)) || Response.error(); }
      }

      let timeoutId;
      const timeout = new Promise(resolve => {
        timeoutId = setTimeout(() => resolve(null), 1200);
      });
      const fresh = await Promise.race([network.catch(() => null), timeout]);
      clearTimeout(timeoutId);
      if (fresh) return fresh;

      // Keep refreshing in the background; show the last known static page now.
      network.catch(() => {});
      return cached;
    })());
    return;
  }
  if (CORE.includes(url.pathname)) {
    event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
    return;
  }
  if (!isPublicStaticAsset(request, url)) return;

  event.respondWith(
    caches.open(VERSION).then(async cache => {
      const cached = await cache.match(request);
      if (cached) return cached;

      const response = await fetch(request);
      const cacheControl = response.headers.get('cache-control') || '';
      const vary = response.headers.get('vary') || '';
      if (response.ok && response.type === 'basic' && !/\b(?:no-store|private)\b/i.test(cacheControl) && vary.trim() !== '*') {
        try {
          await cache.put(request, response.clone());
          const keys = await cache.keys();
          if (keys.length > MAX_STATIC_ENTRIES) {
            const removable = keys.find(key => !CORE.includes(new URL(key.url).pathname));
            if (removable) await cache.delete(removable);
          }
        } catch (_) {
          // Caching is an optimization only; never fail the application request.
        }
      }
      return response;
    })
  );
});
