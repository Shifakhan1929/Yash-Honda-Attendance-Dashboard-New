import React, { useEffect, useRef, useState } from 'react';
import {
  checkForNewBuildAvailable,
  clearPwaCachesAndUpdateSw
} from '../../registerServiceWorker';

const CHECK_COOLDOWN_MS = 15 * 60 * 1000; // Max 1 check every 15 minutes when returning to app

/**
 * Quota-safe force-update gate (no background polling timer!).
 * Checks /version.json:
 *  1) Once on app open (after initial paint)
 *  2) When the user returns to the app/tab (throttled to once every 15 minutes)
 * When a newer deploy is found, shows an unskippable "Update Now" modal.
 */
export default function AppUpdateGate() {
  const [updateInfo, setUpdateInfo] = useState(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const lastCheckAtRef = useRef(0);
  const checkingRef = useRef(false);

  useEffect(() => {
    const runCheck = async (force = false) => {
      if (checkingRef.current || updateInfo) return;
      const now = Date.now();
      if (!force && lastCheckAtRef.current && (now - lastCheckAtRef.current) < CHECK_COOLDOWN_MS) {
        return;
      }
      checkingRef.current = true;
      lastCheckAtRef.current = now;
      try {
        const res = await checkForNewBuildAvailable();
        if (res?.updateAvailable) {
          setUpdateInfo(res);
        }
      } finally {
        checkingRef.current = false;
      }
    };

    const initialTimer = setTimeout(() => {
      runCheck(true);
    }, 1500);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        runCheck(false);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearTimeout(initialTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [updateInfo]);

  const handleUpdateNow = async () => {
    setIsUpdating(true);
    try {
      await clearPwaCachesAndUpdateSw();
    } catch {
      // Proceed to reload even if cache clearing partially fails
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('v', String(Date.now()));
      window.location.replace(url.toString());
    } catch {
      window.location.reload();
    }
  };

  if (!updateInfo) return null;

  return (
    <div
      id="app-force-update-gate"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="app-force-update-title"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 999999,
        backgroundColor: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px'
      }}
    >
      <div
        style={{
          width: 'min(380px, 94vw)',
          backgroundColor: '#FFFFFF',
          borderRadius: '18px',
          border: '1px solid #FECACA',
          boxShadow: '0 24px 60px -12px rgba(15, 23, 42, 0.45)',
          padding: '22px',
          textAlign: 'center'
        }}
      >
        <div
          style={{
            width: '48px',
            height: '48px',
            borderRadius: '14px',
            backgroundColor: '#FEF2F2',
            border: '1px solid #FECACA',
            color: '#DC2626',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 12px'
          }}
        >
          <i className={`fa-solid ${isUpdating ? 'fa-spinner fa-spin' : 'fa-arrows-rotate'}`} style={{ fontSize: '20px' }}></i>
        </div>

        <h2
          id="app-force-update-title"
          style={{
            margin: '0 0 6px',
            fontSize: '16px',
            fontWeight: 900,
            color: '#0F172A'
          }}
        >
          New Update Available
        </h2>

        <p
          style={{
            margin: '0 0 18px',
            fontSize: '12.5px',
            lineHeight: 1.5,
            color: '#475569'
          }}
        >
          A newer version of <strong>MyAtt</strong> is ready with the latest fixes and updates. Please update now to continue.
        </p>

        <button
          type="button"
          id="btn-force-update-now"
          disabled={isUpdating}
          onClick={handleUpdateNow}
          style={{
            width: '100%',
            padding: '11px 16px',
            borderRadius: '12px',
            border: '1px solid #B91C1C',
            backgroundColor: '#DC2626',
            color: '#FFFFFF',
            fontSize: '13.5px',
            fontWeight: 800,
            cursor: isUpdating ? 'wait' : 'pointer',
            opacity: isUpdating ? 0.8 : 1,
            boxShadow: '0 6px 16px -6px rgba(220, 38, 38, 0.55)'
          }}
        >
          {isUpdating ? 'Updating…' : 'Update Now'}
        </button>
      </div>
    </div>
  );
}
