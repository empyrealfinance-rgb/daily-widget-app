// The app's files: the network first (asked past the phone's HTTP cache), so a new version shows the first time it's
// opened; no answer within 2.5 s or no signal (at the gym): the cached copy, so it still opens.
// Until 2026-12-07 the cache came first and was refreshed behind it, so a new version showed only the time after,
// and with the HTTP cache in between often not even then ("on the phone I still have the old design").
// GitHub API calls aren't touched.

const CACHE = 'daily';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const fresh = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    const late = new Promise(res => setTimeout(res, 2500));
    try {
      const r = await Promise.race([fresh, late]);
      if (r) return r;
    } catch {}
    const hit = await cache.match(e.request, { ignoreSearch: true });
    if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
    return fresh;
  }));
});
