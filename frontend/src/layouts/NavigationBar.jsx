// NavigationBar (Row 2 of Header) matching dashboard-v1.html lines 1887-1982
// Enforces Role-Based Navigation & Production Persona Security

import React from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';

export default function NavigationBar() {
  const { currentSuiteView, switchView } = useOrgStore();
  const { currentUser, logout, hasRbacPermission } = useAuth();
  const { isDarkMode, toggleTheme } = usePreferences();

  const userRole = currentUser?.role || 'Employee';

  // Role-based visibility flags
  const canSeeDayWise = hasRbacPermission(userRole, 'dayWise') || ['Admin', 'Owner', 'CEO', 'HR', 'Manager', 'Auditor'].includes(userRole);
  const canSeeCeoView = ['CEO', 'Owner', 'Admin'].includes(userRole) || hasRbacPermission(userRole, 'ceoGlance');
  const canSeeMuster = hasRbacPermission(userRole, 'monthMatrix') || ['Admin', 'Owner', 'CEO', 'HR', 'Finance'].includes(userRole);
  const canSeeSetup = ['Admin', 'Owner', 'CEO'].includes(userRole) ||
    hasRbacPermission(userRole, 'accessMgt') ||
    hasRbacPermission(userRole, 'rulesConfig') ||
    hasRbacPermission(userRole, 'companyProfile') ||
    hasRbacPermission(userRole, 'dataIngestion') ||
    hasRbacPermission(userRole, 'masterBiometric') ||
    hasRbacPermission(userRole, 'whatsappMeta');
  const isEmployee = userRole === 'Employee';

  const activePill = "px-3.5 py-1 rounded-xl text-xs font-bold bg-slate-950 text-white shadow-md shadow-slate-950/25 transition-all duration-300 ease-spring flex items-center gap-1.5 cursor-pointer";
  const inactivePill = "px-3.5 py-1 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-white/70 dark:hover:bg-white/10 transition-all duration-300 ease-spring flex items-center gap-1.5 cursor-pointer";

  return (
    <div
      id="header-nav-row"
      className="px-4 md:px-5 py-1.5 flex items-center justify-between bg-slate-50/60 dark:bg-white/[0.02] rounded-b-[22px] flex-wrap gap-y-2"
    >
      {/* Left: Spring-Physics Suite View Pills (Role Gated) */}
      <nav
        id="header-suite-tabs"
        className="flex items-center gap-1 bg-slate-950/[0.045] dark:bg-white/[0.05] p-1 rounded-2xl ring-1 ring-slate-900/[0.05] dark:ring-white/10"
      >
        {/* ESS Portal Tab (Prominent for Staff/Employee) */}
        {isEmployee && (
          <button
            id="nav-tab-ess"
            type="button"
            onClick={() => switchView('employee-portal')}
            className={currentSuiteView === 'employee-portal' ? activePill : inactivePill}
            title="My Employee Self-Service Attendance & Payslips"
          >
            <i className="fa-solid fa-mobile-screen-button text-[11px] text-emerald-500"></i>
            <span>My Portal</span>
          </button>
        )}

        {/* Day wise Tab */}
        {canSeeDayWise && (
          <button
            id="nav-tab-exec"
            type="button"
            onClick={() => switchView('executive-muster')}
            className={currentSuiteView === 'executive-muster' ? activePill : inactivePill}
            title="Day-wise Attendance &amp; Punch Tracker"
          >
            <i className="fa-solid fa-calendar-day text-[11px] text-rose-500"></i>
            <span>Day wise</span>
          </button>
        )}

        {/* CEO View Tab */}
        {canSeeCeoView && (
          <button
            id="nav-tab-ceo"
            type="button"
            onClick={() => switchView('ceo-bento')}
            className={currentSuiteView === 'ceo-bento'
              ? activePill
              : "px-3.5 py-1 rounded-xl text-xs font-bold text-amber-700 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 transition-all duration-300 ease-spring flex items-center gap-1.5 cursor-pointer shadow-xs"}
            title="CEO Executive View (Multi-Level Drilldown)"
          >
            <i className="fa-solid fa-crown text-[11px] text-amber-500"></i>
            <span>CEO View</span>
          </button>
        )}

        {/* Muster Matrix Tab */}
        {canSeeMuster && (
          <button
            id="nav-tab-matrix"
            type="button"
            onClick={() => switchView('muster-matrix')}
            className={currentSuiteView === 'muster-matrix' ? activePill : inactivePill}
            title="Full Monthly Attendance Muster"
          >
            <i className="fa-solid fa-table-list text-[11px] text-purple-500"></i>
            <span>Muster</span>
          </button>
        )}

        {/* Enterprise Setup Tab */}
        {canSeeSetup && (
          <button
            id="nav-tab-admin"
            type="button"
            onClick={() => switchView('admin-panel')}
            className={currentSuiteView === 'admin-panel' ? activePill : inactivePill}
            title="Enterprise Setup (Employee Master, Ingestion, Rules, Employee Portal)"
          >
            <i className="fa-solid fa-sliders text-[11px] text-indigo-500"></i>
            <span>Setup</span>
          </button>
        )}
      </nav>

      {/* Right: Secondary Context & Persona Sandbox Ribbon */}
      <div className="flex items-center gap-2.5 text-[11px]">
        {/* Active Role & User Pill */}
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100/90 dark:bg-white/10 border border-slate-200/80 dark:border-white/10 font-mono text-[10px]">
          <span className="w-1.5 h-1.5 rounded-full bg-indigo-500"></span>
          <span className="font-bold text-slate-800 dark:text-slate-200 uppercase">{userRole}</span>
          <span className="text-slate-400 font-sans truncate max-w-[100px] hidden sm:inline">
            &bull; {currentUser?.name || 'User'}
          </span>
        </div>

        {/* Modern Interactive Theme Switcher Button */}
        <button
          id="btn-nav-theme-toggle"
          type="button"
          onClick={toggleTheme}
          className="h-7 px-2 rounded-xl bg-slate-100/90 hover:bg-slate-200/90 dark:bg-white/10 dark:hover:bg-white/15 border border-slate-200/90 dark:border-white/10 text-xs font-bold transition-all duration-200 flex items-center gap-2 cursor-pointer shadow-2xs active:scale-95 group"
          title={isDarkMode ? 'Currently Dark Mode — Click to switch to Light Mode' : 'Currently Light Mode — Click to switch to Dark Mode'}
          aria-label="Toggle light and dark theme"
        >
          {/* Animated Dual-State Capsule Track */}
          <div className="theme-toggle-track bg-slate-200/90 dark:bg-slate-800/90 border border-slate-300/80 dark:border-white/10">
            <i className="fa-solid fa-sun text-[9px] text-amber-500 opacity-80 group-hover:rotate-45 transition-transform duration-300"></i>
            <i className="fa-solid fa-moon text-[9px] text-indigo-400 opacity-80 group-hover:-rotate-12 transition-transform duration-300"></i>
            <div
              className={`theme-toggle-thumb shadow-sm ${
                isDarkMode
                  ? 'dark-active bg-indigo-600 text-white shadow-indigo-500/40'
                  : 'bg-white text-amber-500 shadow-slate-900/15'
              }`}
            >
              <i className={`fa-solid ${isDarkMode ? 'fa-moon text-[8.5px]' : 'fa-sun text-[9px]'} transition-transform duration-300`}></i>
            </div>
          </div>
          <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200 select-none hidden lg:inline">
            {isDarkMode ? 'Dark' : 'Light'}
          </span>
        </button>

        {/* Visible Sign Out Button */}
        <button
          id="btn-nav-logout"
          type="button"
          onClick={logout}
          className="px-3 py-1 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200/90 dark:border-rose-900/50 text-xs font-bold transition-all duration-200 flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95"
          title="Sign out of current account"
        >
          <i className="fa-solid fa-arrow-right-from-bracket text-[11px] text-rose-600 dark:text-rose-400"></i>
          <span>Logout</span>
        </button>
      </div>
    </div>
  );
}
