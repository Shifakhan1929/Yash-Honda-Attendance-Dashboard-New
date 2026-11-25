// Desktop and Responsive Application Header matching dashboard-v1.html lines 1777-1885

import React, { useState, useEffect } from 'react';
import { useOrgStore } from '../../src/context/OrgStoreContext';
import { useAuth } from '../../src/context/AuthContext';
import { usePreferences } from '../../src/context/PreferencesContext';
import { useModal } from '../../src/context/ModalContext';
import { ORG_OPTIONS, MONTHS } from '../../src/utils/constants';
import { exportDepartmentMatrixToExcel } from '../../src/utils/excelService';
import NavigationBar from './NavigationBar';
import MonthPickerPopover from '../components/common/MonthPickerPopover';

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

  const { currentUser, canSwitchOrganization } = useAuth();
  const isOrgSwitchAllowed = canSwitchOrganization ? canSwitchOrganization(currentUser?.role) : true;
  const { readabilityMode, setReadabilityMode, isDarkMode, toggleTheme } = usePreferences();
  const { openModal, toast } = useModal();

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
            <div className="h-8 px-2 py-0.5 rounded-xl bg-white dark:bg-white/10 flex items-center justify-center shadow-xs border border-slate-200/80 dark:border-white/10 shrink-0">
              <img src="/honda-logo.png" alt="Honda Logo" className="h-6 w-auto object-contain" />
            </div>
            <div className="flex items-center gap-2">
              <span className="font-display text-sm font-extrabold tracking-tight text-slate-950 dark:text-white leading-none">
                Attendance Dashboard
              </span>
            </div>
          </div>

          <div className="h-4 w-px bg-slate-200/80 dark:bg-white/10"></div>

          {/* Org Selector Dropdown inside soft capsule */}
          <div className="relative flex items-center">
            <select
              id="org-select"
              value={currentOrgKey}
              disabled={!isOrgSwitchAllowed}
              title={isOrgSwitchAllowed ? "Switch active organization" : "Organization switching is restricted to executive leadership (Admin / CEO)"}
              onChange={(e) => switchOrg(e.target.value)}
              className={`appearance-none bg-slate-100/90 hover:bg-slate-200/90 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200/90 dark:border-white/10 rounded-xl pl-3 pr-7 py-1 text-xs font-bold text-slate-800 dark:text-slate-200 transition ${
                !isOrgSwitchAllowed ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
              }`}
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
          {/* Global Month Scrubber Popover */}
          <MonthPickerPopover />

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

          {/* Readability / Font-Size Toggle (A, Aa, AA, AAA) */}
          <div
            className="inline-flex items-center bg-slate-100/90 dark:bg-white/10 p-0.5 rounded-xl border border-slate-200/90 dark:border-white/10 shadow-2xs font-sans"
            role="group"
            aria-label="Text readability scale"
            title="Adjust text size (persisted)"
          >
            <button
              type="button"
              id="btn-scale-small"
              onClick={() => setReadabilityMode('small')}
              className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer flex items-center justify-center leading-none ${
                readabilityMode === 'small'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-2xs font-black border border-slate-200/70 dark:border-white/10'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Small Scale (A - 12.5px)"
            >
              A
            </button>
            <button
              type="button"
              id="btn-scale-standard"
              onClick={() => setReadabilityMode('standard')}
              className={`h-7 px-2.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center justify-center leading-none ${
                readabilityMode === 'standard'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-2xs font-black border border-slate-200/70 dark:border-white/10'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Standard Scale (Aa - 14px)"
            >
              Aa
            </button>
            <button
              type="button"
              id="btn-scale-comfort"
              onClick={() => setReadabilityMode('comfort')}
              className={`h-7 px-2.5 rounded-lg text-[13px] font-bold transition-all cursor-pointer flex items-center justify-center leading-none ${
                readabilityMode === 'comfort'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-2xs font-black border border-slate-200/70 dark:border-white/10'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Comfort Scale (AA - +15% scale)"
            >
              AA
            </button>
            <button
              type="button"
              id="btn-scale-large"
              onClick={() => setReadabilityMode('large')}
              className={`h-7 px-2.5 rounded-lg text-sm font-extrabold transition-all cursor-pointer flex items-center justify-center leading-none ${
                readabilityMode === 'large'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-2xs font-black border border-slate-200/70 dark:border-white/10'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Large Scale (AAA - +30% scale)"
            >
              AAA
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

          {/* Export Report Button */}
          <button
            id="btn-header-export-report"
            type="button"
            onClick={() => openModal('exportReportModal')}
            title="Export Attendance & Payroll Reports (Monthly & Date-Range)"
            className="bg-slate-950 hover:bg-black text-white text-xs font-bold px-3.5 py-1.5 rounded-xl transition-all duration-300 ease-spring flex items-center gap-1.5 cursor-pointer shadow-lg shadow-slate-950/20 active:scale-95"
          >
            <i className="fa-solid fa-file-excel text-emerald-400 text-[10.5px]"></i>
            <span>Export Report</span>
          </button>
        </div>
      </div>

      {/* ROW 2: SPRING-PHYSICS PILL SWITCHERS & CONTEXT PERSONA SANDBOX RIBBON */}
      <NavigationBar />
    </header>
  );
}
