/* DionStudios offline cache. The app has no server API; everything runs in the browser. */
const CACHE = 'dionstudios-v2.0.0';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg'];

async function precache() {
  const cache = await caches.open(CACHE);
  let urls = SHELL;
  try {
    const res = await fetch('/precache.json', { cache: 'no-store' });
    if (res.ok) {
      const info = await res.json();
      if (info && Array.isArray(info.files)) {
        urls = Array.from(new Set([...SHELL, ...info.files.filter((u) => typeof u === 'string' && u.startsWith('/'))]));
      }
    }
  } catch {
    // fall back to the shell list
  }
  await Promise.all(
    urls.map((u) =>
      cache
        .add(new Request(u, { cache: 'reload' }))
        .catch(() => undefined)
    )
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'CACHE_URLS' && Array.isArray(data.urls)) {
    const origin = self.location.origin;
    const urls = data.urls.filter((u) => typeof u === 'string' && u.startsWith(origin));
    event.waitUntil(
      caches.open(CACHE).then((cache) =>
        Promise.all(
          urls.map((u) =>
            cache
              .match(u, { ignoreVary: true })
              .then((hit) => hit || cache.add(new Request(u, { mode: 'cors', credentials: 'same-origin' })).catch(() => undefined))
          )
        )
      )
    );
  }
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never cache the installer or update information.
  if (url.pathname.startsWith('/download/') || url.pathname.startsWith('/api/') || url.pathname === '/version.json' || url.pathname === '/precache.json') return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => undefined);
          return res;
        })
        .catch(() => caches.match('/index.html', { ignoreVary: true }).then((hit) => hit || caches.match('/', { ignoreVary: true })))
    );
    return;
  }

  event.respondWith(
    // The preview host (and some CDNs) add `Vary: Origin`. A module script request
    // can carry a different Origin header than the cached copy, so ignore Vary here.
    caches.match(req, { ignoreVary: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => undefined);
        }
        return res;
      });
    })
  );
});
