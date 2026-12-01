// Sub-tab 4: Role & Access Management (RBAC & Provisioned Users Directory)
// Exact UI & interaction replication matching dashboard-v1.html verbatim
// Includes:
// - Top Stage Header with "+ Add & Provision Employee" and "Save Permissions"
// - User Group Permission Matrix with 10 sections, 37 sub-features, expand/collapse all, parent/child sync
// - Manager Location Scoping with interactive facility selection
// - Provisioned User Accounts & Password Resets directory with live search, sync status, and password reset

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { resetUserPassword } from '../../api/apiClient';

const MANAGER_SCOPES_KEY = 'yashAttSuite.managerScopes';
const RBAC_CONFIG_KEY = 'yashAttSuite.rbacConfig';

const RBAC_ROLES = [
  { key: 'Admin', icon: '👑', label: 'ADMIN', title: 'Director / Sovereign', immutable: true },
  { key: 'CEO', icon: '⭐', label: 'CEO / OWNER', title: 'Executive Approver', immutable: true },
  { key: 'HR', icon: '👥', label: 'HR', title: 'Operations & Payroll', immutable: false },
  { key: 'Finance', icon: '💰', label: 'FINANCE', title: 'Accounts & Ledgers', immutable: false },
  { key: 'Auditor', icon: '🔍', label: 'AUDITOR', title: 'Punctuality Compliance', immutable: false },
  { key: 'Manager', icon: '🏢', label: 'MANAGER', title: 'Facility Scoped', immutable: false },
  { key: 'Employee', icon: '👤', label: 'EMPLOYEE', title: 'Self-Service Staff', immutable: false }
];

export const ACCESS_RBAC_SECTIONS = [
  {
    key: 'dayWise',
    label: 'Day-wise Attendance Register',
    desc: 'Daily roll-call roster, shift punches & status exceptions',
    icon: 'fa-solid fa-calendar-day text-indigo-500',
    subsections: [
      { key: 'dayWise_master', label: 'Dealership Consolidated Register', desc: 'Aggregate roll call across all 8 dealership units' },
      { key: 'dayWise_facilities', label: 'Individual Facility Registers', desc: 'Bigwing, Phursungi, Redwing, Wadki, Saswad, Urlikanchan, BT Gowde, Sasangenagar, Hairport' },
      { key: 'dayWise_mom', label: 'Month Comparison Velocity', desc: 'MoM attendance trend cards and comparative delta metrics' },
      { key: 'dayWise_topMovers', label: 'Top Movers Leaderboard', desc: 'Top overtime workers, late arrivals & anomaly highlights' },
      { key: 'dayWise_scrubber', label: 'Biometric Scrubber & Time Details', desc: 'Precise In/Out timestamps, total duration & exception tags' }
    ]
  },
  {
    key: 'ceoView',
    label: 'CEO & Executive Cockpit',
    desc: 'Executive macro pulse, MTD summaries & anomaly alerts',
    icon: 'fa-solid fa-chart-pie text-amber-500',
    subsections: [
      { key: 'ceoView_macro', label: 'Executive Macro Bento Overview', desc: 'Top-level dealership workforce health & attendance rate' },
      { key: 'ceoView_scrubber', label: 'MTD vs Single-Day Scrubber', desc: 'Toggle between daily snapshot and month-to-date cumulative' },
      { key: 'ceoView_drilldown', label: '3-Tier Unit & Dept Drilldown', desc: 'Comparative analytics across branches and departments' },
      { key: 'ceoView_alerts', label: 'Critical Attendance Alerts', desc: 'Runaway overtime, chronic absenteeism & shift breach alerts' }
    ]
  },
  {
    key: 'muster',
    label: 'Monthly Muster Roll Grid',
    desc: '31-day attendance calendar & manual status overrides',
    icon: 'fa-solid fa-table-cells text-emerald-500',
    subsections: [
      { key: 'muster_grid', label: '31-Day Attendance Calendar Grid', desc: 'Full-month matrix with daily codes (P, A, WO, H, LT, EG)' },
      { key: 'muster_overrides', label: 'Attendance Status Overrides', desc: 'Ability to manually change codes, punch tags and statuses' },
      { key: 'muster_deptMatrix', label: 'Department Matrix Breakdown', desc: 'Department-wise summaries, present counts and shortfalls' },
      { key: 'muster_reconcile', label: 'Monthly Punch Reconciliation', desc: 'Biometric log matching and anomaly reconciliation' }
    ]
  },
  {
    key: 'setupMaster',
    label: 'Setup: Employee Master',
    desc: 'Dealership staff roster, salary bands & punch assignments',
    icon: 'fa-solid fa-users-gear text-blue-500',
    subsections: [
      { key: 'setupMaster_view', label: 'View Employee Directory', desc: 'Browse all staff across 6 dealership facilities' },
      { key: 'setupMaster_manage', label: 'Add & Deactivate Staff Profiles', desc: 'Provision new hires and offboard departed employees' },
      { key: 'setupMaster_salary', label: 'Edit Salary & Bank Credentials', desc: 'Manage base wages, overtime multipliers & account numbers' },
      { key: 'setupMaster_shifts', label: 'Assign Shifts & Biometric IDs', desc: 'Configure shift schedules and map hardware punch IDs' }
    ]
  },
  {
    key: 'setupRules',
    label: 'Setup: Attendance Rules',
    desc: 'Shift timings, grace windows, overtime & deduction policies',
    icon: 'fa-solid fa-sliders text-purple-500',
    subsections: [
      { key: 'setupRules_timings', label: 'Shift Timings & Grace Periods', desc: 'Standard 09:30-18:30 shifts, 15m/30m arrival grace windows' },
      { key: 'setupRules_thresholds', label: 'Day Status Thresholds (HD/FD)', desc: 'Minimum worked hours required for Half Day vs Full Day' },
      { key: 'setupRules_ot', label: 'Overtime (OT) Multiplier Policies', desc: '1.5x / 2.0x overtime rates & post-shift trigger limits' },
      { key: 'setupRules_latecut', label: 'Late Cut Penalty Deductions', desc: 'Automated 3-late-arrivals = 0.5-day salary deduction rules' },
      { key: 'setupRules_autowo', label: 'Auto Weekly Off & Sandbox Simulator', desc: '6-day work week policy and sandbox rule verification engine' }
    ]
  },
  {
    key: 'accessMgt',
    label: 'Setup: Access & Governance',
    desc: 'User accounts, role matrix, manager scoping & password resets',
    icon: 'fa-solid fa-shield-halved text-rose-500',
    subsections: [
      { key: 'accessMgt_view', label: 'View User Directory', desc: 'Inspect user logins, roles and phone number credentials' },
      { key: 'accessMgt_resetPass', label: 'Admin Password Reset Action', desc: 'One-click reset of employee password back to phone number' },
      { key: 'accessMgt_scopes', label: 'Manager Location Scoping', desc: 'Restrict branch managers to their specific facility location' },
      { key: 'accessMgt_editRbac', label: 'Edit RBAC Permissions Matrix', desc: 'Modify role capability boundaries and subsection toggles' }
    ]
  },
  {
    key: 'approvals',
    label: 'Attendance Approvals Workflow',
    desc: 'Missed-punch regularization, leave requests & OT approval',
    icon: 'fa-solid fa-stamp text-cyan-500',
    subsections: [
      { key: 'approvals_requests', label: 'Review Regularization Requests', desc: 'View submitted missed-punch and on-duty correction claims' },
      { key: 'approvals_actions', label: 'Approve / Reject Requests & OT', desc: 'Sign off or decline overtime hours and leave adjustments' },
      { key: 'approvals_reopen', label: 'Reopen Locked Past Periods', desc: 'Executive clearance to modify historical muster archives' }
    ]
  },
  {
    key: 'companyProfile',
    label: 'Company Profile & Dealership Units',
    desc: 'Official company details, facility locations & executive contacts',
    icon: 'fa-solid fa-building text-violet-500',
    subsections: [
      { key: 'companyProfile_facilities', label: 'Dealership Facility Addresses', desc: 'Addresses & geofence metadata for all 6 Honda facilities' },
      { key: 'companyProfile_contacts', label: 'Executive Leadership Directory', desc: 'Key leadership contact details (Director, CEO, HR Head)' }
    ]
  },
  {
    key: 'employeePortal',
    label: 'Employee Self-Service Portal',
    desc: 'Personal attendance history, previous payslips & password update',
    icon: 'fa-solid fa-user-check text-green-500',
    subsections: [
      { key: 'employeePortal_attendance', label: 'View Personal Daily Attendance', desc: 'Individual punch logs, shift timings & monthly calendar' },
      { key: 'employeePortal_payslips', label: 'Download Personal Payslips', desc: 'Access and download historical monthly salary payslips' },
      { key: 'employeePortal_password', label: 'Change Account Password', desc: 'Update personal login password (7-char alphanumeric requirement)' }
    ]
  }
];

