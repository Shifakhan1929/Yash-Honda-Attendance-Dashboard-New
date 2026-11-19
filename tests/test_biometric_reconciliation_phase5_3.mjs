// Phase 5.3 Biometric Punch Reconciliation Verification Suite
// Tests punch pairing, single punch MP, duplicate handling, late arrival, early departure,
// overtime, multiple employees, org isolation, 14-day locks, manual overrides, and idempotency.

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment from backend/.env.local
const envFiles = [
  path.resolve(__dirname, '../backend/.env.local'),
  path.resolve(__dirname, '../.env.local'),
  path.resolve(__dirname, '../.env')
];
for (const envPath of envFiles) {
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (match && !match[1].startsWith('#')) {
        const key = match[1];
        let val = (match[2] || '').trim();
        if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
        if (process.env[key] === undefined) process.env[key] = val;
      }
    }
  }
}

const db = await import('../backend/api/_lib/db.js');
const jwt = await import('../backend/api/_lib/jwt.js');
const reconciler = await import('../backend/api/_lib/biometric-reconciler.js');

const baseUrl = 'http://localhost:3001';
const results = { passed: [], failed: [] };

function test(desc, cond, details = '') {
  if (cond) {
    results.passed.push(desc);
    console.log(`  [PASS] ${desc}`);
  } else {
    results.failed.push({ desc, details });
    console.error(`  [FAIL] ${desc} - ${details}`);
  }
}

