// Mobile sticky top action bar matching dashboard-v1.html lines 1415-1463

import React from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
import MonthPickerPopover from '../components/common/MonthPickerPopover';

export default function MobileTopBar() {
  const { currentSuiteView, switchView, currentOrgKey } = useOrgStore();
  const { currentUser, logout } = useAuth();
  const { isDarkMode, toggleTheme } = usePreferences();

  const brandTitle = currentOrgKey === 'hairport' ? 'Hairport Studio' : currentOrgKey === 'investment' ? 'Investment Ventures' : 'Yash Honda';
  const userRole = currentUser?.role || 'Employee';
  const canSeeSetup = ['Admin', 'Owner', 'CEO', 'HR'].includes(userRole);

  const viewSubtitle = currentSuiteView === 'admin-panel'
    ? 'Setup & Administration'
    : currentSuiteView === 'employee-portal'
    ? 'My Employee Self-Service'
    : currentSuiteView === 'muster-matrix'
    ? 'Full Attendance Matrix'
    : currentSuiteView === 'ceo-bento'
    ? 'CEO Executive Glance'
    : 'Executive Highlights';

  return (
    <div
      id="mobile-global-view-bar"
      className="sticky top-0 z-[100] block md:hidden w-full px-3 py-2 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-b border-slate-200/90 dark:border-white/10 shadow-sm transition-all duration-300"
    >
      <div className="flex items-center gap-2">
        <div className="h-7 px-1.5 py-0.5 rounded-lg bg-white dark:bg-white/10 flex items-center justify-center shadow-xs border border-slate-200/80 dark:border-white/10 shrink-0">
          <img src="/honda-logo.png" alt="Honda Logo" className="h-5 w-auto object-contain" />
        </div>
        <div>
          <div className="font-extrabold text-xs text-slate-900 dark:text-white leading-tight" id="mobile-bar-brand-title">
            {brandTitle}
          </div>
          <div
            id="mobile-bar-subtitle"
            className="text-[9.5px] font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider truncate max-w-[150px]"
          >
            {viewSubtitle}
          </div>
        </div>
      </div>

      {/* Right: Month Picker, View Option Switcher Pill & Logout */}
      <div className="flex items-center gap-1.5 shrink-0 overflow-x-auto">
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
            className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer active:scale-95 ${currentSuiteView === 'ceo-bento'
              ? 'shadow-xs bg-slate-950 text-white dark:bg-amber-600 dark:text-white'
              : 'text-amber-600 dark:text-amber-400 hover:text-amber-700'
              }`}
            title="Open CEO View"
          >
            <i className="fa-solid fa-crown text-[9px] text-amber-500"></i>
            <span>CEO</span>
          </button>

          {canSeeSetup && (
            <button
              id="mview-btn-setup"
              type="button"
              onClick={() => switchView('admin-panel')}
              className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer active:scale-95 ${currentSuiteView === 'admin-panel'
                ? 'shadow-xs bg-slate-950 text-white dark:bg-indigo-600 dark:text-white'
                : 'text-indigo-600 dark:text-indigo-400 hover:text-indigo-700'
                }`}
              title="Open Setup & Admin"
            >
              <i className="fa-solid fa-sliders text-[9px] text-indigo-500"></i>
              <span>Setup</span>
            </button>
          )}

          {userRole === 'Employee' && (
            <button
              id="mview-btn-portal"
              type="button"
              onClick={() => switchView('employee-portal')}
              className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer active:scale-95 ${currentSuiteView === 'employee-portal'
                ? 'shadow-xs bg-slate-950 text-white dark:bg-emerald-600 dark:text-white'
                : 'text-emerald-600 dark:text-emerald-400 hover:text-emerald-700'
                }`}
              title="My Employee Self-Service"
            >
              <i className="fa-solid fa-mobile-screen-button text-[9px] text-emerald-500"></i>
              <span>Portal</span>
            </button>
          )}
        </div>

        {/* Mobile Theme Toggle Button */}
        <button
          id="mview-btn-theme"
          type="button"
          onClick={toggleTheme}
          className="w-7 h-7 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/15 border border-slate-200/80 dark:border-white/10 text-slate-700 dark:text-slate-200 flex items-center justify-center transition cursor-pointer active:scale-95 shadow-2xs"
          title={isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-label="Toggle theme"
        >
          {isDarkMode ? (
            <i className="fa-solid fa-sun text-[11px] text-amber-400"></i>
          ) : (
            <i className="fa-solid fa-moon text-[11px] text-indigo-600"></i>
          )}
        </button>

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
