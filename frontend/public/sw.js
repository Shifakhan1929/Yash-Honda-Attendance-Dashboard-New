/**
 * Yash Honda Attendance Suite - Progressive Web App Service Worker
 *
 * Caching Policy:
 * - Cache ONLY static frontend application assets (HTML shells, JS/CSS bundles, fonts, icons).
 * - NEVER cache API responses, authentication tokens, employee data, or biometric logs.
 * - Always use Network-First for navigation so users immediately receive application updates.
 * - Auto-purge previous version caches on activation to avoid stale UI state.
 */

const CACHE_NAME = 'yash-attendance-static-v1';

// Critical static entrypoints to precache
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest'
];

self.addEventListener('install', (event) => {
  // Activate updated service worker immediately without waiting for tabs to close
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)).catch((err) => {
      console.warn('[SW] Precache failed during install:', err);
    })
  );
});

self.addEventListener('activate', (event) => {
  // Clear any old caches immediately to ensure users are never stuck on stale versions
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => {
            console.info('[SW] Removing outdated cache:', name);
            return caches.delete(name);
          })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // 1. Intercept ONLY GET requests
  if (request.method !== 'GET') {
    return;
  }

  // 2. STRICT EXCLUSIONS: Never intercept or cache API, WebSockets, or Biometric endpoints
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/iclock') ||
    url.pathname.startsWith('/ws')
  ) {
    return;
  }

  // 3. Navigation requests: Network-first to always fetch fresh index.html with cache fallback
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
        .catch(() => caches.match('/index.html') || caches.match('/'))
    );
    return;
  }

  // 4. Static assets (Vite hashed JS/CSS, images, icons, fonts): Stale-While-Revalidate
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
