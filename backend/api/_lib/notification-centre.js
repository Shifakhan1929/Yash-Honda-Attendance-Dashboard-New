/**
 * PWA Notification Centre Engine
 *
 * Manages per-organization Notification Centre rules, schedule controls,
 * automatic attendance criteria notifications, Admin-only system alerts,
 * and recent PWA push audit logs.
 */

const { getDatabaseMode, select, query, queryOne } = require('./db');
const {
  normalizeDateIso,
  isEmployeeInactive,
  getEmployeeLeftDateIso,
  isDateAfterExit
} = require('./employee-status');
const { resolveHolidayAndExceptionForDate } = require('./holiday-resolver');
const { recordEmployeeNotification } = require('./employee-notifications');
const {
  fetchRawSubscriptionsForAudience,
  deliverPushToSubscriptions,
  reserveDeliveryIdempotency,
  finalizeDeliveryCounts,
  getIstGreeting,
  formatTimeDisplay12h,
  resolveRecipientDisplayName
} = require('./push-notifications');

const CRITERIA_KEYS = ['lateArrival', 'lateStreak', 'absentToday', 'earlyLogout', 'halfDay'];
const ADMIN_ALERT_KEYS = ['whatsappDisconnected', 'attendanceUploaded', 'lockWarning'];
const TRIGGER_MODES = new Set(['after_update_delay', 'immediate', 'scheduled_time']);

const DEFAULT_NOTIFICATION_SETTINGS = {
  criteria: {
    lateArrival: { enabled: true },
    lateStreak: { enabled: true, threshold: 3 },
    absentToday: { enabled: false },
    earlyLogout: { enabled: false },
    halfDay: { enabled: true }
  },
  adminAlerts: {
    // WhatsApp automation remains paused per product configuration (UI placeholder only).
    whatsappDisconnected: false,
    attendanceUploaded: true,
    lockWarning: true
  },
  schedule: {
    triggerMode: 'after_update_delay',
    delayMinutes: 10,
    scheduledTimeIst: '20:30',
    skipSundaysHolidays: false,
    quietHoursEnabled: true,
    quietStartIst: '21:00',
    quietEndIst: '08:00'
  }
};

const mockStore = {
  settingsByOrg: new Map(),
  runtimeByOrg: new Map(),
  logsByOrg: new Map(),
  attendanceSnapshotByOrg: new Map()
};

function resetMockNotificationStore() {
  mockStore.settingsByOrg.clear();
  mockStore.runtimeByOrg.clear();
  mockStore.logsByOrg.clear();
  mockStore.attendanceSnapshotByOrg.clear();
}

function getIstClockNow(nowDate = new Date()) {
  const baseMs = nowDate instanceof Date ? nowDate.getTime() : Date.now();
  const ist = new Date(baseMs + 330 * 60 * 1000);
  const year = ist.getUTCFullYear();
  const monthIdx = ist.getUTCMonth();
  const dayNum = ist.getUTCDate();
  const dayOfWeek = ist.getUTCDay();
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();
  const dateIso = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
  return {
    year,
    monthIdx,
    dayNum,
    dayOfWeek,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
    dateIso,
    isoNow: new Date(baseMs).toISOString()
  };
}

