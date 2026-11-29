/**
 * Yash Honda Attendance — Progressive Web App Service Worker
 *
 * Security & Caching Policy:
 * - Cache ONLY static application shell assets (HTML shell, offline fallback, JS/CSS bundles, icons).
 * - NEVER cache API responses (/api/*), authentication tokens, employee records, or biometric logs.
 * - Use Network-First for navigation requests, falling back to /offline.html when offline.
 * - Attendance punches and mutations always require live server communication.
 */

const CACHE_NAME = 'yash-attendance-static-v3';

const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/offline.html',
  '/manifest.webmanifest',
  '/honda-logo.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)).catch((err) => {
      console.warn('[SW] Precache failed during install:', err);
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // 1. Intercept ONLY GET requests (never intercept POST/PUT/DELETE attendance submissions)
  if (request.method !== 'GET') {
    return;
  }

  // 2. STRICT EXCLUSIONS: Never intercept or cache API, biometric, or WebSocket traffic
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/iclock') ||
    url.pathname.startsWith('/ws') ||
    url.pathname.startsWith('/.well-known/')
  ) {
    return;
  }

  // 3. Navigation requests: Network-first, falling back to cached shell or /offline.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = await caches.match('/index.html');
          return cached || caches.match('/offline.html');
        })
    );
    return;
  }

  // 4. Static assets (Vite hashed JS/CSS, icons, images): Stale-While-Revalidate
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});
