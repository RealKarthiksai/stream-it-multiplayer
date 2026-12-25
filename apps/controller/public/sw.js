const CACHE = 'pulse-controller-shell-v2';
// Only paths that really exist. A missing entry must not break the whole install,
// so each one is added on its own and failures are ignored.
const SHELL = ['/join', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.allSettled(SHELL.map((path) => cache.add(path))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

function isJoinPath(pathname) {
  return (
    pathname === '/join' ||
    pathname.startsWith('/join/') ||
    pathname === '/controller' ||
    pathname.startsWith('/controller/')
  );
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Phone controller entry point: serve the cached shell when the network is gone,
  // but never cache room-code or session pairing deep links under their own URL.
  if (isJoinPath(url.pathname)) {
    if (request.mode !== 'navigate') {
      // Assets requested from /join/* or /controller/* go to the network like any other static file.
      return;
    }
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put('/join', copy));
          }
          return response;
        })
        .catch(() =>
          caches
            .match('/join')
            .then((cached) => cached || Response.error())
        )
    );
    return;
  }

  const isShellAsset =
    request.mode !== 'navigate' &&
    (url.pathname === '/manifest.webmanifest' ||
      url.pathname === '/icon.svg' ||
      url.pathname.startsWith('/controller/'));
  if (!isShellAsset) return;

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => Response.error())
    )
  );
});
