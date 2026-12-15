/**
 * Yash Honda Hairport Attendance Management System — Progressive Web App Service Worker
 *
 * Security & Caching Policy:
 * - Cache ONLY static application shell assets (HTML shell, offline fallback, JS/CSS bundles, icons).
 * - NEVER cache API responses (/api/*), authentication tokens, employee records, or biometric logs.
 * - Use Network-First for navigation requests, falling back to /offline.html when offline.
 * - Attendance punches and mutations always require live server communication.
 */

const CACHE_NAME = 'yash-attendance-static-v7';

const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/offline.html',
  '/manifest.webmanifest',
  '/honda-logo.png',
  '/hairport-logo.png',
  '/icons/dual-favicon.png',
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

  // Only handle http/https requests (ignore chrome-extension:// etc.)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }

  // 1. Intercept ONLY GET requests (never intercept POST/PUT/DELETE attendance submissions)
  if (request.method !== 'GET') {
    return;
  }

  // 2. STRICT EXCLUSIONS: Never intercept or cache API, biometric, build version manifest, or WebSocket traffic
  if (
    url.pathname === '/version.json' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/iclock') ||
    url.pathname.startsWith('/ws') ||
    url.pathname.startsWith('/.well-known/')
  ) {
    return;
  }

  // 3. Navigation requests: Network-first with cache:'no-store' so index.html is always fresh
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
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


// --- PWA Web Push Notification Handlers ---

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      try {
        payload = { body: event.data.text() };
      } catch {
        payload = {};
      }
    }
  }

  const title = payload.title || 'Yash Honda Attendance';
  const rawUrl = (payload.url || (payload.data && payload.data.url) || '/');
  const safeUrl = (typeof rawUrl === 'string' && rawUrl.startsWith('/') && !rawUrl.startsWith('//'))
    ? rawUrl
    : '/';

  const options = {
    body: payload.body || 'You have a new attendance notification.',
    icon: payload.icon || '/icons/icon-192.png',
    badge: payload.badge || '/icons/icon-96.png',
    tag: payload.tag || `yash-honda-notification-${Date.now()}`,
    renotify: payload.renotify !== undefined ? Boolean(payload.renotify) : true,
    requireInteraction: Boolean(payload.requireInteraction),
    silent: Boolean(payload.silent),
    vibrate: [150, 50, 150],
    data: Object.assign({}, payload.data && typeof payload.data === 'object' ? payload.data : {}, {
      url: safeUrl
    })
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || '/';
  const safeUrl = (typeof rawUrl === 'string' && rawUrl.startsWith('/') && !rawUrl.startsWith('//'))
    ? rawUrl
    : '/';
  const targetUrl = new URL(safeUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (let i = 0; i < windowClients.length; i++) {
        const client = windowClients[i];
        if (client.url && client.url.startsWith(self.location.origin) && 'focus' in client) {
          if (typeof client.postMessage === 'function') {
            client.postMessage({ type: 'PUSH_NAVIGATE', url: safeUrl });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'CLEAR_STATIC_CACHES') {
    event.waitUntil(
      caches.keys().then((names) => Promise.all(names.map((n) => caches.delete(n))))
    );
    return;
  }
  if (msg.type === 'SKIP_WAITING' || msg.type === 'APP_FORCE_UPDATE') {
    self.skipWaiting();
    if (msg.type === 'APP_FORCE_UPDATE') {
      event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
          clients.forEach((client) => {
            client.postMessage({ type: 'FORCE_APP_RELOAD' });
          });
        })
      );
    }
  }
});
