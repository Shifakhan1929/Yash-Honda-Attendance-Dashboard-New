// Mobile sticky top action bar matching dashboard-v1.html lines 1415-1463

import React from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useAuth } from '../context/AuthContext';
import MonthPickerPopover from '../components/common/MonthPickerPopover';

export default function MobileTopBar() {
  const { currentSuiteView, switchView, currentOrgKey } = useOrgStore();
  const { logout } = useAuth();

  const brandTitle = currentOrgKey === 'hairport' ? 'Hairport Studio' : currentOrgKey === 'investment' ? 'Investment Ventures' : 'Yash Honda';

  return (
    <div
      id="mobile-global-view-bar"
      className="sticky top-0 z-[100] block md:hidden w-full px-3 py-2 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-b border-slate-200/90 dark:border-white/10 shadow-sm transition-all duration-300"
    >
      <div className="flex items-center gap-2">
        <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-rose-600 to-indigo-600 flex items-center justify-center text-white shadow-xs">
          <i id="mobile-bar-icon" className="fa-solid fa-chart-pie text-[10px]"></i>
        </div>
        <div>
          <div className="font-extrabold text-xs text-slate-900 dark:text-white leading-tight" id="mobile-bar-brand-title">
            {brandTitle}
          </div>
          <div
            id="mobile-bar-subtitle"
            className="text-[9.5px] font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider"
          >
            {currentSuiteView === 'muster-matrix' ? 'Full Attendance Matrix' : 'Executive Highlights'}
          </div>
        </div>
      </div>

      {/* Right: Month Picker, View Option Switcher Pill & Logout */}
      <div className="flex items-center gap-1.5 shrink-0">
        <MonthPickerPopover compact={true} />
        <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800/90 rounded-xl border border-slate-200/80 dark:border-white/10 shadow-2xs">
          <button
            id="mview-btn-summary"
            type="button"
            onClick={() => switchView('executive-muster')}
            className={`px-2 py-1 rounded-lg text-[11px] font-black flex items-center gap-1 transition-all cursor-pointer active:scale-95 ${currentSuiteView === 'executive-muster'
              ? 'shadow-xs bg-slate-950 text-white dark:bg-rose-600 dark:text-white'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
          >
            <i className="fa-solid fa-chart-pie text-[9px]"></i>
            <span>Summary</span>
          </button>

          <button
            id="mview-btn-matrix"
            type="button"
            onClick={() => switchView('muster-matrix')}
            className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer active:scale-95 ${currentSuiteView === 'muster-matrix'
              ? 'shadow-xs bg-slate-950 text-white dark:bg-rose-600 dark:text-white'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
          >
            <i className="fa-solid fa-table-cells text-[9px]"></i>
            <span>Matrix</span>
          </button>

          <button
            id="mview-btn-ceo"
            type="button"
            onClick={() => switchView('ceo-bento')}
            className="px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all text-amber-600 dark:text-amber-400 hover:text-amber-700 cursor-pointer active:scale-95"
            title="Open CEO View"
          >
            <i className="fa-solid fa-crown text-[9px] text-amber-500"></i>
            <span>CEO</span>
          </button>
        </div>

        <button
          id="mview-btn-logout"
          type="button"
          onClick={logout}
          className="px-2 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200/80 dark:border-rose-900/40 text-xs font-bold transition cursor-pointer active:scale-95 flex items-center gap-1 shadow-2xs"
          title="Sign out of account"
        >
          <i className="fa-solid fa-arrow-right-from-bracket text-[10px]"></i>
          <span className="text-[10px]">Logout</span>
        </button>
      </div>
    </div>
  );
}