function normalizeTimeHhmm(val, fallback) {
  const s = String(val || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return fallback;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function parseTimeToMinutes(hhmm) {
  const m = String(hhmm || '').match(/^(\d{2}):(\d{2})$/);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

function cloneDefaultSettings() {
  return JSON.parse(JSON.stringify(DEFAULT_NOTIFICATION_SETTINGS));
}

function normalizeNotificationSettings(raw = {}, base = DEFAULT_NOTIFICATION_SETTINGS) {
  const current = base && typeof base === 'object' ? base : DEFAULT_NOTIFICATION_SETTINGS;
  const src = raw && typeof raw === 'object' ? raw : {};

  const srcCrit = src.criteria && typeof src.criteria === 'object' ? src.criteria : {};
  const baseCrit = current.criteria || DEFAULT_NOTIFICATION_SETTINGS.criteria;
  const normalizedCriteria = {};

  for (const key of CRITERIA_KEYS) {
    const baseItem = baseCrit[key] || DEFAULT_NOTIFICATION_SETTINGS.criteria[key];
    const inItem = srcCrit[key] && typeof srcCrit[key] === 'object' ? srcCrit[key] : {};
    const enabled = typeof inItem.enabled === 'boolean' ? inItem.enabled : Boolean(baseItem.enabled);
    if (key === 'lateStreak') {
      const rawThresh = inItem.threshold !== undefined ? Number(inItem.threshold) : Number(baseItem.threshold || 3);
      const threshold = Number.isFinite(rawThresh)
        ? Math.max(2, Math.min(31, Math.round(rawThresh)))
        : 3;
      normalizedCriteria[key] = { enabled, threshold };
    } else {
      normalizedCriteria[key] = { enabled };
    }
  }

  const srcAlerts = src.adminAlerts && typeof src.adminAlerts === 'object' ? src.adminAlerts : {};
  const baseAlerts = current.adminAlerts || DEFAULT_NOTIFICATION_SETTINGS.adminAlerts;
  const normalizedAlerts = {
    whatsappDisconnected: false, // Paused until WhatsApp integration is explicitly enabled
    attendanceUploaded: typeof srcAlerts.attendanceUploaded === 'boolean'
      ? srcAlerts.attendanceUploaded
      : Boolean(baseAlerts.attendanceUploaded),
    lockWarning: typeof srcAlerts.lockWarning === 'boolean'
      ? srcAlerts.lockWarning
      : Boolean(baseAlerts.lockWarning)
  };

  const srcSched = src.schedule && typeof src.schedule === 'object' ? src.schedule : {};
  const baseSched = current.schedule || DEFAULT_NOTIFICATION_SETTINGS.schedule;
  const candidateMode = String(srcSched.triggerMode || baseSched.triggerMode || 'after_update_delay').trim();
  const triggerMode = TRIGGER_MODES.has(candidateMode) ? candidateMode : 'after_update_delay';
  const rawDelay = srcSched.delayMinutes !== undefined ? Number(srcSched.delayMinutes) : Number(baseSched.delayMinutes);
  const delayMinutes = Number.isFinite(rawDelay) ? Math.max(0, Math.min(720, Math.round(rawDelay))) : 10;

  return {
    criteria: normalizedCriteria,
    adminAlerts: normalizedAlerts,
    schedule: {
      triggerMode,
      delayMinutes,
      scheduledTimeIst: normalizeTimeHhmm(srcSched.scheduledTimeIst, baseSched.scheduledTimeIst || '20:30'),
      skipSundaysHolidays: typeof srcSched.skipSundaysHolidays === 'boolean'
        ? srcSched.skipSundaysHolidays
        : Boolean(baseSched.skipSundaysHolidays),
      quietHoursEnabled: typeof srcSched.quietHoursEnabled === 'boolean'
        ? srcSched.quietHoursEnabled
        : Boolean(baseSched.quietHoursEnabled),
      quietStartIst: normalizeTimeHhmm(srcSched.quietStartIst, baseSched.quietStartIst || '21:00'),
      quietEndIst: normalizeTimeHhmm(srcSched.quietEndIst, baseSched.quietEndIst || '08:00')
    }
  };
}

function isWithinQuietHours(schedule = {}, nowDate = new Date()) {
  if (!schedule || !schedule.quietHoursEnabled) return false;
  const ist = getIstClockNow(nowDate);
  const startMin = parseTimeToMinutes(normalizeTimeHhmm(schedule.quietStartIst, '21:00'));
  const endMin = parseTimeToMinutes(normalizeTimeHhmm(schedule.quietEndIst, '08:00'));
  if (startMin === endMin) return false;
  if (startMin > endMin) {
    return ist.minutesOfDay >= startMin || ist.minutesOfDay < endMin;
  }
  return ist.minutesOfDay >= startMin && ist.minutesOfDay < endMin;
}

async function getNotificationSettings(orgKey = 'yashhonda') {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  if (getDatabaseMode() !== 'postgres') {
    const saved = mockStore.settingsByOrg.get(normalizedOrg);
    return saved ? normalizeNotificationSettings(saved) : cloneDefaultSettings();
  }

  try {
    const row = await queryOne(
      'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
      [normalizedOrg]
    );
    const saved = row && row.company_profile && row.company_profile.notification_settings;
    return saved ? normalizeNotificationSettings(saved) : cloneDefaultSettings();
  } catch (err) {
    console.error(`[notification-centre] Failed to load settings for "${normalizedOrg}":`, err.message);
    return cloneDefaultSettings();
  }
}

async function saveNotificationSettings(orgKey = 'yashhonda', partialPatch = {}, actor = 'Admin') {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const current = await getNotificationSettings(normalizedOrg);
  const merged = normalizeNotificationSettings(partialPatch, current);

  if (getDatabaseMode() !== 'postgres') {
    mockStore.settingsByOrg.set(normalizedOrg, merged);
    return merged;
  }

  await query(
    `INSERT INTO organizations (org_key, label, company_profile, updated_at)
     VALUES ($1, $2, jsonb_build_object('notification_settings', $3::jsonb), NOW())
     ON CONFLICT (org_key) DO UPDATE
       SET company_profile = COALESCE(organizations.company_profile, '{}'::jsonb) || jsonb_build_object('notification_settings', $3::jsonb),
           updated_at = NOW()`,
    [normalizedOrg, normalizedOrg === 'yashhonda' ? 'Yash Honda' : normalizedOrg, JSON.stringify(merged)]
  );

  await query(
    `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
     VALUES ($1, 'PWA_PUSH_SETTINGS_UPDATED', $2, 'notification_settings', $3::jsonb, NOW())`,
    [normalizedOrg, String(actor || 'Admin').slice(0, 100), JSON.stringify(merged)]
  ).catch(() => {});

  return merged;
}

async function recordAttendanceActivity(orgKey = 'yashhonda', atIso = new Date().toISOString()) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  if (getDatabaseMode() !== 'postgres') {
    mockStore.runtimeByOrg.set(normalizedOrg, { lastAttendanceUpdateAt: atIso });
    return;
  }

  await query(
    `UPDATE organizations
        SET company_profile = COALESCE(company_profile, '{}'::jsonb) || jsonb_build_object(
          'notification_runtime',
          COALESCE(company_profile->'notification_runtime', '{}'::jsonb) || jsonb_build_object('lastAttendanceUpdateAt', $2::text)
        ),
        updated_at = NOW()
      WHERE org_key = $1`,
    [normalizedOrg, atIso]
  ).catch(() => {});
}

async function appendPushAuditLog({ orgKey, action, actor = 'System', details = {} }) {
  if (getDatabaseMode() !== 'postgres') {
    const arr = mockStore.logsByOrg.get(orgKey) || [];
    arr.unshift({
      id: arr.length + 1,
      action,
      actor,
      details,
      created_at: new Date().toISOString()
    });
    mockStore.logsByOrg.set(orgKey, arr.slice(0, 50));
    return;
  }

  await query(
    `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
     VALUES ($1, $2, $3, 'pwa_push', $4::jsonb, NOW())`,
    [orgKey, String(action || 'PWA_PUSH_EVENT').slice(0, 80), String(actor || 'System').slice(0, 100), JSON.stringify(details)]
  ).catch(() => {});
}

async function listRecentPushLogs(orgKey = 'yashhonda', limit = 20) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 20));

  let rows = [];
  if (getDatabaseMode() !== 'postgres') {
    rows = (mockStore.logsByOrg.get(normalizedOrg) || []).slice(0, safeLimit);
  } else {
    rows = await select(
      `SELECT id, action, actor, details, created_at
         FROM audit_logs
        WHERE org_key = $1
          AND action LIKE 'PWA_PUSH_%'
          AND action <> 'PWA_PUSH_SETTINGS_UPDATED'
        ORDER BY created_at DESC
        LIMIT $2`,
      [normalizedOrg, safeLimit]
    ).catch(() => []);
  }

  return rows.map((row) => {
    const details = (row && row.details && typeof row.details === 'object') ? row.details : {};
    return {
      id: row.id,
      action: row.action,
      actor: row.actor || 'System',
      title: details.title || row.action.replace(/^PWA_PUSH_/, '').replace(/_/g, ' '),
      criterion: details.criterion || null,
      alertKey: details.alertKey || null,
      targetType: details.targetType || null,
      targetSummary: details.targetSummary || details.targetEmpKey || details.targetLocation || details.targetDept || details.targetRole || details.targetType || 'Audience',
      matchedCount: Number(details.matchedCount || 0),
      attempted: Number(details.attempted || 0),
      sent: Number(details.sent || 0),
      failed: Number(details.failed || 0),
      createdAt: row.created_at
    };
  });
}

