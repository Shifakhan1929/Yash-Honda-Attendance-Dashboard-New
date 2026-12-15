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
import DualBrandLogos from '../components/common/DualBrandLogos';
import { SUITE_VIEWS } from '../utils/navigationRegistry';

export default function MobileTopBar() {
  const { currentSuiteView, switchView } = useOrgStore();
  const { currentUser, logout, hasRbacPermission } = useAuth();
  const { openModal } = useModal();
  const { readabilityMode, setReadabilityMode } = usePreferences();

  const [drawerOpen, setDrawerOpen] = useState(false);

  const brandTitle = 'Attendance Dashboard';
  const rawRole = currentUser?.role || 'Employee';
  const userRole = String(rawRole).trim().toLowerCase() === 'ceo' ? 'Owner' : rawRole;
  const userName = String(currentUser?.name || '').trim() === 'Dealership CEO' ? 'Yash Honda Owner' : (currentUser?.name || 'User');
  const normalizedRole = String(userRole).toUpperCase();
  const canAddEmployee = ['ADMIN', 'OWNER', 'CEO', 'HR', 'SUPER_ADMIN'].includes(normalizedRole);
  const visibleSuiteViews = SUITE_VIEWS.filter(v => v.checkVisible({ userRole, hasRbacPermission }));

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
        {/* Row 1: Brand Title Left + Actions & Dual Logos Right */}
        <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
          <div className="min-w-0 flex-1">
            <div style={{ color: '#0F172A' }} className="font-extrabold text-sm leading-tight truncate" id="mobile-bar-brand-title">
              {brandTitle}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!['OWNER', 'CEO', 'SUPER_ADMIN'].includes(normalizedRole) && (
              <button
                id="mobile-btn-my-attendance"
                type="button"
                onClick={() => switchView('employee-portal', 'self')}
                title="My Monthly Attendance"
                style={{
                  backgroundColor: '#FFFFFF',
                  color: '#0F172A',
                  border: '1px solid #CBD5E1'
                }}
                className="h-8 px-2 rounded-xl flex items-center gap-1 text-[10.5px] font-extrabold transition cursor-pointer active:scale-95 shrink-0"
              >
                <i className="fa-solid fa-calendar-check text-[10px] text-red-600"></i>
                <span>My Att</span>
              </button>
            )}
            <button
              id="mobile-btn-directory"
              type="button"
              onClick={() => openModal('employeeDirectoryModal')}
              title="Employee Directory"
              style={{
                backgroundColor: '#FEF2F2',
                color: '#B91C1C',
                border: '1px solid #FECACA'
              }}
              className="h-8 px-2 rounded-xl flex items-center gap-1 text-[11px] font-extrabold transition cursor-pointer active:scale-95 shrink-0"
            >
              <i className="fa-solid fa-address-book text-[11px]"></i>
              <span>Directory</span>
            </button>
            <MonthPickerPopover compact={true} />
            <AppRefreshButton variant="mobile-bar" />
            <DualBrandLogos variant="mobile" />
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
              className="w-8 h-8 rounded-xl flex items-center justify-center text-sm font-bold transition cursor-pointer active:scale-95 shrink-0"
            >
              <i className={`fa-solid ${drawerOpen ? 'fa-xmark' : 'fa-bars'}`}></i>
            </button>
          </div>
        </div>

        {/* Row 2: Full-Width Segmented Primary View Tabs (Same Order & Labels as Desktop) */}
        <div
          style={{
            backgroundColor: '#FEF2F2',
            border: '1px solid #FECACA',
            gridTemplateColumns: `repeat(${Math.max(1, visibleSuiteViews.length)}, minmax(0, 1fr))`
          }}
          className="grid gap-1 p-0.5 rounded-xl shadow-2xs w-full"
        >
          {visibleSuiteViews.map((view) => {
            const isActive = currentSuiteView === view.id;
            const btnId =
              view.id === 'executive-muster' ? 'mview-btn-summary' :
              view.id === 'ceo-bento' ? 'mview-btn-ceo' :
              view.id === 'muster-matrix' ? 'mview-btn-matrix' :
              view.id === 'punches' ? 'mview-btn-punches' :
              view.id === 'admin-panel' ? 'mview-btn-setup' : `mview-btn-${view.id}`;
            return (
              <button
                key={view.id}
                id={btnId}
                type="button"
                onClick={() => handleNavigate(view.id)}
                style={
                  isActive
                    ? { backgroundColor: '#DC2626', color: '#FFFFFF' }
                    : { backgroundColor: 'transparent', color: '#7F1D1D' }
                }
                className="min-h-[44px] py-1.5 px-1 rounded-lg text-[9.5px] sm:text-xs leading-tight font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer active:scale-95 truncate"
                title={view.title}
              >
                <i className={`${view.icon} text-xs shrink-0`}></i>
                <span className="truncate">{view.navLabel}</span>
              </button>
            );
          })}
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
                {visibleSuiteViews.map((view) => {
                  const active = currentSuiteView === view.id;
                  return (
                    <button
                      key={view.id}
                      type="button"
                      onClick={() => handleNavigate(view.id)}
                      style={
                        active
                          ? { backgroundColor: '#DC2626', color: '#FFFFFF', border: '1px solid #B91C1C' }
                          : { backgroundColor: '#F8FAFC', color: '#1E293B', border: '1px solid #E2E8F0' }
                      }
                      className="w-full min-h-[44px] px-3.5 py-3 rounded-xl text-xs font-bold flex items-center gap-3 transition cursor-pointer shadow-2xs active:scale-95"
                    >
                      <i className={`${view.icon} w-5 text-center text-sm`}></i>
                      <span>{view.navLabel}</span>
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
