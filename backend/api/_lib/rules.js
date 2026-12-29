/**
 * Server-Side Authoritative Attendance Rules Module
 *
 * Implements authoritative business rules for attendance calculation and payroll:
 * - Shift timings (start/end, scheduled hours, lunch break)
 * - Punctuality grace windows and automatic grace waiving
 * - Half-day, full-day, and absenteeism working hour thresholds
 * - Overtime buffer and 30-minute rounding policies
 * - Multi-tier progressive monthly late penalty salary deductions
 * - Per-organization persistence via PostgreSQL organizations.company_profile.attendance_rules
 * - Parity verified against frontend constants.js and RulesContext.jsx
 */

const { queryOne: pgQueryOne, query: pgQuery } = require('./db');

const DEFAULT_ATTENDANCE_RULES = {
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
  newJoinerDays: 60,
  singlePunchPolicy: 'MP', // Today's temporary status: 'P' | 'HD' | 'A' | 'MP'
  singlePunchPastDayPolicy: 'MP', // Past days (end of day / no punch-out): 'MP' | 'A' | 'HD' | 'P'
  duplicatePunchMinutes: 15,
  singlePunchPolicyByBranch: {},
  singlePunchPolicyByShift: {},
  departmentShifts: {},
  shiftHourThresholds: {}
};

function sanitizeShiftHourThresholds(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const cleaned = {};
  for (const [k, val] of Object.entries(raw)) {
    const keyNum = parseFloat(String(k).replace(/h$/i, '').trim());
    if (!Number.isFinite(keyNum) || keyNum <= 0 || keyNum > 24 || !val || typeof val !== 'object') continue;
    const normKey = String(Math.round(keyNum * 100) / 100);
    const entry = {};
    for (const field of ['absentCeilingHours', 'halfDayMinHours', 'fullDayMinHours']) {
      const n = Number(val[field]);
      if (val[field] !== '' && val[field] !== null && val[field] !== undefined && Number.isFinite(n) && n > 0 && n <= 24) {
        entry[field] = Math.round(n * 10000) / 10000;
      }
    }
    if (Object.keys(entry).length > 0) {
      cleaned[normKey] = entry;
    }
  }
  return cleaned;
}

/**
 * Fetch the authoritative attendance rules for an organization.
 * Reads from organizations.company_profile.attendance_rules in PostgreSQL.
 * If not customized, safely returns DEFAULT_ATTENDANCE_RULES.
 *
 * @param {string} orgKey
 * @returns {Promise<Object>}
 */
async function getOrgAttendanceRules(orgKey) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();

  try {
    const row = await pgQueryOne(
      'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
      [normalizedOrg]
    );

    if (row && row.company_profile && typeof row.company_profile.attendance_rules === 'object') {
      return {
        ...DEFAULT_ATTENDANCE_RULES,
        ...row.company_profile.attendance_rules
      };
    }
  } catch (err) {
    console.error(`[rules] Failed to fetch organization rules for "${normalizedOrg}":`, err.message);
  }

  return { ...DEFAULT_ATTENDANCE_RULES };
}

/**
 * Save customized attendance rules to PostgreSQL organizations.company_profile.
 *
 * @param {string} orgKey
 * @param {Object} updatedRules
 * @param {string} [actor='Admin']
 * @returns {Promise<Object>}
 */
async function saveOrgAttendanceRules(orgKey, updatedRules, actor = 'Admin') {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const currentRules = await getOrgAttendanceRules(normalizedOrg);
  const sanitizedPayload = { ...updatedRules };
  if (Object.prototype.hasOwnProperty.call(sanitizedPayload, 'shiftHourThresholds')) {
    sanitizedPayload.shiftHourThresholds = sanitizeShiftHourThresholds(sanitizedPayload.shiftHourThresholds);
  }
  if (Object.prototype.hasOwnProperty.call(sanitizedPayload, 'duplicatePunchMinutes')) {
    const dpm = Number(sanitizedPayload.duplicatePunchMinutes);
    sanitizedPayload.duplicatePunchMinutes = Number.isFinite(dpm) ? Math.max(1, Math.min(60, Math.round(dpm))) : 15;
  }
  if (Object.prototype.hasOwnProperty.call(sanitizedPayload, 'singlePunchPastDayPolicy')) {
    const sppd = String(sanitizedPayload.singlePunchPastDayPolicy || 'MP').trim().toUpperCase();
    sanitizedPayload.singlePunchPastDayPolicy = ['P', 'HD', 'A', 'MP'].includes(sppd) ? sppd : 'MP';
  }
  const mergedRules = { ...currentRules, ...sanitizedPayload };

  // Fetch current profile to preserve non-rules metadata
  const row = await pgQueryOne(
    'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
    [normalizedOrg]
  );

  const existingProfile = (row && row.company_profile && typeof row.company_profile === 'object')
    ? row.company_profile
    : {};

  const updatedProfile = {
    ...existingProfile,
    attendance_rules: mergedRules
  };

  await pgQuery(
    `INSERT INTO organizations (org_key, label, company_profile, updated_at)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (org_key) DO UPDATE
       SET company_profile = $3::jsonb,
           updated_at = NOW()`,
    [normalizedOrg, normalizedOrg === 'yashhonda' ? 'Yash Honda' : normalizedOrg, JSON.stringify(updatedProfile)]
  );

  // Insert audit trail
  await pgQuery(
    `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
     VALUES ($1, 'ATTENDANCE_RULES_UPDATED', $2, 'attendance_rules', $3::jsonb, NOW())`,
    [normalizedOrg, String(actor).slice(0, 100), JSON.stringify(updatedRules)]
  ).catch(() => {});

  return mergedRules;
}

module.exports = {
  DEFAULT_ATTENDANCE_RULES,
  getOrgAttendanceRules,
  saveOrgAttendanceRules
};
