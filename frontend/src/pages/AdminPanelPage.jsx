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
    switchAdminTab(tabId);
    setShowHub(false);
  };

  const SETUP_CATEGORIES = [
    {
      id: 'people',
      title: 'People & Organization',
      tabIds: ['master', 'departments', 'designations', 'branches', 'profile']
    },
    {
      id: 'attendance',
      title: 'Attendance, Shifts & Data',
      tabIds: ['shifts', 'holidays', 'rules', 'ingest', 'bulk-data']
    },
    {
      id: 'security',
      title: 'Access, Security & Integrations',
      tabIds: ['access', 'user-groups', 'password-manager', 'device-status', 'whatsapp', 'portal']
    }
  ];

  if (showHub) {
    const q = setupSearch.trim().toLowerCase();
    const filteredTabs = availableAdminTabs.filter(tab => {
      if (!q) return true;
      return (
        tab.label.toLowerCase().includes(q) ||
        tab.desc.toLowerCase().includes(q) ||
        (tab.keywords || []).some(k => k.toLowerCase().includes(q))
      );
    });

    const superAdminTab = filteredTabs.find(t => t.id === 'super-admin');
    const regularTabs = filteredTabs.filter(t => t.id !== 'super-admin');
    const assignedIds = new Set(SETUP_CATEGORIES.flatMap(c => c.tabIds));
    const otherTabs = regularTabs.filter(t => !assignedIds.has(t.id));

    const categorySections = [
      ...SETUP_CATEGORIES.map(cat => ({
        id: cat.id,
        title: cat.title,
        tabs: cat.tabIds
          .map(id => regularTabs.find(t => t.id === id))
          .filter(Boolean)
      })),
      ...(otherTabs.length > 0 ? [{ id: 'other', title: 'Other Settings', tabs: otherTabs }] : [])
    ].filter(sec => sec.tabs.length > 0);

    return (
      <div id="module-admin-panel" style={{ backgroundColor: '#FFFBFB' }} className="flex-1 min-h-0 flex flex-col overflow-y-auto custom-scrollbar relative z-10 w-full h-full">
        <div className="w-full max-w-6xl mx-auto px-4 md:px-6 py-5" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Setup Hub Header Card */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #FECACA',
              borderTop: '3px solid #DC2626',
              boxShadow: '0 4px 16px -6px rgba(185, 28, 28, 0.10)'
            }}
            className="rounded-2xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3">
              <div
                style={{
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                }}
                className="w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0"
              >
                <i className="fa-solid fa-sliders text-sm"></i>
              </div>
              <div>
                <h1 style={{ color: '#0F172A' }} className="text-lg sm:text-xl font-black tracking-tight">
                  Enterprise Setup
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              <div
                className="flex items-center gap-2 rounded-xl border border-red-200 bg-white focus-within:border-red-500 transition w-full sm:w-64"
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
              {canAddEmployee && (
                <button
                  type="button"
                  onClick={() => openModal('addEmployee')}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 55%, #B91C1C 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 6px 14px -4px rgba(220, 38, 38, 0.35)'
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 cursor-pointer hover:opacity-95 active:scale-95"
                >
                  <i className="fa-solid fa-user-plus text-xs"></i>
                  <span>Add Employee</span>
                </button>
              )}
            </div>
          </div>

          {/* Featured Platform Super Admin Banner Card */}
          {superAdminTab && (
            <button
              id={`admin-tab-btn-${superAdminTab.id}`}
              type="button"
              onClick={() => handleOpenSubTab(superAdminTab.id)}
              style={{
                backgroundColor: '#FFFFFF',
                border: '2px solid #991B1B',
                boxShadow: '0 6px 20px -8px rgba(153, 27, 27, 0.22)'
              }}
              className="w-full group text-left rounded-2xl px-5 py-3.5 transition-all duration-200 hover:-translate-y-0.5 cursor-pointer flex items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                  className="w-10 h-10 rounded-xl flex items-center justify-center text-base shrink-0"
                >
                  <i className={superAdminTab.icon}></i>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 style={{ color: '#0F172A' }} className="text-base font-extrabold tracking-tight">
                      {superAdminTab.label}
                    </h2>
                    {superAdminTab.badge && (
                      <span
                        style={{ backgroundColor: '#FEE2E2', color: '#991B1B', border: '1px solid #FECACA' }}
                        className="px-2 py-0.5 rounded-full text-[9px] font-mono font-bold"
                      >
                        {superAdminTab.badge}
                      </span>
                    )}
                  </div>
                  <p style={{ color: '#64748B' }} className="text-xs mt-0.5 truncate">
                    {superAdminTab.desc}
                  </p>
                </div>
              </div>
              <span
                style={{ backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C' }}
                className="w-8 h-8 rounded-xl flex items-center justify-center text-xs shrink-0 transition-transform duration-200 group-hover:translate-x-0.5"
              >
                <i className="fa-solid fa-chevron-right"></i>
              </span>
            </button>
          )}

          {/* Categorized Setup Panels */}
          {categorySections.length === 0 ? (
            <div
              className="rounded-2xl bg-white p-8 text-center text-xs font-semibold text-slate-500"
              style={{ border: '1px solid #FECACA' }}
            >
              No setup sections match "{setupSearch}".
            </div>
          ) : (
            categorySections.map(section => (
              <section
                key={section.id}
                className="bg-white rounded-2xl overflow-hidden"
                style={{ border: '1px solid #FECACA', boxShadow: '0 4px 16px -6px rgba(185, 28, 28, 0.08)' }}
              >
                <div
                  className="px-5 py-2.5 flex items-center justify-between"
                  style={{
                    background: 'linear-gradient(90deg, #FEF2F2 0%, #FFFFFF 65%)',
                    borderBottom: '1px solid #FECACA'
                  }}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: '#DC2626' }}></span>
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                      {section.title}
                    </h2>
                  </div>
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold"
                    style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}
                  >
                    {section.tabs.length}
                  </span>
                </div>

                <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {section.tabs.map(tab => (
                    <button
                      key={tab.id}
                      id={`admin-tab-btn-${tab.id}`}
                      type="button"
                      onClick={() => handleOpenSubTab(tab.id)}
                      className="group text-left rounded-xl p-3 transition-all duration-150 hover:bg-[#FFF5F5] cursor-pointer flex items-center justify-between gap-3"
                      style={{
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #F1F5F9'
                      }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          style={{
                            backgroundColor: '#FEF2F2',
                            border: '1px solid #FECACA',
                            color: '#DC2626'
                          }}
                          className="w-9 h-9 rounded-xl flex items-center justify-center text-sm shrink-0 transition-transform duration-150 group-hover:scale-105"
                        >
                          <i className={tab.icon}></i>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-bold text-slate-900 truncate">
                              {tab.label}
                            </span>
                            {tab.badge && (
                              <span
                                style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}
                                className="px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold shrink-0"
                              >
                                {tab.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 truncate mt-0.5">
                            {tab.desc}
                          </p>
                        </div>
                      </div>
                      <i className="fa-solid fa-chevron-right text-[10px] text-slate-300 group-hover:text-red-500 group-hover:translate-x-0.5 transition shrink-0"></i>
                    </button>
                  ))}
                </div>
              </section>
            ))
          )}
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
        {effectiveAdminTab === 'profile' && <ProfileTab />}

        {/* SUBTAB 6: ESS PORTAL SETTINGS */}
        {effectiveAdminTab === 'portal' && <PortalTab />}

        {/* SUBTAB 7: WHATSAPP META API AUTOMATED TRIGGERS */}
        {effectiveAdminTab === 'whatsapp' && <WhatsAppTab />}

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
