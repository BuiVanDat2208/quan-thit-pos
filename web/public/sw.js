const CACHE_NAME = 'quanthit-pwa-v13';
const CORE_ASSETS = ['./', './index.html', './manifest.json', './logo.jpg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          CORE_ASSETS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Never intercept cross-origin requests or API / WebSocket traffic
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname === '/api' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/socket.io/')
  ) {
    return;
  }

  const isNavigation =
    request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html');

  // Network-first for HTML & assets with safe synchronous cloning (fixes iOS Safari double-clone crash)
  // and automatic cached fallback whenever upstream returns 500/502/503/504/505 during server restarts!
  event.respondWith(
    fetch(request)
      .then(async (networkRes) => {
        if (networkRes && networkRes.ok && networkRes.status === 200) {
          // Clone synchronously BEFORE returning networkRes to iOS Safari!
          const cloneForReq = networkRes.clone();
          const cloneForIndex = isNavigation ? networkRes.clone() : null;
          caches
            .open(CACHE_NAME)
            .then((cache) => {
              cache.put(request, cloneForReq).catch(() => undefined);
              if (cloneForIndex) {
                cache.put('./index.html', cloneForIndex).catch(() => undefined);
              }
            })
            .catch(() => undefined);
          return networkRes;
        }
        // If server briefly returns 500/502/503/504/505 (e.g. Render deploy / iOS proxy hiccup), serve cached app!
        if (networkRes && networkRes.status >= 500) {
          const cached = await caches.match(request);
          if (cached) return cached;
          if (isNavigation) {
            const fallback = (await caches.match('./index.html')) || (await caches.match('./'));
            if (fallback) return fallback;
          }
        }
        return networkRes;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (isNavigation) {
          const fallback = (await caches.match('./index.html')) || (await caches.match('./'));
          if (fallback) return fallback;
        }
        return new Response('Đang kết nối lại máy chủ Quán Thịt POS, vui lòng tải lại trang sau vài giây.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }),
  );
});
