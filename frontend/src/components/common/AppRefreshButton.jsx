import React, { useCallback } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useModal } from '../../context/ModalContext';

/**
 * In-place data refresh button for mobile preview, desktop/mobile installed PWA,
 * and Employee Self-Service portal. Re-fetches live state, shifts, rules, leaves,
 * and real-time subscribers without triggering a full-page reload.
 */
export default function AppRefreshButton({ variant = 'desktop-header', onAfterRefresh }) {
  const { isRefreshingData, refreshAllData } = useOrgStore();
  const { toast } = useModal();

  const handleRefresh = useCallback(async () => {
    if (isRefreshingData || typeof refreshAllData !== 'function') return;
    const res = await refreshAllData();
    if (typeof onAfterRefresh === 'function') {
      try {
        await onAfterRefresh(res);
      } catch { }
    }
    if (res && res.ok) {
      toast('Latest data refreshed', 'success');
    } else if (!res?.alreadyRefreshing) {
      toast(res?.error || 'Unable to sync latest data. Please check connection.', 'error');
    }
  }, [isRefreshingData, refreshAllData, onAfterRefresh, toast]);

  const iconClass = `fa-solid fa-arrows-rotate ${isRefreshingData ? 'fa-spin' : ''}`;
  const labelTitle = isRefreshingData ? 'Refreshing latest data...' : 'Refresh live data without reloading page';

  if (variant === 'mobile-bar') {
    return (
      <button
        id="mobile-btn-refresh"
        type="button"
        onClick={handleRefresh}
        disabled={isRefreshingData}
        aria-label="Refresh live data"
        aria-busy={isRefreshingData}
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
        disabled={isRefreshingData}
        aria-busy={isRefreshingData}
        title={labelTitle}
        style={{
          backgroundColor: '#FEF2F2',
          color: '#B91C1C',
          border: '1px solid #FECACA'
        }}
        className="w-full px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 cursor-pointer disabled:opacity-65 active:scale-95 transition"
      >
        <i className={`${iconClass} w-4 text-center`} aria-hidden="true"></i>
        <span>{isRefreshingData ? 'Refreshing Data...' : 'Refresh Live Data'}</span>
      </button>
    );
  }

  if (variant === 'ess-today') {
    return (
      <button
        id="ess-btn-refresh-today"
        type="button"
        onClick={handleRefresh}
        disabled={isRefreshingData}
        aria-label="Refresh attendance data"
        aria-busy={isRefreshingData}
        title={labelTitle}
        className="relative inline-flex items-center justify-center w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 backdrop-blur-md border border-white/30 text-white shadow-md transition-all cursor-pointer disabled:opacity-65 shrink-0"
      >
        <i className={`${iconClass} text-sm`} aria-hidden="true"></i>
      </button>
    );
  }

  if (variant === 'ess-report') {
    return (
      <button
        id="ess-btn-refresh-report"
        type="button"
        onClick={handleRefresh}
        disabled={isRefreshingData}
        aria-label="Refresh attendance data"
        aria-busy={isRefreshingData}
        title={labelTitle}
        style={{
          backgroundColor: '#FEF2F2',
          color: '#DC2626',
          border: '1px solid #FECACA'
        }}
        className="relative inline-flex items-center justify-center w-9 h-9 rounded-xl hover:bg-red-100 active:scale-95 transition cursor-pointer shadow-2xs disabled:opacity-65 shrink-0"
      >
        <i className={`${iconClass} text-sm`} aria-hidden="true"></i>
      </button>
    );
  }

  return (
    <button
      id="desktop-btn-refresh"
      type="button"
      onClick={handleRefresh}
      disabled={isRefreshingData}
      aria-label="Refresh live data"
      aria-busy={isRefreshingData}
      title={labelTitle}
      style={{
        backgroundColor: '#FEF2F2',
        color: '#B91C1C',
        border: '1px solid #FECACA'
      }}
      className="px-2.5 py-1 rounded-xl hover:bg-red-100/80 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 disabled:opacity-65"
    >
      <i className={`${iconClass} text-[10px]`} aria-hidden="true"></i>
      <span>{isRefreshingData ? 'Syncing...' : 'Refresh'}</span>
    </button>
  );
}
