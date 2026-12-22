/**
 * Virtual Demo Employee Sandbox for Google Play Store Review & Closed Testing.
 *
 * Keeps real PostgreSQL attendance, employee directory phones, branches,
 * biometric punches, WhatsApp triggers, and Web Push queues 100% isolated.
 *
 * Default test credential (override or disable anytime via backend .env):
 *   PLAY_DEMO_ENABLED=true
 *   PLAY_DEMO_PHONE=9999900000
 *   PLAY_DEMO_PASSWORD=Demo@123
 */

const crypto = require('crypto');

const DEMO_USER_KEY = 'demo_play_reviewer';
const DEMO_EMP_KEY = 'demo_9999';
const DEMO_ORG_KEY = 'yashhonda';
const DEMO_SHIFT_ID = 'shift_demo_day';

const DEMO_SHIFTS = [
  {
    shift_id: DEMO_SHIFT_ID,
    org_key: DEMO_ORG_KEY,
    name: 'General Showroom Shift',
    start_time: '10:00',
    end_time: '19:00',
    required_hours: 9,
    break_minutes: 60,
    break_policy: 'inclusive',
    grace_minutes: 5,
    early_grace_minutes: 5,
    is_active: true,
    is_default: true,
    config: {}
  }
];

const DEMO_RULES = {
  shiftStartTime: '10:00',
  shiftEndTime: '19:00',
  lateGraceMinutes: 5,
  earlyGraceMinutes: 5,
  lateDeductionCount: 3,
  absentCeilingHours: 4.0,
  halfDayMinHours: 4.0,
  fullDayMinHours: 7.5,
  singlePunchPolicy: 'MP',
  singlePunchPastDayPolicy: 'MP',
  waiveGraceUnderThreshold: true
};

const DEMO_COLLEAGUES = [
  {
    key: DEMO_EMP_KEY,
    empKey: DEMO_EMP_KEY,
    name: 'Demo Staff',
    punch: '9999',
    phone: '9999900000',
    dept: 'Sales & Demo',
    desig: 'Senior Executive (Demo)',
    loc: 'Demo Showroom'
  },
  {
    key: 'demo_9901',
    empKey: 'demo_9901',
    name: 'Aarav Sharma (Demo)',
    punch: '9901',
    phone: '9999900001',
    dept: 'Sales & Demo',
    desig: 'Team Lead',
    loc: 'Demo Showroom'
  },
  {
    key: 'demo_9902',
    empKey: 'demo_9902',
    name: 'Priya Nair (Demo)',
    punch: '9902',
    phone: '9999900002',
    dept: 'Front Desk',
    desig: 'Coordinator',
    loc: 'Demo Showroom'
  },
  {
    key: 'demo_9903',
    empKey: 'demo_9903',
    name: 'Rohan Deshmukh (Demo)',
    punch: '9903',
    phone: '9999900003',
    dept: 'Service Support',
    desig: 'Advisor',
    loc: 'Demo Showroom'
  }
];

