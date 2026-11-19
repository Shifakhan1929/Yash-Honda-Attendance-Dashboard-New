// NavigationBar (Row 2 of Header) matching dashboard-v1.html lines 1887-1982
// Enforces Role-Based Navigation & Production Persona Security

import React, { useState, useEffect } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useAuth } from '../context/AuthContext';
import { useModal } from '../context/ModalContext';
import { usePreferences } from '../context/PreferencesContext';

export default function NavigationBar() {
  const { currentSuiteView, switchView, cloudSyncState } = useOrgStore();
  const { currentUser, logout, hasRbacPermission, setCurrentUser } = useAuth();
  const { openModal } = useModal();
  const { isDarkMode, toggleTheme } = usePreferences();

  const [liveTime, setLiveTime] = useState('');

  const isDevMode = Boolean(import.meta.env.DEV);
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

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const istHours = String(now.getHours()).padStart(2, '0');
      const istMins = String(now.getMinutes()).padStart(2, '0');
      const istSecs = String(now.getSeconds()).padStart(2, '0');
      setLiveTime(`IST ${istHours}:${istMins}:${istSecs}`);
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  const handlePersonaChange = (role) => {
    if (currentUser && isDevMode) {
      setCurrentUser(prev => ({ ...prev, role }));
      if (role === 'Employee') {
        switchView('employee-portal');
      } else {
        switchView('executive-muster');
      }
    }
  };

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

        {/* Theme Switch Pill */}
        <button
          type="button"
          onClick={toggleTheme}
          className="w-9 h-5 rounded-full bg-slate-200 dark:bg-slate-700 relative p-0.5 transition-colors cursor-pointer border border-slate-300 dark:border-white/10"
          title="Toggle Light / Dark mode"
        >
          <div className={`w-3.5 h-3.5 rounded-full bg-white shadow-xs transition-transform ${isDarkMode ? 'translate-x-4' : ''}`}></div>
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

        {/* Approvals Indicator Pill (Hidden for Employee) */}
        {!isEmployee && (
          <button
            type="button"
            id="header-pending-requests-pill"
            onClick={() => openModal('approvalModal')}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-100/90 dark:bg-amber-950/60 hover:bg-amber-200 border border-amber-300/80 text-[10.5px] font-bold text-amber-900 dark:text-amber-200 transition cursor-pointer shadow-2xs"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
            <span id="header-pending-requests-text">1 Approval</span>
          </button>
        )}

        {/* Dev Mode Persona Switcher (DISABLED/REMOVED in Production) */}
        {isDevMode && (
          <div className="hidden xl:flex items-center gap-1 bg-white/90 dark:bg-white/5 p-0.5 rounded-xl border border-slate-200/70 dark:border-white/10 shadow-2xs">
            <span className="text-[9px] font-mono text-amber-500 uppercase tracking-widest font-bold pl-2 pr-1">DEV ROLE:</span>
            {[
              { id: 'persona-admin', role: 'Admin', label: 'Admin' },
              { id: 'persona-ceo', role: 'CEO', label: 'CEO' },
              { id: 'persona-hr', role: 'HR', label: 'HR' },
              { id: 'persona-employee', role: 'Employee', label: 'Emp', isEmp: true }
            ].map(p => {
              const isActive = currentUser?.role === p.role;
              return (
                <button
                  key={p.id}
                  id={p.id}
                  type="button"
                  onClick={() => handlePersonaChange(p.role)}
                  className={`px-2 py-0.5 rounded-lg text-[9.5px] font-bold transition ${
                    isActive
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  title={`Simulate ${p.role} in local UI (Backend JWT still authoritative)`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Telemetry Status Beacon */}
        <div className="flex items-center gap-2 text-slate-500 font-medium">
          <span className="w-2 h-2 rounded-full bg-emerald-500 live-dot"></span>
          <span className="font-bold text-slate-800 dark:text-slate-200 font-mono text-[10px]">
            {cloudSyncState.dbConfigured ? 'SYNC ACTIVE' : 'LOCAL STORAGE'}
          </span>
          <span className="text-slate-300 dark:text-slate-600">&bull;</span>
          <span className="font-mono text-slate-400 text-[10px]" id="live-time-ticker">
            {liveTime}
          </span>
        </div>
      </div>
    </div>
  );
}