export const ACCESS_DEFAULT_RBAC = {
  'Admin': {
    immutable: true,
    dayWise: true, dayWise_master: true, dayWise_facilities: true, dayWise_mom: true, dayWise_topMovers: true, dayWise_scrubber: true,
    ceoView: true, ceoView_macro: true, ceoView_scrubber: true, ceoView_drilldown: true, ceoView_alerts: true,
    muster: true, muster_grid: true, muster_overrides: true, muster_deptMatrix: true, muster_reconcile: true,
    setupMaster: true, setupMaster_view: true, setupMaster_manage: true, setupMaster_salary: true, setupMaster_shifts: true,
    setupRules: true, setupRules_timings: true, setupRules_thresholds: true, setupRules_ot: true, setupRules_latecut: true, setupRules_autowo: true,
    accessMgt: true, accessMgt_view: true, accessMgt_resetPass: true, accessMgt_scopes: true, accessMgt_editRbac: true,
    payrollExport: true, payrollExport_calc: true, payrollExport_payslips: true, payrollExport_export: true,
    approvals: true, approvals_requests: true, approvals_actions: true, approvals_reopen: true,
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: true, employeePortal_attendance: true, employeePortal_payslips: true, employeePortal_password: true
  },
  'CEO': {
    immutable: true,
    dayWise: true, dayWise_master: true, dayWise_facilities: true, dayWise_mom: true, dayWise_topMovers: true, dayWise_scrubber: true,
    ceoView: true, ceoView_macro: true, ceoView_scrubber: true, ceoView_drilldown: true, ceoView_alerts: true,
    muster: true, muster_grid: true, muster_overrides: true, muster_deptMatrix: true, muster_reconcile: true,
    setupMaster: true, setupMaster_view: true, setupMaster_manage: true, setupMaster_salary: true, setupMaster_shifts: true,
    setupRules: true, setupRules_timings: true, setupRules_thresholds: true, setupRules_ot: true, setupRules_latecut: true, setupRules_autowo: true,
    accessMgt: true, accessMgt_view: true, accessMgt_resetPass: true, accessMgt_scopes: true, accessMgt_editRbac: true,
    payrollExport: true, payrollExport_calc: true, payrollExport_payslips: true, payrollExport_export: true,
    approvals: true, approvals_requests: true, approvals_actions: true, approvals_reopen: true,
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: true, employeePortal_attendance: true, employeePortal_payslips: true, employeePortal_password: true
  },
  'HR': {
    dayWise: true, dayWise_master: true, dayWise_facilities: true, dayWise_mom: true, dayWise_topMovers: true, dayWise_scrubber: true,
    ceoView: false, ceoView_macro: false, ceoView_scrubber: false, ceoView_drilldown: false, ceoView_alerts: false,
    muster: true, muster_grid: true, muster_overrides: true, muster_deptMatrix: true, muster_reconcile: true,
    setupMaster: true, setupMaster_view: true, setupMaster_manage: true, setupMaster_salary: true, setupMaster_shifts: true,
    setupRules: true, setupRules_timings: true, setupRules_thresholds: true, setupRules_ot: true, setupRules_latecut: true, setupRules_autowo: true,
    accessMgt: false, accessMgt_view: false, accessMgt_resetPass: false, accessMgt_scopes: false, accessMgt_editRbac: false,
    payrollExport: true, payrollExport_calc: true, payrollExport_payslips: true, payrollExport_export: true,
    approvals: true, approvals_requests: true, approvals_actions: true, approvals_reopen: false,
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: true, employeePortal_attendance: true, employeePortal_payslips: true, employeePortal_password: true
  },
  'Finance': {
    dayWise: true, dayWise_master: true, dayWise_facilities: false, dayWise_mom: true, dayWise_topMovers: false, dayWise_scrubber: false,
    ceoView: false, ceoView_macro: false, ceoView_scrubber: false, ceoView_drilldown: false, ceoView_alerts: false,
    muster: true, muster_grid: true, muster_overrides: false, muster_deptMatrix: true, muster_reconcile: false,
    setupMaster: true, setupMaster_view: true, setupMaster_manage: false, setupMaster_salary: false, setupMaster_shifts: false,
    setupRules: false, setupRules_timings: false, setupRules_thresholds: false, setupRules_ot: false, setupRules_latecut: false, setupRules_autowo: false,
    accessMgt: false, accessMgt_view: false, accessMgt_resetPass: false, accessMgt_scopes: false, accessMgt_editRbac: false,
    payrollExport: true, payrollExport_calc: true, payrollExport_payslips: true, payrollExport_export: true,
    approvals: false, approvals_requests: false, approvals_actions: false, approvals_reopen: false,
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: true, employeePortal_attendance: true, employeePortal_payslips: true, employeePortal_password: true
  },
  'Auditor': {
    dayWise: true, dayWise_master: true, dayWise_facilities: true, dayWise_mom: true, dayWise_topMovers: true, dayWise_scrubber: true,
    ceoView: false, ceoView_macro: false, ceoView_scrubber: false, ceoView_drilldown: false, ceoView_alerts: false,
    muster: true, muster_grid: true, muster_overrides: false, muster_deptMatrix: true, muster_reconcile: false,
    setupMaster: true, setupMaster_view: true, setupMaster_manage: false, setupMaster_salary: false, setupMaster_shifts: false,
    setupRules: true, setupRules_timings: true, setupRules_thresholds: true, setupRules_ot: true, setupRules_latecut: true, setupRules_autowo: true,
    accessMgt: false, accessMgt_view: false, accessMgt_resetPass: false, accessMgt_scopes: false, accessMgt_editRbac: false,
    payrollExport: true, payrollExport_calc: true, payrollExport_payslips: true, payrollExport_export: true,
    approvals: false, approvals_requests: false, approvals_actions: false, approvals_reopen: false,
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: false, employeePortal_attendance: false, employeePortal_payslips: false, employeePortal_password: false
  },
  'Manager': {
    dayWise: true, dayWise_master: false, dayWise_facilities: true, dayWise_mom: false, dayWise_topMovers: false, dayWise_scrubber: true,
    ceoView: false, ceoView_macro: false, ceoView_scrubber: false, ceoView_drilldown: false, ceoView_alerts: false,
    muster: true, muster_grid: true, muster_overrides: false, muster_deptMatrix: false, muster_reconcile: false,
    setupMaster: true, setupMaster_view: true, setupMaster_manage: false, setupMaster_salary: false, setupMaster_shifts: false,
    setupRules: false, setupRules_timings: false, setupRules_thresholds: false, setupRules_ot: false, setupRules_latecut: false, setupRules_autowo: false,
    accessMgt: false, accessMgt_view: false, accessMgt_resetPass: false, accessMgt_scopes: false, accessMgt_editRbac: false,
    payrollExport: false, payrollExport_calc: false, payrollExport_payslips: false, payrollExport_export: false,
    approvals: true, approvals_requests: true, approvals_actions: true, approvals_reopen: false,
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: true, employeePortal_attendance: true, employeePortal_payslips: true, employeePortal_password: true
  },
  'Employee': {
    dayWise: false, dayWise_master: false, dayWise_facilities: false, dayWise_mom: false, dayWise_topMovers: false, dayWise_scrubber: false,
    ceoView: false, ceoView_macro: false, ceoView_scrubber: false, ceoView_drilldown: false, ceoView_alerts: false,
    muster: false, muster_grid: false, muster_overrides: false, muster_deptMatrix: false, muster_reconcile: false,
    setupMaster: false, setupMaster_view: false, setupMaster_manage: false, setupMaster_salary: false, setupMaster_shifts: false,
    setupRules: false, setupRules_timings: false, setupRules_thresholds: false, setupRules_ot: false, setupRules_latecut: false, setupRules_autowo: false,
    accessMgt: false, accessMgt_view: false, accessMgt_resetPass: false, accessMgt_scopes: false, accessMgt_editRbac: false,
    payrollExport: false, payrollExport_calc: false, payrollExport_payslips: false, payrollExport_export: false,
    approvals: false, approvals_requests: false, approvals_actions: false, approvals_reopen: false,
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: true, employeePortal_attendance: true, employeePortal_payslips: true, employeePortal_password: true
  }
};

