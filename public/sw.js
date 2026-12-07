/* Service worker:
 * - Navigation / HTML: network-first (always picks up fresh GitHub Pages deploys when online,
 *   falls back to cached app shell when offline).
 * - Content-hashed /assets/* files: cache-first (immutable hashes -> instant reloads on iPad,
 *   old versions are purged automatically when CACHE version changes on deploy).
 */
const CACHE = '__SW_CACHE_NAME__';
const PRECACHE_URLS = __SW_PRECACHE_URLS__;

function isHashedAsset(url) {
  return /\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.[a-z0-9]+$/i.test(url.pathname);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      let allCached = true;
      try {
        const list =
          Array.isArray(PRECACHE_URLS) && PRECACHE_URLS.length > 0 ? PRECACHE_URLS : ['./'];
        await Promise.all(
          list.map(async (rel) => {
            try {
              const req = new Request(rel, { cache: 'reload' });
              const res = await fetch(req);
              if (res && res.status === 200 && res.type === 'basic') {
                await cache.put(rel, res);
              } else {
                allCached = false;
              }
            } catch {
              allCached = false;
            }
          })
        );
      } catch {
        allCached = false;
      }
      if (allCached) {
        await self.skipWaiting();
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.headers.has('range')) return; // let media range requests go straight through
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (isHashedAsset(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const hit = await cache.match(req, { ignoreSearch: false });
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.status === 200 && res.type === 'basic') {
          event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
          return res;
        }
        if (res && res.status >= 500) {
          const hit = await cache.match(req, { ignoreSearch: false });
          if (hit) return hit;
        }
        return res;
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req);
        if (res && res.status === 200 && res.type === 'basic') {
          event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
        }
        return res;
      } catch (err) {
        const hit = await cache.match(req, { ignoreSearch: false });
        if (hit) return hit;
        if (req.mode === 'navigate') {
          const shell = (await cache.match('./')) || (await cache.match('./index.html'));
          if (shell) return shell;
        }
        throw err;
      }
    })()
  );
});
