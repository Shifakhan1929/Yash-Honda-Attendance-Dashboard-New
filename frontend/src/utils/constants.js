// Yash Honda Enterprise Attendance Dashboard - Constants & Defaults

export const SYSTEM_DATE = new Date();
export const CURRENT_YEAR = SYSTEM_DATE.getFullYear() || 2026;

export const MONTHS = [
  { name: "January", short: "Jan", year: CURRENT_YEAR, days: 31 },
  { name: "February", short: "Feb", year: CURRENT_YEAR, days: (CURRENT_YEAR % 4 === 0) ? 29 : 28 },
  { name: "March", short: "Mar", year: CURRENT_YEAR, days: 31 },
  { name: "April", short: "Apr", year: CURRENT_YEAR, days: 30 },
  { name: "May", short: "May", year: CURRENT_YEAR, days: 31 },
  { name: "June", short: "Jun", year: CURRENT_YEAR, days: 30 },
  { name: "July", short: "Jul", year: CURRENT_YEAR, days: 31 },
  { name: "August", short: "Aug", year: CURRENT_YEAR, days: 31 },
  { name: "September", short: "Sep", year: CURRENT_YEAR, days: 30 },
  { name: "October", short: "Oct", year: CURRENT_YEAR, days: 31 },
  { name: "November", short: "Nov", year: CURRENT_YEAR, days: 30 },
  { name: "December", short: "Dec", year: CURRENT_YEAR, days: 31 }
];

export const ACTIVE_MONTH_IDX = SYSTEM_DATE.getMonth();
export const ACTIVE_DAY_IN_MONTH = SYSTEM_DATE.getDate();
export const CALENDAR_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Storage Keys
export const SELECTED_MONTH_KEY = 'yashAttSuite.v3.selectedMonthIdx';
export const SELECTED_YEAR_KEY = 'yashAttSuite.v3.selectedYear';
export const ORG_STORE_KEY = 'yashAttSuite.v5.orgs';
export const ORG_SEL_KEY = 'yashAttSuite.v3.selectedOrg';
export const MASTER_OVERRIDES_KEY = 'yashAttSuite.v2.masterOverrides';
export const YASH_DEPT_MATRIX_REQUESTS_KEY = 'yashAttSuite.v1.deptMatrixRequests';
export const YASH_APPROVER_CONFIG_KEY = 'yashAttSuite.v1.approverConfig';
export const SESSION_AUTH_KEY = 'yashAttSuite.sessionAuthenticated';
export const CURRENT_USER_KEY = 'yashAttSuite.currentUser';
export const PROVISIONED_USERS_KEY = 'yashAttSuite.provisionedUsers';
export const RBAC_CONFIG_KEY = 'yashAttSuite.rbacConfig';
export const WHATSAPP_CONFIG_KEY = 'yashAttSuite.v2.whatsappConfig';
export const ATTENDANCE_RULES_KEY = 'yash_attendance_rules';
export const READABILITY_MODE_KEY = 'yash_readability_mode';

export const ORG_OPTIONS = [
  { key: 'yashhonda', label: 'Yash Honda', icon: 'fa-motorcycle', tone: 'rose' }
];

export const METRIC_TEMPLATES = [
  { key: "PRESENT", label: "Present", color: "text-emerald-700 dark:text-emerald-300", badgeBg: "bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/60 dark:border-emerald-800/40", dotColor: "bg-emerald-500" },
  { key: "ABSENT", label: "Absents", color: "text-rose-700 dark:text-rose-300", badgeBg: "bg-rose-50 dark:bg-rose-950/40 border border-rose-200/60 dark:border-rose-800/40", dotColor: "bg-rose-500" },
  { key: "LATE", label: "Lates", color: "text-amber-700 dark:text-amber-300", badgeBg: "bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/40", dotColor: "bg-amber-500" },
  { key: "MISSING", label: "Missing Punch", color: "text-indigo-700 dark:text-indigo-300", badgeBg: "bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/60 dark:border-indigo-800/40", dotColor: "bg-indigo-500" },
  { key: "EARLY", label: "Early Goers", color: "text-orange-700 dark:text-orange-300", badgeBg: "bg-orange-50 dark:bg-orange-950/40 border border-orange-200/60 dark:border-orange-800/40", dotColor: "bg-orange-500" },
  { key: "NEWLY", label: "Newly Joined", color: "text-cyan-700 dark:text-cyan-300", badgeBg: "bg-cyan-50 dark:bg-cyan-950/40 border border-cyan-200/60 dark:border-cyan-800/40", dotColor: "bg-cyan-500" },
  { key: "OT", label: "Overtime (staff)", color: "text-sky-700 dark:text-sky-300", badgeBg: "bg-sky-50 dark:bg-sky-950/40 border border-sky-200/60 dark:border-sky-800/40", dotColor: "bg-sky-500" },
  { key: "TERMINATED", label: "Left / Terminated", color: "text-red-700 dark:text-red-300", badgeBg: "bg-red-50 dark:bg-red-950/40 border border-red-200/60 dark:border-red-800/40", dotColor: "bg-red-600" }
];

