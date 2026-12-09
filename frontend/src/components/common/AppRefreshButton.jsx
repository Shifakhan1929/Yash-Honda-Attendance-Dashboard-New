import React, { useState, useCallback } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { checkAndApplyAppUpdate } from '../../registerServiceWorker';

const ALLOWED_REFRESH_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'OWNER', 'CEO', 'MANAGER']);

/**
 * Refresh control shown exclusively to Admin, Owner, and Manager views
 * (mobile preview, desktop navbar, and installed desktop/mobile PWA):
 * - Checks if a newly pushed frontend deploy is live (/version.json); if yes, flushes
 *   PWA caches and applies the updated build to the installed app cleanly.
 * - Otherwise syncs all live backend data (attendance, shifts, rules, leaves) in-place
 *   without reloading the page.
 */
export default function AppRefreshButton({ variant = 'desktop-header', onAfterRefresh }) {
  const { isRefreshingData, refreshAllData } = useOrgStore();
  const { currentUser } = useAuth();
  const { toast } = useModal();
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const normalizedRole = String(currentUser?.role || '').trim().toUpperCase();
  const canUseRefresh = ALLOWED_REFRESH_ROLES.has(normalizedRole);
  const busy = Boolean(isRefreshingData || checkingUpdate);

  const handleRefresh = useCallback(async () => {
    if (!canUseRefresh || busy) return;

    setCheckingUpdate(true);
    try {
      const updateResult = await checkAndApplyAppUpdate();
      if (updateResult && updateResult.updated) {
        toast('New app update found! Applying latest changes…', 'info');
        if (typeof onAfterRefresh === 'function') {
          try {
            await onAfterRefresh({ updated: true });
          } catch { }
        }
        setTimeout(() => {
          window.location.reload();
        }, 250);
        return;
      }

      if (typeof refreshAllData === 'function') {
        const res = await refreshAllData();
        if (typeof onAfterRefresh === 'function') {
          try {
            await onAfterRefresh(res);
          } catch { }
        }
        if (res && res.ok) {
          toast('Latest data synced', 'success');
        } else if (!res?.alreadyRefreshing) {
          toast(res?.error || 'Unable to sync latest data. Please check connection.', 'error');
        }
      }
    } finally {
      setCheckingUpdate(false);
    }
  }, [canUseRefresh, busy, refreshAllData, onAfterRefresh, toast]);

  if (!canUseRefresh) return null;

  const iconClass = `fa-solid fa-arrows-rotate ${busy ? 'fa-spin' : ''}`;
  const labelTitle = busy
    ? 'Checking for updates & syncing live data…'
    : 'Refresh live data & apply any new app updates without full reload';

  if (variant === 'mobile-bar') {
    return (
      <button
        id="mobile-btn-refresh"
        type="button"
        onClick={handleRefresh}
        disabled={busy}
        aria-label="Refresh app and data"
        aria-busy={busy}
        title={labelTitle}
        style={{
          backgroundColor: '#FEF2F2',
          color: '#B91C1C',
          border: '1px solid #FECACA'
        }}
        className="w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold transition cursor-pointer active:scale-95 disabled:opacity-65 shrink-0 hover:bg-red-100/70"
      >
        <i className={iconClass} aria-hidden="true"></i>
      </button>
    );
  }

  if (variant === 'mobile-drawer') {
    return (
      <button
        id="mview-btn-refresh"
        type="button"
        onClick={handleRefresh}
        disabled={busy}
        aria-busy={busy}
        title={labelTitle}
        style={{
          backgroundColor: '#FEF2F2',
          color: '#B91C1C',
          border: '1px solid #FECACA'
        }}
        className="w-full px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 cursor-pointer disabled:opacity-65 active:scale-95 transition"
      >
        <i className={`${iconClass} w-4 text-center`} aria-hidden="true"></i>
        <span>{busy ? 'Syncing & Checking Updates…' : 'Refresh App & Data'}</span>
      </button>
    );
  }

  return (
    <button
      id="desktop-btn-refresh"
      type="button"
      onClick={handleRefresh}
      disabled={busy}
      aria-label="Refresh app and data"
      aria-busy={busy}
      title={labelTitle}
      style={{
        backgroundColor: '#FEF2F2',
        color: '#B91C1C',
        border: '1px solid #FECACA'
      }}
      className="px-2.5 py-1 rounded-xl hover:bg-red-100/80 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 disabled:opacity-65"
    >
      <i className={`${iconClass} text-[10px]`} aria-hidden="true"></i>
      <span>{busy ? 'Syncing…' : 'Refresh'}</span>
    </button>
  );
}
