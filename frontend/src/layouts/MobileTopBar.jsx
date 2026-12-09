// Mobile sticky top action bar & collapsible navigation drawer

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useOrgStore } from '../context/OrgStoreContext';
import { useAuth } from '../context/AuthContext';
import { useModal } from '../context/ModalContext';
import { usePreferences } from '../context/PreferencesContext';
import MonthPickerPopover from '../components/common/MonthPickerPopover';
import PwaInstallButton from '../components/common/PwaInstallButton';
import AppRefreshButton from '../components/common/AppRefreshButton';

export default function MobileTopBar() {
  const { currentSuiteView, switchView } = useOrgStore();
  const { currentUser, logout, hasRbacPermission } = useAuth();
  const { openModal } = useModal();
  const { readabilityMode, setReadabilityMode } = usePreferences();

  const [drawerOpen, setDrawerOpen] = useState(false);

  const brandTitle = 'Yash Honda';
  const rawRole = currentUser?.role || 'Employee';
  const userRole = String(rawRole).trim().toLowerCase() === 'ceo' ? 'Owner' : rawRole;
  const userName = String(currentUser?.name || '').trim() === 'Dealership CEO' ? 'Yash Honda Owner' : (currentUser?.name || 'User');
  const normalizedRole = String(userRole).toUpperCase();
  const canSeePunches = ['ADMIN', 'OWNER', 'CEO', 'HR', 'MANAGER', 'AUDITOR', 'SUPER_ADMIN'].includes(normalizedRole)
    || Boolean(hasRbacPermission && hasRbacPermission(userRole, 'masterBiometric'));
  const canSeeSetup = ['ADMIN', 'OWNER', 'CEO', 'HR', 'SUPER_ADMIN'].includes(normalizedRole);
  const canAddEmployee = ['ADMIN', 'OWNER', 'CEO', 'HR', 'SUPER_ADMIN'].includes(normalizedRole);

  const viewSubtitle = currentSuiteView === 'admin-panel'
    ? 'Enterprise Setup'
    : currentSuiteView === 'punches'
      ? 'Punches & Scan History'
      : currentSuiteView === 'employee-portal'
        ? 'My Employee Self-Service'
        : currentSuiteView === 'muster-matrix'
          ? 'Muster Matrix'
          : currentSuiteView === 'ceo-bento'
            ? 'Owner Executive View'
            : 'Day-wise Attendance';

  const handleNavigate = (viewId) => {
    switchView(viewId);
    setDrawerOpen(false);
  };

  return (
    <>
      <div
        id="mobile-global-view-bar"
        style={{
          borderTop: '3px solid #DC2626',
          backgroundColor: '#FFFFFF',
          borderBottom: '1px solid #FECACA'
        }}
        className="sticky top-0 z-[100] flex flex-col gap-2 md:hidden w-full px-2.5 py-2 backdrop-blur-xl shadow-sm transition-all duration-300"
      >
        {/* Row 1: Brand + Month Picker + Drawer Menu Toggle */}
        <div className="flex items-center justify-between gap-2 w-full min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div
              style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
              className="h-7 px-1.5 py-0.5 rounded-lg flex items-center justify-center shadow-2xs shrink-0"
            >
              <img src="/honda-logo.png" alt="Honda Logo" className="h-5 w-auto object-contain" />
            </div>
            <div className="min-w-0">
              <div style={{ color: '#0F172A' }} className="font-extrabold text-xs leading-tight truncate" id="mobile-bar-brand-title">
                {brandTitle}
              </div>
              <div
                id="mobile-bar-subtitle"
                style={{ color: '#DC2626' }}
                className="text-[9.5px] font-bold uppercase tracking-wider truncate"
              >
                {viewSubtitle}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <MonthPickerPopover compact={true} />
            <AppRefreshButton variant="mobile-bar" />
            <button
              id="mobile-nav-drawer-toggle"
              type="button"
              onClick={() => setDrawerOpen((prev) => !prev)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              style={{
                backgroundColor: drawerOpen ? '#DC2626' : '#FEF2F2',
                color: drawerOpen ? '#FFFFFF' : '#B91C1C',
                border: '1px solid #FECACA'
              }}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-base font-bold transition cursor-pointer active:scale-95 shrink-0"
            >
              <i className={`fa-solid ${drawerOpen ? 'fa-xmark' : 'fa-bars'}`}></i>
            </button>
          </div>
        </div>

        {/* Row 2: Full-Width Segmented Primary View Tabs (Zero Horizontal Overflow) */}
        <div
          style={{
            backgroundColor: '#FEF2F2',
            border: '1px solid #FECACA',
            gridTemplateColumns: `repeat(${3 + (canSeePunches ? 1 : 0) + (canSeeSetup ? 1 : 0)}, minmax(0, 1fr))`
          }}
          className="grid gap-1 p-0.5 rounded-xl shadow-2xs w-full"
        >
          <button
            id="mview-btn-ceo"
            type="button"
            onClick={() => handleNavigate('ceo-bento')}
            style={
              currentSuiteView === 'ceo-bento'
                ? { backgroundColor: '#DC2626', color: '#FFFFFF' }
                : { backgroundColor: 'transparent', color: '#7F1D1D' }
            }
            className="min-h-[44px] py-1.5 px-1 rounded-lg text-[10px] sm:text-xs leading-tight font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer active:scale-95 truncate"
            title="Open Owner View"
          >
            <i className="fa-solid fa-crown text-xs shrink-0"></i>
            <span className="truncate sm:hidden">Owner</span>
            <span className="truncate hidden sm:inline">Owner View</span>
          </button>

          <button
            id="mview-btn-matrix"
            type="button"
            onClick={() => handleNavigate('muster-matrix')}
            style={
              currentSuiteView === 'muster-matrix'
                ? { backgroundColor: '#DC2626', color: '#FFFFFF' }
                : { backgroundColor: 'transparent', color: '#7F1D1D' }
            }
            className="min-h-[44px] py-1.5 px-1 rounded-lg text-[10px] sm:text-xs leading-tight font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer active:scale-95 truncate"
          >
            <i className="fa-solid fa-table-list text-xs shrink-0"></i>
            <span className="truncate">Muster</span>
          </button>

          <button
            id="mview-btn-summary"
            type="button"
            onClick={() => handleNavigate('executive-muster')}
            style={
              currentSuiteView === 'executive-muster'
                ? { backgroundColor: '#DC2626', color: '#FFFFFF' }
                : { backgroundColor: 'transparent', color: '#7F1D1D' }
            }
            className="min-h-[44px] py-1.5 px-1 rounded-lg text-[10px] sm:text-xs leading-tight font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer active:scale-95 truncate"
          >
            <i className="fa-solid fa-calendar-day text-xs shrink-0"></i>
            <span className="truncate">Day wise</span>
          </button>

          {canSeePunches && (
            <button
              id="mview-btn-punches"
              type="button"
              onClick={() => handleNavigate('punches')}
              style={
                currentSuiteView === 'punches'
                  ? { backgroundColor: '#DC2626', color: '#FFFFFF' }
                  : { backgroundColor: 'transparent', color: '#7F1D1D' }
              }
              className="min-h-[44px] py-1.5 px-1 rounded-lg text-[10px] sm:text-xs leading-tight font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer active:scale-95 truncate"
              title="Open Punches"
            >
              <i className="fa-solid fa-fingerprint text-xs shrink-0"></i>
              <span className="truncate">Punches</span>
            </button>
          )}

          {canSeeSetup && (
            <button
              id="mview-btn-setup"
              type="button"
              onClick={() => handleNavigate('admin-panel')}
              style={
                currentSuiteView === 'admin-panel'
                  ? { backgroundColor: '#DC2626', color: '#FFFFFF' }
                  : { backgroundColor: 'transparent', color: '#7F1D1D' }
              }
              className="min-h-[44px] py-1.5 px-1 rounded-lg text-[10px] sm:text-xs leading-tight font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer active:scale-95 truncate"
              title="Open Setup & Admin"
            >
              <i className="fa-solid fa-sliders text-xs shrink-0"></i>
              <span className="truncate">Setup</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Mobile Navigation Drawer (portaled to body so it always opens over the full screen on mobile) */}
      {drawerOpen && typeof document !== 'undefined' && createPortal(
        <div
          id="mobile-nav-drawer-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9000,
            backdropFilter: 'blur(4px)',
            WebkitBackdropFilter: 'blur(4px)'
          }}
          className="fixed inset-0 md:hidden bg-slate-950/45 flex justify-end"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            id="mobile-nav-drawer"
            style={{ width: '82vw', maxWidth: '300px', height: '100%' }}
            onClick={(e) => e.stopPropagation()}
            className="h-full bg-white dark:bg-slate-900 border-l border-red-200 dark:border-white/10 shadow-2xl flex flex-col justify-between p-4 overflow-y-auto"
          >
            <div className="space-y-4">
              {/* Drawer Header & User Identity */}
              <div className="flex items-center justify-between pb-3 border-b border-red-100 dark:border-white/10">
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-900 dark:text-white truncate">
                    {userName}
                  </div>
                  <div className="inline-flex items-center gap-1.5 mt-1 px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-[10px] font-bold text-red-700 uppercase">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-600"></span>
                    <span>{userRole}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 flex items-center justify-center text-base cursor-pointer active:scale-95"
                  aria-label="Close navigation menu"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              {/* Quick Views */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 px-1">
                  Dashboards
                </div>
                {[
                  { id: 'ceo-bento', label: 'Owner View', icon: 'fa-crown' },
                  { id: 'muster-matrix', label: 'Muster Matrix', icon: 'fa-table-cells' },
                  { id: 'executive-muster', label: 'Executive Summary', icon: 'fa-chart-pie' },
                  ...(canSeePunches ? [{ id: 'punches', label: 'Punches', icon: 'fa-fingerprint' }] : []),
                  ...(canSeeSetup ? [{ id: 'admin-panel', label: 'Enterprise Setup', icon: 'fa-sliders' }] : [])
                ].map((item) => {
                  const active = currentSuiteView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      style={
                        active
                          ? { backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                          : { backgroundColor: '#F8FAFC', color: '#1E293B', border: '1px solid #E2E8F0' }
                      }
                      className="w-full min-h-[44px] px-3.5 py-3 rounded-xl text-xs font-bold flex items-center gap-3 transition cursor-pointer shadow-2xs active:scale-95"
                    >
                      <i className={`fa-solid ${item.icon} w-5 text-center text-sm`}></i>
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Quick Actions */}
              <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-white/10">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 px-1">
                  Quick Actions
                </div>
                {canAddEmployee && (
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      openModal('addEmployee');
                    }}
                    style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                    className="w-full px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-user-plus w-4 text-center"></i>
                    <span>Add Employee</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    openModal('cmdPalette');
                  }}
                  style={{ backgroundColor: '#F8FAFC', color: '#1E293B', border: '1px solid #E2E8F0' }}
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 cursor-pointer"
                >
                  <i className="fa-solid fa-magnifying-glass w-4 text-center"></i>
                  <span>Quick Search</span>
                </button>
                <AppRefreshButton
                  variant="mobile-drawer"
                  onAfterRefresh={() => setDrawerOpen(false)}
                />
                <PwaInstallButton variant="drawer" />
              </div>

              {/* Font Size / Readability Scale */}
              <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-white/10">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 px-1">
                  Font Size
                </div>
                <div
                  style={{ backgroundColor: '#FEF2F2', border: '1px solid #FECACA' }}
                  className="grid grid-cols-4 gap-1 p-1 rounded-xl"
                  role="group"
                  aria-label="Text readability scale"
                >
                  {[
                    { mode: 'small', label: 'A', title: 'Small (14px)' },
                    { mode: 'standard', label: 'Aa', title: 'Standard (16px)' },
                    { mode: 'comfort', label: 'AA', title: 'Comfort (17.5px)' },
                    { mode: 'large', label: 'AAA', title: 'Large (19px)' }
                  ].map((item) => {
                    const active = readabilityMode === item.mode;
                    return (
                      <button
                        key={item.mode}
                        type="button"
                        onClick={() => setReadabilityMode(item.mode)}
                        title={item.title}
                        style={
                          active
                            ? { backgroundColor: '#DC2626', color: '#FFFFFF' }
                            : { backgroundColor: 'transparent', color: '#7F1D1D' }
                        }
                        className="py-1.5 rounded-lg text-xs font-bold cursor-pointer transition active:scale-95"
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Sign Out Footer */}
            <button
              id="mview-btn-logout"
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                logout();
              }}
              style={{
                backgroundColor: '#FFFFFF',
                color: '#DC2626',
                border: '1.5px solid #FCA5A5'
              }}
              className="w-full mt-4 px-3 py-2.5 rounded-xl hover:bg-red-50 text-xs font-extrabold transition cursor-pointer active:scale-95 flex items-center justify-center gap-2 shadow-2xs"
            >
              <i className="fa-solid fa-arrow-right-from-bracket"></i>
              <span>Sign Out</span>
            </button>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
