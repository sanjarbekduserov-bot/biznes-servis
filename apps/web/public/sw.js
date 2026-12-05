// Oddiy service worker (TZ 2.0, 4.3):
// - sahifa (navigatsiya): avval tarmoq, bo'lmasa keshdagi index.html;
// - /assets/* (Vite xeshli fayllar): avval kesh — ular hech qachon o'zgarmaydi;
// - API so'rovlari keshlanmaydi (oflayn sotuv IndexedDB navbati orqali).
const CACHE = 'biznes-v1';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/index.html', '/manifest.webmanifest'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;           // API boshqa domen — tegmaymiz

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      // Faqat to'g'ri javob saqlanadi: server xatosi (502 va h.k.) oflayn nusxa bo'lib qolmasin
      if (res.ok) {
        const copy = res.clone();
        e.waitUntil(caches.open(CACHE).then((c) => c.put('/index.html', copy)));
      }
      return res;
    }).catch(() => caches.match('/index.html')));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)));
      }
      return res;
    })));
  }
});
