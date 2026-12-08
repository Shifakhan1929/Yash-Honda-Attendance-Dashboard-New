import {
  fetchVapidPublicKey,
  subscribePwaDevice,
  unsubscribePwaDevice
} from '../api/apiClient';

export function urlBase64ToUint8Array(base64String) {
  const clean = String(base64String || '').trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function detectPwaEnvironment() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { supported: false, isIos: false, isStandalone: false, needsIosInstall: false };
  }
  const ua = navigator.userAgent || '';
  const isIos = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    || window.navigator.standalone === true;
  const hasApis = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
  const needsIosInstall = isIos && !isStandalone;
  return {
    supported: hasApis && !needsIosInstall,
    hasApis,
    isIos,
    isStandalone,
    needsIosInstall
  };
}

async function findSwRegistration() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  let reg = await navigator.serviceWorker.getRegistration('/').catch(() => null);
  if (!reg) {
    reg = await navigator.serviceWorker.getRegistration().catch(() => null);
  }
  if (!reg && typeof navigator.serviceWorker.getRegistrations === 'function') {
    const all = await navigator.serviceWorker.getRegistrations().catch(() => []);
    if (Array.isArray(all) && all.length > 0) reg = all[0];
  }
  return reg || null;
}

async function getActiveSwRegistration() {
  if (!('serviceWorker' in navigator)) {
    throw new Error('Service Worker is not supported in this browser.');
  }
  const existing = await findSwRegistration();
  if (existing && (existing.active || existing.installing || existing.waiting)) {
    return await navigator.serviceWorker.ready;
  }
  const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  return reg;
}

export async function getBrowserPushStatus() {
  const env = detectPwaEnvironment();
  if (!env.hasApis) {
    return {
      ...env,
      permission: typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
      subscribed: false,
      endpoint: ''
    };
  }

  const permission = Notification.permission || 'default';
  try {
    const reg = await findSwRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return {
      ...env,
      permission,
      subscribed: Boolean(sub && sub.endpoint),
      endpoint: (sub && sub.endpoint) || ''
    };
  } catch {
    return {
      ...env,
      permission,
      subscribed: false,
      endpoint: ''
    };
  }
}

export async function enableBrowserPushNotifications({ orgKey = 'yashhonda', skipSundays = false } = {}) {
  const env = detectPwaEnvironment();
  if (env.needsIosInstall) {
    throw new Error('On iPhone/iPad, tap Share -> Add to Home Screen and open the installed app to enable notifications.');
  }
  if (!env.hasApis) {
    throw new Error('This browser does not support Web Push notifications.');
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notification permission is blocked in browser settings. Please allow notifications for this site.'
        : 'Notification permission was dismissed.'
    );
  }

  const vapidRes = await fetchVapidPublicKey(orgKey);
  if (!vapidRes || !vapidRes.ok || !vapidRes.configured || !vapidRes.publicKey) {
    throw new Error(
      (vapidRes && (vapidRes.error || vapidRes.message)) ||
      'Push notifications are not configured yet on the server (missing VAPID keys).'
    );
  }

  const reg = await getActiveSwRegistration();
  if (reg && typeof reg.update === 'function') {
    await reg.update().catch(() => {});
  }

  const expectedKeyBytes = urlBase64ToUint8Array(vapidRes.publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options && sub.options.applicationServerKey) {
    const existingBytes = new Uint8Array(sub.options.applicationServerKey);
    const sameKey = existingBytes.length === expectedKeyBytes.length &&
      existingBytes.every((b, idx) => b === expectedKeyBytes[idx]);
    if (!sameKey) {
      await sub.unsubscribe().catch(() => false);
      sub = null;
    }
  }

  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedKeyBytes
    });
  }

  const subJson = typeof sub.toJSON === 'function' ? sub.toJSON() : JSON.parse(JSON.stringify(sub));
  const saved = await subscribePwaDevice({
    orgKey,
    subscription: subJson,
    skipSundays
  });
  if (!saved || !saved.ok) {
    throw new Error((saved && (saved.error || saved.message)) || 'Failed to register push subscription on server.');
  }

  return {
    ...env,
    permission,
    subscribed: true,
    endpoint: sub.endpoint,
    saved: saved.subscription || null
  };
}

export async function disableBrowserPushNotifications({ orgKey = 'yashhonda' } = {}) {
  const env = detectPwaEnvironment();
  if (!env.hasApis) {
    return { ...env, subscribed: false, permission: 'unsupported', endpoint: '' };
  }

  const reg = await findSwRegistration();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  const endpoint = (sub && sub.endpoint) || '';

  if (endpoint) {
    const delRes = await unsubscribePwaDevice({ orgKey, endpoint });
    if (!delRes || !delRes.ok) {
      throw new Error((delRes && (delRes.error || delRes.message)) || 'Failed to remove push subscription from server.');
    }
    const unsubOk = await sub.unsubscribe().catch(() => false);
    if (!unsubOk) {
      const checkSub = await reg.pushManager.getSubscription().catch(() => null);
      if (checkSub) {
        throw new Error('Browser prevented unsubscribing from push notifications.');
      }
    }
  }

  return await getBrowserPushStatus();
}

/**
 * Automatically subscribes an employee's browser/PWA to push alerts by default
 * without displaying any manual opt-out controls on the Employee Portal screen.
 */
export async function ensureDefaultBrowserPushNotifications({ orgKey = 'yashhonda', skipSundays = false } = {}) {
  const env = detectPwaEnvironment();
  if (!env.hasApis || env.needsIosInstall) {
    return { ok: false, skipped: true, reason: 'unsupported_or_ios_install_required' };
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
    return { ok: false, skipped: true, reason: 'browser_permission_denied' };
  }

  const status = await getBrowserPushStatus().catch(() => null);
  if (status && status.subscribed && status.permission === 'granted') {
    return { ok: true, alreadySubscribed: true, ...status };
  }

  try {
    const enabled = await enableBrowserPushNotifications({ orgKey, skipSundays });
    return { ok: true, ...enabled };
  } catch (err) {
    return { ok: false, error: err?.message || 'auto_subscribe_deferred', permission: typeof Notification !== 'undefined' ? Notification.permission : 'default' };
  }
}