export const DEFAULT_ATTENDANCE_RULES = {
  shiftStartTime: "09:30",
  shiftEndTime: "18:30",
  scheduledHours: 8.0,
  lunchBreakMinutes: 60,
  lateGraceMinutes: 5,
  earlyGraceMinutes: 5,
  waiveGraceUnderThreshold: true,
  fullDayMinHours: 7.5,
  halfDayMinHours: 4.0,
  absentCeilingHours: 4.0,
  overtimeBufferMinutes: 60,
  otRoundingMinutes: 30,
  enableLateDeduction: true,
  tier1LateCount: 3,
  tier1DeductionDays: 0.5,
  tier2LateCount: 6,
  tier2DeductionDays: 1.0,
  lateMultiplierStep: 3,
  lateMultiplierDeductionDays: 0.5,
  enableAbsentToWo: false,
  absentToWoCount: 4,
  woCapMode: 'fixed', // 'fixed' | 'matchSundays'
  enableLeaveAdjustment: true,
  leaveAdjustmentTenureMonths: 3,
  newJoinerDays: 60,
  singlePunchPolicy: 'MP',
  singlePunchPastDayPolicy: 'MP',
  duplicatePunchMinutes: 15,
  singlePunchPolicyByBranch: {},
  singlePunchPolicyByShift: {},
  departmentShifts: {},
  shiftHourThresholds: {}
};

export const DEALERSHIP_LOCATIONS = [
  'Bigwing',
  'Phursungi',
  'Redwing',
  'Wadki',
  'Saswad',
  'Urlikanchan',
  'BT Gowde',
  'Sasangenagar',
  'Hairport'
];

// UI fallback list only — used when no users have been fetched from the API yet.
// Deliberately holds NO passwords: authentication always happens server-side via
// POST /api/auth/login, so a client-side password would be pure exposure.
export const DEFAULT_PROVISIONED_USERS = [
  { id: 'DEMO-OWNER', empKey: 'SYS-OWNER', orgKey: 'yashhonda', name: 'Dealership Owner', phone: '9822000001', role: 'Owner', location: 'Bigwing', dept: 'Executive', desig: 'Director & Owner', punch: '1001', doj: '2020-01-01', salary: 0, mustChangePassword: false },
  { id: 'DEMO-ADMIN', empKey: 'SYS-ADMIN', orgKey: 'yashhonda', name: 'System Admin', phone: '9822000002', role: 'Admin', location: 'Bigwing', dept: 'Management', desig: 'Administrator', punch: '1002', doj: '2020-01-01', salary: 0, mustChangePassword: false },
  { id: 'DEMO-MANAGER', empKey: 'SYS-MANAGER', orgKey: 'yashhonda', name: 'Workshop Manager', phone: '9822000008', role: 'Manager', location: 'Wadki', dept: 'Workshop', desig: 'Service Manager', punch: '1008', doj: '2021-01-01', salary: 0, mustChangePassword: false },
  { id: 'DEMO-EMP', empKey: 'punc_1042', orgKey: 'yashhonda', name: 'Aman Sharma', phone: '9822000004', role: 'Employee', location: 'Wadki', dept: 'Workshop', desig: 'Master Technician', punch: '1042', doj: '2022-06-01', salary: 28000, mustChangePassword: false },
  { id: 'DEMO-RESET', empKey: 'SYS-RESET', orgKey: 'yashhonda', name: 'Priya Verma', phone: '9822000005', role: 'Employee', location: 'Redwing', dept: 'Sales', desig: 'Sales Executive', punch: '1005', doj: '2023-01-15', salary: 22000, mustChangePassword: false }
];

