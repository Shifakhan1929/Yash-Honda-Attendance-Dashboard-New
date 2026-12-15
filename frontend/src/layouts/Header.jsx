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
import DualBrandLogos from '../components/common/DualBrandLogos';

export default function Header() {
  const {
    currentOrgKey,
    currentOrgConfig,
    switchOrg,
    selectedMonthIdx,
    switchMonth,
    switchView,
    activeDepartments
  } = useOrgStore();

  const { currentUser, canSwitchOrganization } = useAuth();
  const isOwnerOrSuper = ['OWNER', 'CEO', 'SUPER_ADMIN'].includes(String(currentUser?.role || '').trim().toUpperCase());
  const isOrgSwitchAllowed = canSwitchOrganization ? canSwitchOrganization(currentUser?.role) : true;
  const { readabilityMode, setReadabilityMode } = usePreferences();
  const { openModal, toast } = useModal();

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
        style={{ minHeight: '56px' }}
        className="py-1.5 px-4 md:px-5 flex items-center justify-between gap-3 flex-wrap"
      >
        {/* Left: Couture Typography (Logos placed on top right) */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span style={{ color: '#0F172A' }} className="font-display text-base sm:text-lg font-extrabold tracking-tight leading-none">
              Attendance Dashboard
            </span>
          </div>
        </div>

        {/* Right: Global Month Scrubber, Command Palette, Readability, Staff Master, Export & Brand Logos */}
        <div className="flex items-center gap-2 md:gap-2.5 flex-wrap justify-end ml-auto">
          {/* Global Month Scrubber Popover */}
          <MonthPickerPopover />

          {/* Readability / Font-Size Toggle (A, AA, AAA) */}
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
              { id: 'btn-scale-standard', mode: 'standard', label: 'AA', cls: 'text-xs font-bold', title: 'Standard Scale (AA - 15.5px Default)' },
              { id: 'btn-scale-comfort', mode: 'comfort', label: 'AAA', cls: 'text-[13px] font-extrabold', title: 'Large Scale (AAA - 17px)' }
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

          {/* My Attendance Button (Non-Owner / Non-SuperAdmin) */}
          {!isOwnerOrSuper && (
            <button
              id="btn-header-my-attendance"
              type="button"
              onClick={() => switchView('employee-portal', 'self')}
              title="Return to My Monthly Attendance Report"
              style={{
                backgroundColor: '#FFFFFF',
                color: '#0F172A',
                border: '1px solid #CBD5E1'
              }}
              className="text-xs font-bold px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer hover:bg-slate-50"
            >
              <i className="fa-solid fa-calendar-check text-[11px] text-red-600"></i>
              <span>My Attendance</span>
            </button>
          )}

          {/* Directory Button (Visible to all staff) */}
          <button
            id="btn-header-directory"
            type="button"
            onClick={() => openModal('employeeDirectoryModal')}
            title="Search Employee Directory (Name, Designation, Branch, Phone)"
            style={{
              backgroundColor: '#FEF2F2',
              color: '#B91C1C',
              border: '1px solid #FECACA'
            }}
            className="text-xs font-bold px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer hover:bg-red-100"
          >
            <i className="fa-solid fa-address-book text-[11px]"></i>
            <span>Directory</span>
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

          {/* Top-Right Dual Brand Emblems: Yash Honda + Hairport */}
          <DualBrandLogos variant="header" />
        </div>
      </div>

      {/* ROW 2: SPRING-PHYSICS PILL SWITCHERS & CONTEXT PERSONA SANDBOX RIBBON */}
      <NavigationBar />
    </header>
  );
}
