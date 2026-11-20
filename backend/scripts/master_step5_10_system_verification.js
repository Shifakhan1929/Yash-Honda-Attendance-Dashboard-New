/**
 * Master Step 5.10: Final Local System-Wide Integration Verification Test Suite
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

// 1. Load environment variables before requiring db
const envFiles = [
  path.resolve(__dirname, '../.env.local'),
  path.resolve(__dirname, '../../.env.local'),
  path.resolve(__dirname, '../../.env')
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

const { query } = require('../api/_lib/db.js');
const baseUrl = 'http://localhost:3001';

const summary = {
  total: 0,
  passed: 0,
  failed: 0,
  failures: []
};

function check(title, condition, extraInfo = '') {
  summary.total++;
  if (condition) {
    summary.passed++;
    console.log(`  [PASS] ${title}`);
  } else {
    summary.failed++;
    const errMsg = `FAILED: ${title} ${extraInfo}`;
    summary.failures.push(errMsg);
    console.error(`  [FAIL] ${title} ${extraInfo}`);
  }
}

async function runMasterVerification() {
  console.log('================================================================');
  console.log('MASTER STEP 5.10: SYSTEM-WIDE INTEGRATION VERIFICATION SUITE');
  console.log('================================================================\n');

  // =================================================================
  // AREA 1: AUTHENTICATION AND RBAC
  // =================================================================
  console.log('--- AREA 1: AUTHENTICATION & RBAC ---');

  // 1.1 Admin Login
  const adminRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000001', password: 'AdminTest@2026' })
  });
  const adminData = await adminRes.json();
  check('Admin authentication returns HTTP 200 with JWT', adminRes.status === 200 && adminData.ok && adminData.token);
  check('Admin user role confirmed as Admin with sovereign privileges', adminData.user?.role === 'Admin');
  check('Sensitive password fields stripped from Admin login response', !adminData.user?.password_hash && !adminData.user?.password_value);
  const adminToken = adminData.token;

  // 1.2 CEO Login
  const ceoRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000002', password: 'Password@1' })
  });
  const ceoData = await ceoRes.json();
  check('CEO authentication returns HTTP 200 with JWT', ceoRes.status === 200 && ceoData.ok && ceoData.token);
  check('CEO user role confirmed as CEO', ceoData.user?.role === 'CEO');
  const ceoToken = ceoData.token;

  // 1.3 HR Login
  const hrRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000003', password: 'Password@1' })
  });
  const hrData = await hrRes.json();
  check('HR authentication returns HTTP 200 with JWT', hrRes.status === 200 && hrData.ok && hrData.token);
  check('HR user role confirmed as HR', hrData.user?.role === 'HR');
  const hrToken = hrData.token;

  // 1.4 Employee Login (Aman Sharma)
  const empRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000004', password: 'EmployeeTest@2026' })
  });
  const empData = await empRes.json();
  check('Employee authentication returns HTTP 200 with JWT', empRes.status === 200 && empData.ok && empData.token);
  check('Employee user role confirmed as Employee (ESS)', empData.user?.role === 'Employee');
  const empToken = empData.token;

  // 1.5 Route Protection & RBAC
  const empIngestRes = await fetch(`${baseUrl}/api/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${empToken}` },
    body: JSON.stringify({ monthIdx: 10, departments: [] })
  });
  check('Employee role strictly rejected from /api/ingest with HTTP 403', empIngestRes.status === 403);

  const empDeviceRes = await fetch(`${baseUrl}/api/biometrics/devices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${empToken}` },
    body: JSON.stringify({ deviceId: 'HACK', serialNumber: 'HACK' })
  });
  check('Employee role strictly rejected from /api/biometrics/devices with HTTP 403', empDeviceRes.status === 403);

  // Cross-org protection: HR Yash Honda cannot access Hairport
  const hrCrossOrgRes = await fetch(`${baseUrl}/api/state?org=hairport`, {
    headers: { 'Authorization': `Bearer ${hrToken}` }
  });
  check('Scoped HR role rejected from cross-org state with HTTP 403', hrCrossOrgRes.status === 403);

  // Sovereign Admin CAN access cross-org
  const adminCrossOrgRes = await fetch(`${baseUrl}/api/state?org=hairport`, {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  check('Sovereign Admin permitted cross-org state access with HTTP 200', adminCrossOrgRes.status === 200);

  // =================================================================
  // AREA 2: POSTGRESQL PERSISTENCE & REHYDRATION
  // =================================================================
  console.log('\n--- AREA 2: POSTGRESQL PERSISTENCE & REHYDRATION ---');

  const stateRes = await fetch(`${baseUrl}/api/state`, {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  const stateData = await stateRes.json();
  check('GET /api/state returns HTTP 200 with database configured', stateRes.status === 200 && stateData.dbConfigured);
  check('State payload includes all 3 organizations', !!stateData.orgStore?.yashhonda && !!stateData.orgStore?.hairport && !!stateData.orgStore?.investment);
  check('PostgreSQL attendance records hydrated into monthlyDays structure', 
    !!stateData.orgStore?.yashhonda?.departments?.some(d => d.employees?.some(e => e.monthlyDays && Object.keys(e.monthlyDays).length > 0))
  );

  const dbOrgs = await query(`SELECT COUNT(*) as count FROM organizations`);
  check('PostgreSQL organizations table contains expected records (>= 3)', Number(dbOrgs.rows[0].count) >= 3);

  const dbEmps = await query(`SELECT COUNT(*) as count FROM org_employees`);
  check('PostgreSQL org_employees table contains employees', Number(dbEmps.rows[0].count) > 0);

  const dbAtt = await query(`SELECT COUNT(*) as count FROM attendance_monthly`);
  check('PostgreSQL attendance_monthly contains persisted records', Number(dbAtt.rows[0].count) > 0);

  // =================================================================
  // AREA 3: BIOMETRIC INTEGRATION & AUTOMATIC RECONCILIATION
  // =================================================================
  console.log('\n--- AREA 3: BIOMETRIC INTEGRATION & AUTOMATIC RECONCILIATION ---');

  // 3.1 Device Authentication check
  const fakeDeviceRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serialNumber: 'NON_EXISTENT_DEVICE_123', punches: [] })
  });
  check('Unregistered biometric device rejected with HTTP 403', fakeDeviceRes.status === 403);

  // 3.2 Single Morning Punch -> Automatic Reconcile -> Missing Punch (MP)
  const testDay = 27;
  const testDate = `2026-11-${testDay}`;
  // Ensure pristine state for testDay
  await query(`DELETE FROM raw_biometric_punches WHERE matched_emp_key = 'punc_1042' AND punch_time >= '${testDate} 00:00:00+05:30' AND punch_time <= '${testDate} 23:59:59+05:30'`);
  await query(`UPDATE attendance_monthly SET days = days - '${testDay}', day_details = day_details - '${testDay}' WHERE emp_key = 'punc_1042' AND year = 2026 AND month_idx = 10`);

  const morningPunchRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serialNumber: 'BM60W-TEST-001',
      punches: [
        {
          enrollNumber: '1042',
          punchTime: `${testDate} 09:28:00`,
          punchType: 'check_in',
          verifyMode: 'fingerprint'
        }
      ]
    })
  });
  const morningData = await morningPunchRes.json();
  check('Valid biometric punch push returns HTTP 200', morningPunchRes.status === 200 && morningData.ok);
  check('Punch marked as autoReconciled = true', morningData.autoReconciled === true);

  const attSingle = await query(
    `SELECT days, day_details FROM attendance_monthly WHERE emp_key = 'punc_1042' AND year = 2026 AND month_idx = 10`
  );
  const singleDayCode = attSingle.rows[0]?.days?.[String(testDay)];
  const singleDayDetail = attSingle.rows[0]?.day_details?.[String(testDay)];
  check('Single morning punch automatically reconciled to MP (Missing Punch)', singleDayCode === 'MP');
  check('Single punch inTime recorded accurately as 09:28', singleDayDetail?.inTime === '09:28');
  check('Single punch outTime is null', singleDayDetail?.outTime === null);

  // 3.3 Duplicate Punch Prevention
  const dupPunchRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serialNumber: 'BM60W-TEST-001',
      punches: [
        {
          enrollNumber: '1042',
          punchTime: `${testDate} 09:28:00`,
          punchType: 'check_in',
          verifyMode: 'fingerprint'
        }
      ]
    })
  });
  const dupData = await dupPunchRes.json();
  check('Duplicate punch ingested safely with HTTP 200', dupPunchRes.status === 200);
  check('Duplicate punch identified (duplicateCount: 1, insertedCount: 0)', dupData.duplicateCount === 1 && dupData.insertedCount === 0);

  // 3.4 Evening Punch Pairing -> First IN and Last OUT -> Present (P)
  const eveningPunchRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serialNumber: 'BM60W-TEST-001',
      punches: [
        {
          enrollNumber: '1042',
          punchTime: `${testDate} 18:35:00`,
          punchType: 'check_out',
          verifyMode: 'fingerprint'
        }
      ]
    })
  });
  const eveningData = await eveningPunchRes.json();
  check('Evening punch returns HTTP 200 with auto-reconcile', eveningPunchRes.status === 200 && eveningData.autoReconciled);

  const attPaired = await query(
    `SELECT days, day_details FROM attendance_monthly WHERE emp_key = 'punc_1042' AND year = 2026 AND month_idx = 10`
  );
  const pairedDayCode = attPaired.rows[0]?.days?.[String(testDay)];
  const pairedDayDetail = attPaired.rows[0]?.day_details?.[String(testDay)];
  check('Paired IN/OUT punches automatically reconciled to P (Present)', pairedDayCode === 'P');
  check('inTime preserved at 09:28 and outTime recorded at 18:35', pairedDayDetail?.inTime === '09:28' && pairedDayDetail?.outTime === '18:35');
  check('Duration correctly calculated as 09:07', pairedDayDetail?.duration === '09:07');

  // 3.5 Sunday Calculation = WO (Weekly Off)
  const sundayDay = 29;
  const sundayDate = `2026-11-${sundayDay}`; // Sunday Nov 29
  await query(`DELETE FROM raw_biometric_punches WHERE matched_emp_key = 'punc_1042' AND punch_time >= '${sundayDate} 00:00:00+05:30' AND punch_time <= '${sundayDate} 23:59:59+05:30'`);
  await query(`UPDATE attendance_monthly SET days = days - '${sundayDay}', day_details = day_details - '${sundayDay}' WHERE emp_key = 'punc_1042' AND year = 2026 AND month_idx = 10`);

  const sundayPunchRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serialNumber: 'BM60W-TEST-001',
      punches: [
        { enrollNumber: '1042', punchTime: `${sundayDate} 10:00:00`, punchType: 'check_in' },
        { enrollNumber: '1042', punchTime: `${sundayDate} 15:00:00`, punchType: 'check_out' }
      ]
    })
  });
  check('Sunday punch push returns HTTP 200', sundayPunchRes.status === 200);

  const attSunday = await query(
    `SELECT days, day_details FROM attendance_monthly WHERE emp_key = 'punc_1042' AND year = 2026 AND month_idx = 10`
  );
  check('Sunday punches automatically assigned WO (Weekly Off)', attSunday.rows[0]?.days?.[String(sundayDay)] === 'WO');

  // =================================================================
  // AREA 4: REAL-TIME WEBSOCKET UPDATES & RECONNECTION
  // =================================================================
  console.log('\n--- AREA 4: REAL-TIME WEBSOCKET UPDATES ---');

  const wsUrl = 'ws://localhost:3001/ws';
  const ws = new WebSocket(wsUrl);
  let wsAuthenticated = false;
  let wsEventReceived = false;

  await new Promise((resolve) => {
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'AUTH', token: adminToken }));
    };
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'AUTH_SUCCESS') {
          wsAuthenticated = true;
          resolve();
        }
      } catch {}
    };
    setTimeout(resolve, 3000);
  });
  check('WebSocket connection established and authenticated via JWT', wsAuthenticated);

  // Listen for broadcast on next punch
  const broadcastPromise = new Promise((resolve) => {
    const handler = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'ATTENDANCE_UPDATED' && msg.orgKey === 'yashhonda') {
          wsEventReceived = true;
          ws.removeEventListener('message', handler);
          resolve();
        }
      } catch {}
    };
    ws.addEventListener('message', handler);
    setTimeout(resolve, 4000);
  });

  // Push punch with dynamic timestamp to trigger broadcast
  const uniqueSec = String(Math.floor(Date.now() / 1000) % 60).padStart(2, '0');
  const uniqueMin = String(Math.floor(Date.now() / 60000) % 60).padStart(2, '0');
  await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serialNumber: 'BM60W-TEST-001',
      punches: [
        { enrollNumber: '1042', punchTime: `2026-11-24 11:${uniqueMin}:${uniqueSec}`, punchType: 'check_in' }
      ]
    })
  });

  await broadcastPromise;
  check('Dashboard WebSocket received ATTENDANCE_UPDATED event without manual refresh', wsEventReceived);
  ws.close();

  // Reconnection check
  const wsRecon = new WebSocket(wsUrl);
  let reconSuccess = false;
  await new Promise((resolve) => {
    wsRecon.onopen = () => {
      wsRecon.send(JSON.stringify({ type: 'AUTH', token: adminToken }));
    };
    wsRecon.onmessage = (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.type === 'AUTH_SUCCESS') {
        reconSuccess = true;
        resolve();
      }
    };
    setTimeout(resolve, 2000);
  });
  check('WebSocket client successfully reconnects and re-authenticates', reconSuccess);
  wsRecon.close();

  // =================================================================
  // AREA 5: ATTENDANCE MODULES INTEGRITY
  // =================================================================
  console.log('\n--- AREA 5: ATTENDANCE MODULES INTEGRITY ---');

  const reloadRes = await fetch(`${baseUrl}/api/state`, {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  const reloaded = await reloadRes.json();
  const yashEmployees = reloaded.orgStore?.yashhonda?.departments?.flatMap(d => d.employees || []) || [];
  const amanEmp = yashEmployees.find(e => String(e.punc) === '1042');

  check('Admin Dashboard / Muster Matrix state has Aman Sharma', !!amanEmp);
  check('Muster Matrix November Day 27 has Present code "P"', amanEmp?.monthlyDays?.['10']?.['27'] === 'P');
  check('Muster Matrix November Day 29 has Weekly Off "WO"', amanEmp?.monthlyDays?.['10']?.['29'] === 'WO');
  check('Historical October Day 24 punch remains intact ("P")', amanEmp?.monthlyDays?.['9']?.['24'] === 'P');

  // Employee Portal Personal Data Isolation
  const empPortalRes = await fetch(`${baseUrl}/api/state`, {
    headers: { 'Authorization': `Bearer ${empToken}` }
  });
  const empPortalData = await empPortalRes.json();
  const empPortalDepts = empPortalData.orgStore?.yashhonda?.departments || [];
  const allEmpInPortal = empPortalDepts.flatMap(d => d.employees || []);
  check('Employee Self-Service (ESS) portal loads employee attendance ledger', allEmpInPortal.some(e => String(e.punc) === '1042'));

  // =================================================================
  // AREA 6: REPORTS AND PAYSLIPS
  // =================================================================
  console.log('\n--- AREA 6: REPORTS AND PAYSLIPS ---');

  const { calculateEmployeePayslip } = await import('../../frontend/src/utils/payslipEngine.js');
  const dummyEmp = {
    punc: '1042',
    name: 'Aman Sharma',
    desig: 'Technician',
    salary: 24000,
    monthlyDays: { '10': amanEmp?.monthlyDays?.['10'] || {} },
    monthlyDayDetails: { '10': amanEmp?.monthlyDayDetails?.['10'] || {} },
    days: amanEmp?.monthlyDays?.['10'] || {},
    dayDetails: amanEmp?.monthlyDayDetails?.['10'] || {},
    tot: 26,
    late: 1,
    ab: 0
  };
  const payslip = calculateEmployeePayslip(dummyEmp, 10);
  check('Payslip calculation succeeds with statement generated', !!payslip && payslip.netTakeHome > 0);
  check('Payslip correctly calculates Gross Base Salary (24,000)', payslip.baseGross === 24000);
  check('Payslip statutory deductions calculated (PF and PT)', payslip.deductions?.pf > 0 && payslip.deductions?.pt >= 200);
  check('Net Pay mathematically equals Gross Earned minus Total Deductions', payslip.netTakeHome === (payslip.earnings?.grossEarn - payslip.deductions?.totalDeductions));
  check('Payslip month and reference string generated accurately', payslip.monthYear?.includes('2026') && !!payslip.docRef);

  // =================================================================
  // AREA 7: DATA INTEGRITY & ATTENDANCE LOCKS
  // =================================================================
  console.log('\n--- AREA 7: DATA INTEGRITY & RETENTION LOCKS ---');

  // 7.1 Manual Override Protection
  await query(
    `UPDATE attendance_monthly 
     SET days = jsonb_set(COALESCE(days, '{}'::jsonb), '{25}', '"FILD"')
     WHERE emp_key = 'punc_1042' AND year = 2026 AND month_idx = 10`
  );

  // Attempt to push biometric punch on Day 25
  await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serialNumber: 'BM60W-TEST-001',
      punches: [
        { enrollNumber: '1042', punchTime: '2026-11-25 09:30:00', punchType: 'check_in' },
        { enrollNumber: '1042', punchTime: '2026-11-25 18:30:00', punchType: 'check_out' }
      ]
    })
  });

  const overrideCheck = await query(
    `SELECT days, day_details FROM attendance_monthly WHERE emp_key = 'punc_1042' AND year = 2026 AND month_idx = 10`
  );
  check('Manual supervisor override "FILD" strictly protected against biometric overwrite', overrideCheck.rows[0]?.days?.['25'] === 'FILD');
  check('Biometric punch details recorded in day_details alongside override', overrideCheck.rows[0]?.day_details?.['25']?.inTime === '09:30');

  // 7.2 Non-negative and consistent attendance values
  const allAttRecords = await query(`SELECT days, stats FROM attendance_monthly WHERE stats IS NOT NULL`);
  let hasNegativeStats = false;
  for (const r of allAttRecords.rows) {
    const s = r.stats || {};
    if (s.tot < 0 || s.present < 0 || s.late < 0 || s.absent < 0) {
      hasNegativeStats = true;
    }
  }
  check('PostgreSQL attendance_monthly contains ZERO negative attendance statistics', !hasNegativeStats);

  // 7.3 Multi-tenant organization isolation verification in DB
  const crossTenantLeakCheck = await query(`
    SELECT COUNT(*) as leak_count
    FROM org_employees e
    JOIN raw_biometric_punches p ON e.emp_key = p.matched_emp_key
    WHERE e.org_key != p.org_key
  `);
  check('ZERO cross-organization biometric punch leaks between tenants in PostgreSQL', Number(crossTenantLeakCheck.rows[0].leak_count) === 0);

  // =================================================================
  // SUMMARY
  // =================================================================
  console.log('\n================================================================');
  console.log(`MASTER STEP 5.10 VERIFICATION SUMMARY: ${summary.passed} Passed, ${summary.failed} Failed (Total: ${summary.total})`);
  console.log('================================================================\n');

  if (summary.failed > 0) {
    console.error('FAILURES DETECTED:');
    summary.failures.forEach(f => console.error(`  - ${f}`));
    process.exit(1);
  } else {
    console.log('ALL 7 AREAS OF MASTER STEP 5.10 VERIFIED WITH 100% PARITY!');
    process.exit(0);
  }
}

runMasterVerification().catch(err => {
  console.error('Fatal verification error:', err);
  process.exit(1);
});
