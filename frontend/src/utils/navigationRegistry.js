// Centralized Dynamic Navigation Registry
// Single source of truth for Navbar suite tabs, Setup sub-tabs, Quick Actions, and Command Palette.

export const SUITE_VIEWS = [
  {
    id: 'executive-muster',
    navLabel: 'Day wise',
    label: 'Day wise',
    desc: 'Multi-facility daily attendance & punch tracker',
    icon: 'fa-solid fa-calendar-day',
    title: 'Day-wise Attendance & Punch Tracker',
    keywords: ['daywise', 'day wise', 'daily', 'register', 'roster', 'punch'],
    checkVisible: ({ userRole, hasRbacPermission }) =>
      (hasRbacPermission && hasRbacPermission(userRole, 'dayWise')) ||
      ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO', 'HR', 'Manager', 'Auditor'].includes(userRole)
  },
  {
    id: 'ceo-bento',
    navLabel: 'Owner View',
    label: 'Owner View',
    desc: 'Executive cockpit & multi-level drilldown',
    icon: 'fa-solid fa-crown',
    title: 'Owner Executive View (Multi-Level Drilldown)',
    keywords: ['owner', 'ceo', 'bento', 'executive', 'cockpit', 'glance'],
    checkVisible: ({ userRole, hasRbacPermission }) =>
      ['SUPER_ADMIN', 'CEO', 'Owner', 'Admin'].includes(userRole) ||
      (hasRbacPermission && hasRbacPermission(userRole, 'ceoGlance'))
  },
  {
    id: 'muster-matrix',
    navLabel: 'Muster',
    label: 'Muster Matrix',
    desc: 'Full 31-day department attendance grid',
    icon: 'fa-solid fa-table-list',
    title: 'Full Monthly Attendance Muster',
    keywords: ['muster', 'matrix', 'monthly', 'department', 'grid'],
    checkVisible: ({ userRole, hasRbacPermission }) =>
      (hasRbacPermission && hasRbacPermission(userRole, 'monthMatrix')) ||
      ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO', 'HR', 'Finance'].includes(userRole)
  },
  {
    id: 'punches',
    navLabel: 'Punches',
    label: 'Punches',
    desc: 'Complete employee punch-in & punch-out biometric history',
    icon: 'fa-solid fa-fingerprint',
    title: 'Punches (Punch IN / OUT History)',
    keywords: ['punches', 'punch', 'punch in', 'punch out', 'history', 'biometric', 'master attendance', 'logs'],
    checkVisible: ({ userRole, hasRbacPermission }) =>
      (hasRbacPermission && hasRbacPermission(userRole, 'masterBiometric')) ||
      ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO', 'HR', 'Manager', 'Auditor'].includes(userRole)
  },
  {
    id: 'admin-panel',
    navLabel: 'Setup',
    label: 'Enterprise Setup',
    desc: 'Admin configuration directory & system modules',
    icon: 'fa-solid fa-sliders',
    title: 'Enterprise Setup (Configuration Hub)',
    keywords: ['setup', 'admin', 'settings', 'configuration', 'hub'],
    checkVisible: ({ userRole, hasRbacPermission }) =>
      ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO'].includes(userRole) ||
      (hasRbacPermission && (
        hasRbacPermission(userRole, 'accessMgt') ||
        hasRbacPermission(userRole, 'rulesConfig') ||
        hasRbacPermission(userRole, 'companyProfile') ||
        hasRbacPermission(userRole, 'dataIngestion') ||
        hasRbacPermission(userRole, 'masterBiometric') ||
        hasRbacPermission(userRole, 'whatsappMeta')
      ))
  }
];

