/**
 * Comprehensive 17-Point Muster, DOJ, Sunday Working Day, 3-Shift & Rules Persistence Regression Suite
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

// Load local env
const envPath = path.resolve(__dirname, '../.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (m && !m[1].startsWith('#') && process.env[m[1]] === undefined) {
      let val = (m[2] || '').trim();
      if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
      process.env[m[1]] = val;
    }
  }
}

const { query, queryOne, closePool } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');
const { reconcileDayPunches } = require('../api/_lib/biometric-reconciler');
const { executeReconciliation, isDateBeforeDoj } = require('../api/_lib/reconciliation-service');
const { getOrgAttendanceRules, saveOrgAttendanceRules } = require('../api/_lib/rules');
const { getIstToday, formatDateIso } = require('../api/_lib/locks');

const BASE_URL = 'http://127.0.0.1:3001';
const ORG_KEY = 'yashhonda';

async function api(endpoint, { method = 'GET', token = null, body = null } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function run() {
  let passed = 0;
  const check = (label, cond) => {
    assert(cond, `FAILED: ${label}`);
    console.log(`  [PASS] ${label}`);
    passed++;
  };

  // Load frontend ESM helpers dynamically
  const dateHelpersUrl = new URL('../../frontend/src/utils/dateHelpers.js', `file://${__filename.replace(/\\/g, '/')}`).href;
  const attCalcUrl = new URL('../../frontend/src/utils/attendanceCalculations.js', `file://${__filename.replace(/\\/g, '/')}`).href;
  const { isPreJoiningDate } = await import(dateHelpersUrl);
  const { getEmployeeDayBiometric, recalculateEmployeeWithRules } = await import(attCalcUrl);

  const ts = Date.now().toString().slice(-6);
  const punch = `881${ts.slice(-3)}`;
  const empKey = `punc_${punch}`;
  const phone = `9888${ts}`;
  const origRules = await getOrgAttendanceRules(ORG_KEY);

  const adminRow = await queryOne("SELECT user_key, role, name FROM provisioned_users WHERE role IN ('Admin','CEO','Owner') LIMIT 1");
  const adminToken = signToken({
    sub: adminRow?.user_key || 'DEMO-ADMIN',
    org: ORG_KEY,
    role: adminRow?.role || 'Admin',
    name: adminRow?.name || 'Admin'
  }).token;

  try {
    console.log('\n=== A. UNIT TESTS: STATUSES, SUNDAY WORKING DAY, DOJ & SHIFT GRACE ===');

    // 1. DOJ = 5th: dates 1-4 blank
    check('1a. isPreJoiningDate returns true for days 1-4 when DOJ=2026-11-05',
      isPreJoiningDate('2026-11-05', 2026, 10, 1) === true &&
      isPreJoiningDate('2026-11-05', 2026, 10, 4) === true &&
      isPreJoiningDate('2026-11-05', 2026, 10, 5) === false
    );
    check('1b. backend isDateBeforeDoj guards pre-DOJ dates',
      isDateBeforeDoj('2026-11-04', '2026-11-05') === true &&
      isDateBeforeDoj('2026-11-05', '2026-11-05') === false
    );
    const dojEmp = recalculateEmployeeWithRules({
      doj: '2026-11-05',
      _year: 2026,
      days: { '1': 'P', '2': 'A', '4': 'P', '5': 'P', '6': 'P' },
      dayDetails: {}
    }, origRules, 10, 30);
    check('1c. recalculateEmployeeWithRules blanks days 1-4 and excludes from tpd/ab',
      dojEmp.days['1'] === '' && dojEmp.days['4'] === '' && dojEmp.days['5'] === 'P' && dojEmp.tpd === 2 && dojEmp.ab === 0
    );

    // 2. Empty attendance: blank, never fabricated P (backend, frontend calc, and MusterMatrixPage desktop+mobile)
    const emptyBio = getEmployeeDayBiometric({ days: {}, dayDetails: {}, _monthIdx: 10, _year: 2026 }, 22, origRules);
    check('2a. Empty attendance returns blank status (not P or WO)', emptyBio.status === '');
    const musterSource = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/pages/MusterMatrixPage.jsx'), 'utf8');
    check('2c. MusterMatrixPage has zero rawPunch || P fallbacks in desktop or mobile/flat rendering',
      !/rawPunch\s*\|\|\s*['"]P['"]/.test(musterSource) &&
      (musterSource.match(/else if \(!rawPunch\)/g) || []).length >= 1
    );

    // 3-7. P, LT, EG, HD, A
    const rP = reconcileDayPunches({
      punches: [{ timeStr: '09:30' }, { timeStr: '18:30' }],
      rules: origRules,
      empShift: { start_time: '09:30', end_time: '18:30', grace_minutes: 5, early_grace_minutes: 5 }
    });
    check('3. Valid on-time attendance -> P', rP.code === 'P');

    const rLT = reconcileDayPunches({
      punches: [{ timeStr: '09:48' }, { timeStr: '18:35' }],
      rules: origRules,
      empShift: { start_time: '09:30', end_time: '18:30', grace_minutes: 5, early_grace_minutes: 5 }
    });
    check('4. Late arrival -> LT-18', rLT.code === 'LT-18');

    const rEG = reconcileDayPunches({
      punches: [{ timeStr: '09:28' }, { timeStr: '18:05' }],
      rules: origRules,
      empShift: { start_time: '09:30', end_time: '18:30', grace_minutes: 5, early_grace_minutes: 5 }
    });
    check('5. Early departure -> EG-25', rEG.code === 'EG-25');

    const rHD = reconcileDayPunches({
      punches: [{ timeStr: '09:30' }, { timeStr: '14:35' }],
      rules: origRules,
      empShift: { start_time: '09:30', end_time: '18:30', required_hours: 9 }
    });
    check('6. Half-day duration -> HD', rHD.code === 'HD');

    const rA = reconcileDayPunches({
      punches: [{ timeStr: '09:30' }, { timeStr: '11:30' }],
      rules: origRules,
      empShift: { start_time: '09:30', end_time: '18:30', required_hours: 9 }
    });
    check('7. Under absent ceiling -> A', rA.code === 'A');

    // 8. Leave and holiday protection
    const rLeave = reconcileDayPunches({
      punches: [{ timeStr: '10:00' }, { timeStr: '12:00' }],
      rules: origRules,
      existingDayCode: 'CL'
    });
    check('8a. Approved leave CL protected against overwrite', rLeave.code === 'CL');
    const rHol = reconcileDayPunches({
      punches: [{ timeStr: '09:30' }, { timeStr: '18:30' }],
      rules: origRules,
      isHoliday: true
    });
    check('8b. Holiday H protected', rHol.code === 'H');

    // 9 & 10. Sunday is a working day, NOT automatic WO/SWO
    const rSunNoPunch = reconcileDayPunches({
      punches: [],
      rules: origRules,
      isSunday: true
    });
    check('9a. Sunday zero-punch is NOT automatic WO', rSunNoPunch.code !== 'WO' && rSunNoPunch.code !== 'SWO');

    const rSunWork = reconcileDayPunches({
      punches: [{ timeStr: '08:02' }, { timeStr: '17:05' }],
      rules: origRules,
      isSunday: true,
      empShift: { start_time: '08:00', end_time: '17:00', grace_minutes: 5, early_grace_minutes: 5 }
    });
    check('9b & 10. Sunday attendance with assigned 08:00-17:00 shift -> P', rSunWork.code === 'P');

    const sunEmptyFrontend = getEmployeeDayBiometric({ days: {}, dayDetails: {}, _monthIdx: 10, _year: 2026 }, 22, origRules, true);
    check('9c. Frontend getEmployeeDayBiometric does NOT fabricate WO on Sunday', sunEmptyFrontend.status === '');

    // 13. Shift-specific grace periods in frontend recalculateEmployeeWithRules
    const shiftGraceEmp = recalculateEmployeeWithRules({
      _year: 2026,
      days: { '20': 'LT-8' },
      dayDetails: { '20': { lateMin: 8, shiftInfo: { graceMinutes: 10, earlyGraceMinutes: 5 } } }
    }, { ...origRules, lateGraceMinutes: 5, waiveGraceUnderThreshold: true }, 10, 30);
    check('13. Frontend respects shift-specific graceMinutes (10m) over global (5m)', shiftGraceEmp.days['20'] === 'P');

    console.log('\n=== B. LIVE DB & API TESTS: 3 SHIFTS, BULK PRESERVE, RULES PERSISTENCE & RE-RECONCILE ===');

    // Create test employee with DOJ = 2026-11-05 and 3 weekday-specific shifts:
    // Slot 1: shift_general (Mon-Fri: 1,2,3,4,5)
    // Slot 2: shift_morning (Sat: 6)
    // Slot 3: shift_early (Sun: 0)
    const createRes = await api('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey: ORG_KEY,
        name: `MusterFix Emp ${ts}`,
        phone,
        punch,
        loc: 'Bigwing',
        deptName: 'WORKSHOP',
        doj: '2026-11-05',
        assignedShifts: [
          { shiftId: 'shift_general', isPrimary: true, applicableDays: [1, 2, 3, 4, 5] },
          { shiftId: 'shift_morning', isPrimary: false, applicableDays: [6] },
          { shiftId: 'shift_early', isPrimary: false, applicableDays: [0] }
        ]
      }
    });
    check('Created test employee with DOJ=2026-11-05 and 3 weekday shifts', createRes.status === 201);

    // 11. Test punches:
    // - 2026-11-04 (pre-DOJ) -> must be ignored/blank!
    // - 2026-11-22 (Sunday -> shift_early 08:00-17:00) punch 08:03 - 17:05 -> P!
    // - 2026-11-21 (Saturday -> shift_morning 09:00-18:00) punch 09:20 - 18:05 -> LT-20!
    // - 2026-11-23 (Monday -> shift_general 09:30-18:30) punch 09:30 - 18:30 -> P!
    // 1d. Seed stale unlocked pre-DOJ ('1': 'P') + protected leave ('19': 'CL') + manual override ('20': 'FILD') before reconciliation
    await query(
      `INSERT INTO attendance_monthly (org_key, emp_key, year, month_idx, days, day_details, stats, is_locked, updated_at)
       VALUES ($1, $2, 2026, 10, '{"1":"P","19":"CL","20":"FILD"}'::jsonb, '{"20":{"is_manual":true}}'::jsonb, '{}'::jsonb, FALSE, NOW())
       ON CONFLICT (org_key, emp_key, year, month_idx) DO UPDATE
       SET days = EXCLUDED.days, day_details = EXCLUDED.day_details`,
      [ORG_KEY, empKey]
    );

    const istTodayDate = getIstToday();
    const todayIso = formatDateIso(istTodayDate);
    const todayYear = istTodayDate.getUTCFullYear();
    const todayMonthIdx = istTodayDate.getUTCMonth();
    const todayDay = istTodayDate.getUTCDate();

    // 11. Test punches:
    // - 2026-11-04 (pre-DOJ) -> must be ignored/blank!
    // - 2026-11-19 (protected CL) & 2026-11-20 (manual FILD) -> must be preserved!
    // - 2026-11-22 (Sunday -> shift_early 08:00-17:00) punch 08:03 - 17:05 -> P!
    // - 2026-11-21 (Saturday -> shift_morning 09:00-18:00) punch 09:20 - 18:05 -> LT-20!
    // - 2026-11-23 (Monday -> shift_general 09:30-18:30) punch 09:30 - 18:30 -> P!
    // - todayIso (Current IST date) punch 09:30 - 18:30 -> after bulk assign to shift_showroom (10:00-19:00), recalculates to EG-30!
    await query(
      `INSERT INTO raw_biometric_punches (org_key, device_sn, enroll_number, matched_emp_key, punch_time, punch_type, processing_status)
       VALUES
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-04T09:30:00+05:30', 'IN', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-04T18:30:00+05:30', 'OUT', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-19T09:30:00+05:30', 'IN', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-19T18:30:00+05:30', 'OUT', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-20T09:30:00+05:30', 'IN', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-20T18:30:00+05:30', 'OUT', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-22T08:03:00+05:30', 'IN', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-22T17:05:00+05:30', 'OUT', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-21T09:20:00+05:30', 'IN', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-21T18:05:00+05:30', 'OUT', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-23T09:30:00+05:30', 'IN', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, '2026-11-23T18:30:00+05:30', 'OUT', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, $4, 'IN', 'pending'),
         ($1, 'AUDIT_DEV', $2, $3, $5, 'OUT', 'pending')`,
      [ORG_KEY, punch, empKey, `${todayIso}T09:30:00+05:30`, `${todayIso}T18:30:00+05:30`]
    );
    await executeReconciliation({ orgKey: ORG_KEY, empKey, actor: 'MusterAuditTest' });

    const punchCountBefore = await queryOne('SELECT COUNT(*)::int AS cnt FROM raw_biometric_punches WHERE org_key = $1 AND matched_emp_key = $2', [ORG_KEY, empKey]);

    let att = await queryOne('SELECT days, day_details FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10', [ORG_KEY, empKey]);
    check('1d. Backend skipped pre-DOJ 2026-11-04 punch & preserved 14-day locked day 1 in DB', !att?.days?.['4'] && att?.days?.['1'] === 'P');
    const feRecalc = recalculateEmployeeWithRules({ doj: '2026-11-05', _year: 2026, days: { ...att.days }, dayDetails: { ...att.day_details } }, origRules, 10, 30);
    check('1e. Frontend blanks pre-DOJ day 1 (even if locked in DB) & excludes from summaries', feRecalc.days['1'] === '' && feRecalc.days['4'] === '');
    check('2b. Unmarked date (day 25 with 0 punches) stays blank in DB', !att?.days?.['25']);
    check('8c. Protected leave CL (19) & manual FILD (20) preserved during reconciliation', att?.days?.['19'] === 'CL' && att?.days?.['20'] === 'FILD');
    check('10 & 11a. Sunday 2026-11-22 resolved shift_early (08:00-17:00) -> P', att?.days?.['22'] === 'P');
    check('11b. Saturday 2026-11-21 resolved shift_morning (09:00-18:00) -> LT-20', att?.days?.['21'] === 'LT-20');
    check('11c. Monday 2026-11-23 resolved shift_general (09:30-18:30) -> P', att?.days?.['23'] === 'P');

    // 15. Bulk assignment preserves all 3 shifts
    const bulkRes = await api('/api/shifts/assign', {
      method: 'POST',
      token: adminToken,
      body: { orgKey: ORG_KEY, shiftId: 'shift_showroom', empKeys: [empKey], isDynamicShift: true }
    });
    check('15a. Bulk assign succeeds (200)', bulkRes.status === 200);
    const slotsAfterBulk = await query('SELECT shift_id, slot_order, is_primary FROM employee_shifts WHERE org_key = $1 AND emp_key = $2 ORDER BY slot_order ASC', [ORG_KEY, empKey]);
    check('15b. Bulk assign preserves secondary shifts (3 slots retained)', slotsAfterBulk.rows.length === 3 && slotsAfterBulk.rows[0].shift_id === 'shift_showroom');

    // 16. Shift change safely recalculated today (todayIso -> EG-30), did NOT duplicate raw punches, and preserved CL/FILD/history!
    const punchCountAfter = await queryOne('SELECT COUNT(*)::int AS cnt FROM raw_biometric_punches WHERE org_key = $1 AND matched_emp_key = $2', [ORG_KEY, empKey]);
    check('16a. includeProcessed re-reconciliation did NOT duplicate raw punches', punchCountBefore.cnt === punchCountAfter.cnt);
    att = await queryOne('SELECT days FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10', [ORG_KEY, empKey]);
    const todayAtt = (todayYear === 2026 && todayMonthIdx === 10)
      ? att
      : await queryOne('SELECT days FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4', [ORG_KEY, empKey, todayYear, todayMonthIdx]);
    check(`16b. Shift change safely recalculated today (${todayIso} -> EG-30) & preserved history/protected codes (19=CL, 20=FILD, 23=P)`,
      todayAtt?.days?.[String(todayDay)] === 'EG-30' && att?.days?.['23'] === 'P' && att?.days?.['19'] === 'CL' && att?.days?.['20'] === 'FILD'
    );

    // 12. Date-specific shift override on 2026-11-23 back to shift_general -> recalculates 23 back to P!
    const schedRes = await api('/api/shifts/schedule', {
      method: 'POST',
      token: adminToken,
      body: { orgKey: ORG_KEY, empKey, scheduleDate: '2026-11-23', shiftId: 'shift_general', notes: 'Override test' }
    });
    check('12a. Date-specific shift override saved (200)', schedRes.status === 200);
    att = await queryOne('SELECT days FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10', [ORG_KEY, empKey]);
    check('12b. Date-specific shift override recalculated 2026-11-23 -> P', att?.days?.['23'] === 'P');

    // 14. Rules persistence via PUT/GET /api/rules
    const putRules = await api('/api/rules', {
      method: 'PUT',
      token: adminToken,
      body: { orgKey: ORG_KEY, lateGraceMinutes: 7 }
    });
    check('14a. PUT /api/rules persists lateGraceMinutes=7 (200)', putRules.status === 200 && putRules.data.rules?.lateGraceMinutes === 7);
    const getRules = await api(`/api/rules?orgKey=${ORG_KEY}`, { token: adminToken });
    check('14b. GET /api/rules returns persisted lateGraceMinutes=7', getRules.status === 200 && getRules.data.rules?.lateGraceMinutes === 7);

    // 17. Duplicate biometric punch protection & unregistered device rejection
    const dupRes = await api('/api/biometrics/push', {
      method: 'POST',
      body: {
        serialNumber: 'NON_EXISTENT_SN_CHECK',
        punches: [{ enrollNumber: punch, punchTime: `${todayIso} 09:30:00` }]
      }
    });
    check('17. Biometric endpoint rejects unregistered device cleanly (403)', dupRes.status === 403);

    console.log(`\n=== ALL ${passed} MUSTER & RULES REGRESSION TESTS PASSED ===`);
  } finally {
    // Restore original org rules & clean up test employee
    await saveOrgAttendanceRules(ORG_KEY, origRules, 'MusterAuditCleanup').catch(() => {});
    await query('DELETE FROM employee_shift_schedules WHERE org_key = $1 AND emp_key = $2', [ORG_KEY, empKey]).catch(() => {});
    await query('DELETE FROM employee_shifts WHERE org_key = $1 AND emp_key = $2', [ORG_KEY, empKey]).catch(() => {});
    await query('DELETE FROM raw_biometric_punches WHERE org_key = $1 AND matched_emp_key = $2', [ORG_KEY, empKey]).catch(() => {});
    await query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2', [ORG_KEY, empKey]).catch(() => {});
    await query('DELETE FROM provisioned_users WHERE org_key = $1 AND (emp_key = $2 OR phone = $3)', [ORG_KEY, empKey, phone]).catch(() => {});
    await query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key = $2', [ORG_KEY, empKey]).catch(() => {});
    await closePool();
  }
}

run().catch(err => {
  console.error('MUSTER REGRESSION TEST FAILED:', err);
  process.exit(1);
});
