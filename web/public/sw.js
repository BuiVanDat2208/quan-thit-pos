const CACHE_NAME = 'quanthit-pwa-v14';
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

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    fetch(request).then(
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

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

  const isHashedAsset =
    url.pathname.includes('/assets/') ||
    url.pathname.endsWith('/logo.jpg') ||
    url.pathname.endsWith('.woff2');

  // Cache-First cho tài nguyên bất biến (/assets/*, logo.jpg) -> mở lại app tức thì 0ms!
  if (isHashedAsset) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((networkRes) => {
          if (networkRes && networkRes.ok && networkRes.status === 200) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone).catch(() => undefined));
          }
          return networkRes;
        });
      }),
    );
    return;
  }

  const isNavigation =
    request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html');

  // Network-First kèm timeout nhanh 2.5s cho HTML: mạng tốt lấy bản mới nhất, mạng chậm/Render vừa thức dậy hiện bản đệm ngay lập tức!
  event.respondWith(
    fetchWithTimeout(request, 2500)
      .then(async (networkRes) => {
        if (networkRes && networkRes.ok && networkRes.status === 200) {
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
