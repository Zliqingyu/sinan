/* 司南 PWA service worker — 仅缓存构建后的静态外壳，开发源码与 API/WebSocket 一律直连网络 */
const CACHE = 'sinan-shell-v3';

const PRECACHE_URLS = ['/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
const DEV_OR_DYNAMIC_RE = /^\/(?:src\/|@vite\/|@fs\/|@id\/|@react-refresh|node_modules\/|\.vite\/|sw\.js$)/;
const IMMUTABLE_ASSET_RE = /^\/(?:assets\/|icons\/|manifest\.webmanifest$)/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => {})
      .finally(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) return;
  if (DEV_OR_DYNAMIC_RE.test(url.pathname) || url.searchParams.has('t') || url.searchParams.has('v')) {
    return;
  }

  // 导航请求：网络优先，断网回退到缓存的外壳
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put('/', copy)).catch(() => {});
          return resp;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // 构建产物（带 hash）与图标：缓存优先
  if (IMMUTABLE_ASSET_RE.test(url.pathname)) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const resp = await fetch(req);
        if (resp.ok) cache.put(req, resp.clone()).catch(() => {});
        return resp;
      }),
    );
    return;
  }

  // 其余请求：网络优先，离线回退
  event.respondWith(
    fetch(req).catch(() => caches.match(req)),
  );
});