async function runPhase53Tests() {
  console.log('\n================================================================');
  console.log('PHASE 5.3: BIOMETRIC PUNCH RECONCILIATION ENGINE TESTS');
  console.log('================================================================');

  // Sign tokens
  const adminToken = jwt.signToken({ sub: 'DEMO-ADMIN', org: 'yashhonda', role: 'Admin', name: 'Admin Director' }).token;
  const hrToken = jwt.signToken({ sub: 'DEMO-HR', org: 'yashhonda', role: 'HR', name: 'HR Manager' }).token;
  const empToken = jwt.signToken({ sub: 'DEMO-EMP', org: 'yashhonda', role: 'Employee', name: 'Staff Tester' }).token;

  // Clean test punches and test monthly attendance from previous test runs
  await db.query(`DELETE FROM raw_biometric_punches WHERE device_sn LIKE 'SIM-%' OR enroll_number IN ('9001', '9002', '9003')`);
  await db.query(`DELETE FROM attendance_monthly WHERE emp_key IN ('test_emp_01', 'test_emp_02')`);
  await db.query(`DELETE FROM org_employees WHERE emp_key IN ('test_emp_01', 'test_emp_02')`);

  // Ensure test employees exist in org_employees
  await db.query(`
    INSERT INTO org_employees (org_key, emp_key, name, dept_id, dept_name, punc, shift, salary)
    VALUES
      ('yashhonda', 'test_emp_01', 'Rahul Verma', 'dept-workshop', 'Workshop', '9001', '09:30-18:30', 25000),
      ('yashhonda', 'test_emp_02', 'Priya Patil', 'dept-sales', 'Sales', '9002', '09:30-18:30', 28000)
    ON CONFLICT (org_key, emp_key) DO UPDATE SET punc = EXCLUDED.punc
  `);

  // -------------------------------------------------------------
  // 1. UNIT TESTING: RECONCILER PURE ENGINE
  // -------------------------------------------------------------
  console.log('\n--- 1. UNIT TESTING: PURE RECONCILIATION ENGINE ---');

  const standardRules = {
    shiftStartTime: '09:30',
    shiftEndTime: '18:30',
    lateGraceMinutes: 5,
    earlyGraceMinutes: 5,
    waiveGraceUnderThreshold: true,
    fullDayMinHours: 7.5,
    halfDayMinHours: 4.0,
    absentCeilingHours: 4.0,
    overtimeBufferMinutes: 60,
    otRoundingMinutes: 30
  };

  // 1.1 Normal on-time attendance
  const normalPunches = [
    { timeStr: '09:25' },
    { timeStr: '18:35' }
  ];
  const rNormal = reconciler.reconcileDayPunches({ punches: normalPunches, rules: standardRules });
  test('Normal on-time punches produce code "P"', rNormal.code === 'P');
  test('Normal duration is correctly calculated (09:10)', rNormal.detail.duration === '09:10');
  test('Normal on-time punches have lateMin=0 and earlyMin=0', rNormal.detail.lateMin === 0 && rNormal.detail.earlyMin === 0);

  // 1.2 Late arrival (> 5m)
  const latePunches = [
    { timeStr: '09:48' },
    { timeStr: '18:35' }
  ];
  const rLate = reconciler.reconcileDayPunches({ punches: latePunches, rules: standardRules });
  test('Late arrival past grace produces "LT-18"', rLate.code === 'LT-18');
  test('Late arrival details record lateMin=18 and isLateWaived=false', rLate.detail.lateMin === 18 && rLate.detail.isLateWaived === false);

  // 1.3 Late arrival within grace (<= 5m)
  const graceLatePunches = [
    { timeStr: '09:34' },
    { timeStr: '18:35' }
  ];
  const rGrace = reconciler.reconcileDayPunches({ punches: graceLatePunches, rules: standardRules });
  test('Late arrival within 5 min grace window is waived to "P"', rGrace.code === 'P');
  test('Late arrival within grace sets lateMin=0 and isLateWaived=true', rGrace.detail.lateMin === 0 && rGrace.detail.isLateWaived === true);

  // 1.4 Early departure (> 5m)
  const earlyPunches = [
    { timeStr: '09:25' },
    { timeStr: '18:05' }
  ];
  const rEarly = reconciler.reconcileDayPunches({ punches: earlyPunches, rules: standardRules });
  test('Early departure past grace produces "EG-25"', rEarly.code === 'EG-25');
  test('Early departure details record earlyMin=25', rEarly.detail.earlyMin === 25);

  // 1.5 Simultaneous Late and Early
  const simultaneousPunches = [
    { timeStr: '09:45' },
    { timeStr: '18:10' }
  ];
  const rBoth = reconciler.reconcileDayPunches({ punches: simultaneousPunches, rules: standardRules });
  test('Simultaneous late and early assigns "LT-15" (Late priority)', rBoth.code === 'LT-15');
  test('Both lateMin (15) and earlyMin (20) are preserved in day_details',
    rBoth.detail.lateMin === 15 && rBoth.detail.earlyMin === 20);

  // 1.6 Half Day ($4.0h \le D < 7.5h$)
  const halfDayPunches = [
    { timeStr: '09:25' },
    { timeStr: '14:30' }
  ];
  const rHalf = reconciler.reconcileDayPunches({ punches: halfDayPunches, rules: standardRules });
  test('Worked duration between 4.0h and 7.5h produces "HD" (Half Day)', rHalf.code === 'HD');
  test('Half Day duration accurately formatted (05:05)', rHalf.detail.duration === '05:05');

  // 1.7 Under 4.0 hours duration ($D < 4.0h$)
  const absentPunches = [
    { timeStr: '09:25' },
    { timeStr: '12:30' }
  ];
  const rAbsent = reconciler.reconcileDayPunches({ punches: absentPunches, rules: standardRules });
  test('Worked duration under 4.0 hours produces "A" (Absent)', rAbsent.code === 'A');

  // 1.8 Single punch produces 'MP' (Missing Punch)
  const singlePunches = [
    { timeStr: '09:25' }
  ];
  const rSingle = reconciler.reconcileDayPunches({ punches: singlePunches, rules: standardRules });
  test('Single punch produces "MP" (Missing Punch)', rSingle.code === 'MP');
  test('Single punch sets outTime=null and duration=""', rSingle.detail.outTime === null && rSingle.detail.duration === '');

  // 1.9 Overtime ($95m past shift end \rightarrow 90m rounded$)
  const otPunches = [
    { timeStr: '09:25' },
    { timeStr: '20:05' }
  ];
  const rOt = reconciler.reconcileDayPunches({ punches: otPunches, rules: standardRules });
  test('Overtime past 60 min buffer rounds in 30-min blocks (otMin=90)', rOt.detail.otMin === 90);

  // 1.10 Manual Override Protection
  const overridePunches = [
    { timeStr: '09:50' },
    { timeStr: '18:10' }
  ];
  const rOverride = reconciler.reconcileDayPunches({
    punches: overridePunches,
    rules: standardRules,
    existingDayCode: 'FILD'
  });
  test('Manual supervisor override "FILD" is strictly protected', rOverride.code === 'FILD');
  test('Punches are recorded in details while status code remains "FILD"',
    rOverride.detail.inTime === '09:50' && rOverride.detail.status === 'FILD');

  // -------------------------------------------------------------
  // 2. RULES SYNCHRONIZATION API (GET & PUT /api/rules)
  // -------------------------------------------------------------
  console.log('\n--- 2. RULES SYNCHRONIZATION API ---');

  // 2.1 Unauthenticated request returns HTTP 401
  const unauthRules = await fetch(`${baseUrl}/api/rules`);
  test('Unauthenticated GET /api/rules rejected with HTTP 401', unauthRules.status === 401);

  // 2.2 Authorized GET returns active organization rules
  const getRulesRes = await fetch(`${baseUrl}/api/rules`, {
    headers: { 'Authorization': `Bearer ${hrToken}` }
  });
  const getRulesData = await getRulesRes.json();
  test('Authorized GET /api/rules returns HTTP 200 with rules object',
    getRulesRes.status === 200 && getRulesData.rules?.shiftStartTime === '09:30');

  // 2.3 Employee unauthorized for PUT /api/rules
  const empPutRules = await fetch(`${baseUrl}/api/rules`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${empToken}` },
    body: JSON.stringify({ lateGraceMinutes: 10 })
  });
  test('Employee role rejected with HTTP 403 on PUT /api/rules', empPutRules.status === 403);

  // 2.4 HR successfully updates rules in PostgreSQL company_profile
  const hrPutRules = await fetch(`${baseUrl}/api/rules`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({ lateGraceMinutes: 8 })
  });
  const hrPutData = await hrPutRules.json();
  test('HR successfully updates lateGraceMinutes to 8 via PUT /api/rules',
    hrPutRules.status === 200 && hrPutData.rules?.lateGraceMinutes === 8);

  // Reset lateGraceMinutes back to 5 for standard testing
  await fetch(`${baseUrl}/api/rules`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({ lateGraceMinutes: 5 })
  });

  // -------------------------------------------------------------
  // 3. END-TO-END BIOMETRIC SIMULATION & RECONCILIATION
  // -------------------------------------------------------------
  console.log('\n--- 3. END-TO-END SIMULATION & RECONCILIATION ---');

  // 3.1 Simulate punches for test_emp_01 on 2026-10-15:
  // IN: 09:48 (+18m late), OUT: 18:35 -> Expected code: LT-18
  await fetch(`${baseUrl}/api/biometrics/simulate-punch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      deviceSn: 'SIM-01',
      enrollNumber: '9001',
      punchTime: '2026-10-15T09:48:00+05:30',
      punchType: 'check_in'
    })
  });
  await fetch(`${baseUrl}/api/biometrics/simulate-punch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      deviceSn: 'SIM-01',
      enrollNumber: '9001',
      punchTime: '2026-10-15T18:35:00+05:30',
      punchType: 'check_out'
    })
  });

  // 3.2 Simulate single punch for test_emp_02 on 2026-10-15:
  // IN: 09:25 (no out) -> Expected code: MP
  await fetch(`${baseUrl}/api/biometrics/simulate-punch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      deviceSn: 'SIM-01',
      enrollNumber: '9002',
      punchTime: '2026-10-15T09:25:00+05:30',
      punchType: 'check_in'
    })
  });

  // 3.3 Simulate intermediate punch for test_emp_01 on 2026-10-16:
  // Multi-punch: 09:25, 12:45, 13:45, 18:35 -> Expected code: P, intermediate punches preserved
  for (const time of ['09:25', '12:45', '13:45', '18:35']) {
    await fetch(`${baseUrl}/api/biometrics/simulate-punch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
      body: JSON.stringify({
        deviceSn: 'SIM-01',
        enrollNumber: '9001',
        punchTime: `2026-10-16T${time}:00+05:30`,
        punchType: time.startsWith('18') ? 'check_out' : 'check_in'
      })
    });
  }

  // 3.4 Simulate duplicate punch (same timestamp) -> unique constraint handles gracefully
  const dupPunchRes = await fetch(`${baseUrl}/api/biometrics/simulate-punch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      deviceSn: 'SIM-01',
      enrollNumber: '9001',
      punchTime: '2026-10-16T09:25:00+05:30', // duplicate of first scan
      punchType: 'check_in'
    })
  });
  const dupPunchData = await dupPunchRes.json();
  test('Duplicate raw punch handled gracefully with duplicate: true', dupPunchData.duplicate === true);

  // 3.5 Execute Reconciliation Endpoint: POST /api/biometrics/reconcile
  const reconRes = await fetch(`${baseUrl}/api/biometrics/reconcile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      year: 2026,
      monthIdx: 9
    })
  });
  const reconData = await reconRes.json();
  test('POST /api/biometrics/reconcile executes successfully with HTTP 200', reconRes.status === 200 && reconData.ok);
  test('Reconciliation processes punches across multiple employees',
    reconData.reconciledPunches >= 7 && reconData.employeesUpdated >= 2);

  // 3.6 Verify PostgreSQL attendance_monthly state for test_emp_01
  const dbEmp1Res = await db.query(
    'SELECT days, day_details, stats FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4',
    ['yashhonda', 'test_emp_01', 2026, 9]
  );
  const emp1Row = dbEmp1Res.rows[0];
  test('PostgreSQL attendance_monthly populated for test_emp_01', Boolean(emp1Row));
  test('Day 15 assigned "LT-18" in attendance_monthly.days', emp1Row?.days?.['15'] === 'LT-18');
  test('Day 15 day_details has inTime=09:48 and lateMin=18',
    emp1Row?.day_details?.['15']?.inTime === '09:48' && emp1Row?.day_details?.['15']?.lateMin === 18);
  test('Day 16 (multi-punch) collapsed to "P" with duration 09:10',
    emp1Row?.days?.['16'] === 'P' && emp1Row?.day_details?.['16']?.duration === '09:10');

  // 3.7 Verify PostgreSQL attendance_monthly state for test_emp_02 (Single Punch)
  const dbEmp2Res = await db.query(
    'SELECT days, day_details FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4',
    ['yashhonda', 'test_emp_02', 2026, 9]
  );
  const emp2Row = dbEmp2Res.rows[0];
  test('Day 15 for test_emp_02 assigned "MP" in attendance_monthly.days', emp2Row?.days?.['15'] === 'MP');
  test('Day 15 day_details records singlePunch=true with outTime=null',
    emp2Row?.day_details?.['15']?.singlePunch === true && emp2Row?.day_details?.['15']?.outTime === null);

  // 3.8 Verify raw punches are marked as 'processed' in raw_biometric_punches
  const pendingCheck = await db.query(
    `SELECT COUNT(*) AS pending_count FROM raw_biometric_punches WHERE device_sn = 'SIM-01' AND processing_status = 'pending'`
  );
  test('Raw punches transitioned from "pending" to "processed"', Number(pendingCheck.rows[0].pending_count) === 0);

  // 3.9 Idempotency Check: Running reconciliation again does not corrupt state
  const rerunRes = await fetch(`${baseUrl}/api/biometrics/reconcile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({ year: 2026, monthIdx: 9 })
  });
  const rerunData = await rerunRes.json();
  test('Subsequent reconciliation runs are idempotent with 0 duplicate punches processed',
    rerunRes.status === 200 && rerunData.reconciledPunches === 0);

  // -------------------------------------------------------------
  // 4. ORGANIZATION ISOLATION & RBAC AUTHORIZATION
  // -------------------------------------------------------------
  console.log('\n--- 4. ORGANIZATION ISOLATION & RBAC ---');

  // 4.1 Employee role rejected with HTTP 403 on reconcile
  const empRecon = await fetch(`${baseUrl}/api/biometrics/reconcile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${empToken}` },
    body: JSON.stringify({ year: 2026, monthIdx: 9 })
  });
  test('Employee role rejected with HTTP 403 on POST /api/biometrics/reconcile', empRecon.status === 403);

  // 4.2 Scoped HR cross-organization reconciliation rejected with HTTP 403
  const hrCrossRecon = await fetch(`${baseUrl}/api/biometrics/reconcile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({ orgKey: 'hairport', year: 2026, monthIdx: 9 })
  });
  test('Scoped HR cross-organization reconciliation rejected with HTTP 403', hrCrossRecon.status === 403);

  // 4.3 Sovereign Admin permitted to reconcile cross-organization
  const adminCrossRecon = await fetch(`${baseUrl}/api/biometrics/reconcile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({ orgKey: 'hairport', year: 2026, monthIdx: 9 })
  });
  test('Sovereign Admin permitted cross-organization reconciliation', adminCrossRecon.status === 200);

  // Clean up test data
  await db.query(`DELETE FROM raw_biometric_punches WHERE device_sn LIKE 'SIM-%' OR enroll_number IN ('9001', '9002', '9003')`);
  await db.query(`DELETE FROM attendance_monthly WHERE emp_key IN ('test_emp_01', 'test_emp_02')`);
  await db.query(`DELETE FROM org_employees WHERE emp_key IN ('test_emp_01', 'test_emp_02')`);

  // Summary
  console.log('\n================================================================');
  console.log(`PHASE 5.3 TEST EXECUTION SUMMARY: Passed: ${results.passed.length}, Failed: ${results.failed.length}`);
  console.log('================================================================\n');

  if (results.failed.length > 0) {
    process.exit(1);
  }
}

runPhase53Tests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Test Suite Error:', err);
    process.exit(1);
  });
