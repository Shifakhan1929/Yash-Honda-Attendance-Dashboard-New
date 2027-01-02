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

const UPDATE_GUARD_STORAGE_KEY = 'yash_pwa_applied_build';

export async function clearPwaCachesAndUpdateSw() {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const cacheNames = await window.caches.keys();
      await Promise.all(cacheNames.map((name) => window.caches.delete(name)));
    }
  } catch { }

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = (await navigator.serviceWorker.getRegistration('/sw.js')) || (await navigator.serviceWorker.ready);
      if (reg) {
        if (reg.active) {
          reg.active.postMessage({ type: 'CLEAR_STATIC_CACHES' });
        }
        await reg.update().catch(() => {});
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    }
  } catch { }
}

/**
 * Checks /version.json (no-store) against __APP_BUILD_ID__.
 * When a newer frontend deploy exists, flushes cached SW assets and returns { updated: true }.
 * When already on the latest deployed build, returns { updated: false } cleanly.
 */
export async function checkAndApplyAppUpdate() {
  const runningBuildId = typeof __APP_BUILD_ID__ !== 'undefined' ? String(__APP_BUILD_ID__) : 'dev';

  if (typeof window === 'undefined' || runningBuildId === 'dev') {
    return { updated: false, reason: 'dev_mode' };
  }

  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' }
    });
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !contentType.includes('application/json')) {
      return { updated: false, reason: 'version_unavailable' };
    }

    const data = await res.json().catch(() => null);
    const remoteBuildId = String(data?.buildId || '').trim();
    if (!remoteBuildId || remoteBuildId === runningBuildId) {
      try { sessionStorage.removeItem(UPDATE_GUARD_STORAGE_KEY); } catch { }
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistration('/sw.js')
          .then((reg) => reg?.update?.().catch(() => {}))
          .catch(() => {});
      }
      return { updated: false, reason: 'up_to_date' };
    }

    try {
      if (sessionStorage.getItem(UPDATE_GUARD_STORAGE_KEY) === remoteBuildId) {
        return { updated: false, reason: 'already_attempted' };
      }
      sessionStorage.setItem(UPDATE_GUARD_STORAGE_KEY, remoteBuildId);
    } catch { }

    await clearPwaCachesAndUpdateSw();
    return { updated: true, remoteBuildId };
  } catch {
    return { updated: false, reason: 'network_error' };
  }
}

export async function checkForNewBuildAvailable() {
  const runningBuildId = typeof __APP_BUILD_ID__ !== 'undefined' ? String(__APP_BUILD_ID__) : 'dev';
  if (typeof window === 'undefined' || runningBuildId === 'dev') {
    return { updateAvailable: false, reason: 'dev_mode' };
  }
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' }
    });
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !contentType.includes('application/json')) {
      return { updateAvailable: false, reason: 'version_unavailable' };
    }
    const data = await res.json().catch(() => null);
    const remoteBuildId = String(data?.buildId || '').trim();
    if (!remoteBuildId || remoteBuildId === runningBuildId) {
      return { updateAvailable: false, reason: 'up_to_date' };
    }
    return { updateAvailable: true, remoteBuildId, runningBuildId };
  } catch {
    return { updateAvailable: false, reason: 'network_error' };
  }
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