export const ADMIN_SETUP_TABS = [
  {
    id: 'super-admin',
    label: 'Platform Super Admin',
    desc: 'Platform owner governance, orgs, admins & audit logs',
    icon: 'fa-solid fa-crown',
    perm: 'superAdminOnly',
    superAdminOnly: true,
    keywords: ['super admin', 'platform', 'mfa', 'audit']
  },
  {
    id: 'master',
    label: 'Employee Master',
    desc: 'Manage staff directory, punch codes & departments',
    icon: 'fa-solid fa-users-gear',
    perm: 'masterBiometric',
    keywords: ['employee', 'master', 'roster', 'staff', 'punch']
  },
  {
    id: 'departments',
    label: 'Departments',
    desc: 'Define & manage organization departments',
    icon: 'fa-solid fa-building',
    perm: 'masterBiometric',
    keywords: ['department', 'dept', 'setup']
  },
  {
    id: 'designations',
    label: 'Designations',
    desc: 'Define & manage staff designations & roles',
    icon: 'fa-solid fa-id-badge',
    perm: 'masterBiometric',
    keywords: ['designation', 'title', 'setup']
  },
  {
    id: 'branches',
    label: 'Location / Branch',
    desc: 'Manage dealership locations & branch units',
    icon: 'fa-solid fa-location-dot',
    perm: 'companyProfile',
    keywords: ['branch', 'location', 'facility', 'unit']
  },
  {
    id: 'geofence',
    label: 'Geofenced login & logout',
    desc: 'GPS radius zones & allowed staff for remote punches',
    icon: 'fa-solid fa-location-crosshairs',
    perm: 'rulesConfig',
    keywords: ['geofence', 'geofencing', 'gps', 'remote', 'login', 'logout', 'radius', 'geo']
  },
  {
    id: 'shifts',
    label: 'Shifts & Timings',
    desc: 'Manage shift timings, grace periods & rosters',
    icon: 'fa-solid fa-business-time',
    perm: 'rulesConfig',
    keywords: ['shift', 'shift division', 'multi-shift', 'rosters', 'timing', 'schedule', 'grace']
  },
  {
    id: 'devices',
    label: 'Machine Status',
    desc: 'Monitor biometric terminals & live heartbeats',
    icon: 'fa-solid fa-server',
    perm: 'masterBiometric',
    keywords: ['machine', 'device', 'biometric', 'hardware', 'terminal', 'heartbeat']
  },
  {
    id: 'rules',
    label: 'Attendance Rules',
    desc: 'Set late marks, half-day, early-going & OT rules',
    icon: 'fa-solid fa-shield-halved',
    perm: 'rulesConfig',
    keywords: ['rules', 'policy', 'late', 'overtime', 'ot', 'half day']
  },
  {
    id: 'access',
    label: 'Access Control',
    desc: 'Control user logins, passwords & role permissions',
    icon: 'fa-solid fa-user-lock',
    perm: 'accessMgt',
    keywords: ['access', 'rbac', 'role', 'password', 'permissions', 'security']
  },
  {
    id: 'user-groups',
    label: 'User Group',
    desc: 'Organize users into Admin, HR & Employee groups',
    icon: 'fa-solid fa-users-rectangle',
    perm: 'accessMgt',
    keywords: ['user group', 'admin group', 'hr group', 'employee group', 'roles']
  },
  {
    id: 'bulk-data',
    label: 'Bulk Data',
    desc: 'Download template & bulk upload employees',
    icon: 'fa-solid fa-file-excel',
    perm: 'masterBiometric',
    keywords: ['bulk', 'excel', 'template', 'smart master', 'upload', 'employee', 'import']
  },
  {
    id: 'profile',
    label: 'Company Profile',
    desc: 'Update dealership info & login profile details',
    icon: 'fa-solid fa-address-card',
    perm: 'companyProfile',
    keywords: ['company', 'profile', 'dealership']
  },
  {
    id: 'password-manager',
    label: 'Password Manager',
    desc: 'Change your account login password',
    icon: 'fa-solid fa-key',
    perm: 'essPortal',
    keywords: ['password', 'security', 'reset', 'change password']
  },
  {
    id: 'portal',
    label: 'Employee Portal',
    desc: 'Configure ESS portal access & credentials',
    icon: 'fa-solid fa-id-badge',
    perm: 'essPortal',
    keywords: ['ess', 'portal', 'self service', 'credentials']
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp Triggers',
    desc: 'Automated daily attendance & alert messages',
    icon: 'fa-brands fa-whatsapp',
    perm: 'whatsappMeta',
    keywords: ['whatsapp', 'alerts', 'notifications', 'triggers', 'meta']
  },
  {
    id: 'notification-centre',
    label: 'Notification Centre',
    desc: 'PWA background push rules, schedule & broadcasts',
    icon: 'fa-solid fa-bell',
    adminOnly: true,
    perm: 'whatsappMeta',
    keywords: ['notification', 'pwa', 'push', 'alerts', 'broadcast', 'late', 'half day', 'quiet hours']
  },
  {
    id: 'holidays',
    label: 'Holidays',
    desc: 'Manage public holidays & special exception days',
    icon: 'fa-solid fa-calendar-days',
    perm: 'companyProfile',
    keywords: ['holiday', 'public holiday', 'exception', 'special working day', 'calendar']
  },
  {
    id: 'ingest',
    label: 'Data Ingestion',
    desc: 'Import biometric Excel & DAT attendance logs',
    icon: 'fa-solid fa-file-import',
    perm: 'dataIngestion',
    keywords: ['ingest', 'import', 'upload', 'excel', 'dat', 'biometric']
  }
];