function isLateCode(code) {
  const clean = String(code || '').trim().toUpperCase();
  return clean === 'LT' || /^LT-\d+$/.test(clean);
}

function isEarlyCode(code) {
  const clean = String(code || '').trim().toUpperCase();
  return clean === 'EG' || /^EG-\d+$/.test(clean);
}

function isHalfDayCode(code) {
  return String(code || '').trim().toUpperCase() === 'HD';
}

function isAbsentCode(code) {
  const clean = String(code || '').trim().toUpperCase();
  return clean === 'A' || clean === 'AB';
}

function getCriterionMeta(criterion) {
  switch (criterion) {
    case 'lateArrival':
      return { label: 'Late Arrival (Daily)', audienceLabel: 'Employee', url: '/?view=emp' };
    case 'lateStreak':
      return { label: 'Late Arrival Streak', audienceLabel: 'Employee + Admins', url: '/?view=emp' };
    case 'absentToday':
      return { label: 'Marked Absent Today', audienceLabel: 'Employee', url: '/?view=emp' };
    case 'earlyLogout':
      return { label: 'Early Logout', audienceLabel: 'Employee', url: '/?view=emp' };
    case 'halfDay':
      return { label: 'Half Day (HD)', audienceLabel: 'Employee', url: '/?view=emp' };
    default:
      return { label: criterion, audienceLabel: 'Employee', url: '/' };
  }
}