export const RBAC_ROLES = [
  { key: 'Owner', label: '⭐ Owner', title: 'Executive Owner', immutable: true },
  { key: 'Admin', label: '👑 Admin', title: 'Director / Sovereign', immutable: true },
  { key: 'Manager', label: '🏢 Manager', title: 'Facility Scoped', immutable: false },
  { key: 'Employee', label: '👤 Employee', title: 'Self-Service Staff', immutable: false }
];

export const RBAC_SECTIONS = [
  {
    key: 'dayWise',
    label: 'Day-wise Attendance Register',
    desc: 'Daily roll-call roster, shift punches & status exceptions',
    icon: 'fa-solid fa-calendar-day text-indigo-500',
    subsections: [
      { key: 'dayWise_master', label: 'Dealership Consolidated Register', desc: 'Aggregate roll call across all 9 dealership units' },
      { key: 'dayWise_facilities', label: 'Individual Facility Registers', desc: 'Bigwing, Phursungi, Redwing, Wadki, Saswad, Urlikanchan, BT Gowde, Sasangenagar, Hairport' },
      { key: 'dayWise_mom', label: 'Month Comparison Velocity', desc: 'MoM attendance trend cards and comparative delta metrics' },
      { key: 'dayWise_topMovers', label: 'Top Movers Leaderboard', desc: 'Highest late arrivals vs most punctual staff rankings' },
      { key: 'dayWise_drilldown', label: 'KPI Staff Roster Drilldown', desc: 'Detailed employee inspection modal for any summary number' }
    ]
  },
  {
    key: 'monthMatrix',
    label: 'Department Month Matrix',
    desc: 'Full 31-day biometric grid, batch status entry & ledger matrix',
    icon: 'fa-solid fa-table-cells text-rose-500',
    subsections: [
      { key: 'monthMatrix_view', label: 'View Department Matrix', desc: 'Inspect full 31-day department roll call grid' },
      { key: 'monthMatrix_inlineEdit', label: 'Direct Speed-Entry Input', desc: 'Double-click or type to edit individual day attendance codes' },
      { key: 'monthMatrix_export', label: 'Export Department Matrix to Excel', desc: 'Download comprehensive multi-tab .xlsx workbook' },
      { key: 'monthMatrix_changeReq', label: 'Request Matrix Edit (CR)', desc: 'Submit formal attendance regularization change requests' }
    ]
  },
  {
    key: 'ceoGlance',
    label: 'Owner Executive Cockpit',
    desc: 'Bento-grid overview, enterprise health metrics & executive glance',
    icon: 'fa-solid fa-crown text-amber-500',
    subsections: [
      { key: 'ceoGlance_view', label: 'Access Executive Bento Cockpit', desc: 'Inspect aggregated business unit attendance metrics' },
      { key: 'ceoGlance_facilityComparison', label: 'Inter-Facility Velocity Breakdown', desc: 'Benchmark workshop vs sales showroom efficiency' },
      { key: 'ceoGlance_hotspotAlerts', label: 'Punctuality Anomaly Hotspots', desc: 'Flag branches with abnormal absence or late percentages' }
    ]
  },
  {
    key: 'masterBiometric',
    label: 'Master Employee Database',
    desc: 'Staff roster, master biometric profiles, overrides & deduction definitions',
    icon: 'fa-solid fa-users text-sky-500',
    subsections: [
      { key: 'masterBio_view', label: 'View Master Roster Table', desc: 'Browse all employee records across departments' },
      { key: 'masterBio_editStaff', label: 'Edit Staff Master Metadata', desc: 'Update mobile number, designation, shift & deduction overrides' },
      { key: 'masterBio_addEmployee', label: 'Add New Employee to Roster', desc: 'Register a new staff member with biometric punch ID' },
      { key: 'masterBio_export', label: 'Export Master Biometric Report', desc: 'Download complete employee roster spreadsheet' }
    ]
  },
  {
    key: 'dataIngestion',
    label: 'Biometric File Ingestion',
    desc: 'Upload biometric attendance logs (.xlsx, .xls, .csv, .pdf)',
    icon: 'fa-solid fa-file-import text-purple-500',
    subsections: [
      { key: 'ingest_upload', label: 'Upload & Parse Ingestion Files', desc: 'Process raw biometric punch exports into live roster' },
      { key: 'ingest_commit', label: 'Commit Attendance to Database', desc: 'Merge imported records into persistent attendance ledger' }
    ]
  },
  {
    key: 'rulesConfig',
    label: 'Policy & Business Rules',
    desc: 'Working hours, grace periods, late deduction cut rules & shift timings',
    icon: 'fa-solid fa-sliders text-cyan-500',
    subsections: [
      { key: 'rules_view', label: 'View Attendance Rules', desc: 'Inspect current grace windows and deduction policies' },
      { key: 'rules_edit', label: 'Modify Business Policy Rules', desc: 'Save updated shift start/end, grace thresholds & deduction tiers' }
    ]
  },
  {
    key: 'accessMgt',
    label: 'Governance & RBAC Matrix',
    desc: 'Role capabilities, approver delegations & user management',
    icon: 'fa-solid fa-shield-halved text-emerald-500',
    subsections: [
      { key: 'accessMgt_view', label: 'View RBAC Permissions Matrix', desc: 'Inspect assigned capabilities across the 7 system roles' },
      { key: 'accessMgt_editRbac', label: 'Edit RBAC Permissions Matrix', desc: 'Modify role capability checkboxes and save custom permissions' },
      { key: 'accessMgt_resetPassword', label: 'Reset User Passwords', desc: 'Reset employee or manager passwords to their mobile number' }
    ]
  },
  {
    key: 'companyProfile',
    label: 'Profile & Facility Management',
    desc: 'Company legal profile, GSTIN, branch locations & branding',
    icon: 'fa-solid fa-building text-slate-500',
    subsections: [
      { key: 'profile_view', label: 'View Company Profile & Facilities', desc: 'Inspect registered facilities, legal address & branches' },
      { key: 'profile_edit', label: 'Edit Dealership Profile & Logo', desc: 'Update legal name, GST number, facility addresses & logo' }
    ]
  },
  {
    key: 'essPortal',
    label: 'Employee Self-Service (ESS)',
    desc: 'PWA portal, personal punch ledger, regularization & leave requests',
    icon: 'fa-solid fa-mobile-screen-button text-amber-600',
    subsections: [
      { key: 'ess_viewPersonalLedger', label: 'View Personal Punch Register', desc: 'Inspect own daily attendance, punch in/out & duration' },
      { key: 'ess_requestRegularization', label: 'Submit Regularization Request', desc: 'Request correction for missing punch or missed punch mark' },
      { key: 'ess_downloadPayslip', label: 'View & Print Attendance Summary', desc: 'Generate monthly attendance summary statement' }
    ]
  },
  {
    key: 'whatsappMeta',
    label: 'WhatsApp Meta Automation',
    desc: 'WhatsApp Cloud API triggers, live simulator & broadcast templates',
    icon: 'fa-brands fa-whatsapp text-emerald-500',
    subsections: [
      { key: 'whatsapp_view', label: 'Inspect WhatsApp Meta Config & Simulator', desc: 'Test live message simulator and view balance' },
      { key: 'whatsapp_editConfig', label: 'Configure Meta API Credentials', desc: 'Update WABA ID, Phone ID & permanent bearer token' }
    ]
  }
];

