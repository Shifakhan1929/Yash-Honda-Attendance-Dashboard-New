// NavigationBar (Row 2 of Header) matching dashboard-v1.html lines 1887-1982
// Enforces Role-Based Navigation & Production Persona Security

import React from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useAuth } from '../context/AuthContext';
import { SUITE_VIEWS } from '../utils/navigationRegistry';
import PwaInstallButton from '../components/common/PwaInstallButton';
import AppRefreshButton from '../components/common/AppRefreshButton';

export default function NavigationBar() {
  const { currentSuiteView, switchView } = useOrgStore();
  const { currentUser, logout, hasRbacPermission } = useAuth();

  const rawRole = currentUser?.role || 'Employee';
  const userRole = String(rawRole).trim().toLowerCase() === 'ceo' ? 'Owner' : rawRole;
  const userName = String(currentUser?.name || '').trim() === 'Dealership CEO' ? 'Yash Honda Owner' : (currentUser?.name || 'User');
  const visibleSuiteViews = SUITE_VIEWS.filter(v => v.checkVisible({ userRole, hasRbacPermission }));

  const activePillStyle = {
    background: 'linear-gradient(135deg, #DC2626 0%, #B91C1C 100%)',
    color: '#FFFFFF',
    boxShadow: '0 4px 12px -2px rgba(220, 38, 38, 0.35)'
  };
  const inactivePillStyle = {
    backgroundColor: 'transparent',
    color: '#7F1D1D'
  };
  const pillBase = "px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all duration-200 flex items-center gap-1.5 cursor-pointer hover:bg-red-50";

  return (
    <div
      id="header-nav-row"
      style={{ backgroundColor: '#FFFFFF' }}
      className="px-4 md:px-5 pb-2.5 pt-1 flex items-center justify-between rounded-b-[22px] flex-wrap gap-y-2"
    >
      {/* Left: Spring-Physics Suite View Pills (Role Gated from Shared Navigation Registry) */}
      <nav
        id="header-suite-tabs"
        style={{
          backgroundColor: '#FFFFFF',
          border: '1px solid #FECACA'
        }}
        className="flex items-center gap-1 p-1 rounded-2xl shadow-2xs"
      >
        {visibleSuiteViews.map(view => {
          const isActive = currentSuiteView === view.id;
          const btnId =
            view.id === 'executive-muster' ? 'nav-tab-exec' :
            view.id === 'ceo-bento' ? 'nav-tab-ceo' :
            view.id === 'muster-matrix' ? 'nav-tab-matrix' :
            view.id === 'punches' ? 'nav-tab-punches' :
            view.id === 'admin-panel' ? 'nav-tab-admin' : `nav-tab-${view.id}`;
          return (
            <button
              key={view.id}
              id={btnId}
              type="button"
              onClick={() => switchView(view.id)}
              style={isActive ? activePillStyle : inactivePillStyle}
              className={pillBase}
              title={view.title}
            >
              <i
                style={{ color: isActive ? '#FFFFFF' : '#DC2626' }}
                className={`${view.icon} text-[11px]`}
              ></i>
              <span>{view.navLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Right: Secondary Context & Persona Sandbox Ribbon */}
      <div className="flex items-center gap-2.5 text-[11px]">
        <AppRefreshButton variant="desktop-header" />
        <PwaInstallButton variant="header" />
        {/* Active Role & User Pill */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #FECACA'
          }}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl font-mono text-[10px] shadow-2xs"
        >
          <span style={{ backgroundColor: '#DC2626' }} className="w-1.5 h-1.5 rounded-full"></span>
          <span style={{ color: '#991B1B' }} className="font-bold uppercase">{userRole}</span>
          <span style={{ color: '#64748B' }} className="font-sans truncate max-w-[100px] hidden sm:inline">
            &bull; {userName}
          </span>
        </div>

        {/* Visible Sign Out Button */}
        <button
          id="btn-nav-logout"
          type="button"
          onClick={logout}
          style={{
            backgroundColor: '#FFFFFF',
            color: '#DC2626',
            border: '1.5px solid #FCA5A5'
          }}
          className="px-3 py-1 rounded-xl hover:bg-red-50 text-xs font-bold transition-all duration-200 flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95"
          title="Sign out of current account"
        >
          <i className="fa-solid fa-arrow-right-from-bracket text-[11px]"></i>
          <span>Logout</span>
        </button>
      </div>
    </div>
  );
}