async function fetchHolidayContext(orgKey) {
  if (getDatabaseMode() !== 'postgres') {
    return { holidays: [], exceptions: [] };
  }
  const holidays = await select(
    "SELECT id, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, branch, is_active FROM org_holidays WHERE org_key = $1 AND is_active = TRUE",
    [orgKey]
  ).catch(() => []);
  const exceptions = await select(
    "SELECT id, name, TO_CHAR(exception_date, 'YYYY-MM-DD') AS exception_date, branch, exception_type, is_active FROM org_exception_days WHERE org_key = $1 AND is_active = TRUE",
    [orgKey]
  ).catch(() => []);
  return { holidays, exceptions };
}

function isDayBlockedForEmployee({ dateIso, dayOfWeek, empBranch = '', holidays = [], exceptions = [] }) {
  const resolution = resolveHolidayAndExceptionForDate({
    dateStr: dateIso,
    empBranch,
    holidays,
    exceptions,
    baseShift: null
  });
  if (resolution.isSpecialWorkingDay) return false;
  if (resolution.isHoliday) return true;
  return dayOfWeek === 0;
}

async function fetchEmployeeAttendanceSnapshot(orgKey, year, monthIdx) {
  if (getDatabaseMode() !== 'postgres') {
    return mockStore.attendanceSnapshotByOrg.get(`${orgKey}::${year}::${monthIdx}`) || [];
  }

  const empRows = await select(
    `SELECT emp_key, name, dept_name, loc, doj, extra_meta
       FROM org_employees
      WHERE org_key = $1`,
    [orgKey]
  );

  const attRows = await select(
    `SELECT emp_key, days, day_details
       FROM attendance_monthly
      WHERE org_key = $1 AND year = $2 AND month_idx = $3`,
    [orgKey, year, monthIdx]
  );

  const attMap = new Map();
  for (const a of attRows) {
    attMap.set(a.emp_key, { days: a.days || {}, dayDetails: a.day_details || {} });
  }

  return empRows.map((emp) => {
    const att = attMap.get(emp.emp_key) || { days: {}, dayDetails: {} };
    return {
      empKey: emp.emp_key,
      name: emp.name || emp.emp_key,
      dept: emp.dept_name || '',
      loc: emp.loc || '',
      role: (emp.extra_meta && emp.extra_meta.role) || 'Employee',
      doj: emp.doj,
      extraMeta: emp.extra_meta || {},
      days: att.days,
      dayDetails: att.dayDetails
    };
  });
}

function countMonthlyLateDaysUpTo(days = {}, maxDayNum = 31, { dojIso, leftIso, year, monthIdx }) {
  let count = 0;
  const monthStr = String(monthIdx + 1).padStart(2, '0');
  for (let d = 1; d <= maxDayNum; d++) {
    const code = days[String(d)];
    if (!isLateCode(code)) continue;
    const dIso = `${year}-${monthStr}-${String(d).padStart(2, '0')}`;
    if (dojIso && dIso < dojIso) continue;
    if (leftIso && dIso > leftIso) continue;
    count += 1;
  }
  return count;
}

function buildCriterionEmployeeMessage({ criterion, empName, dateIso, code, detail, lateCount, threshold }) {
  const nameLabel = resolveRecipientDisplayName(empName);
  const greeting = getIstGreeting();
  const formattedIn = detail && detail.inTime ? formatTimeDisplay12h(detail.inTime) : '';
  const formattedOut = detail && detail.outTime ? formatTimeDisplay12h(detail.outTime) : '';
  const inTime = formattedIn ? ` (Punch IN: ${formattedIn})` : '';
  const outTime = formattedOut ? ` (Punch OUT: ${formattedOut})` : '';

  switch (criterion) {
    case 'lateArrival':
      return {
        title: 'Late Arrival Alert',
        body: `${greeting} ${nameLabel}, your attendance for ${dateIso} is marked Late (${code})${inTime}. Please ensure timely check-ins.`
      };
    case 'lateStreak':
      return {
        title: 'Late Arrival Streak Alert',
        body: `${greeting} ${nameLabel}, you have reached ${lateCount} Late marks this month (threshold: ${threshold}).`
      };
    case 'absentToday':
      return {
        title: 'Marked Absent Today',
        body: `${greeting} ${nameLabel}, no biometric punch was recorded for ${dateIso}, so your attendance is marked Absent (A).`
      };
    case 'earlyLogout':
      return {
        title: 'Early Logout Alert',
        body: `${greeting} ${nameLabel}, an Early Go (${code}) was recorded on ${dateIso}${outTime}.`
      };
    case 'halfDay':
      return {
        title: 'Half Day (HD) Alert',
        body: `${greeting} ${nameLabel}, your attendance for ${dateIso} is marked Half Day (HD).`
      };
    default:
      return {
        title: 'Attendance Notification',
        body: `${greeting} ${nameLabel}, please check your attendance update for ${dateIso}.`
      };
  }
}