export function isOwnerUser(user) {
  if (!user) return false;
  const r = String(user.role || '').trim().toLowerCase();
  return r === 'owner' || r === 'ceo' || r === 'super_admin';
}

export const DEFAULT_RBAC = {
  Owner: { all: true },
  Admin: { all: true },
  Manager: {
    dayWise: true, dayWise_facilities: true, dayWise_drilldown: true, dayWise_scrubber: true,
    muster: true, muster_grid: true,
    setupMaster: true, setupMaster_view: true,
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: true, employeePortal_attendance: true, employeePortal_payslips: true, employeePortal_password: true
  },
  Employee: {
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: true, employeePortal_attendance: true, employeePortal_payslips: true, employeePortal_password: true
  }
};

/**
 * Smartly assigns initial RBAC permissions for a newly created custom role/group
 * based on its role name, which the Admin can then customize on the Access screen.
 */
export function getSmartPermissionsForRole(roleName = '') {
  const lower = String(roleName || '').trim().toLowerCase();
  const base = {
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: true, employeePortal_attendance: true, employeePortal_payslips: true, employeePortal_password: true
  };

  if (/(director|head|vp|chief|exec|ceo|owner|co-?admin)/.test(lower)) {
    return {
      ...base,
      dayWise: true, dayWise_master: true, dayWise_facilities: true, dayWise_mom: true, dayWise_topMovers: true, dayWise_scrubber: true,
      ceoView: true, ceoView_macro: true, ceoView_scrubber: true, ceoView_drilldown: true, ceoView_alerts: true,
      muster: true, muster_grid: true, muster_overrides: true, muster_deptMatrix: true, muster_reconcile: true,
      setupMaster: true, setupMaster_view: true, setupMaster_manage: true, setupMaster_shifts: true,
      setupRules: true, setupRules_timings: true,
      payrollExport: true, payrollExport_export: true,
      approvals: true, approvals_requests: true, approvals_actions: true
    };
  }

  if (/(finance|account|payroll|billing|cashier|audit|ca\b)/.test(lower)) {
    return {
      ...base,
      dayWise: true, dayWise_master: true, dayWise_mom: true,
      muster: true, muster_grid: true, muster_deptMatrix: true,
      setupMaster: true, setupMaster_view: true,
      payrollExport: true, payrollExport_calc: true, payrollExport_payslips: true, payrollExport_export: true
    };
  }

  if (/(hr|human|people|recruit|office|clerk|backoffice|ops|operation)/.test(lower)) {
    return {
      ...base,
      dayWise: true, dayWise_master: true, dayWise_facilities: true, dayWise_mom: true, dayWise_topMovers: true, dayWise_scrubber: true,
      muster: true, muster_grid: true, muster_overrides: true, muster_deptMatrix: true, muster_reconcile: true,
      setupMaster: true, setupMaster_view: true, setupMaster_manage: true, setupMaster_shifts: true,
      setupRules: true, setupRules_timings: true,
      approvals: true, approvals_requests: true, approvals_actions: true
    };
  }

  if (/(manager|supervisor|lead|coord|incharge|foreman|advisor|team)/.test(lower)) {
    return {
      ...base,
      dayWise: true, dayWise_facilities: true, dayWise_scrubber: true,
      muster: true, muster_grid: true, muster_deptMatrix: true,
      setupMaster: true, setupMaster_view: true,
      approvals: true, approvals_requests: true, approvals_actions: true
    };
  }

  // Default smart preset for general custom roles (e.g. Coordinator, Reception, Security, etc.)
  return {
    ...base,
    dayWise: true, dayWise_facilities: true,
    muster: true, muster_grid: true
  };
}

