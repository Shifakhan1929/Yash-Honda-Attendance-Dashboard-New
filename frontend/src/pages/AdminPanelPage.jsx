// Setup & Admin 7-Tab Panel matching dashboard-v1.html lines 4961-7860

import React, { useState, useRef } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useRules } from '../context/RulesContext';
import { useAuth } from '../context/AuthContext';
import { useModal } from '../context/ModalContext';
import { RBAC_ROLES, RBAC_SECTIONS, DEFAULT_RBAC, MONTHS } from '../utils/constants';
import EmployeeMasterTab from '../components/admin/EmployeeMasterTab';
import IngestionTab from '../components/admin/IngestionTab';
import RulesTab from '../components/admin/RulesTab';
import AccessTab from '../components/admin/AccessTab';
import ProfileTab from '../components/admin/ProfileTab';
import PortalTab from '../components/admin/PortalTab';
import WhatsAppTab from '../components/admin/WhatsAppTab';
import DeviceStatusTab from '../components/admin/DeviceStatusTab';

export default function AdminPanelPage() {
  const {
    currentAdminTab,
    switchAdminTab,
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

  // Local state for RBAC expanded sections
  const [expandedSections, setExpandedSections] = useState({});

  const toggleSection = (key) => {
    setExpandedSections(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const handleRbacToggle = (roleKey, capabilityKey) => {
    if (!canEditRbac) {
      toast('Permission denied: Only Sovereign Admin/CEO accounts may modify RBAC permissions.', 'error');
      return;
    }
    if (roleKey === 'Admin' || roleKey === 'CEO') return; // Immutable roles
    setRbacConfig(prev => {
      const copy = { ...prev };
      if (!copy[roleKey]) copy[roleKey] = { ...(DEFAULT_RBAC[roleKey] || {}) };
      copy[roleKey] = { ...copy[roleKey], [capabilityKey]: !copy[roleKey][capabilityKey] };
      return copy;
    });
  };

  const handleResetRbac = () => {
    if (!canEditRbac) {
      toast('Permission denied: Only Sovereign Admin/CEO accounts may reset RBAC permissions.', 'error');
      return;
    }
    setRbacConfig(DEFAULT_RBAC);
    toast('RBAC Matrix restored to system defaults.', 'info');
  };

  const userRole = currentUser?.role || 'Employee';
  const isSovereign = ['Admin', 'Owner', 'CEO'].includes(userRole);

  const canEditRbac = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'accessMgt_editRbac') : false);
  const canEditStaff = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'masterBio_editStaff') : false);
  const canAddEmployee = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'masterBio_addEmployee') : false);
  const canEditRules = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'rules_edit') : false);
  const canEditProfile = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'profile_edit') : false);

  const availableAdminTabs = [
    { id: 'master', label: 'Employee Master', icon: 'fa-solid fa-users-gear', iconColor: 'text-indigo-500', perm: 'masterBiometric' },
    { id: 'ingest', label: 'Ingestion', icon: 'fa-solid fa-file-import', iconColor: 'text-emerald-500', perm: 'dataIngestion' },
    { id: 'rules', label: 'Rules', icon: 'fa-solid fa-shield-halved', iconColor: 'text-amber-500', perm: 'rulesConfig' },
    { id: 'access', label: 'Access', icon: 'fa-solid fa-user-lock', iconColor: 'text-purple-500', perm: 'accessMgt' },
    { id: 'profile', label: 'Profile', icon: 'fa-solid fa-address-card', iconColor: 'text-blue-500', perm: 'companyProfile' },
    { id: 'portal', label: 'Employee Portal', icon: 'fa-solid fa-id-badge', iconColor: 'text-rose-500', perm: 'essPortal' },
    { id: 'whatsapp', label: 'WhatsApp Triggers', icon: 'fa-brands fa-whatsapp', iconColor: 'text-emerald-500', badge: 'Live', perm: 'whatsappMeta' },
    { id: 'devices', label: 'Device Status', icon: 'fa-solid fa-server', iconColor: 'text-cyan-500', perm: 'masterBiometric' }
  ].filter(tab => isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, tab.perm) : true));

  const effectiveAdminTab = availableAdminTabs.some(t => t.id === currentAdminTab)
    ? currentAdminTab
    : (availableAdminTabs[0]?.id || 'master');

  return (
    <div id="module-admin-panel" className="flex-1 min-h-0 flex flex-col overflow-hidden relative z-10 w-full h-full bg-[#F8FAFC] dark:bg-[#07090E]">
      {/* Admin Panel Top Command Ribbon with Tabs (Matching dashboard-v1 verbatim) */}
      <div
        id="admin-panel-ribbon"
        className="px-4 md:px-6 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-white/10 shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-2xs z-20"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-rose-600 text-white flex items-center justify-center shadow-xs shrink-0">
            <i className="fa-solid fa-sliders text-xs"></i>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xs font-black text-slate-950 dark:text-white uppercase tracking-wider">Enterprise Setup</h1>
              <span className="px-1.5 py-0.2 rounded-full bg-indigo-600 text-white text-[8.5px] font-black tracking-wider">ADMIN</span>
            </div>
            <p className="text-[10px] md:text-[11px] text-slate-500 dark:text-slate-400">
              Employee Master &bull; Ingestion &bull; Rules &bull; Access &amp; RBAC &bull; Profile &bull; ESS Portal
            </p>
          </div>
        </div>

        {/* Action Button & Tabs Switcher */}
        <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
          {/* Add Employee / Provision User Button */}
          {canAddEmployee && (
            <button
              type="button"
              onClick={() => openModal('addEmployee')}
              className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
              title="Add new employee and provision login access"
            >
              <i className="fa-solid fa-user-plus text-[11px]"></i>
              <span>Add Employee</span>
            </button>
          )}

          {/* Tabs Switcher: Master Biometric, Ingestion, Rules, Access, Profile, Employee Portal, WhatsApp, Devices */}
          <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-white/10 shadow-2xs flex-wrap gap-1">
            {availableAdminTabs.map(tab => {
              const isActive = effectiveAdminTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`admin-tab-btn-${tab.id}`}
                  type="button"
                  onClick={() => switchAdminTab(tab.id)}
                  className={`px-3 md:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                    isActive
                      ? 'shadow-xs bg-white text-slate-900 dark:bg-slate-900 dark:text-white font-bold'
                      : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <i className={`${tab.icon} text-[11px] ${tab.iconColor}`}></i>
                  <span>{tab.label}</span>
                  {tab.badge && (
                    <span
                      id="wa-header-live-badge"
                      className="px-1.5 py-0.2 rounded-full text-[9px] font-mono font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300"
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Admin Tab Content Panes Container */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
        {/* SUBTAB 1: MASTER BIOMETRIC DATABASE */}
        {effectiveAdminTab === 'master' && <EmployeeMasterTab />}

        {/* SUBTAB 2: DATA INGESTION PANE */}
        {effectiveAdminTab === 'ingest' && <IngestionTab />}

        {/* SUBTAB 3: POLICY & ATTENDANCE RULES */}
        {effectiveAdminTab === 'rules' && <RulesTab />}

        {/* SUBTAB 4: GOVERNANCE & RBAC MATRIX */}
        {effectiveAdminTab === 'access' && <AccessTab />}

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