async function deliverWithOptionalDedup({ orgKey, empKey, eventType, dedupKey, subscriptions, payload }) {
  if (!subscriptions || subscriptions.length === 0) {
    return { attempted: 0, sent: 0, failed: 0, cleanedUp: 0, dedupSkipped: false };
  }

  if (dedupKey) {
    const acquired = await reserveDeliveryIdempotency(dedupKey, orgKey, empKey, eventType);
    if (!acquired) {
      return { attempted: 0, sent: 0, failed: 0, cleanedUp: 0, dedupSkipped: true };
    }
  }

  const res = await deliverPushToSubscriptions({ orgKey, subscriptions, payload });
  if (dedupKey) {
    await finalizeDeliveryCounts(dedupKey, res.sent || 0, res.failed || 0);
  }
  return {
    attempted: res.attempted || 0,
    sent: res.sent || 0,
    failed: res.failed || 0,
    cleanedUp: res.cleanedUp || 0,
    dedupSkipped: false
  };
}

/**
 * Evaluate a predefined criterion against attendance records and dispatch Web Push alerts.
 * mode: 'manual' ('Send Now' admin button) | 'auto' (automatic trigger rules).
 */
async function evaluateAndDispatchCriterion({
  orgKey = 'yashhonda',
  criterion,
  mode = 'manual',
  actor = 'Admin',
  settingsOverride = null,
  nowDate = new Date(),
  targetDateIso = null
}) {
  if (!CRITERIA_KEYS.includes(criterion)) {
    throw new Error(`Invalid notification criterion: ${criterion}`);
  }

  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const settings = settingsOverride || (await getNotificationSettings(normalizedOrg));
  const critConfig = settings.criteria[criterion] || {};

  if (mode === 'auto' && critConfig.enabled !== true) {
    return { ok: true, criterion, skipped: true, reason: 'rule_disabled', matchedCount: 0, attempted: 0, sent: 0, failed: 0 };
  }

  if (mode === 'auto' && isWithinQuietHours(settings.schedule, nowDate)) {
    return { ok: true, criterion, skipped: true, reason: 'quiet_hours', matchedCount: 0, attempted: 0, sent: 0, failed: 0 };
  }

  const ist = getIstClockNow(nowDate);
  let evalYear = ist.year;
  let evalMonthIdx = ist.monthIdx;
  let evalDayNum = ist.dayNum;
  let evalDayOfWeek = ist.dayOfWeek;
  let evalDateIso = ist.dateIso;

  if (targetDateIso && /^\d{4}-\d{2}-\d{2}$/.test(String(targetDateIso).trim())) {
    const clean = String(targetDateIso).trim();
    const [y, m, d] = clean.split('-').map(Number);
    const utcDt = new Date(Date.UTC(y, m - 1, d));
    evalYear = y;
    evalMonthIdx = m - 1;
    evalDayNum = d;
    evalDayOfWeek = utcDt.getUTCDay();
    evalDateIso = clean;
  }

  const { holidays, exceptions } = settings.schedule.skipSundaysHolidays
    ? await fetchHolidayContext(normalizedOrg)
    : { holidays: [], exceptions: [] };

  const snapshot = await fetchEmployeeAttendanceSnapshot(normalizedOrg, evalYear, evalMonthIdx);
  const threshold = Number(settings.criteria.lateStreak?.threshold || 3);
  const dayKey = String(evalDayNum);

  const matched = [];
  for (const emp of snapshot) {
    const empWithMeta = { ...emp.extraMeta, status: emp.extraMeta?.status, terminated: emp.extraMeta?.terminated };
    const inactive = isEmployeeInactive(empWithMeta);
    const leftIso = getEmployeeLeftDateIso(empWithMeta);
    const dojIso = normalizeDateIso(emp.doj || emp.extraMeta?.doj);

    if (inactive && !leftIso) continue;
    if (leftIso && isDateAfterExit(evalDateIso, empWithMeta)) continue;
    if (dojIso && evalDateIso < dojIso) continue;

    if (mode === 'auto' && settings.schedule.skipSundaysHolidays) {
      if (isDayBlockedForEmployee({ dateIso: evalDateIso, dayOfWeek: evalDayOfWeek, empBranch: emp.loc, holidays, exceptions })) {
        continue;
      }
    }

    const code = emp.days[dayKey];
    const detail = emp.dayDetails[dayKey] || null;
    if (criterion === 'lateArrival' && isLateCode(code)) {
      matched.push({ emp, code: String(code).trim().toUpperCase(), detail });
    } else if (criterion === 'earlyLogout' && isEarlyCode(code)) {
      matched.push({ emp, code: String(code).trim().toUpperCase(), detail });
    } else if (criterion === 'halfDay' && isHalfDayCode(code)) {
      matched.push({ emp, code: 'HD', detail });
    } else if (criterion === 'absentToday' && isAbsentCode(code)) {
      matched.push({ emp, code: String(code).trim().toUpperCase(), detail });
    } else if (criterion === 'lateStreak') {
      const lateCount = countMonthlyLateDaysUpTo(emp.days, evalDayNum, {
        dojIso,
        leftIso,
        year: evalYear,
        monthIdx: evalMonthIdx
      });
      if (lateCount >= threshold) {
        matched.push({ emp, code: String(code || '').trim().toUpperCase(), detail, lateCount });
      }
    }
  }

  if (matched.length === 0) {
    return {
      ok: true,
      criterion,
      dateIso: evalDateIso,
      matchedCount: 0,
      attempted: 0,
      sent: 0,
      failed: 0,
      message: `No active employees matched "${getCriterionMeta(criterion).label}" for ${evalDateIso}.`
    };
  }

  const meta = getCriterionMeta(criterion);
  const respectSkipSundays = mode === 'auto' && Boolean(settings.schedule.skipSundaysHolidays);
  let totalAttempted = 0;
  let totalSent = 0;
  let totalFailed = 0;
  let totalCleanedUp = 0;
  const adminStreakEmpNotices = [];

  for (const item of matched) {
    const empSubs = await fetchRawSubscriptionsForAudience({
      orgKey: normalizedOrg,
      targetType: 'employee',
      targetEmpKey: item.emp.empKey,
      respectSkipSundays
    });

    const msg = buildCriterionEmployeeMessage({
      criterion,
      empName: item.emp.name,
      dateIso: evalDateIso,
      code: item.code,
      detail: item.detail,
      lateCount: item.lateCount,
      threshold
    });

    const critDedupKey = mode === 'auto'
      ? `auto_crit:${criterion}:${normalizedOrg}:${item.emp.empKey}:${evalDateIso}`
      : '';
    const empRes = await deliverWithOptionalDedup({
      orgKey: normalizedOrg,
      empKey: item.emp.empKey,
      eventType: `crit_${criterion}`,
      dedupKey: critDedupKey || null,
      subscriptions: empSubs,
      payload: {
        title: msg.title,
        body: msg.body,
        url: meta.url,
        tag: `yash-honda-${criterion}-${evalDateIso}-${item.emp.empKey}`,
        renotify: mode === 'manual',
        requireInteraction: criterion === 'lateStreak',
        data: { type: 'criterion', criterion, empKey: item.emp.empKey, dateIso: evalDateIso }
      }
    });

    if (!empRes.dedupSkipped) {
      await recordEmployeeNotification({
        orgKey: normalizedOrg,
        empKey: item.emp.empKey,
        channel: 'push',
        category: 'criterion',
        eventKey: critDedupKey,
        title: msg.title,
        body: msg.body,
        actor: mode === 'manual' ? actor : 'AutoScheduler',
        status: empRes.sent > 0 ? 'Delivered' : (empRes.attempted === 0 ? 'Logged' : 'Failed'),
        meta: { criterion, code: item.code, dateIso: evalDateIso }
      });
    }

    totalAttempted += empRes.attempted;
    totalSent += empRes.sent;
    totalFailed += empRes.failed;
    totalCleanedUp += empRes.cleanedUp;

    if (criterion === 'lateStreak') {
      adminStreakEmpNotices.push(item);
    }
  }

  // Late Arrival Streak also escalates to Admins (never HR/Staff)
  if (criterion === 'lateStreak' && adminStreakEmpNotices.length > 0) {
    const adminSubs = await fetchRawSubscriptionsForAudience({
      orgKey: normalizedOrg,
      targetType: 'admins',
      respectSkipSundays
    });

    if (adminSubs.length > 0) {
      if (mode === 'auto') {
        for (const item of adminStreakEmpNotices) {
          const adminRes = await deliverWithOptionalDedup({
            orgKey: normalizedOrg,
            empKey: `ADMIN_${item.emp.empKey}`,
            eventType: 'crit_lateStreak_admin',
            dedupKey: `auto_crit:lateStreakAdmin:${normalizedOrg}:${item.emp.empKey}:${evalDateIso}`,
            subscriptions: adminSubs,
            payload: {
              title: 'Admin Alert: Late Streak Threshold Reached',
              body: `${item.emp.name} (${item.lateCount} Lates this month) reached the ${threshold}-late streak rule.`,
              url: '/?view=attendance',
              tag: `yash-honda-admin-streak-${evalDateIso}-${item.emp.empKey}`,
              requireInteraction: true,
              data: { type: 'criterion_admin', criterion: 'lateStreak', empKey: item.emp.empKey, dateIso: evalDateIso }
            }
          });
          totalAttempted += adminRes.attempted;
          totalSent += adminRes.sent;
          totalFailed += adminRes.failed;
          totalCleanedUp += adminRes.cleanedUp;
        }
      } else {
        const preview = adminStreakEmpNotices.slice(0, 3).map(x => `${x.emp.name} (${x.lateCount})`).join(', ');
        const suffix = adminStreakEmpNotices.length > 3 ? ` +${adminStreakEmpNotices.length - 3} more` : '';
        const adminRes = await deliverWithOptionalDedup({
          orgKey: normalizedOrg,
          empKey: 'ADMIN_STREAK',
          eventType: 'crit_lateStreak_admin',
          dedupKey: null,
          subscriptions: adminSubs,
          payload: {
            title: 'Admin Alert: Late Streak Summary',
            body: `${adminStreakEmpNotices.length} employee(s) reached ${threshold}+ Lates this month: ${preview}${suffix}.`,
            url: '/?view=attendance',
            tag: `yash-honda-admin-streak-manual-${Date.now()}`,
            renotify: true,
            requireInteraction: true,
            data: { type: 'criterion_admin', criterion: 'lateStreak', dateIso: evalDateIso }
          }
        });
        totalAttempted += adminRes.attempted;
        totalSent += adminRes.sent;
        totalFailed += adminRes.failed;
        totalCleanedUp += adminRes.cleanedUp;
      }
    }
  }

  if (mode === 'manual' || totalAttempted > 0) {
    await appendPushAuditLog({
      orgKey: normalizedOrg,
      action: mode === 'manual' ? 'PWA_PUSH_CRITERIA_MANUAL' : 'PWA_PUSH_CRITERIA_AUTO',
      actor,
      details: {
        title: `${meta.label}${mode === 'manual' ? ' (Manual)' : ' (Auto)'}`,
        criterion,
        dateIso: evalDateIso,
        targetType: criterion === 'lateStreak' ? 'employee+admins' : 'employee',
        targetSummary: `${matched.length} matched (${meta.audienceLabel})`,
        matchedCount: matched.length,
        attempted: totalAttempted,
        sent: totalSent,
        failed: totalFailed,
        cleanedUp: totalCleanedUp
      }
    });
  }

  return {
    ok: true,
    criterion,
    dateIso: evalDateIso,
    matchedCount: matched.length,
    attempted: totalAttempted,
    sent: totalSent,
    failed: totalFailed,
    cleanedUp: totalCleanedUp,
    message: totalAttempted === 0
      ? `Matched ${matched.length} employee(s) for "${meta.label}", but none currently have an active subscribed device.`
      : `Sent ${totalSent} push notification(s) across ${matched.length} matched employee(s).`
  };
}