// Raw roster codes -> the dealership's display names. Used by the drill-down card and
// the CEO view so a facility reads the same everywhere. The Day-wise grid keeps its own
// slot-based map because it also assigns LOC 1..n codes.
export const LOC_FRIENDLY_NAMES = {
  RW: 'Redwing',
  BW: 'Bigwing',
  WS: 'Wadki',
  SM: 'Phursungi',
  SDG: 'Saswad',
  ALL: 'All Locations (Corporate)',
  'Main Facility': 'Bigwing',
  'Service Red Wing': 'Redwing',
  'Hadapsar Sales Showroom Red Wing': 'Redwing',
  'Service Big Wing': 'Bigwing',
  'Krome Mall Sales Showroom': 'Bigwing',
  Fursungi: 'Phursungi',
  'Red Wing': 'Redwing',
  'Big Wing': 'Bigwing',
  Workshop: 'Wadki',
  'Pune Main': 'Bigwing',
  Sangvi: 'Saswad',
  Hairport: 'Hairport',
  Hairpot: 'Hairport',
  HP: 'Hairport'
};

export const friendlyLocName = (loc) => {
  const raw = String(loc || '').trim();
  if (!raw) return 'Main Facility';
  if (/^(all|n\/?a|none|-)$/i.test(raw)) return 'Main Facility';
  return LOC_FRIENDLY_NAMES[raw] || raw;
};