function normalizePhone10(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/** Resolve Play Store Demo Sandbox configuration from environment variables. */
function getPlayDemoConfig() {
  const rawFlag = String(process.env.PLAY_DEMO_ENABLED ?? 'true').trim().toLowerCase();
  const enabled = !['false', '0', 'no', 'off'].includes(rawFlag);
  const phone10 = normalizePhone10(process.env.PLAY_DEMO_PHONE || '9999900000') || '9999900000';
  const password = String(process.env.PLAY_DEMO_PASSWORD || 'Demo@123');
  return { enabled, phone10, password };
}

/** Return true if submitted login phone matches the configured Play Demo phone. */
function isDemoPhoneMatch(rawPhone) {
  const cfg = getPlayDemoConfig();
  if (!cfg.enabled) return false;
  const submitted10 = normalizePhone10(rawPhone);
  return submitted10.length === 10 && submitted10 === cfg.phone10;
}

/** Constant-time verification of the Play Demo password. */
function verifyPlayDemoPassword(rawPassword) {
  const cfg = getPlayDemoConfig();
  if (!cfg.enabled) return false;
  const a = crypto.createHash('sha256').update(String(rawPassword || '')).digest();
  const b = crypto.createHash('sha256').update(cfg.password).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Return true iff this request/user represents the signed Virtual Demo reviewer account. */
function isDemoUser(user) {
  if (!user || typeof user !== 'object') return false;
  return Boolean(
    user.isDemo === true &&
    (user.userKey === DEMO_USER_KEY || user.user_key === DEMO_USER_KEY || user.sub === DEMO_USER_KEY)
  );
}

/** Build the sanitized Employee user profile for login and auth middleware. */
function getDemoAuthUser(orgKey = DEMO_ORG_KEY) {
  const cfg = getPlayDemoConfig();
  const cleanOrg = String(orgKey || DEMO_ORG_KEY).trim().toLowerCase() || DEMO_ORG_KEY;
  return {
    userKey: DEMO_USER_KEY,
    orgKey: cleanOrg,
    empKey: DEMO_EMP_KEY,
    name: 'Demo Staff',
    phone: cfg.phone10,
    punch: '9999',
    role: 'Employee',
    location: 'Demo Showroom',
    dept: 'Sales & Demo',
    desig: 'Senior Executive (Demo)',
    doj: '2025-01-01',
    salary: 28000,
    mustChangePassword: false,
    isDemo: true
  };
}

function getIstParts(date = new Date()) {
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  return {
    year: ist.getUTCFullYear(),
    monthIdx: ist.getUTCMonth(),
    day: ist.getUTCDate()
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function buildMonthAttendance(year, monthIdx, maxDayLimit = 31, isCurrentMonth = false) {
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const lastActiveDay = Math.min(daysInMonth, Math.max(1, maxDayLimit));
  const days = {};
  const dayDetails = {};
  let lateCount = 0;
  let halfCount = 0;
  let abCount = 0;
  let woCount = 0;
  let presentUnits = 0;

  for (let d = 1; d <= lastActiveDay; d++) {
    const dow = new Date(year, monthIdx, d).getDay();
    const key = String(d);
    if (dow === 0) {
      days[key] = 'WO';
      dayDetails[key] = {
        status: 'WO',
        inTime: '',
        outTime: '',
        duration: '',
        lateMin: 0,
        earlyMin: 0,
        shiftInfo: { start: '10:00', end: '19:00', requiredMinutes: 540 }
      };
      woCount++;
      continue;
    }

    // Deterministic varied pattern so reports, filters, and totals render richly
    if (isCurrentMonth && d === lastActiveDay) {
      // Current day: punched IN cleanly (realistic live day card)
      days[key] = 'P';
      dayDetails[key] = {
        status: 'P',
        inTime: '09:56',
        outTime: '19:04',
        duration: '09:08',
        lateMin: 0,
        earlyMin: 0,
        shiftInfo: { start: '10:00', end: '19:00', requiredMinutes: 540 }
      };
      presentUnits += 1;
    } else if (d % 9 === 0) {
      days[key] = 'LT-12';
      dayDetails[key] = {
        status: 'LT-12',
        inTime: '10:12',
        outTime: '19:05',
        duration: '08:53',
        lateMin: 12,
        earlyMin: 0,
        shiftInfo: { start: '10:00', end: '19:00', requiredMinutes: 540 }
      };
      lateCount++;
      presentUnits += 1;
    } else if (d === 14) {
      days[key] = 'HD';
      dayDetails[key] = {
        status: 'HD',
        inTime: '10:02',
        outTime: '14:20',
        duration: '04:18',
        lateMin: 0,
        earlyMin: 0,
        shiftInfo: { start: '10:00', end: '19:00', requiredMinutes: 540 }
      };
      halfCount++;
      presentUnits += 0.5;
    } else if (d === 21 && lastActiveDay >= 21) {
      days[key] = 'PL';
      dayDetails[key] = {
        status: 'PL',
        inTime: '',
        outTime: '',
        duration: '',
        lateMin: 0,
        earlyMin: 0,
        shiftInfo: { start: '10:00', end: '19:00', requiredMinutes: 540 }
      };
      presentUnits += 1;
    } else {
      days[key] = 'P';
      dayDetails[key] = {
        status: 'P',
        inTime: '09:58',
        outTime: '19:03',
        duration: '09:05',
        lateMin: 0,
        earlyMin: 0,
        shiftInfo: { start: '10:00', end: '19:00', requiredMinutes: 540 }
      };
      presentUnits += 1;
    }
  }

  const latCut = Math.floor(lateCount / 3);
  const tot = Math.max(0, presentUnits - latCut);
  const stats = {
    late: lateCount,
    latCut,
    se: halfCount,
    ab: abCount,
    wo: woCount,
    ot: 0,
    tot,
    tpd: tot
  };

  return { days, dayDetails, stats };
}

function buildDemoHolidays(year) {
  return [
    { id: 9001, org_key: DEMO_ORG_KEY, name: 'Republic Day', holiday_date: `${year}-01-26`, description: 'National Holiday', branch: 'ALL', is_active: true },
    { id: 9002, org_key: DEMO_ORG_KEY, name: 'Independence Day', holiday_date: `${year}-08-15`, description: 'National Holiday', branch: 'ALL', is_active: true },
    { id: 9003, org_key: DEMO_ORG_KEY, name: 'Gandhi Jayanti', holiday_date: `${year}-10-02`, description: 'National Holiday', branch: 'ALL', is_active: true }
  ];
}

/** Build isolated GET /api/state payload containing only synthetic Demo Staff data. */
function buildDemoStatePayload(orgKey = DEMO_ORG_KEY) {
  const cleanOrg = String(orgKey || DEMO_ORG_KEY).trim().toLowerCase() || DEMO_ORG_KEY;
  const authProfile = getDemoAuthUser(cleanOrg);
  const ist = getIstParts();

  const monthlyDays = {};
  const monthlyDayDetails = {};
  const monthlyStats = {};

  for (let offset = 0; offset < 3; offset++) {
    const dt = new Date(ist.year, ist.monthIdx - offset, 1);
    const y = dt.getFullYear();
    const mIdx = dt.getMonth();
    const limit = offset === 0 ? ist.day : new Date(y, mIdx + 1, 0).getDate();
    const built = buildMonthAttendance(y, mIdx, limit, offset === 0);
    monthlyDays[mIdx] = built.days;
    monthlyDayDetails[mIdx] = built.dayDetails;
    monthlyStats[mIdx] = built.stats;
  }

  const currentStats = monthlyStats[ist.monthIdx] || {};
  const demoEmp = {
    status: 'active',
    terminated: false,
    isActive: true,
    terminationType: 'active',
    terminationDate: '',
    leftDate: '',
    empKey: DEMO_EMP_KEY,
    id: DEMO_EMP_KEY,
    sl: 1,
    punc: '9999',
    name: authProfile.name,
    role: 'Employee',
    dept: 'Sales & Demo',
    deptName: 'SALES & DEMO',
    dept_name: 'SALES & DEMO',
    desig: authProfile.desig,
    loc: 'Demo Showroom',
    phone: authProfile.phone,
    email: 'demo@swaniki.com',
    doj: '2025-01-01',
    dob: '1996-05-15',
    dobMonth: 'May',
    shift: '10:00 - 19:00',
    isDynamicShift: true,
    assignedShiftId: DEMO_SHIFT_ID,
    assignedShifts: [
      { shiftId: DEMO_SHIFT_ID, slotOrder: 1, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }
    ],
    shiftSchedules: {},
    salary: 28000,
    newJoiner: false,
    days: monthlyDays[ist.monthIdx] || {},
    dayDetails: monthlyDayDetails[ist.monthIdx] || {},
    monthlyDays,
    monthlyDayDetails,
    monthlyStats,
    lockedMonths: {},
    late: currentStats.late || 0,
    latCut: currentStats.latCut || 0,
    se: currentStats.se || 0,
    ab: currentStats.ab || 0,
    wo: currentStats.wo || 0,
    ot: 0,
    tot: currentStats.tot || 0,
    tpd: currentStats.tpd || 0,
    stats: { P: currentStats.tpd || 0, A: 0, HD: currentStats.se || 0, WO: currentStats.wo || 0, H: 0, L: 0 }
  };

  const lockCutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  return {
    ok: true,
    demoSandbox: true,
    dbConfigured: true,
    lockPolicyDays: 14,
    lockCutoffDate: lockCutoff,
    orgStore: {
      [cleanOrg]: {
        label: 'Yash Honda & Hairport',
        departments: [
          {
            id: 'dept-sales-demo',
            name: 'SALES & DEMO',
            badgeColor: 'bg-red-600',
            isExpanded: true,
            employees: [demoEmp]
          }
        ],
        locations: ['Demo Showroom'],
        companyProfile: {
          demoMode: true,
          companyName: 'Yash Honda and Hairport Attendance System'
        },
        shifts: DEMO_SHIFTS,
        holidays: buildDemoHolidays(ist.year),
        exceptions: []
      }
    },
    locksByOrg: {},
    provisionedUsers: [
      {
        id: DEMO_EMP_KEY,
        userKey: DEMO_USER_KEY,
        orgKey: cleanOrg,
        empKey: DEMO_EMP_KEY,
        name: authProfile.name,
        phone: authProfile.phone,
        punch: '9999',
        role: 'Employee',
        role_key: 'Employee',
        location: 'Demo Showroom',
        dept: 'Sales & Demo',
        desig: authProfile.desig,
        doj: '2025-01-01',
        salary: 28000,
        mustChangePassword: false
      }
    ],
    hasAnyRecords: true
  };
}

function buildDemoDirectoryPayload(orgKey = DEMO_ORG_KEY) {
  return {
    ok: true,
    demoSandbox: true,
    orgKey: String(orgKey || DEMO_ORG_KEY).toLowerCase().trim(),
    count: DEMO_COLLEAGUES.length,
    directory: DEMO_COLLEAGUES
  };
}

function buildDemoLeavesPayload(orgKey = DEMO_ORG_KEY) {
  const ist = getIstParts();
  const ym = `${ist.year}-${pad2(ist.monthIdx + 1)}`;
  const dSample = pad2(Math.min(21, new Date(ist.year, ist.monthIdx + 1, 0).getDate()));
  return {
    ok: true,
    demoSandbox: true,
    orgKey: String(orgKey || DEMO_ORG_KEY).toLowerCase().trim(),
    leaves: [
      {
        id: 'LV-DEMO-01',
        org_key: String(orgKey || DEMO_ORG_KEY).toLowerCase().trim(),
        emp_key: DEMO_EMP_KEY,
        employee_name: 'Demo Staff',
        punch_code: '9999',
        department: 'Sales & Demo',
        location: 'Demo Showroom',
        leave_type: 'Paid Leave',
        from_date: `${ym}-${dSample}`,
        to_date: `${ym}-${dSample}`,
        duration_type: 'FULL_DAY',
        half_day_session: null,
        total_days: 1,
        reason: 'Sample family function leave (Demo)',
        status: 'APPROVED',
        admin_remark: 'Approved in demo sandbox',
        action_by: 'Demo Admin',
        created_at: new Date().toISOString()
      }
    ]
  };
}

function simulateDemoLeaveCreate(body = {}, orgKey = DEMO_ORG_KEY) {
  const fromDate = String(body.fromDate || new Date().toISOString().slice(0, 10)).trim();
  const toDate = String(body.toDate || fromDate).trim();
  const leave = {
    id: `LV-DEMO-${Date.now().toString(36).toUpperCase()}`,
    org_key: String(orgKey || DEMO_ORG_KEY).toLowerCase().trim(),
    emp_key: DEMO_EMP_KEY,
    employee_name: 'Demo Staff',
    punch_code: '9999',
    department: 'Sales & Demo',
    location: 'Demo Showroom',
    leave_type: String(body.leaveType || 'Casual Leave').trim(),
    from_date: fromDate,
    to_date: toDate,
    duration_type: String(body.durationType || 'FULL_DAY').toUpperCase(),
    half_day_session: body.halfDaySession || null,
    total_days: body.durationType === 'HALF_DAY' ? 0.5 : 1,
    reason: String(body.reason || 'Demo test leave request').trim(),
    status: 'PENDING',
    admin_remark: null,
    created_at: new Date().toISOString()
  };
  return {
    ok: true,
    demoSandbox: true,
    leave,
    message: 'Demo leave request simulated (live database was not modified).'
  };
}

function buildDemoRegularizationsPayload(orgKey = DEMO_ORG_KEY) {
  const ist = getIstParts();
  return {
    ok: true,
    demoSandbox: true,
    orgKey: String(orgKey || DEMO_ORG_KEY).toLowerCase().trim(),
    regularizations: [
      {
        id: 'REG-DEMO-01',
        org_key: String(orgKey || DEMO_ORG_KEY).toLowerCase().trim(),
        emp_key: DEMO_EMP_KEY,
        employee_name: 'Demo Staff',
        punch_code: '9999',
        department: 'Sales & Demo',
        location: 'Demo Showroom',
        year: ist.year,
        month_idx: ist.monthIdx,
        day_num: Math.max(1, ist.day - 1),
        requested_status: 'P',
        in_time: '09:58',
        out_time: '19:02',
        reason_category: 'Biometric Sync',
        reason: 'Sample biometric regularization entry (Demo)',
        status: 'APPROVED',
        admin_remark: 'Verified in demo sandbox',
        action_by: 'Demo Admin',
        created_at: new Date().toISOString()
      }
    ]
  };
}

function simulateDemoRegularizationCreate(body = {}, orgKey = DEMO_ORG_KEY) {
  const ist = getIstParts();
  const reg = {
    id: `REG-DEMO-${Date.now().toString(36).toUpperCase()}`,
    org_key: String(orgKey || DEMO_ORG_KEY).toLowerCase().trim(),
    emp_key: DEMO_EMP_KEY,
    employee_name: 'Demo Staff',
    punch_code: '9999',
    department: 'Sales & Demo',
    location: 'Demo Showroom',
    year: Number(body.year || ist.year),
    month_idx: Number(body.monthIdx ?? body.month_idx ?? ist.monthIdx),
    day_num: Number(body.dayNum ?? body.day_num ?? ist.day),
    requested_status: String(body.requestedStatus ?? body.requested_status ?? 'P').trim().toUpperCase(),
    in_time: body.inTime || '09:58',
    out_time: body.outTime || '19:02',
    reason_category: String(body.reasonCategory || 'Missed Punch').trim(),
    reason: String(body.reason || 'Demo regularization test').trim(),
    status: 'PENDING',
    admin_remark: null,
    created_at: new Date().toISOString()
  };
  return {
    ok: true,
    demoSandbox: true,
    regularization: reg,
    message: 'Demo regularization request simulated (live database was not modified).'
  };
}

function buildDemoNotificationsPayload(orgKey = DEMO_ORG_KEY) {
  const now = Date.now();
  return {
    ok: true,
    demoSandbox: true,
    orgKey: String(orgKey || DEMO_ORG_KEY).toLowerCase().trim(),
    empKey: DEMO_EMP_KEY,
    unreadCount: 1,
    notifications: [
      {
        id: 'notif-demo-1',
        channel: 'push',
        type: 'punch_in',
        title: 'Punch IN Recorded (09:56 AM)',
        body: 'Good morning Demo Staff! Your Punch IN at Demo Showroom has been logged.',
        createdAt: new Date(now - 2 * 3600 * 1000).toISOString(),
        unread: true
      },
      {
        id: 'notif-demo-2',
        channel: 'whatsapp',
        type: 'shift_reminder',
        title: 'Shift Schedule Confirmed',
        body: 'Your shift for this week is General Showroom Shift (10:00 - 19:00).',
        createdAt: new Date(now - 26 * 3600 * 1000).toISOString(),
        unread: false
      },
      {
        id: 'notif-demo-3',
        channel: 'announcement',
        type: 'admin_announcement',
        title: 'Attendance Portal Welcome (Demo Mode)',
        body: 'Welcome to Yash Honda & Hairport Attendance System preview sandbox.',
        createdAt: new Date(now - 72 * 3600 * 1000).toISOString(),
        unread: false
      }
    ]
  };
}

module.exports = {
  DEMO_USER_KEY,
  DEMO_EMP_KEY,
  DEMO_ORG_KEY,
  DEMO_SHIFTS,
  DEMO_RULES,
  getPlayDemoConfig,
  isDemoPhoneMatch,
  verifyPlayDemoPassword,
  isDemoUser,
  getDemoAuthUser,
  buildDemoHolidays,
  buildDemoStatePayload,
  buildDemoDirectoryPayload,
  buildDemoLeavesPayload,
  simulateDemoLeaveCreate,
  buildDemoRegularizationsPayload,
  simulateDemoRegularizationCreate,
  buildDemoNotificationsPayload
};
