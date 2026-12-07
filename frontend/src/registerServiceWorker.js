/**
 * PWA Service Worker Registration Helper
 *
 * Registers the root service worker when supported by the browser,
 * checks for background updates, and triggers worker lifecycle callbacks.
 */

export function registerServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        // Check for updates on load
        registration.update().catch(() => {});

        registration.addEventListener('updatefound', () => {
          const installingWorker = registration.installing;
          if (installingWorker) {
            installingWorker.addEventListener('statechange', () => {
              if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
                console.info('[PWA] A new application version is ready and activated.');
              }
            });
          }
        });
      })
      .catch((error) => {
        console.warn('[PWA] Service worker registration failed:', error);
      });
  });
}


if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'FORCE_APP_RELOAD') {
      window.location.reload();
    }
  });
}

export async function triggerServiceWorkerUpdateCheck() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js') || await navigator.serviceWorker.ready;
    if (!reg) return false;
    await reg.update();
    if (reg.waiting) {
      reg.waiting.postMessage({ type: 'APP_FORCE_UPDATE' });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
