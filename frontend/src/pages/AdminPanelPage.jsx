// Setup & Admin 7-Tab Panel matching dashboard-v1.html lines 4961-7860

import React, { useState, useRef } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useRules } from '../context/RulesContext';
import { useAuth } from '../context/AuthContext';
import { useModal } from '../context/ModalContext';
import { RBAC_ROLES, RBAC_SECTIONS, DEFAULT_RBAC, MONTHS } from '../utils/constants';
import { ADMIN_SETUP_TABS } from '../utils/navigationRegistry';
import EmployeeMasterTab from '../components/admin/EmployeeMasterTab';
import BulkDataTab from '../components/admin/BulkDataTab';
import IngestionTab from '../components/admin/IngestionTab';
import RulesTab from '../components/admin/RulesTab';
import AccessTab from '../components/admin/AccessTab';
import UserGroupTab from '../components/admin/UserGroupTab';
import SuperAdminTab from '../components/admin/SuperAdminTab';
import ProfileTab from '../components/admin/ProfileTab';
import PortalTab from '../components/admin/PortalTab';
import WhatsAppTab from '../components/admin/WhatsAppTab';
import NotificationCentreTab from '../components/admin/NotificationCentreTab';
import DeviceStatusTab from '../components/admin/DeviceStatusTab';
import ShiftManagementTab from '../components/admin/ShiftManagementTab';
import HolidayManagementTab from '../components/admin/HolidayManagementTab';
import DeptDesignationTab from '../components/admin/DeptDesignationTab';
import BranchNameSubTab from '../components/admin/BranchNameSubTab';
import PasswordManagerTab from '../components/admin/PasswordManagerTab';
import GeofenceTab from '../components/admin/GeofenceTab';

