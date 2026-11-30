// Phase 5.5 Frontend/Dashboard Integration with PostgreSQL Attendance Data Test Suite
// Verifies full local flow: Device Push -> Raw Ledger -> Reconcile Engine ->
// PostgreSQL attendance_monthly -> State API -> OrgStore Context ->
// Dashboard, Muster Matrix, Employee Portal, and Attendance Reports.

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
const { recalculateEmployeeWithRules, getEmployeeDayBiometric } = await import('../frontend/src/utils/attendanceCalculations.js');
const { calculateEmployeePayslip } = await import('../frontend/src/utils/payslipEngine.js');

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

async function runPhase55Tests() {
  console.log('\n================================================================');
  console.log('PHASE 5.5: DASHBOARD INTEGRATION & END-TO-END FLOW TESTS');
  console.log('================================================================');

  const adminToken = jwt.signToken({
    sub: 'test_admin_55',
    userKey: 'test_admin_55',
    orgKey: 'yashhonda',
    name: 'Test Admin 5.5',
    role: 'Admin',
    mustChangePassword: false
  }).token;

  const hairportAdminToken = jwt.signToken({
    sub: 'test_hairport_admin_55',
    userKey: 'test_hairport_admin_55',
    orgKey: 'hairport',
    name: 'Hairport Admin 5.5',
    role: 'Admin',
    mustChangePassword: false
  }).token;

  const staffTokenEmp1 = jwt.signToken({
    sub: 'user_aarav_55',
    userKey: 'user_aarav_55',
    empKey: 'test_emp_5501',
    orgKey: 'yashhonda',
    name: 'Aarav Patil',
    punch: '5501',
    role: 'Employee',
    mustChangePassword: false
  }).token;

  // 1. Clean test fixtures from prior runs
  await db.query(`DELETE FROM raw_biometric_punches WHERE device_sn IN ('DEV-55-BIOMAX', 'DEV-55-HAIRPORT')`);
  await db.query(`DELETE FROM biometric_devices WHERE serial_number IN ('DEV-55-BIOMAX', 'DEV-55-HAIRPORT')`);
  await db.query(`DELETE FROM attendance_monthly WHERE emp_key IN ('test_emp_5501', 'test_emp_5502', 'test_emp_5503', 'test_emp_5599')`);
  await db.query(`DELETE FROM org_employees WHERE emp_key IN ('test_emp_5501', 'test_emp_5502', 'test_emp_5503', 'test_emp_5599')`);
  await db.query(`DELETE FROM provisioned_users WHERE user_key IN ('test_admin_55', 'test_hairport_admin_55', 'user_aarav_55')`);

  try {
    // 2. Set up test employees in org_employees
    await db.query(`
      INSERT INTO org_employees (org_key, emp_key, sl, punc, name, dept_id, dept_name, desig, loc, salary, created_at, updated_at)
      VALUES 
        ('yashhonda', 'test_emp_5501', 101, '5501', 'Aarav Patil', 'dept_workshop', 'Workshop', 'Technician', 'WS', 22000, NOW(), NOW()),
        ('yashhonda', 'test_emp_5502', 102, '5502', 'Neha Kulkarni', 'dept_sales', 'Sales', 'Sales Advisor', 'RW', 26000, NOW(), NOW()),
        ('yashhonda', 'test_emp_5503', 103, '5503', 'Rohan Joshi', 'dept_workshop', 'Workshop', 'Service Advisor', 'WS', 26000, NOW(), NOW()),
        ('hairport',  'test_emp_5599', 201, '5599', 'Pooja Nair', 'dept_salon', 'Salon', 'Senior Stylist', 'Aundh', 30000, NOW(), NOW())
    `);

    // 2.b Set up test users in provisioned_users for authentication
    await db.query(`
      INSERT INTO provisioned_users (user_key, org_key, emp_key, name, phone, punch, role, role_key, must_change_password, created_at, updated_at)
      VALUES
        ('test_admin_55', 'yashhonda', '', 'Test Admin 5.5', '9890005501', '', 'Admin', 'Admin', false, NOW(), NOW()),
        ('test_hairport_admin_55', 'hairport', '', 'Hairport Admin 5.5', '9890005502', '', 'Admin', 'Admin', false, NOW(), NOW()),
        ('user_aarav_55', 'yashhonda', 'test_emp_5501', 'Aarav Patil', '9890005503', '5501', 'Employee', 'Employee', false, NOW(), NOW())
    `);

    // 3. Register biometric terminals in biometric_devices
    await db.query(`
      INSERT INTO biometric_devices (device_id, org_key, device_name, device_type, serial_number, location_name, status, is_simulated, created_at, updated_at)
      VALUES 
        ('dev_55_biomax',   'yashhonda', 'Workshop BioMax BM60W', 'biomax', 'DEV-55-BIOMAX', 'Workshop Main Gate', 'active', true, NOW(), NOW()),
        ('dev_55_hairport', 'hairport',  'Hairport Salon Terminal', 'biomax', 'DEV-55-HAIRPORT', 'Salon Reception', 'active', true, NOW(), NOW())
    `);

    // 4. Ingest punches via Step 5.4 REST Push API (POST /api/biometrics/push)
    console.log('\n--- Step A: Ingest Punches via Hardware Push API (/api/biometrics/push) ---');

    // Employee 1: Normal full day attendance on 2026-10-15 (IN 09:28, OUT 18:32)
    const pushEmp1Res = await fetch(`${baseUrl}/api/biometrics/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serialNumber: 'DEV-55-BIOMAX',
        punches: [
          { enrollNumber: '5501', punchTime: '2026-10-15 09:28:00', punchType: 'check_in' },
          { enrollNumber: '5501', punchTime: '2026-10-15 18:32:00', punchType: 'check_out' }
        ]
      })
    });
    const pushEmp1Data = await pushEmp1Res.json();
    test('Push normal attendance punches (Emp 1)', pushEmp1Res.status === 200 && pushEmp1Data.insertedCount === 2);

    // Test duplicate punch ingestion
    const pushDupRes = await fetch(`${baseUrl}/api/biometrics/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serialNumber: 'DEV-55-BIOMAX',
        punches: [
          { enrollNumber: '5501', punchTime: '2026-10-15 09:28:00', punchType: 'check_in' }
        ]
      })
    });
    const pushDupData = await pushDupRes.json();
    test('Deduplicate identical punch event', pushDupData.insertedCount === 0 && pushDupData.duplicateCount === 1);

    // Employee 1: Late arrival on 2026-10-16 (IN 10:05, OUT 18:35) -> 35 mins late
    const pushLateRes = await fetch(`${baseUrl}/api/biometrics/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serialNumber: 'DEV-55-BIOMAX',
        punches: [
          { enrollNumber: '5501', punchTime: '2026-10-16 10:05:00', punchType: 'check_in' },
          { enrollNumber: '5501', punchTime: '2026-10-16 18:35:00', punchType: 'check_out' }
        ]
      })
    });
    const pushLateData = await pushLateRes.json();
    test('Push late arrival punches (Emp 1, Day 16)', pushLateData.insertedCount === 2);

    // Employee 2: Missing punch (Single punch only) on 2026-10-15 (IN 09:30)
    const pushMpRes = await fetch(`${baseUrl}/api/biometrics/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serialNumber: 'DEV-55-BIOMAX',
        punches: [
          { enrollNumber: '5502', punchTime: '2026-10-15 09:30:00', punchType: 'check_in' }
        ]
      })
    });
    const pushMpData = await pushMpRes.json();
    test('Push single punch for Missing Punch scenario (Emp 2)', pushMpData.insertedCount === 1);

    // Employee 2: Multiple intermediate punches on 2026-10-16 (09:25, 13:02, 13:40, 18:40)
    const pushMultiRes = await fetch(`${baseUrl}/api/biometrics/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serialNumber: 'DEV-55-BIOMAX',
        punches: [
          { enrollNumber: '5502', punchTime: '2026-10-16 09:25:00', punchType: 'check_in' },
          { enrollNumber: '5502', punchTime: '2026-10-16 13:02:00', punchType: 'break_out' },
          { enrollNumber: '5502', punchTime: '2026-10-16 13:40:00', punchType: 'break_in' },
          { enrollNumber: '5502', punchTime: '2026-10-16 18:40:00', punchType: 'check_out' }
        ]
      })
    });
    const pushMultiData = await pushMultiRes.json();
    test('Push multiple intermediate punches (Emp 2, Day 16)', pushMultiData.insertedCount === 4);

    // Hairport Employee: Punch for org isolation test
    const pushHairportRes = await fetch(`${baseUrl}/api/biometrics/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serialNumber: 'DEV-55-HAIRPORT',
        punches: [
          { enrollNumber: '5599', punchTime: '2026-10-15 10:00:00', punchType: 'check_in' },
          { enrollNumber: '5599', punchTime: '2026-10-15 19:00:00', punchType: 'check_out' }
        ]
      })
    });
    const pushHairportData = await pushHairportRes.json();
    test('Push punch to separate organization (Hairport)', pushHairportData.insertedCount === 2);

    // 5. Trigger Punch Reconciliation (POST /api/biometrics/reconcile)
    console.log('\n--- Step B: Trigger Punch Reconciliation Engine (/api/biometrics/reconcile) ---');
    const recRes = await fetch(`${baseUrl}/api/biometrics/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        year: 2026,
        monthIdx: 9
      })
    });
    const recData = await recRes.json();
    if (!recData.ok) {
      console.error('Reconciliation error response:', recRes.status, recData);
    }
    test('Reconciliation executed successfully', recRes.status === 200 && recData.ok === true);

    // Punches are projected either at push time (auto-reconcile) or by this
    // explicit call; Step C below verifies the resulting attendance rows.
    const autoReconciledAtPush = [pushLateData, pushMpData, pushMultiData, pushHairportData]
      .some((d) => d && d.autoReconciled === true);
    test('Reconciliation covered every pushed punch',
      autoReconciledAtPush || Number(recData.reconciledPunches || 0) >= 8,
      `autoReconciledAtPush=${autoReconciledAtPush} reconciledPunches=${recData.reconciledPunches}`);
    test('Reconciliation updated employees',
      autoReconciledAtPush || Number(recData.employeesUpdated || 0) >= 2,
      `autoReconciledAtPush=${autoReconciledAtPush} employeesUpdated=${recData.employeesUpdated}`);

    // Also reconcile hairport
    await fetch(`${baseUrl}/api/biometrics/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${hairportAdminToken}`
      },
      body: JSON.stringify({ orgKey: 'hairport', year: 2026, monthIdx: 9 })
    });

    // 6. Inspect attendance_monthly in PostgreSQL
    console.log('\n--- Step C: Inspect PostgreSQL attendance_monthly Records ---');
    const attEmp1 = await db.queryOne(`
      SELECT * FROM attendance_monthly WHERE org_key = 'yashhonda' AND emp_key = 'test_emp_5501' AND year = 2026 AND month_idx = 9
    `);
    test('Emp 1 attendance_monthly row exists', Boolean(attEmp1));
    test('Emp 1 Day 15 is Present (P)', attEmp1?.days && attEmp1.days['15'] === 'P');
    test('Emp 1 Day 15 day_details has IN and OUT times', attEmp1?.day_details?.['15']?.inTime === '09:28' && attEmp1?.day_details?.['15']?.outTime === '18:32');
    test('Emp 1 Day 16 is Late Arrival', attEmp1?.days && attEmp1.days['16'].startsWith('LT'));
    test('Emp 1 Day 16 late minutes recorded', attEmp1?.day_details?.['16']?.lateMin === 35);

    const attEmp2 = await db.queryOne(`
      SELECT * FROM attendance_monthly WHERE org_key = 'yashhonda' AND emp_key = 'test_emp_5502' AND year = 2026 AND month_idx = 9
    `);
    test('Emp 2 attendance_monthly row exists', Boolean(attEmp2));
    test('Emp 2 Day 15 is Single Punch -> MP', attEmp2?.days && attEmp2.days['15'] === 'MP');
    test('Emp 2 Day 15 day_details has IN time but null OUT time', attEmp2?.day_details?.['15']?.inTime === '09:30' && attEmp2?.day_details?.['15']?.outTime === null);
    test('Emp 2 Day 16 multi-punch: First=IN (09:25), Last=OUT (18:40)', 
      attEmp2?.day_details?.['16']?.inTime === '09:25' && attEmp2?.day_details?.['16']?.outTime === '18:40');

    // 7. Verify State API (GET /api/state) serving reconstructed OrgStore to frontend
    console.log('\n--- Step D: Frontend State Rehydration (/api/state) ---');
    const stateRes = await fetch(`${baseUrl}/api/state?org=yashhonda`, {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    const stateData = await stateRes.json();
    test('GET /api/state returns ok and dbConfigured', stateRes.status === 200 && stateData.ok && stateData.dbConfigured);

    const yashStore = stateData.orgStore?.yashhonda;
    test('OrgStore contains yashhonda departments', Boolean(yashStore && Array.isArray(yashStore.departments)));

    // Find Emp 1 in reconstructed orgStore
    let rehydratedEmp1 = null;
    let rehydratedEmp2 = null;
    for (const d of yashStore.departments || []) {
      for (const e of d.employees || []) {
        if (e.punc === '5501') rehydratedEmp1 = e;
        if (e.punc === '5502') rehydratedEmp2 = e;
      }
    }
    test('Emp 1 is present in reconstructed OrgStore', Boolean(rehydratedEmp1));
    test('Emp 1 monthlyDays[9] contains Day 15 "P"', rehydratedEmp1?.monthlyDays?.['9']?.['15'] === 'P');
    test('Emp 1 monthlyDayDetails[9] contains Day 15 punch times', rehydratedEmp1?.monthlyDayDetails?.['9']?.['15']?.inTime === '09:28');
    test('Emp 1 monthlyStats[9] is populated from PostgreSQL stats', Boolean(rehydratedEmp1?.monthlyStats?.['9']));

    test('Emp 2 is present in reconstructed OrgStore', Boolean(rehydratedEmp2));
    test('Emp 2 monthlyDays[9] contains Day 15 "MP"', rehydratedEmp2?.monthlyDays?.['9']?.['15'] === 'MP');

    // 8. Verify Frontend Attendance Calculations & Rules Integration
    console.log('\n--- Step E: Frontend Attendance Calculation Engine Integration ---');
    const defaultRules = {
      shiftStartTime: '09:30',
      shiftEndTime: '18:30',
      lateGraceMinutes: 5,
      earlyGraceMinutes: 5,
      waiveGraceUnderThreshold: true,
      fullDayMinHours: 7.5,
      halfDayMinHours: 4.0,
      enableLateDeduction: true
    };

    // Calculate with rules for Emp 1
    const recalcEmp1 = recalculateEmployeeWithRules({
      ...rehydratedEmp1,
      days: rehydratedEmp1.monthlyDays['9'],
      dayDetails: rehydratedEmp1.monthlyDayDetails['9']
    }, defaultRules, 9, 31);

    test('recalculateEmployeeWithRules preserves Day 15 "P"', recalcEmp1.days['15'] === 'P');
    test('recalculateEmployeeWithRules calculates late stats', recalcEmp1.late >= 1);

    // Test getEmployeeDayBiometric for Employee Portal View
    const bioDay15 = getEmployeeDayBiometric(recalcEmp1, 15, defaultRules);
    test('Employee Portal getEmployeeDayBiometric Day 15 IN time is 09:28', bioDay15.inTime === '09:28');
    test('Employee Portal getEmployeeDayBiometric Day 15 OUT time is 18:32', bioDay15.outTime === '18:32');
    test('Employee Portal getEmployeeDayBiometric Day 15 status is P', bioDay15.status === 'P');
    test('Employee Portal getEmployeeDayBiometric is not synthesized', bioDay15.isSynthesized === false);

    const bioDay16 = getEmployeeDayBiometric(recalcEmp1, 16, defaultRules);
    test('Employee Portal getEmployeeDayBiometric Day 16 IN time is 10:05', bioDay16.inTime === '10:05');
    test('Employee Portal getEmployeeDayBiometric Day 16 lateMin is 35', bioDay16.lateMin === 35);

    // Test Employee 2 Missing punch in Employee Portal
    const recalcEmp2 = recalculateEmployeeWithRules({
      ...rehydratedEmp2,
      days: rehydratedEmp2.monthlyDays['9'],
      dayDetails: rehydratedEmp2.monthlyDayDetails['9']
    }, defaultRules, 9, 31);
    const bioEmp2Day15 = getEmployeeDayBiometric(recalcEmp2, 15, defaultRules);
    test('Employee Portal Missing Punch: inTime is 09:30, outTime is empty', bioEmp2Day15.inTime === '09:30' && !bioEmp2Day15.outTime);
    test('Employee Portal Missing Punch status is MP', bioEmp2Day15.status === 'MP');

    // Day 18 of October 2026 is a Sunday. Yash Honda treats Sunday as a normal
    // working day, so an unrecorded day must never be silently converted to a
    // weekly off, while an explicit 'WO' code must survive recalculation.
    const bioSunday = getEmployeeDayBiometric(recalcEmp1, 18, defaultRules);
    test('Sunday without recorded punches is not auto-converted to Weekly Off',
      bioSunday.status !== 'WO' && bioSunday.status !== 'SWO',
      `actual="${bioSunday.status}"`);

    const recalcExplicitWo = recalculateEmployeeWithRules(
      { days: { 18: 'WO' }, dayDetails: {} },
      defaultRules, 9, 31
    );
    test('Explicitly recorded Weekly Off (WO) is preserved',
      getEmployeeDayBiometric(recalcExplicitWo, 18, defaultRules).status === 'WO');

    // 9. Verify Attendance Reports & Payslip Integration
    console.log('\n--- Step F: Attendance Reports & Payslip Engine Integration ---');
    const payslip = calculateEmployeePayslip(recalcEmp1, 9, defaultRules);
    test('Payslip engine generates valid statement', Boolean(payslip));
    test('Payslip reflects employee salary (22000)', payslip?.baseGross === 22000 && payslip?.earnings?.basic > 0);
    test('Payslip net payable days calculated from PostgreSQL days', Number(payslip?.netPaidDays) > 0);

    // 10. Verify Organization Isolation
    console.log('\n--- Step G: Multi-Tenant Organization Isolation ---');
    const hairportStateRes = await fetch(`${baseUrl}/api/state?org=hairport`, {
      headers: { 'Authorization': `Bearer ${hairportAdminToken}` }
    });
    const hairportStateData = await hairportStateRes.json();
    const hairportDepts = hairportStateData.orgStore?.hairport?.departments || [];
    let foundYashEmpInHairport = false;
    for (const d of hairportDepts) {
      for (const e of d.employees || []) {
        if (e.punc === '5501' || e.punc === '5502') foundYashEmpInHairport = true;
      }
    }
    test('Yash Honda employees are NOT leaked into Hairport', foundYashEmpInHairport === false);

    // 11. Verify Employee Self-Service Role Scoping
    console.log('\n--- Step H: Employee Role Scoping (ESS) ---');
    const staffStateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { 'Authorization': `Bearer ${staffTokenEmp1}` }
    });
    const staffStateData = await staffStateRes.json();
    const staffDepts = staffStateData.orgStore?.yashhonda?.departments || [];
    let visibleEmployees = [];
    for (const d of staffDepts) {
      for (const e of d.employees || []) visibleEmployees.push(e);
    }
    test('Employee role sees ONLY their own attendance record', visibleEmployees.length === 1 && visibleEmployees[0].punc === '5501');

  } finally {
    // 12. Clean up test fixtures
    console.log('\n--- Cleanup: Removing Temporary Test Fixtures ---');
    await db.query(`DELETE FROM raw_biometric_punches WHERE device_sn IN ('DEV-55-BIOMAX', 'DEV-55-HAIRPORT')`);
    await db.query(`DELETE FROM biometric_devices WHERE serial_number IN ('DEV-55-BIOMAX', 'DEV-55-HAIRPORT')`);
    await db.query(`DELETE FROM attendance_monthly WHERE emp_key IN ('test_emp_5501', 'test_emp_5502', 'test_emp_5503', 'test_emp_5599')`);
    await db.query(`DELETE FROM org_employees WHERE emp_key IN ('test_emp_5501', 'test_emp_5502', 'test_emp_5503', 'test_emp_5599')`);
    await db.query(`DELETE FROM provisioned_users WHERE user_key IN ('test_admin_55', 'test_hairport_admin_55', 'user_aarav_55')`);
    console.log('  Cleaned up all temporary Phase 5.5 test fixtures.');
  }

  console.log('\n================================================================');
  console.log(`SUMMARY: ${results.passed.length} PASSED, ${results.failed.length} FAILED`);
  console.log('================================================================\n');

  if (results.failed.length > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runPhase55Tests().catch(err => {
  console.error('Fatal Test Runner Error:', err);
  process.exit(1);
});