export const MODAL_QUICK_ACTIONS = [
  {
    id: 'modal-staff-master',
    modalId: 'staffMasterModal',
    label: 'Staff Master & Field Overrides',
    desc: 'Manual DOJ, Department, Branch & Role Overrides',
    icon: 'fa-solid fa-user-pen',
    keywords: ['staff', 'override', 'edit', 'branch', 'department', 'doj'],
    checkVisible: ({ isEmployee }) => !isEmployee
  },
  {
    id: 'modal-export-report',
    modalId: 'exportReportModal',
    label: 'Export Attendance Reports',
    desc: 'Download Monthly Register or Custom Date-Range Excel',
    icon: 'fa-solid fa-file-excel',
    keywords: ['export', 'excel', 'xlsx', 'download', 'report'],
    checkVisible: ({ userRole }) => ['owner', 'admin', 'super_admin'].includes(String(userRole || '').trim().toLowerCase())
  },
  {
    id: 'modal-approval-queue',
    modalId: 'approvalModal',
    label: 'Regularization Approval Queue',
    desc: 'Review pending punch regularization requests',
    icon: 'fa-solid fa-clipboard-check',
    keywords: ['approval', 'regularization', 'queue', 'pending', 'punch'],
    checkVisible: ({ isEmployee }) => !isEmployee
  },
  {
    id: 'modal-add-employee',
    modalId: 'addEmployee',
    label: 'Add New Employee',
    desc: 'Create employee record & provision portal login',
    icon: 'fa-solid fa-user-plus',
    keywords: ['add', 'new', 'employee', 'create', 'provision'],
    checkVisible: ({ userRole, isEmployee, hasRbacPermission }) =>
      !isEmployee && (['Admin', 'Owner', 'CEO'].includes(userRole) || (hasRbacPermission && hasRbacPermission(userRole, 'masterBio_addEmployee')))
  },
  {
    id: 'modal-shortcuts',
    modalId: 'shortcutsModal',
    label: 'Keyboard Shortcuts',
    desc: 'View quick navigation & dashboard hotkeys',
    icon: 'fa-solid fa-keyboard',
    keywords: ['shortcut', 'hotkey', 'keys', 'help'],
    checkVisible: ({ isEmployee }) => !isEmployee
  }
];

/**
 * Dynamically builds the deduplicated, permission-filtered list of navigation targets
 * from SUITE_VIEWS, ADMIN_SETUP_TABS, and MODAL_QUICK_ACTIONS.
 */
export function getDynamicNavigationItems({ userRole, isEmployee, hasRbacPermission, switchView, openModal }) {
  if (isEmployee) {
    return [
      {
        id: 'view-employee-portal',
        label: 'Employee Portal',
        desc: 'Today attendance, monthly report & leave requests',
        icon: 'fa-solid fa-mobile-screen-button',
        keywords: ['portal', 'attendance', 'leave', 'monthly'],
        run: () => switchView('employee-portal')
      }
    ];
  }

  const ctx = { userRole, isEmployee, hasRbacPermission };
  const items = [];
  const seenIds = new Set();

  const pushUnique = (item) => {
    if (!seenIds.has(item.id)) {
      seenIds.add(item.id);
      items.push(item);
    }
  };

  // 1. Primary Suite Views
  for (const view of SUITE_VIEWS) {
    if (view.checkVisible(ctx)) {
      pushUnique({
        id: `view-${view.id}`,
        label: view.label,
        desc: view.desc,
        icon: view.icon,
        keywords: view.keywords || [],
        run: () => switchView(view.id)
      });
    }
  }

  // 2. Nested Setup Sub-Tabs (auto-activates parent 'admin-panel' + specific subTab)
  const isSovereign = ['Admin', 'Owner', 'CEO'].includes(userRole);
  for (const tab of ADMIN_SETUP_TABS) {
    const allowed = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, tab.perm) : true);
    if (allowed) {
      pushUnique({
        id: `setup-${tab.id}`,
        label: `Setup · ${tab.label}`,
        desc: tab.desc,
        icon: tab.icon,
        keywords: ['setup', 'admin', ...(tab.keywords || [])],
        run: () => switchView('admin-panel', tab.id)
      });
    }
  }

  // 3. Modal Quick Actions
  for (const modalAct of MODAL_QUICK_ACTIONS) {
    if (modalAct.checkVisible(ctx)) {
      pushUnique({
        id: modalAct.id,
        label: modalAct.label,
        desc: modalAct.desc,
        icon: modalAct.icon,
        keywords: modalAct.keywords || [],
        run: () => openModal(modalAct.modalId)
      });
    }
  }

  return items;
}