export default function AccessTab() {
  const { currentUser, rbacConfig, setRbacConfig, saveRbacConfig, managerScopes: cloudManagerScopes, provisionedUsers, setProvisionedUsers } = useAuth();
  const [savingRbac, setSavingRbac] = useState(false);
  const { openModal, toast } = useModal();
  const { allRosterEmployees, currentOrgKey, cloudSyncState, updateEmployeeMaster } = useOrgStore();

  const userRole = currentUser?.role || 'Admin';
  const isSovereign = ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO'].includes(userRole);
  const canEditRbac = isSovereign || userRole === 'HR';

  // -------------------------------------------------------------
  // RBAC PERMISSIONS MATRIX STATE
  // -------------------------------------------------------------
  const [localMatrix, setLocalMatrix] = useState(() => {
    try {
      const stored = localStorage.getItem(RBAC_CONFIG_KEY);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (e) {
      console.warn('Failed to parse stored RBAC config', e);
    }
    return rbacConfig || ACCESS_DEFAULT_RBAC;
  });

  // Keep in sync if external rbacConfig changes (Employee column always locked to defaults)
  useEffect(() => {
    if (rbacConfig) {
      setLocalMatrix(prev => ({
        ...ACCESS_DEFAULT_RBAC,
        ...prev,
        ...rbacConfig,
        Employee: { ...(ACCESS_DEFAULT_RBAC.Employee || {}) }
      }));
    }
  }, [rbacConfig]);

  // Expanded sections state (default dayWise, setupRules, accessMgt open)
  const [expandedSections, setExpandedSections] = useState({
    dayWise: true,
    ceoView: false,
    muster: false,
    setupMaster: false,
    setupRules: true,
    accessMgt: true,
    payrollExport: false,
    approvals: false,
    companyProfile: false,
    employeePortal: false
  });

  const allSectionsExpanded = useMemo(() => {
    return ACCESS_RBAC_SECTIONS.every(s => Boolean(expandedSections[s.key]));
  }, [expandedSections]);

  const toggleSection = (secKey) => {
    setExpandedSections(prev => ({ ...prev, [secKey]: !prev[secKey] }));
  };

  const toggleAllSections = () => {
    const nextVal = !allSectionsExpanded;
    const nextMap = {};
    ACCESS_RBAC_SECTIONS.forEach(s => {
      nextMap[s.key] = nextVal;
    });
    setExpandedSections(nextMap);
  };

  const handleParentToggle = (roleKey, secKey, isChecked) => {
    if (roleKey === 'Employee') return;
    if (!canEditRbac) {
      toast('Insufficient permissions to modify RBAC matrix.', 'error');
      return;
    }
    const sec = ACCESS_RBAC_SECTIONS.find(s => s.key === secKey);
    if (!sec) return;

    setLocalMatrix(prev => {
      const currentRoleObj = { ...(prev[roleKey] || {}) };
      currentRoleObj[secKey] = isChecked;
      sec.subsections.forEach(sub => {
        currentRoleObj[sub.key] = isChecked;
      });
      return { ...prev, [roleKey]: currentRoleObj };
    });
  };

  const handleSubToggle = (roleKey, secKey, subKey, isChecked) => {
    if (roleKey === 'Employee') return;
    if (!canEditRbac) {
      toast('Insufficient permissions to modify RBAC matrix.', 'error');
      return;
    }
    const sec = ACCESS_RBAC_SECTIONS.find(s => s.key === secKey);
    if (!sec) return;

    setLocalMatrix(prev => {
      const currentRoleObj = { ...(prev[roleKey] || {}) };
      currentRoleObj[subKey] = isChecked;
      // If at least one sub-feature is checked, parent is checked
      const anySubChecked = sec.subsections.some(sub => sub.key === subKey ? isChecked : Boolean(currentRoleObj[sub.key]));
      currentRoleObj[secKey] = anySubChecked;
      return { ...prev, [roleKey]: currentRoleObj };
    });
  };

  const handleSaveRbac = async () => {
    if (!canEditRbac) {
      toast('Insufficient permissions to save RBAC matrix.', 'error');
      return;
    }
    setSavingRbac(true);
    try {
      const lockedMatrix = {
        ...localMatrix,
        Employee: { ...(ACCESS_DEFAULT_RBAC.Employee || {}) }
      };
      if (saveRbacConfig) {
        const res = await saveRbacConfig(lockedMatrix, managerScopes);
        if (res && res.ok) {
          toast(res.message || 'Role-Based Access Control matrix saved to PostgreSQL.', 'success');
          return;
        }
        toast(res?.error || 'Failed to save RBAC matrix to server.', 'error');
        return;
      }
      localStorage.setItem(RBAC_CONFIG_KEY, JSON.stringify(lockedMatrix));
      if (setRbacConfig) setRbacConfig(lockedMatrix);
      toast('Role-Based Access Control matrix saved successfully.', 'success');
    } catch (e) {
      toast(e?.message || 'Failed to save RBAC matrix.', 'error');
    } finally {
      setSavingRbac(false);
    }
  };

  const handleResetRbac = async () => {
    if (!canEditRbac) {
      toast('Insufficient permissions to reset RBAC matrix.', 'error');
      return;
    }
    if (window.confirm('Reset the entire RBAC permission matrix to factory standard defaults?')) {
      const resetMatrix = JSON.parse(JSON.stringify(ACCESS_DEFAULT_RBAC));
      setLocalMatrix(resetMatrix);
      setSavingRbac(true);
      try {
        if (saveRbacConfig) {
          await saveRbacConfig(resetMatrix, managerScopes);
        } else {
          localStorage.setItem(RBAC_CONFIG_KEY, JSON.stringify(resetMatrix));
          if (setRbacConfig) setRbacConfig(resetMatrix);
        }
        toast('RBAC matrix reset to standard defaults.', 'info');
      } catch (e) {
        toast(e?.message || 'Failed to reset RBAC matrix.', 'error');
      } finally {
        setSavingRbac(false);
      }
    }
  };

  // -------------------------------------------------------------
  // MANAGER LOCATION SCOPING STATE
  // -------------------------------------------------------------
  const [managerScopes, setManagerScopes] = useState(() => {
    try {
      const stored = localStorage.getItem(MANAGER_SCOPES_KEY);
      if (stored) return JSON.parse(stored);
    } catch (e) {
      console.warn('Failed to parse manager scopes from localStorage', e);
    }
    return {
      'EMP-003': 'Workshop',
      'mgr-sanjay-shinde': 'Workshop',
      '9822000003': 'Workshop'
    };
  });

  useEffect(() => {
    if (cloudManagerScopes && Object.keys(cloudManagerScopes).length > 0) {
      setManagerScopes(prev => ({ ...prev, ...cloudManagerScopes }));
    }
  }, [cloudManagerScopes]);

  const handleSetManagerScope = async (mgrId, locKey) => {
    const updated = { ...managerScopes, [mgrId]: locKey };
    setManagerScopes(updated);
    try {
      localStorage.setItem(MANAGER_SCOPES_KEY, JSON.stringify(updated));
      if (saveRbacConfig) {
        await saveRbacConfig(localMatrix, updated);
      }
      toast(`Manager facility scope updated to: ${locKey}`, 'success');
    } catch (e) {
      console.error('Failed to save manager scope', e);
      toast('Failed to sync manager scope to server.', 'error');
    }
  };

  const locationOptions = ['Bigwing', 'Phursungi', 'Redwing', 'Wadki', 'Saswad', 'Urlikanchan', 'BT Gowde', 'Sasangenagar', 'Hairport', 'All Locations'];

  // -------------------------------------------------------------
  // PROVISIONED USERS & ROSTER DIRECTORY STATE
  // -------------------------------------------------------------
  const [searchQuery, setSearchQuery] = useState('');
  const [resettingUserPhone, setResettingUserPhone] = useState(null);

  // Synchronize provisioned users with allRosterEmployees
  const mergedUsers = useMemo(() => {
    const map = new Map();

    // 1. Base provisioned users from context
    (provisionedUsers || []).forEach(u => {
      const key = String(u.phone || u.id || u.empKey);
      map.set(key, { ...u });
    });

    // 2. Roster employees from active org store
    (allRosterEmployees || []).forEach(emp => {
      const empId = String(emp.id || emp.empKey || emp.sl);
      const phone = emp.phone ? String(emp.phone).trim() : '';
      const existing = phone ? map.get(phone) : map.get(empId);

      if (existing) {
        // Merge details
        map.set(phone || empId, {
          ...existing,
          name: emp.name || existing.name,
          punch: emp.punc || emp.sl || existing.punch,
          dept: emp._deptName || emp.dept || existing.dept,
          desig: emp.desig || existing.desig,
          location: emp.loc || existing.location
        });
      } else {
        // Add roster employee as provisioned user entry
        const entryKey = phone || empId;
        map.set(entryKey, {
          id: empId,
          empKey: empId,
          name: emp.name,
          phone: phone || '',
          punch: emp.punc || emp.sl || '—',
          role: emp.role || 'Employee',
          location: emp.loc || 'HQ',
          dept: emp._deptName || emp.dept || 'General',
          desig: emp.desig || 'Staff',
          mustChangePassword: true,
          orgKey: currentOrgKey || 'yashhonda'
        });
      }
    });

    return Array.from(map.values());
  }, [provisionedUsers, allRosterEmployees, currentOrgKey]);

  // Filtered users by search query
  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return mergedUsers;

    return mergedUsers.filter(u => {
      return (
        (u.name && u.name.toLowerCase().includes(q)) ||
        (u.phone && u.phone.toLowerCase().includes(q)) ||
        (u.punch && String(u.punch).toLowerCase().includes(q)) ||
        (u.dept && u.dept.toLowerCase().includes(q)) ||
        (u.desig && u.desig.toLowerCase().includes(q)) ||
        (u.role && u.role.toLowerCase().includes(q)) ||
        (u.location && u.location.toLowerCase().includes(q))
      );
    });
  }, [mergedUsers, searchQuery]);

  // Extract manager users for Card 2 (Manager Location Scoping)
  const managerUsers = useMemo(() => {
    const list = mergedUsers.filter(u => String(u.role).toLowerCase() === 'manager');
    const hasSanjay = list.some(u => (u.phone === '9822000003' || u.name?.toLowerCase().includes('sanjay')));
    if (!hasSanjay) {
      return [
        {
          id: 'mgr-sanjay-shinde',
          empKey: 'SYS-MGR-003',
          name: 'Sanjay Shinde',
          phone: '9822000003',
          punch: '003',
          role: 'Manager',
          location: 'Workshop',
          dept: 'Service Workshop'
        },
        ...list
      ];
    }
    return list;
  }, [mergedUsers]);

  // Admin Reset User Password
  const handleAdminResetPassword = async (user) => {
    if (!canEditRbac) {
      toast('Only Owner, Admin, CEO, or HR can reset user passwords.', 'error');
      return;
    }

    if (!user.phone) {
      toast('Please assign a mobile number before resetting password.', 'error');
      return;
    }

    if (!window.confirm(`Reset password for ${user.name} back to mobile number (${user.phone})?`)) {
      return;
    }

    setResettingUserPhone(user.phone);
    try {
      const payload = {
        targetPhone: user.phone,
        targetName: user.name,
        targetEmpKey: user.empKey || user.id,
        targetPunch: user.punch,
        targetRole: user.role,
        targetLocation: user.location,
        targetDept: user.dept,
        targetDesig: user.desig,
        orgKey: currentOrgKey || 'yashhonda',
        actor: currentUser?.name || 'Administrator'
      };

      const res = await resetUserPassword(payload);

      if (res && res.ok) {
        // Update local state
        if (setProvisionedUsers) {
          setProvisionedUsers(prev => {
            return (prev || []).map(u => {
              if (u.phone === user.phone || u.id === user.id) {
                return { ...u, mustChangePassword: true };
              }
              return u;
            });
          });
        }
        toast(`Password for ${user.name} reset to mobile number (${user.phone})! User must change password upon login.`, 'success');
      } else {
        toast(res.error || 'Failed to reset password on server.', 'error');
      }
    } catch (err) {
      console.error('Password reset error:', err);
      toast('Failed to reset user password.', 'error');
    } finally {
      setResettingUserPhone(null);
    }
  };

  // Add mobile prompt for user without phone (persisted to PostgreSQL + local state)
  const handleAddMobile = async (user) => {
    const input = window.prompt(`Enter 10-digit mobile number for ${user.name}:`, user.phone || '');
    if (!input) return;
    const clean = input.replace(/\D/g, '');
    if (clean.length < 10) {
      toast('Please enter a valid 10-digit mobile number.', 'error');
      return;
    }

    const empKey = user.empKey || (user.punch && user.punch !== '—' ? `punc_${user.punch}` : user.id);
    if (updateEmployeeMaster && empKey) {
      try {
        const res = await updateEmployeeMaster(empKey, { phone: clean, name: user.name });
        if (res && res.ok === false) {
          toast(res.error || 'Failed to save mobile number to server.', 'error');
          return;
        }
      } catch (err) {
        toast(err?.message || 'Failed to save mobile number.', 'error');
        return;
      }
    }

    if (setProvisionedUsers) {
      setProvisionedUsers(prev => {
        const existing = (prev || []).find(u => u.id === user.id || u.empKey === user.empKey);
        if (existing) {
          return prev.map(u => (u.id === user.id || u.empKey === user.empKey ? { ...u, phone: clean } : u));
        } else {
          return [...(prev || []), { ...user, phone: clean }];
        }
      });
    }
    toast(`Mobile number saved for ${user.name}.`, 'success');
  };

  return (
    <div id="admin-pane-access" className="flex-1 flex flex-col overflow-y-auto custom-scrollbar relative p-4 sm:p-6" style={{ background: '#FFFBFB' }}>
      <div className="max-w-6xl mx-auto w-full space-y-6">

        {/* ACCESS HEADER */}
        <div
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 pr-12 rounded-3xl"
          style={{
            background: '#FFFFFF',
            border: '1.5px solid #FECACA',
            borderTop: '4px solid #DC2626',
            boxShadow: '0 4px 16px rgba(220, 38, 38, 0.06)'
          }}
        >
          <div className="flex items-center gap-3.5">
            <div
              className="w-11 h-11 rounded-2xl flex items-center justify-center text-lg shrink-0"
              style={{
                background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
                color: '#FFFFFF',
                boxShadow: '0 6px 14px rgba(220, 38, 38, 0.24)'
              }}
            >
              <i className="fa-solid fa-user-shield"></i>
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
                Role &amp; Access Management
              </h2>
            </div>
          </div>
        </div>

          {/* ROLE PERMISSIONS MATRIX CARD */}
          <div
            className="rounded-3xl p-4 sm:p-5 space-y-4"
            style={{
              background: '#FFFFFF',
              border: '1.5px solid #FECACA',
              borderTop: '4px solid #DC2626',
              boxShadow: '0 4px 16px rgba(220, 38, 38, 0.05)'
            }}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3" style={{ borderBottom: '1px solid #FEE2E2' }}>
              <div className="flex items-center gap-2.5">
                <span
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-sm shrink-0"
                  style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                >
                  <i className="fa-solid fa-shield-halved"></i>
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 leading-tight">
                    User Group Permission Matrix
                  </h3>
                  <p className="text-[11px] sm:text-xs text-slate-500 font-normal mt-0.5">
                    Granular subsection access control across dealership roles. Click any row to expand sub-features.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  type="button"
                  id="btn-toggle-all-rbac"
                  onClick={toggleAllSections}
                  style={{
                    backgroundColor: '#FFF5F5',
                    color: '#B91C1C',
                    border: '1px solid #FECACA'
                  }}
                  className="px-3.5 py-1.5 rounded-xl hover:opacity-90 text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <i className={`fa-solid fa-arrows-up-down text-[10px] transition-transform ${allSectionsExpanded ? 'rotate-180' : ''}`}></i>
                  <span id="btn-toggle-all-rbac-text">{allSectionsExpanded ? 'Collapse All' : 'Expand All'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetRbac}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#B91C1C',
                    border: '1px solid #FECACA'
                  }}
                  className="px-3.5 py-1.5 rounded-xl hover:bg-red-50 text-xs transition cursor-pointer font-bold"
                >
                  Reset Defaults
                </button>
                <button
                  type="button"
                  onClick={handleSaveRbac}
                  style={{
                    background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
                    color: '#FFFFFF',
                    border: '1px solid #B91C1C'
                  }}
                  className="px-4 py-1.5 rounded-xl font-bold text-xs hover:opacity-95 transition inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-floppy-disk text-[11px]"></i>
                  <span>Save Matrix</span>
                </button>
              </div>
            </div>

            {/* Matrix Table */}
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr style={{ backgroundColor: '#FEF2F2', borderBottom: '1px solid #FECACA' }}>
                    <th className="py-3 px-4 min-w-[280px] text-[11px] font-extrabold uppercase tracking-wider" style={{ color: '#991B1B' }}>
                      APPLICATION SECTION / SUB-FEATURE
                    </th>
                    {RBAC_ROLES.map(role => (
                      <th key={role.key} className="py-3 px-3 text-center min-w-[85px] whitespace-nowrap">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-1" style={{ color: '#991B1B' }}>
                          <span>{role.label}</span>
                          {role.key === 'Employee' && (
                            <i className="fa-solid fa-lock text-[9px] opacity-70" title="Locked to default ESS-only access"></i>
                          )}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody id="rbac-matrix-tbody" className="divide-y divide-slate-100 dark:divide-white/[0.04]">
                  {ACCESS_RBAC_SECTIONS.map(section => {
                    const isExpanded = Boolean(expandedSections[section.key]);

                    return (
                      <React.Fragment key={section.key}>
                        {/* Section Parent Row */}
                        <tr className="hover:bg-red-50/40 transition group bg-white">
                          <td className="py-3.5 px-4">
                            <div
                              onClick={() => toggleSection(section.key)}
                              className="flex items-start gap-2.5 cursor-pointer select-none"
                            >
                              <i
                                id={`rbac-chev-${section.key}`}
                                style={{ color: '#DC2626' }}
                                className={`fa-solid fa-chevron-right text-[10px] mt-1 transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''
                                  }`}
                              ></i>
                              <div
                                className="w-6 h-6 rounded-lg flex items-center justify-center text-xs shrink-0 mt-0.5"
                                style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                              >
                                <i className={section.icon}></i>
                              </div>
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-slate-900 text-xs sm:text-sm">
                                    {section.label}
                                  </span>
                                  <span
                                    className="px-2 py-0.5 rounded-md text-[10px] font-mono font-medium"
                                    style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                                  >
                                    {section.subsections.length} sub-sections
                                  </span>
                                </div>
                                <div className="text-xs text-slate-500 font-normal mt-0.5 leading-snug">
                                  {section.desc}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Parent Row Checkboxes for Each Role */}
                          {RBAC_ROLES.map(role => {
                            const roleKey = role.key;
                            const isImmutable = Boolean(role.immutable);
                            const isEmployeeLocked = roleKey === 'Employee';
                            const isLocked = isImmutable || isEmployeeLocked;
                            const roleData = isEmployeeLocked
                              ? (ACCESS_DEFAULT_RBAC.Employee || {})
                              : (localMatrix[roleKey] || {});
                            const isParentChecked = isImmutable ? true : Boolean(roleData[section.key]);

                            return (
                              <td key={roleKey} className="py-3.5 px-3 text-center align-middle">
                                <label
                                  className={`inline-flex items-center justify-center ${isLocked ? 'cursor-not-allowed opacity-65' : 'cursor-pointer'}`}
                                  title={isEmployeeLocked ? 'Employee access is locked to default ESS-only permissions' : undefined}
                                >
                                  <input
                                    type="checkbox"
                                    disabled={isLocked}
                                    checked={isParentChecked}
                                    onChange={(e) => handleParentToggle(roleKey, section.key, e.target.checked)}
                                    className="sr-only"
                                  />
                                  {isLocked ? (
                                    isParentChecked ? (
                                      <span className="w-4 h-4 rounded bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-slate-400 flex items-center justify-center text-[10px]">
                                        <i className="fa-solid fa-check"></i>
                                      </span>
                                    ) : (
                                      <span className="w-4 h-4 rounded border-2 border-slate-200 bg-slate-100 dark:bg-white/5"></span>
                                    )
                                  ) : isParentChecked ? (
                                    <span
                                      style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                                      className="w-4 h-4 rounded flex items-center justify-center text-[10px] shadow-2xs"
                                    >
                                      <i className="fa-solid fa-check"></i>
                                    </span>
                                  ) : (
                                    <span className="w-4 h-4 rounded border-2 border-red-200 bg-white hover:border-red-500 transition"></span>
                                  )}
                                </label>
                              </td>
                            );
                          })}
                        </tr>

                        {/* Sub-feature Child Rows */}
                        {isExpanded &&
                          section.subsections.map(sub => (
                            <tr
                              key={sub.key}
                              className={`rbac-child-of-${section.key} hover:bg-slate-50/50 dark:hover:bg-white/[0.015] transition border-t border-slate-100/60 dark:border-white/[0.02]`}
                            >
                              <td className="py-3 px-4 pl-10">
                                <div className="flex items-start gap-3">
                                  <i className="fa-solid fa-arrow-turn-up rotate-90 text-slate-300 dark:text-slate-600 text-xs mt-1 shrink-0"></i>
                                  <div>
                                    <div className="font-semibold text-slate-800 dark:text-slate-200 text-xs sm:text-[13px]">
                                      {sub.label}
                                    </div>
                                    <div className="text-[11px] text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                                      {sub.desc}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              {/* Child Checkboxes */}
                              {RBAC_ROLES.map(role => {
                                const roleKey = role.key;
                                const isImmutable = Boolean(role.immutable);
                                const isEmployeeLocked = roleKey === 'Employee';
                                const isLocked = isImmutable || isEmployeeLocked;
                                const roleData = isEmployeeLocked
                                  ? (ACCESS_DEFAULT_RBAC.Employee || {})
                                  : (localMatrix[roleKey] || {});
                                const isSubChecked = isImmutable ? true : Boolean(roleData[sub.key]);

                                return (
                                  <td key={roleKey} className="py-3 px-3 text-center align-middle">
                                    <label
                                      className={`inline-flex items-center justify-center ${isLocked ? 'cursor-not-allowed opacity-65' : 'cursor-pointer'}`}
                                      title={isEmployeeLocked ? 'Employee access is locked to default ESS-only permissions' : undefined}
                                    >
                                      <input
                                        type="checkbox"
                                        disabled={isLocked}
                                        checked={isSubChecked}
                                        onChange={(e) => handleSubToggle(roleKey, section.key, sub.key, e.target.checked)}
                                        className="sr-only"
                                      />
                                      {isLocked ? (
                                        isSubChecked ? (
                                          <span className="w-4 h-4 rounded bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-slate-400 flex items-center justify-center text-[10px]">
                                            <i className="fa-solid fa-check"></i>
                                          </span>
                                        ) : (
                                          <span className="w-4 h-4 rounded border-2 border-slate-200 bg-slate-100 dark:bg-white/5"></span>
                                        )
                                      ) : isSubChecked ? (
                                        <span
                                          style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                                          className="w-4 h-4 rounded flex items-center justify-center text-[10px] shadow-2xs"
                                        >
                                          <i className="fa-solid fa-check"></i>
                                        </span>
                                      ) : (
                                        <span className="w-4 h-4 rounded border-2 border-red-200 bg-white hover:border-red-500 transition"></span>
                                      )}
                                    </label>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* MANAGER LOCATION SCOPE ASSIGNMENT */}
          <div
            className="rounded-3xl p-4 sm:p-5 space-y-4"
            style={{
              background: '#FFFFFF',
              border: '1.5px solid #FECACA',
              borderTop: '4px solid #DC2626',
              boxShadow: '0 4px 16px rgba(220, 38, 38, 0.05)'
            }}
          >
            <div className="flex items-center justify-between pb-3" style={{ borderBottom: '1px solid #FEE2E2' }}>
              <div className="flex items-center gap-2.5">
                <span
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-sm shrink-0"
                  style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                >
                  <i className="fa-solid fa-location-crosshairs"></i>
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 leading-tight">
                    Manager Location Scoping
                  </h3>
                  <p className="text-[11px] sm:text-xs text-slate-500 font-normal mt-0.5">
                    Restrict branch managers to view and manage only their assigned facility's staff
                  </p>
                </div>
              </div>
              <span
                className="px-3 py-1 rounded-full text-xs font-semibold font-mono"
                style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
              >
                Location RBAC
              </span>
            </div>

            <div className="space-y-3" id="manager-scope-cards">
              {managerUsers.length === 0 ? (
                <div className="text-xs text-slate-400 py-3 italic">
                  No branch managers provisioned. You can assign the Manager role in Employee Master or Add &amp; Provision Employee.
                </div>
              ) : (
                managerUsers.map(mgr => {
                  const mgrId = mgr.id || mgr.empKey || mgr.phone;
                  const curLoc = managerScopes[mgrId] || mgr.location || 'Workshop';

                  return (
                    <div
                      key={mgrId}
                      className="p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA' }}
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold text-xs sm:text-sm text-slate-900 flex items-center gap-2">
                          <i className="fa-solid fa-user-tie text-xs" style={{ color: '#DC2626' }}></i>
                          <span>{mgr.name}</span>
                        </div>
                        <div className="text-xs text-slate-500 font-mono">
                          Mobile: {mgr.phone || '—'} • Punch #{mgr.punch || '—'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <label className="text-xs font-bold text-slate-700 whitespace-nowrap">
                          Allowed Facility:
                        </label>
                        <select
                          value={curLoc}
                          onChange={(e) => handleSetManagerScope(mgrId, e.target.value)}
                          className="rounded-xl px-3.5 py-1.5 text-xs font-bold text-slate-800 focus:outline-none transition cursor-pointer min-w-[140px]"
                          style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }}
                        >
                          {locationOptions.map(l => (
                            <option key={l} value={l}>{l}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* PROVISIONED USERS & PASSWORD RESET DIRECTORY */}
          <div
            className="rounded-3xl p-4 sm:p-5 space-y-4"
            style={{
              background: '#FFFFFF',
              border: '1.5px solid #FECACA',
              borderTop: '4px solid #DC2626',
              boxShadow: '0 4px 16px rgba(220, 38, 38, 0.05)'
            }}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3" style={{ borderBottom: '1px solid #FEE2E2' }}>
              <div className="flex items-center gap-2.5">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                >
                  <i className="fa-solid fa-users-gear text-sm"></i>
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                      Provisioned User Accounts &amp; Password Resets
                    </h3>
                    <span
                      id="access-user-count-badge"
                      className="px-2.5 py-0.5 rounded-full text-[10px] font-bold"
                      style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                    >
                      {filteredUsers.length} of {mergedUsers.length} Employees
                    </span>
                  </div>
                </div>
              </div>

                {/* Search Input & Add Button */}
                <div className="flex items-center gap-2.5 w-full sm:w-auto">
                  <div className="relative w-full sm:w-64">
                    <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
                    <input
                      type="text"
                      id="access-user-search-input"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search name, mobile, punch #..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs text-slate-900 focus:outline-none"
                      style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA' }}
                    />
                  </div>
                  <button
                    type="button"
                    id="btn-add-provision-employee-table"
                    onClick={() => openModal && openModal('addEmployeeModal')}
                    style={{
                      background: 'linear-gradient(135deg, #DC2626, #B91C1C)',
                      color: '#FFFFFF',
                      border: '1px solid #B91C1C'
                    }}
                    className="px-3.5 py-1.5 rounded-xl hover:opacity-95 text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <i className="fa-solid fa-user-plus text-[11px]"></i>
                    <span>+ Add &amp; Provision</span>
                  </button>
                </div>
              </div>

              {/* Provisioned Users Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="text-[10px] uppercase font-bold" style={{ backgroundColor: '#FEF2F2', color: '#991B1B', borderBottom: '1px solid #FECACA' }}>
                      <th className="py-2.5 px-3 whitespace-nowrap">Employee Name</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Mobile (Login ID)</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Role</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Location</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Admin Actions</th>
                    </tr>
                  </thead>
                  <tbody id="provisioned-users-tbody" className="divide-y divide-slate-100 dark:divide-white/[0.04] font-mono text-[11px]">
                    {filteredUsers.length === 0 ? (
                      <tr>
                        <td colSpan="6" className="py-6 text-center text-slate-400 font-sans text-xs">
                          No users found matching query.
                        </td>
                      </tr>
                    ) : (
                      filteredUsers.map(u => {
                        const hasPhone = Boolean(u.phone && String(u.phone).trim());
                        const isDefault = !hasPhone || u.mustChangePassword;

                        return (
                          <tr key={u.id || u.empKey || u.phone} className="hover:bg-slate-50/50 dark:hover:bg-white/[0.015] transition">
                            <td className="py-2.5 px-3 font-sans">
                              <div className="font-bold text-slate-900 dark:text-white text-xs">{u.name}</div>
                              <div className="text-[10px] text-slate-400">
                                {u.dept || 'General'} • #{u.punch || '—'}
                              </div>
                            </td>

                            <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                              {hasPhone ? u.phone : <span className="text-slate-400 italic">No mobile</span>}
                            </td>

                            <td className="py-2.5 px-3 font-sans">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300">
                                {u.role || 'Employee'}
                              </span>
                            </td>

                            <td className="py-2.5 px-3 font-sans text-slate-500">
                              {u.location || 'HQ'}
                            </td>

                            <td className="py-2.5 px-3 font-sans">
                              {!hasPhone ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/10">
                                  <i className="fa-solid fa-phone-slash text-[9px]"></i> No Mobile Saved
                                </span>
                              ) : isDefault ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200">
                                  <i className="fa-solid fa-triangle-exclamation text-[9px]"></i> Default (Must Change)
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200">
                                  <i className="fa-solid fa-check text-[9px]"></i> Custom Password
                                </span>
                              )}
                            </td>

                            <td className="py-2.5 px-3 text-right font-sans">
                              {!canEditRbac ? (
                                <span className="text-[10px] text-slate-400 font-medium">View Only</span>
                              ) : hasPhone ? (
                                <button
                                  type="button"
                                  disabled={resettingUserPhone === u.phone}
                                  onClick={() => handleAdminResetPassword(u)}
                                  style={{
                                    backgroundColor: '#FEF2F2',
                                    color: '#B91C1C',
                                    border: '1px solid #FECACA'
                                  }}
                                  className="px-2.5 py-1 rounded-lg hover:opacity-90 text-[10.5px] font-bold transition inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                                  title="Reset password back to mobile number"
                                >
                                  <i className="fa-solid fa-arrow-rotate-left text-[9px]"></i>
                                  <span>{resettingUserPhone === u.phone ? 'Resetting...' : 'Reset Password'}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleAddMobile(u)}
                                  style={{
                                    backgroundColor: '#FFFFFF',
                                    color: '#DC2626',
                                    border: '1px solid #FECACA'
                                  }}
                                  className="px-2.5 py-1 rounded-lg hover:opacity-90 text-[10.5px] font-bold transition inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                                >
                                  <i className="fa-solid fa-plus text-[9px]"></i>
                                  <span>Add Mobile</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

          </div>
        </div>
        );
}
