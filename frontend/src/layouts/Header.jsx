// Desktop and Responsive Application Header matching dashboard-v1.html lines 1777-1885

import React, { useState, useEffect } from 'react';
import { useOrgStore } from '../../src/context/OrgStoreContext';
import { useAuth } from '../../src/context/AuthContext';
import { usePreferences } from '../../src/context/PreferencesContext';
import { useModal } from '../../src/context/ModalContext';
import { MONTHS } from '../../src/utils/constants';
import { exportDepartmentMatrixToExcel, canExportData } from '../../src/utils/excelService';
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
  const { readabilityMode, setReadabilityMode } = usePreferences();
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
      style={{
        borderTop: '3px solid #DC2626',
        backgroundColor: '#FFFFFF',
        borderLeft: '1px solid #FECACA',
        borderRight: '1px solid #FECACA',
        borderBottom: '1px solid #FECACA',
        boxShadow: '0 12px 32px -12px rgba(220, 38, 38, 0.16)'
      }}
      className="hidden md:flex sticky top-2 z-40 mx-3 md:mx-6 my-2 rounded-[22px] backdrop-blur-2xl flex-col shrink-0 transition-all duration-400 ease-spring"
    >
      {/* ROW 1: BRAND, ORGANIZATION SELECTOR, MONTH & ENTERPRISE ACTIONS */}
      <div
        className="h-13 px-4 md:px-5 flex items-center justify-between"
      >
        {/* Left: Brand, Couture Typography & Breadcrumb Navigation */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid #FECACA'
              }}
              className="h-8 px-2 py-0.5 rounded-xl flex items-center justify-center shadow-2xs shrink-0"
            >
              <img src="/honda-logo.png" alt="Honda Logo" className="h-6 w-auto object-contain" />
            </div>
            <div className="flex items-center gap-2">
              <span style={{ color: '#0F172A' }} className="font-display text-base sm:text-lg font-extrabold tracking-tight leading-none">
                Attendance Dashboard
              </span>
            </div>
          </div>

          <div style={{ backgroundColor: '#FECACA' }} className="h-4 w-px"></div>

          {/* Active Dealership Brand Capsule */}
          <div
            style={{
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#991B1B'
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold shadow-2xs"
          >
            <i style={{ color: '#DC2626' }} className="fa-solid fa-motorcycle text-[11px]"></i>
            <span>Yash Honda</span>
          </div>

          {/* Back to Overview Button */}
          {currentSuiteView !== 'executive-muster' && (
            <button
              id="nav-btn-home"
              type="button"
              onClick={() => switchView('executive-muster')}
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid #FCA5A5',
                color: '#B91C1C'
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold hover:bg-red-50 shadow-2xs transition-all duration-300 ease-spring cursor-pointer"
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
            id="btn-header-search"
            type="button"
            onClick={() => openModal('cmdPalette')}
            style={{
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#991B1B'
            }}
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl hover:bg-red-100/70 text-xs font-semibold transition cursor-pointer"
            title="Search actions and employees (Ctrl / ⌘ + K)"
          >
            <i style={{ color: '#DC2626' }} className="fa-solid fa-magnifying-glass text-[10px]"></i>
            <kbd
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid #FECACA',
                color: '#B91C1C'
              }}
              className="px-1 py-0.2 rounded text-[8.5px] font-mono"
            >
              ⌘K
            </kbd>
          </button>

          {/* Readability / Font-Size Toggle (A, Aa, AA, AAA) */}
          <div
            style={{
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA'
            }}
            className="inline-flex items-center p-0.5 rounded-xl shadow-2xs font-sans"
            role="group"
            aria-label="Text readability scale"
            title="Adjust text size (persisted)"
          >
            {[
              { id: 'btn-scale-small', mode: 'small', label: 'A', cls: 'text-[11px] font-semibold', title: 'Small Scale (A - 14px)' },
              { id: 'btn-scale-standard', mode: 'standard', label: 'Aa', cls: 'text-xs font-semibold', title: 'Standard Scale (Aa - 16px Default)' },
              { id: 'btn-scale-comfort', mode: 'comfort', label: 'AA', cls: 'text-[13px] font-bold', title: 'Comfort Scale (AA - 17.5px)' },
              { id: 'btn-scale-large', mode: 'large', label: 'AAA', cls: 'text-sm font-extrabold', title: 'Large Scale (AAA - 19px)' }
            ].map((item) => {
              const isActive = readabilityMode === item.mode;
              return (
                <button
                  key={item.mode}
                  type="button"
                  id={item.id}
                  onClick={() => setReadabilityMode(item.mode)}
                  style={
                    isActive
                      ? { backgroundColor: '#DC2626', color: '#FFFFFF', boxShadow: '0 2px 6px rgba(220,38,38,0.28)' }
                      : { backgroundColor: 'transparent', color: '#7F1D1D' }
                  }
                  className={`h-7 px-2.5 rounded-lg ${item.cls} transition-all cursor-pointer flex items-center justify-center leading-none hover:opacity-85`}
                  title={item.title}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Staff Master & Persistent Field Overrides */}
          <button
            id="btn-staff-master"
            type="button"
            onClick={() => openModal('staffMasterModal')}
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #FECACA',
              color: '#991B1B'
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-red-50 text-xs font-bold transition cursor-pointer shadow-2xs"
            title="Manual Master Field Overrides (DOJ, Department, Designation, Location)"
          >
            <i style={{ color: '#DC2626' }} className="fa-solid fa-user-pen text-[11px]"></i>
            <span>Staff Master</span>
            {overridesCount > 0 && (
              <span
                id="badge-master-overrides-count"
                style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                className="px-1.5 py-0.2 rounded-full text-[9px] font-mono font-bold"
              >
                {overridesCount}
              </span>
            )}
          </button>

          {/* Export Report Button (Owner, Admin, Super Admin only) */}
          {canExportData(currentUser?.role) && (
            <button
              id="btn-header-export-report"
              type="button"
              onClick={() => openModal('exportReportModal')}
              title="Export Attendance Reports (Monthly & Date-Range)"
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 55%, #B91C1C 100%)',
                color: '#FFFFFF',
                boxShadow: '0 8px 18px -4px rgba(220, 38, 38, 0.4)'
              }}
              className="text-xs font-bold px-3.5 py-1.5 rounded-xl transition-all duration-300 ease-spring flex items-center gap-1.5 cursor-pointer active:scale-95 hover:opacity-95"
            >
              <i className="fa-solid fa-file-excel text-[10.5px]"></i>
              <span>Export Report</span>
            </button>
          )}
        </div>
      </div>

      {/* ROW 2: SPRING-PHYSICS PILL SWITCHERS & CONTEXT PERSONA SANDBOX RIBBON */}
      <NavigationBar />
    </header>
  );
}