/**
 * Send Admin-only system alert (`attendanceUploaded` | `lockWarning`) if enabled.
 * Strictly routes to Admin / Owner / CEO / Super_Admin subscriptions — NEVER HR or regular staff.
 */
async function dispatchAdminSystemAlert({
  orgKey = 'yashhonda',
  alertKey,
  title,
  body,
  url = '/?view=attendance',
  dedupKey = null,
  actor = 'System'
}) {
  if (!ADMIN_ALERT_KEYS.includes(alertKey)) {
    return { ok: false, skipped: true, reason: 'invalid_alert_key' };
  }
  if (alertKey === 'whatsappDisconnected') {
    return { ok: true, skipped: true, reason: 'whatsapp_paused' };
  }

  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const settings = await getNotificationSettings(normalizedOrg);
  if (!settings.adminAlerts || settings.adminAlerts[alertKey] !== true) {
    return { ok: true, skipped: true, reason: 'rule_disabled', attempted: 0, sent: 0 };
  }

  const adminSubs = await fetchRawSubscriptionsForAudience({
    orgKey: normalizedOrg,
    targetType: 'admins',
    respectSkipSundays: false
  });

  if (!adminSubs || adminSubs.length === 0) {
    return { ok: true, skipped: false, attempted: 0, sent: 0, failed: 0 };
  }

  const res = await deliverWithOptionalDedup({
    orgKey: normalizedOrg,
    empKey: `SYSTEM_${alertKey.toUpperCase()}`,
    eventType: `admin_alert_${alertKey}`,
    dedupKey,
    subscriptions: adminSubs,
    payload: {
      title,
      body,
      url,
      tag: dedupKey || `yash-honda-${alertKey}-${Date.now()}`,
      renotify: !dedupKey,
      requireInteraction: true,
      data: { type: 'admin_system_alert', alertKey }
    }
  });

  if (res.attempted > 0) {
    await appendPushAuditLog({
      orgKey: normalizedOrg,
      action: 'PWA_PUSH_ADMIN_ALERT',
      actor,
      details: {
        title,
        alertKey,
        targetType: 'admins',
        targetSummary: 'Admins Only (Not HR)',
        attempted: res.attempted,
        sent: res.sent,
        failed: res.failed
      }
    });
  }

  return { ok: true, ...res };
}

