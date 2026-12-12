import { useState, useEffect, useCallback } from 'react';
import { ensureDefaultBrowserPushNotifications } from '../utils/pwaPushClient';

let globalDeferredPrompt = null;

function checkIsInstalled() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.matchMedia?.('(display-mode: minimal-ui)')?.matches ||
    window.navigator.standalone === true ||
    document.referrer?.startsWith('android-app://')
  );
}

function checkIsIos() {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent || '');
}

export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState(() => globalDeferredPrompt);
  const [isInstalled, setIsInstalled] = useState(() => checkIsInstalled());
  const [showInstructions, setShowInstructions] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      globalDeferredPrompt = e;
      setDeferredPrompt(e);
    };

    const onAppInstalled = () => {
      globalDeferredPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
      setShowInstructions(false);
      // Automatically request/enable web notifications when the PWA is installed
      ensureDefaultBrowserPushNotifications().catch(() => {});
    };

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayChange = () => setIsInstalled(checkIsInstalled());
    mediaQuery?.addEventListener?.('change', onDisplayChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      mediaQuery?.removeEventListener?.('change', onDisplayChange);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    if (isInstalled) return { outcome: 'already-installed' };
    const promptEvent = deferredPrompt || globalDeferredPrompt;
    if (promptEvent) {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice.catch(() => ({ outcome: 'dismissed' }));
      if (choice?.outcome === 'accepted') {
        globalDeferredPrompt = null;
        setDeferredPrompt(null);
        // Request notification permission right inside the user-initiated install gesture
        if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
          try {
            await Notification.requestPermission();
          } catch {
            // ignore
          }
        }
        ensureDefaultBrowserPushNotifications().catch(() => {});
      }
      return choice;
    }
    setShowInstructions(true);
    return { outcome: 'instructions-shown' };
  }, [deferredPrompt, isInstalled]);

  return {
    isInstalled,
    canNativePrompt: Boolean(deferredPrompt),
    isIos: checkIsIos(),
    isOnline,
    showInstructions,
    setShowInstructions,
    promptInstall
  };
}