export default function AdminPanelPage() {
  const {
    currentAdminTab,
    switchAdminTab,
    adminHubOpen,
    setAdminHubOpen,
    allRosterEmployees,
    selectedMonthIdx,
    selectedYear,
    currentOrgKey,
    reloadFromCloud,
    activeDepartments
  } = useOrgStore();

  const { rules, saveRules } = useRules();
  const { rbacConfig, setRbacConfig, provisionedUsers, currentUser, hasRbacPermission } = useAuth();
  const { openModal, toast } = useModal();

  // Local state for Setup hub search, mobile sidebar drawer & profile view mode
  const [setupSearch, setSetupSearch] = useState('');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [profileMode, setProfileMode] = useState('company');
  const showHub = adminHubOpen;
  const setShowHub = setAdminHubOpen;

  const toggleSection = (key) => {
    setExpandedSections(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const handleRbacToggle = (roleKey, capabilityKey) => {
    if (!canEditRbac) {
      toast('Permission denied: Only Owner/Admin accounts may modify RBAC permissions.', 'error');
      return;
    }
    if (roleKey === 'Admin' || roleKey === 'Owner' || roleKey === 'CEO') return; // Immutable roles
    setRbacConfig(prev => {
      const copy = { ...prev };
      if (!copy[roleKey]) copy[roleKey] = { ...(DEFAULT_RBAC[roleKey] || {}) };
      copy[roleKey] = { ...copy[roleKey], [capabilityKey]: !copy[roleKey][capabilityKey] };
      return copy;
    });
  };

  const handleResetRbac = () => {
    if (!canEditRbac) {
      toast('Permission denied: Only Owner/Admin accounts may reset RBAC permissions.', 'error');
      return;
    }
    setRbacConfig(DEFAULT_RBAC);
    toast('RBAC Matrix restored to system defaults.', 'info');
  };

  const userRole = currentUser?.role || 'Employee';
  const isSuperAdmin = userRole === 'SUPER_ADMIN';
  const isSovereign = ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO'].includes(userRole);

  const canEditRbac = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'accessMgt_editRbac') : false);
  const canEditStaff = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'masterBio_editStaff') : false);
  const canAddEmployee = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'masterBio_addEmployee') : false);
  const canEditRules = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'rules_edit') : false);
  const canEditProfile = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'profile_edit') : false);

  const availableAdminTabs = ADMIN_SETUP_TABS.filter(tab => {
    if (tab.superAdminOnly) return isSuperAdmin;
    return isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, tab.perm) : true);
  });

  const effectiveAdminTab = availableAdminTabs.some(t => t.id === currentAdminTab)
    ? currentAdminTab
    : (availableAdminTabs[0]?.id || 'master');
  const activeTabObj = availableAdminTabs.find(t => t.id === effectiveAdminTab) || availableAdminTabs[0];

  const handleOpenSubTab = (tabId) => {
    if (tabId === 'profile') setProfileMode('company');
    switchAdminTab(tabId);
    setShowHub(false);
    setMobileSidebarOpen(false);
  };

  const handleOpenMyProfile = () => {
    setProfileMode('personal');
    switchAdminTab('profile');
    setShowHub(false);
    setMobileSidebarOpen(false);
  };

  const handleBackToSetupHome = () => {
    setMobileSidebarOpen(false);
    setShowHub(true);
  };

  if (showHub) {
    return (
      <div id="module-admin-panel" style={{ backgroundColor: '#FFFBFB' }} className="flex-1 min-h-0 flex flex-col overflow-y-auto custom-scrollbar relative z-10 w-full h-full">
        <style>{`
          #module-admin-panel .setup-hub-search-wrap { width: 100%; }
          @media (min-width: 640px) {
            #module-admin-panel .setup-hub-search-wrap { width: 40% !important; }
          }
        `}</style>
        <div className="w-full max-w-7xl mx-auto px-4 md:px-6 py-4 space-y-4">
          {/* Setup Hub Action Bar */}
          <div className="flex items-center justify-between gap-2.5 flex-wrap">
            <div
              className="setup-hub-search-wrap flex items-center gap-2 rounded-xl border border-red-200 bg-white focus-within:border-red-500 transition shadow-2xs"
              style={{ padding: '0 12px' }}
            >
              <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs shrink-0" aria-hidden="true"></i>
              <input
                type="text"
                id="setup-hub-search"
                value={setupSearch}
                onChange={(e) => setSetupSearch(e.target.value)}
                placeholder="Search setup pages..."
                className="w-full bg-transparent text-xs text-slate-900 focus:outline-none"
                style={{ border: 'none', boxShadow: 'none', padding: '8px 0', outline: 'none' }}
              />
              {setupSearch && (
                <button
                  type="button"
                  onClick={() => setSetupSearch('')}
                  aria-label="Clear setup search"
                  className="text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
                >
                  <i className="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {canAddEmployee && (
                <button
                  type="button"
                  onClick={() => openModal('addEmployee')}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 55%, #B91C1C 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 8px 18px -4px rgba(220, 38, 38, 0.38)'
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 cursor-pointer hover:opacity-95 active:scale-95"
                >
                  <i className="fa-solid fa-user-plus text-xs"></i>
                  <span>Add Employee</span>
                </button>
              )}
              <button
                id="btn-setup-my-profile"
                type="button"
                onClick={handleOpenMyProfile}
                title="My Profile"
                aria-label="My Profile"
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1.5px solid #FECACA',
                  color: '#DC2626',
                  boxShadow: '0 4px 12px -4px rgba(220, 38, 38, 0.16)'
                }}
                className="w-9 h-9 rounded-xl hover:bg-red-50 transition flex items-center justify-center cursor-pointer active:scale-95 shrink-0"
              >
                <i className="fa-solid fa-user text-sm"></i>
              </button>
            </div>
          </div>

          {/* Full-Page Sub-Tabs Grid (4 cards per row on desktop) */}
          <div id="admin-setup-cards-grid" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {availableAdminTabs
              .filter(tab => {
                const q = setupSearch.trim().toLowerCase();
                if (!q) return true;
                return (
                  tab.label.toLowerCase().includes(q) ||
                  tab.desc.toLowerCase().includes(q) ||
                  (tab.keywords || []).some(k => k.toLowerCase().includes(q))
                );
              })
              .map(tab => (
                <button
                  key={tab.id}
                  id={`admin-tab-btn-${tab.id}`}
                  type="button"
                  onClick={() => handleOpenSubTab(tab.id)}
                  style={{
                    backgroundColor: '#FFFFFF',
                    border: tab.id === 'super-admin' ? '2px solid #991B1B' : '1.5px solid #FECACA',
                    boxShadow: tab.id === 'super-admin'
                      ? '0 8px 24px -10px rgba(153, 27, 27, 0.28)'
                      : '0 6px 20px -10px rgba(220, 38, 38, 0.14)'
                  }}
                  className="group text-left rounded-2xl p-3.5 transition-all duration-200 hover:-translate-y-0.5 hover:border-red-500 cursor-pointer flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2.5 w-full">
                    <div
                      style={{
                        backgroundColor: '#FEF2F2',
                        border: '1px solid #FECACA',
                        color: '#DC2626'
                      }}
                      className="w-9 h-9 rounded-xl flex items-center justify-center text-sm shrink-0 transition-transform duration-200 group-hover:scale-105"
                    >
                      <i className={tab.icon}></i>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {tab.badge && (
                        <span
                          style={{ backgroundColor: '#FEE2E2', color: '#B91C1C', border: '1px solid #FECACA' }}
                          className="px-2 py-0.5 rounded-full text-[8.5px] font-mono font-bold"
                        >
                          {tab.badge}
                        </span>
                      )}
                      <span
                        style={{
                          backgroundColor: '#FFF5F5',
                          border: '1px solid #FECACA',
                          color: '#DC2626'
                        }}
                        className="w-6 h-6 rounded-lg flex items-center justify-center text-[10px] transition-transform duration-200 group-hover:translate-x-0.5"
                      >
                        <i className="fa-solid fa-arrow-right"></i>
                      </span>
                    </div>
                  </div>

                  <div>
                    <h2 style={{ color: '#0F172A' }} className="text-base font-extrabold tracking-tight leading-snug">
                      {tab.label}
                    </h2>
                    <p style={{ color: '#64748B' }} className="text-xs mt-1 leading-snug line-clamp-2">
                      {tab.desc}
                    </p>
                  </div>
                </button>
              ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div id="module-admin-panel" style={{ backgroundColor: '#FFFBFB' }} className="flex-1 min-h-0 flex flex-col overflow-hidden relative z-10 w-full h-full">
      <style>{`
        #module-admin-panel .setup-shell {
          flex: 1 1 0%;
          min-height: 0;
          width: 100%;
          height: 100%;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          position: relative;
        }
        #module-admin-panel .setup-mobile-topbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 8px 12px;
          background-color: #FFFFFF;
          border-bottom: 1px solid #FECACA;
          flex-shrink: 0;
        }
        #module-admin-panel .setup-sidebar-backdrop {
          display: none;
        }
        #module-admin-panel .setup-sidebar {
          display: none;
          background-color: #FFFFFF;
          border-right: 1px solid #E2E8F0;
          flex-direction: column;
          overflow-y: auto;
          padding: 14px 10px 20px;
          box-sizing: border-box;
        }
        #module-admin-panel .setup-sidebar.is-mobile-open {
          display: flex;
          position: fixed;
          inset: 0 auto 0 0;
          width: 248px;
          max-width: 82vw;
          height: 100dvh;
          z-index: 120;
          box-shadow: 0 20px 44px -12px rgba(15, 23, 42, 0.28);
        }
        #module-admin-panel .setup-sidebar-backdrop.is-mobile-open {
          display: block;
          position: fixed;
          inset: 0;
          background-color: rgba(15, 23, 42, 0.36);
          backdrop-filter: blur(2px);
          z-index: 110;
        }
        #module-admin-panel .setup-sidebar-heading {
          font-size: 10.5px;
          font-weight: 700;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: #94A3B8;
          padding: 4px 12px 8px;
          user-select: none;
        }
        #module-admin-panel .setup-sidebar-list {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        #module-admin-panel .setup-sidebar-item {
          width: 100%;
          text-align: left;
          padding: 7px 12px;
          border-radius: 9px;
          font-size: 13px;
          line-height: 1.35;
          border: none;
          cursor: pointer;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          transition: background-color 140ms ease, color 140ms ease;
        }
        #module-admin-panel .setup-sidebar-item:hover:not(.is-active) {
          background-color: #FFF5F5 !important;
          color: #0F172A !important;
        }
        #module-admin-panel .setup-main {
          flex: 1 1 0%;
          min-width: 0;
          min-height: 0;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          position: relative;
        }
        @media (min-width: 768px) {
          #module-admin-panel .setup-shell {
            flex-direction: row;
          }
          #module-admin-panel .setup-mobile-topbar {
            display: none !important;
          }
          #module-admin-panel .setup-sidebar-backdrop.is-mobile-open {
            display: none !important;
          }
          #module-admin-panel .setup-sidebar {
            display: flex;
            position: static;
            width: 224px;
            flex-shrink: 0;
            height: 100%;
            box-shadow: none;
            z-index: 10;
          }
          #module-admin-panel .setup-sidebar.is-mobile-open {
            position: static;
            width: 224px;
            max-width: none;
            box-shadow: none;
            z-index: 10;
          }
          #module-admin-panel .setup-mobile-close-row {
            display: none !important;
          }
        }
      `}</style>

      <div className="setup-shell">
        {/* Compact Mobile Sub-Tab Switcher Bar (< 768px) */}
        <div className="setup-mobile-topbar">
          <button
            id="btn-mobile-setup-menu"
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            style={{
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#B91C1C'
            }}
            className="compact-chip inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer min-w-0"
          >
            <i className="fa-solid fa-bars text-xs shrink-0" aria-hidden="true"></i>
            <span className="truncate">{activeTabObj?.label || 'Setup Menu'}</span>
            <i className="fa-solid fa-chevron-down text-[10px] opacity-75 shrink-0" aria-hidden="true"></i>
          </button>

          <button
            id="btn-mobile-setup-home"
            type="button"
            onClick={handleBackToSetupHome}
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              color: '#475569'
            }}
            className="compact-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer shrink-0 hover:bg-slate-50"
          >
            <i className="fa-solid fa-grip text-[11px] text-red-600" aria-hidden="true"></i>
            <span>Setup home</span>
          </button>
        </div>

        {/* Mobile Drawer Backdrop */}
        <div
          className={`setup-sidebar-backdrop ${mobileSidebarOpen ? 'is-mobile-open' : ''}`}
          onClick={() => setMobileSidebarOpen(false)}
          aria-hidden="true"
        />

        {/* Persistent Left Setup Navigation Sidebar */}
        <aside
          aria-label="Setup navigation"
          className={`setup-sidebar custom-scrollbar ${mobileSidebarOpen ? 'is-mobile-open' : ''}`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="setup-sidebar-heading">SETUP</div>
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(false)}
              aria-label="Close setup navigation"
              className="setup-mobile-close-row compact-chip w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <i className="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
            </button>
          </div>

          <nav className="setup-sidebar-list">
            <button
              id="btn-back-to-setup-hub"
              type="button"
              onClick={handleBackToSetupHome}
              title="Back to all Setup cards"
              style={{
                backgroundColor: 'transparent',
                color: '#334155',
                fontWeight: 500
              }}
              className="setup-sidebar-item"
            >
              Setup home
            </button>

            {availableAdminTabs.map((tab) => {
              const isActive = tab.id === effectiveAdminTab;
              return (
                <button
                  key={tab.id}
                  id={`setup-sidebar-tab-${tab.id}`}
                  type="button"
                  onClick={() => handleOpenSubTab(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  title={tab.label}
                  style={
                    isActive
                      ? {
                          backgroundColor: '#FEE2E2',
                          color: '#DC2626',
                          fontWeight: 600
                        }
                      : {
                          backgroundColor: 'transparent',
                          color: '#334155',
                          fontWeight: 500
                        }
                  }
                  className={`setup-sidebar-item ${isActive ? 'is-active' : ''}`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Admin Tab Content Panes Container */}
        <div className="setup-main">
        {/* SUBTAB 1: MASTER BIOMETRIC DATABASE */}
        {effectiveAdminTab === 'master' && <EmployeeMasterTab />}

        {/* SUBTAB: BULK DATA MASTER SYNC */}
        {effectiveAdminTab === 'bulk-data' && <BulkDataTab />}

        {/* SUBTAB: DEPARTMENT */}
        {effectiveAdminTab === 'departments' && <DeptDesignationTab mode="department" />}

        {/* SUBTAB: DESIGNATION */}
        {effectiveAdminTab === 'designations' && <DeptDesignationTab mode="designation" />}

        {/* SUBTAB: LOCATION / BRANCH */}
        {effectiveAdminTab === 'branches' && (
          <div className="flex-1 overflow-y-auto custom-scrollbar p-4 md:p-6 pb-20">
            <BranchNameSubTab />
          </div>
        )}

        {/* SUBTAB: GEOFENCED LOGIN & LOGOUT */}
        {effectiveAdminTab === 'geofence' && (
          <div className="flex-1 overflow-y-auto custom-scrollbar p-4 md:p-6 pb-20">
            <GeofenceTab />
          </div>
        )}

        {/* SUBTAB: PASSWORD MANAGER */}
        {effectiveAdminTab === 'password-manager' && <PasswordManagerTab />}

        {/* SUBTAB: SHIFT MANAGEMENT & POLICIES */}
        {effectiveAdminTab === 'shifts' && <ShiftManagementTab />}

        {/* SUBTAB: HOLIDAY & EXCEPTION DAYS */}
        {effectiveAdminTab === 'holidays' && <HolidayManagementTab />}

        {/* SUBTAB 2: DATA INGESTION PANE */}
        {effectiveAdminTab === 'ingest' && <IngestionTab />}

        {/* SUBTAB 3: POLICY & ATTENDANCE RULES */}
        {effectiveAdminTab === 'rules' && <RulesTab />}

        {/* SUBTAB 4: GOVERNANCE & RBAC MATRIX */}
        {effectiveAdminTab === 'access' && <AccessTab />}

        {/* SUBTAB: USER GROUP (Admin / HR / Employee) */}
        {effectiveAdminTab === 'user-groups' && <UserGroupTab />}

        {/* DISCREET SUBTAB: PLATFORM SUPER ADMIN (SUPER_ADMIN only) */}
        {effectiveAdminTab === 'super-admin' && isSuperAdmin && <SuperAdminTab />}

        {/* SUBTAB 5: COMPANY PROFILE & FACILITIES */}
        {effectiveAdminTab === 'profile' && <ProfileTab mode={profileMode} />}

        {/* SUBTAB 6: ESS PORTAL SETTINGS */}
        {effectiveAdminTab === 'portal' && <PortalTab />}

        {/* SUBTAB 7: WHATSAPP META API AUTOMATED TRIGGERS */}
        {effectiveAdminTab === 'whatsapp' && <WhatsAppTab />}

        {/* SUBTAB: PWA NOTIFICATION CENTRE */}
        {effectiveAdminTab === 'notification-centre' && isSovereign && <NotificationCentreTab />}

        {/* SUBTAB 8: BIOMETRIC HARDWARE & DEVICE STATUS */}
        {effectiveAdminTab === 'devices' && (
          <div className="flex-1 overflow-y-auto custom-scrollbar p-4 md:p-6 pb-20">
            <DeviceStatusTab />
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