async function runEnabledAutoCriteriaForOrg({ orgKey, settings, nowDate = new Date() }) {
  const results = {};
  for (const criterion of CRITERIA_KEYS) {
    if (settings.criteria[criterion]?.enabled !== true) continue;
    try {
      results[criterion] = await evaluateAndDispatchCriterion({
        orgKey,
        criterion,
        mode: 'auto',
        actor: 'AutoScheduler',
        settingsOverride: settings,
        nowDate
      });
    } catch (err) {
      console.error(`[notification-centre] Auto rule "${criterion}" failed for "${orgKey}":`, err.message);
      results[criterion] = { ok: false, error: err.message };
    }
  }
  return results;
}

/**
 * Trigger immediate auto-rules cleanly right after biometric reconciliation finishes.
 */
async function triggerAutoCriteriaAfterReconcile({ orgKey = 'yashhonda', nowDate = new Date() }) {
  try {
    const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
    await recordAttendanceActivity(normalizedOrg, new Date(nowDate).toISOString());

    const settings = await getNotificationSettings(normalizedOrg);
    if (settings.schedule.triggerMode !== 'immediate') {
      return { ok: true, skipped: true, reason: `mode_${settings.schedule.triggerMode}` };
    }
    return await runEnabledAutoCriteriaForOrg({ orgKey: normalizedOrg, settings, nowDate });
  } catch (err) {
    console.error('[notification-centre] Immediate reconcile trigger error:', err.message);
    return { ok: false, error: err.message };
  }
}

