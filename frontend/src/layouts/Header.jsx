// Desktop and Responsive Application Header matching dashboard-v1.html lines 1777-1885

import React, { useState, useEffect } from 'react';
import { useOrgStore } from '../../src/context/OrgStoreContext';
import { useAuth } from '../../src/context/AuthContext';
import { usePreferences } from '../../src/context/PreferencesContext';
import { useModal } from '../../src/context/ModalContext';
import { ORG_OPTIONS, MONTHS } from '../../src/utils/constants';
import { exportDepartmentMatrixToExcel } from '../../src/utils/excelService';
import NavigationBar from './NavigationBar';

export default function Header() {
  const {
    currentOrgKey,
    currentOrgConfig,
    switchOrg,
    selectedMonthIdx,
    switchMonth,
    currentSuiteView,
    switchView,
    activeDepartments,
    allRosterEmployees
  } = useOrgStore();

  const { currentUser } = useAuth();
  const { readabilityMode, setReadabilityMode, isDarkMode, toggleTheme } = usePreferences();
  const { openModal, toast } = useModal();

  const getModuleLabel = () => {
    switch (currentSuiteView) {
      case 'muster-matrix': return 'Muster Matrix';
      case 'ceo-bento': return 'CEO View';
      case 'admin-panel': return 'Setup';
      case 'employee-portal': return 'ESS Portal';
      default: return 'Day wise';
    }
  };

  const overridesCount = allRosterEmployees.filter(
    e => e.overridden || (e.masterOverrides && Object.keys(e.masterOverrides).length > 0)
  ).length;

  const handleExportPayroll = async () => {
    try {
      toast('Generating formatted studio Excel report…', 'info');
      const res = await exportDepartmentMatrixToExcel({
        activeDepartments,
        selectedMonthIdx,
        currentOrgKey,
        orgLabel: currentOrgConfig?.label || 'Yash Honda'
      });
      toast(`Exported Department Muster (${res.count} records) to Excel`, 'success');
    } catch (err) {
      console.error(err);
      toast('Excel export failed: ' + err.message, 'error');
    }
  };

  return (
    <header
      id="desktop-header"
      className="hidden md:flex sticky top-2 z-40 mx-3 md:mx-6 my-2 rounded-[22px] backdrop-blur-2xl bg-white/85 dark:bg-[#0F172A]/85 border border-white/80 dark:border-white/10 shadow-[0_16px_40px_-14px_rgba(15,23,42,0.08)] flex-col shrink-0 transition-all duration-400 ease-spring"
    >
      {/* ROW 1: BRAND, ORGANIZATION SELECTOR, MONTH & ENTERPRISE ACTIONS */}
      <div className="h-13 px-4 md:px-5 flex items-center justify-between border-b border-slate-100/80 dark:border-white/5">
        {/* Left: Brand, Couture Typography & Breadcrumb Navigation */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-rose-500 to-rose-600 flex items-center justify-center text-white shadow-xs">
              <i className="fa-solid fa-calendar-days text-sm"></i>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-display text-sm font-extrabold tracking-tight text-slate-950 dark:text-white leading-none">
                Attendance Intelligence
              </span>
              <span
                id="hdr-active-module"
                className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-600 border border-rose-200/60 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-900/40"
              >
                {getModuleLabel()}
              </span>
            </div>
          </div>

          <div className="h-4 w-px bg-slate-200/80 dark:bg-white/10"></div>

          {/* Org Selector Dropdown inside soft capsule */}
          <div className="relative flex items-center">
            <select
              id="org-select"
              value={currentOrgKey}
              onChange={(e) => switchOrg(e.target.value)}
              className="appearance-none bg-slate-100/90 hover:bg-slate-200/90 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200/90 dark:border-white/10 rounded-xl pl-3 pr-7 py-1 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer focus:outline-none transition"
            >
              {ORG_OPTIONS.map(opt => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
            <svg
              className="w-2.5 h-2.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7"></path>
            </svg>
          </div>

          {/* Back to Overview Button */}
          {currentSuiteView !== 'executive-muster' && (
            <button
              id="nav-btn-home"
              type="button"
              onClick={() => switchView('executive-muster')}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 shadow-2xs transition-all duration-300 ease-spring cursor-pointer"
            >
              <i className="fa-solid fa-arrow-left text-[10px]"></i>
              <span>Overview</span>
            </button>
          )}
        </div>

        {/* Right: Global Month Scrubber, Command Palette, Readability, Staff Master, Export */}
        <div className="flex items-center gap-2 md:gap-2.5">
          {/* Global Month Scrubber */}
          <div className="relative flex items-center">
            <i className="fa-regular fa-calendar absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-[10.5px] pointer-events-none"></i>
            <select
              id="month-picker"
              value={selectedMonthIdx}
              onChange={(e) => switchMonth(Number(e.target.value))}
              className="appearance-none bg-slate-100/90 hover:bg-slate-200/90 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200/90 dark:border-white/10 rounded-xl pl-7 pr-6 py-1 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer focus:outline-none transition"
            >
              {MONTHS.map((m, idx) => (
                <option key={idx} value={idx}>
                  {m.name} {m.year}
                </option>
              ))}
            </select>
            <svg
              className="w-2.5 h-2.5 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7"></path>
            </svg>
          </div>

          {/* Quick Command Palette Trigger (Cmd+K) */}
          <button
            type="button"
            onClick={() => openModal('cmdPalette')}
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100/80 hover:bg-slate-200/80 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200/90 dark:border-white/10 text-xs font-semibold text-slate-600 dark:text-slate-300 transition cursor-pointer"
            title="Search actions and employees (Ctrl / ⌘ + K)"
          >
            <i className="fa-solid fa-magnifying-glass text-[10px] text-slate-400"></i>
            <kbd className="px-1 py-0.2 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-[8.5px] font-mono text-slate-400">
              ⌘K
            </kbd>
          </button>

          {/* Readability / Font-Size Toggle (Small, Standard, Comfort, Large) */}
          <div
            className="inline-flex items-center bg-slate-100/90 dark:bg-white/10 p-0.5 rounded-xl border border-slate-200/90 dark:border-white/10 shadow-2xs"
            role="group"
            aria-label="Text readability scale"
            title="Adjust text legibility and font size (persisted)"
          >
            <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 uppercase tracking-wider font-bold pl-2 pr-1.5 flex items-center gap-1">
              <i className="fa-solid fa-text-height text-[10px] text-indigo-500"></i>
              <span className="hidden xl:inline">Text</span>
            </span>
            <button
              type="button"
              id="btn-scale-small"
              onClick={() => setReadabilityMode('small')}
              className={`px-2 py-0.5 rounded-lg text-[10.5px] font-semibold transition cursor-pointer ${
                readabilityMode === 'small'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Small Scale (Compact 12.5px)"
            >
              Small
            </button>
            <button
              type="button"
              id="btn-scale-standard"
              onClick={() => setReadabilityMode('standard')}
              className={`px-2 py-0.5 rounded-lg text-[10.5px] font-semibold transition cursor-pointer ${
                readabilityMode === 'standard'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Standard Scale (Default 14px)"
            >
              Std
            </button>
            <button
              type="button"
              id="btn-scale-comfort"
              onClick={() => setReadabilityMode('comfort')}
              className={`px-2 py-0.5 rounded-lg text-[10.5px] font-semibold transition cursor-pointer ${
                readabilityMode === 'comfort'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Comfort Scale (+15% scale for relaxed reading)"
            >
              Comfort
            </button>
            <button
              type="button"
              id="btn-scale-large"
              onClick={() => setReadabilityMode('large')}
              className={`px-2 py-0.5 rounded-lg text-[10.5px] font-semibold transition cursor-pointer ${
                readabilityMode === 'large'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Large Scale (+30% scale for high legibility)"
            >
              Large
            </button>
          </div>

          {/* Staff Master & Persistent Field Overrides */}
          <button
            id="btn-staff-master"
            type="button"
            onClick={() => openModal('staffMasterModal')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100/90 hover:bg-amber-50 hover:text-amber-800 dark:bg-white/10 dark:hover:bg-amber-950/40 border border-slate-200/90 dark:border-white/10 text-xs font-bold text-slate-700 dark:text-slate-200 transition cursor-pointer"
            title="Manual Master Field Overrides (DOJ, Department, Designation, Location)"
          >
            <i className="fa-solid fa-user-pen text-[11px] text-amber-500"></i>
            <span>Staff Master</span>
            {overridesCount > 0 && (
              <span
                id="badge-master-overrides-count"
                className="px-1.5 py-0.2 rounded-full text-[9px] font-mono font-bold bg-amber-500 text-slate-950"
              >
                {overridesCount}
              </span>
            )}
          </button>

          {/* Export Payroll Button */}
          <button
            type="button"
            onClick={handleExportPayroll}
            title="Export Formatted Department Muster & Payroll to Excel"
            className="bg-slate-950 hover:bg-black text-white text-xs font-bold px-3.5 py-1.5 rounded-xl transition-all duration-300 ease-spring flex items-center gap-1.5 cursor-pointer shadow-lg shadow-slate-950/20"
          >
            <i className="fa-solid fa-file-excel text-emerald-400 text-[10.5px]"></i>
            <span>Export Payroll</span>
          </button>
        </div>
      </div>

      {/* ROW 2: SPRING-PHYSICS PILL SWITCHERS & CONTEXT PERSONA SANDBOX RIBBON */}
      <NavigationBar />
    </header>
  );
}
