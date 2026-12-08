// Setup & Admin 7-Tab Panel matching dashboard-v1.html lines 4961-7860

import React, { useState, useRef } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useRules } from '../context/RulesContext';
import { useAuth } from '../context/AuthContext';
import { useModal } from '../context/ModalContext';
import { RBAC_ROLES, RBAC_SECTIONS, DEFAULT_RBAC, MONTHS } from '../utils/constants';
import { ADMIN_SETUP_TABS } from '../utils/navigationRegistry';
import EmployeeMasterTab from '../components/admin/EmployeeMasterTab';
import MasterAttendanceTab from '../components/admin/MasterAttendanceTab';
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

  // Local state for RBAC expanded sections & Setup hub search
  const [expandedSections, setExpandedSections] = useState({});
  const [setupSearch, setSetupSearch] = useState('');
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
  };

  const handleOpenMyProfile = () => {
    setProfileMode('personal');
    switchAdminTab('profile');
    setShowHub(false);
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
      {/* Compact Exit Icon Button back to Setup Hub */}
      <button
        id="btn-back-to-setup-hub"
        type="button"
        onClick={() => setShowHub(true)}
        style={{
          position: 'absolute',
          top: '14px',
          right: '16px',
          zIndex: 30,
          backgroundColor: '#FFFFFF',
          border: '1.5px solid #FCA5A5',
          color: '#DC2626',
          boxShadow: '0 4px 12px -2px rgba(220, 38, 38, 0.18)'
        }}
        className="w-8 h-8 rounded-full hover:bg-red-50 transition cursor-pointer active:scale-95 flex items-center justify-center"
        title="Exit to All Setup"
        aria-label="Exit to All Setup"
      >
        <i className="fa-solid fa-xmark text-sm"></i>
      </button>

      {/* Admin Tab Content Panes Container */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
        {/* SUBTAB 1: MASTER BIOMETRIC DATABASE */}
        {effectiveAdminTab === 'master' && <EmployeeMasterTab />}

        {/* SUBTAB: MASTER ATTENDANCE (PUNCH IN / PUNCH OUT HISTORY) */}
        {effectiveAdminTab === 'master-attendance' && <MasterAttendanceTab />}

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
  );
}