/**
 * Background scheduler tick (runs every 60s when Postgres is active).
 * Respects triggerMode (`after_update_delay`, `scheduled_time`, `immediate`),
 * delayMinutes, scheduledTimeIst, quiet hours, and skipSundaysHolidays.
 */
async function processScheduledAutoAlerts(nowDate = new Date()) {
  if (getDatabaseMode() !== 'postgres') {
    return { ok: true, skipped: true, reason: 'non_postgres_mode' };
  }

  try {
    const orgRows = await select('SELECT org_key, company_profile FROM organizations');
    const ist = getIstClockNow(nowDate);
    const nowMs = (nowDate instanceof Date ? nowDate.getTime() : Date.now());
    const summary = {};

    for (const row of orgRows) {
      const orgKey = row.org_key;
      const profile = (row.company_profile && typeof row.company_profile === 'object') ? row.company_profile : {};
      const settings = normalizeNotificationSettings(profile.notification_settings || {});

      const anyRuleEnabled = CRITERIA_KEYS.some(k => settings.criteria[k]?.enabled === true);
      if (!anyRuleEnabled) continue;

      if (isWithinQuietHours(settings.schedule, nowDate)) continue;

      const mode = settings.schedule.triggerMode;
      let shouldRun = false;

      if (mode === 'immediate') {
        shouldRun = true;
      } else if (mode === 'scheduled_time') {
        const targetMin = parseTimeToMinutes(settings.schedule.scheduledTimeIst);
        if (ist.minutesOfDay >= targetMin) {
          shouldRun = true;
        }
      } else if (mode === 'after_update_delay') {
        const runtime = profile.notification_runtime || {};
        const lastUpdateIso = runtime.lastAttendanceUpdateAt;
        if (lastUpdateIso) {
          const updateMs = new Date(lastUpdateIso).getTime();
          if (Number.isFinite(updateMs)) {
            const updateIst = getIstClockNow(new Date(updateMs));
            const delayMs = Number(settings.schedule.delayMinutes || 0) * 60 * 1000;
            if (updateIst.dateIso === ist.dateIso && (nowMs - updateMs) >= delayMs) {
              shouldRun = true;
            }
          }
        }
      }

      if (shouldRun) {
        summary[orgKey] = await runEnabledAutoCriteriaForOrg({ orgKey, settings, nowDate });
      }
    }

    return { ok: true, processedOrgs: Object.keys(summary).length, summary };
  } catch (err) {
    console.error('[notification-centre] Scheduled tick error:', err.message);
    return { ok: false, error: err.message };
  }
}

module.exports = {
  CRITERIA_KEYS,
  ADMIN_ALERT_KEYS,
  DEFAULT_NOTIFICATION_SETTINGS,
  getIstClockNow,
  normalizeTimeHhmm,
  parseTimeToMinutes,
  normalizeNotificationSettings,
  isWithinQuietHours,
  isLateCode,
  isEarlyCode,
  isHalfDayCode,
  isAbsentCode,
  fetchHolidayContext,
  isDayBlockedForEmployee,
  fetchEmployeeAttendanceSnapshot,
  countMonthlyLateDaysUpTo,
  getNotificationSettings,
  saveNotificationSettings,
  recordAttendanceActivity,
  appendPushAuditLog,
  listRecentPushLogs,
  evaluateAndDispatchCriterion,
  dispatchAdminSystemAlert,
  triggerAutoCriteriaAfterReconcile,
  processScheduledAutoAlerts,
  mockStore,
  resetMockNotificationStore
};
