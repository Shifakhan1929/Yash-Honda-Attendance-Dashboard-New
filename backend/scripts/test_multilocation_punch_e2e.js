/**
 * Mandatory 12-Scenario E2E Verification: Multi-Location Punching & Shift Division
 *
 * Tests against real PostgreSQL + HTTP API handlers (no mock data):
 *  1. Same-location IN and OUT (Bigwing -> Bigwing)
 *  2. Cross-location IN at Location A (Bigwing) and OUT at Location B (Redwing)
 *  3. Cross-location IN at Location B (Redwing) and OUT at Location C (Phursungi)
 *  4. Different authorized biometric machines during same shift
 *  5. Multiple assigned shifts with date-wise shift selection
 *  6. Duplicate punch-in events (exact duplicate + repeated morning tap)
 *  7. Punch-out arrives without an existing punch-in (MP)
 *  8. Out-of-order punch events (OUT arrives first, IN arrives later)
 *  9. Overnight shift (22:00 - 07:00 across midnight)
 * 10. Two employees punch simultaneously
 * 11. Unauthorized / unregistered machine rejected (403)
 * 12. Attendance reflected across /api/state & /api/employees
 */

const assert = require('assert');
const http = require('http');
require('./migrate_shift_division');

const { query } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');
const pushHandler = require('../api/biometrics/push');
const shiftsHandler = require('../api/shifts');
const employeesHandler = require('../api/employees');
const stateHandler = require('../api/state');

function createTestServer() {
  return http.createServer((req, res) => {
    const urlPath = (req.url || '').split('?')[0];
    const queryStr = (req.url || '').split('?')[1] || '';
    req.query = Object.fromEntries(new URLSearchParams(queryStr));

    if (urlPath === '/api/biometrics/push') return pushHandler(req, res);
    if (urlPath === '/api/shifts' || urlPath === '/api/shifts/assign' || urlPath === '/api/shifts/schedule') {
      return shiftsHandler(req, res);
    }
    if (urlPath === '/api/employees') return employeesHandler(req, res);
    if (urlPath === '/api/state') return stateHandler(req, res);
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });
}

async function apiCall(baseUrl, path, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function run() {
  const server = createTestServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const orgKey = 'yashhonda';
  const adminRow = await query("SELECT user_key, org_key, role, name, phone FROM provisioned_users WHERE role IN ('Admin', 'CEO', 'Owner') LIMIT 1");
  const adminUser = adminRow.rows[0] || { user_key: 'phone_9999999999', org_key: orgKey, role: 'Admin', name: 'E2E Admin', phone: '9999999999' };
  const adminToken = signToken({
    sub: adminUser.user_key,
    org: adminUser.org_key || orgKey,
    role: adminUser.role || 'Admin',
    name: adminUser.name || 'E2E Admin'
  }).token;

  const ts = Date.now().toString().slice(-6);
  const devA = { id: `dev-ml-a-${ts}`, sn: `SN-ML-A-${ts}`, loc: 'Bigwing' };
  const devB = { id: `dev-ml-b-${ts}`, sn: `SN-ML-B-${ts}`, loc: 'Redwing' };
  const devC = { id: `dev-ml-c-${ts}`, sn: `SN-ML-C-${ts}`, loc: 'Phursungi' };
  const devInactive = { id: `dev-ml-inact-${ts}`, sn: `SN-ML-INACT-${ts}`, loc: 'Wadki' };

  const nightShiftId = `shift_night_${ts}`;
  const emp1Punch = `881${ts.slice(-3)}`;
  const emp2Punch = `882${ts.slice(-3)}`;
  const emp1Key = `punc_${emp1Punch}`;
  const emp2Key = `punc_${emp2Punch}`;
  const emp1Phone = `9410${ts}`;
  const emp2Phone = `9420${ts}`;
  const createdEmpKeys = [emp1Key, emp2Key];

  try {
    // Setup authorized devices at Location A, B, C + 1 inactive device
    for (const d of [devA, devB, devC]) {
      await query(
        `INSERT INTO biometric_devices (device_id, org_key, device_name, device_type, serial_number, location_name, status)
         VALUES ($1, $2, $3, 'essl', $4, $5, 'active')`,
        [d.id, orgKey, `Terminal ${d.loc}`, d.sn, d.loc]
      );
    }
    await query(
      `INSERT INTO biometric_devices (device_id, org_key, device_name, device_type, serial_number, location_name, status)
       VALUES ($1, $2, 'Inactive Terminal', 'essl', $3, $4, 'inactive')`,
      [devInactive.id, orgKey, devInactive.sn, devInactive.loc]
    );

    // Create overnight shift (22:00 - 07:00)
    const nsRes = await apiCall(baseUrl, '/api/shifts', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        shiftId: nightShiftId,
        name: `Night Shift ${ts}`,
        startTime: '22:00',
        endTime: '07:00',
        requiredHours: 9.0,
        graceMinutes: 5,
        breakMinutes: 60
      }
    });
    assert.strictEqual(nsRes.status, 201);

    // Create emp1 with 2 shifts: General (Mon-Wed: 1,2,3) & Showroom (Thu-Sat: 4,5,6)
    const e1Res = await apiCall(baseUrl, '/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        name: `MultiLoc Emp1 ${ts}`,
        phone: emp1Phone,
        punch: emp1Punch,
        loc: 'Bigwing',
        deptName: 'WORKSHOP',
        assignedShifts: [
          { shiftId: 'shift_general', isPrimary: true, applicableDays: [1, 2, 3] },
          { shiftId: 'shift_showroom', isPrimary: false, applicableDays: [4, 5, 6] }
        ]
      }
    });
    assert.strictEqual(e1Res.status, 201);

    // Create emp2 with Overnight shift
    const e2Res = await apiCall(baseUrl, '/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        name: `Overnight Emp2 ${ts}`,
        phone: emp2Phone,
        punch: emp2Punch,
        loc: 'Redwing',
        deptName: 'SECURITY',
        assignedShifts: [
          { shiftId: nightShiftId, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }
        ]
      }
    });
    assert.strictEqual(e2Res.status, 201);

    // 1. Same location IN & OUT (2026-11-16 Mon -> General 09:30-18:30)
    console.log('1. Testing same-location IN and OUT...');
    const p1 = await apiCall(baseUrl, `/api/biometrics/push?SN=${devA.sn}`, {
      method: 'POST',
      body: { punches: [{ enrollNumber: emp1Punch, punchTime: '2026-11-16 09:31:00' }, { enrollNumber: emp1Punch, punchTime: '2026-11-16 18:32:00' }] }
    });
    assert.strictEqual(p1.status, 200);
    assert.strictEqual(p1.data.autoReconciled, true);

    // 2. IN at Location A (Bigwing), OUT at Location B (Redwing) on 2026-11-17 Tue (General 09:30-18:30)
    console.log('2. Testing IN at Location A -> OUT at Location B...');
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devA.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-17 09:30:00' }
    });
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devB.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-17 18:35:00' }
    });

    // 3 & 4. IN at Location B (Redwing), mid-day at Location A, OUT at Location C (Phursungi) on 2026-11-19 Thu (Showroom 10:00-19:00)
    console.log('3 & 4. Testing IN at Location B -> mid-day Location A -> OUT at Location C (with multi-shift Thu=Showroom)...');
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devB.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-19 10:02:00' }
    });
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devA.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-19 14:00:00' }
    });
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devC.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-19 19:05:00' }
    });

    // 6. Duplicate punch-in events (exact duplicate + repeated morning tap within 2 mins on 2026-11-20)
    console.log('6. Testing duplicate punch-in events...');
    const dup1 = await apiCall(baseUrl, `/api/biometrics/push?SN=${devA.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-20 10:01:00' }
    });
    const dup2 = await apiCall(baseUrl, `/api/biometrics/push?SN=${devA.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-20 10:01:00' } // exact duplicate
    });
    assert.strictEqual(dup1.data.insertedCount, 1);
    assert.strictEqual(dup2.data.duplicateCount, 1);
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devB.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-20 10:03:00' } // repeated tap 2m later -> should be MP, not A!
    });

    // 7. Punch-out arrives without existing punch-in (2026-11-21)
    console.log('7. Testing punch-out without existing punch-in...');
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devC.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-21 19:00:00', punchType: 'check_out' }
    });

    // 8. Out-of-order punches (2026-11-23 Mon: OUT at 18:31 arrives first, IN at 09:32 arrives second)
    console.log('8. Testing out-of-order punch arrival...');
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devC.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-23 18:31:00' }
    });
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devA.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-23 09:32:00' }
    });

    // 9. Overnight shift (emp2: IN 2026-11-24 22:02 at devA, OUT 2026-11-25 07:05 at devB)
    console.log('9. Testing overnight shift cross-midnight pairing...');
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devA.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp2Punch, punchTime: '2026-11-24 22:02:00' }
    });
    await apiCall(baseUrl, `/api/biometrics/push?SN=${devB.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp2Punch, punchTime: '2026-11-25 07:05:00' }
    });

    // 10. Two employees punch simultaneously (2026-11-26 09:30:00 at devA and 18:30:00 at devB)
    console.log('10. Testing simultaneous punches by two employees...');
    const simRes = await apiCall(baseUrl, `/api/biometrics/push?SN=${devA.sn}`, {
      method: 'POST',
      body: {
        punches: [
          { enrollNumber: emp1Punch, punchTime: '2026-11-26 10:00:00' },
          { enrollNumber: emp2Punch, punchTime: '2026-11-26 22:00:00' }
        ]
      }
    });
    assert.strictEqual(simRes.status, 200);
    assert.strictEqual(simRes.data.insertedCount, 2);

    // 11. Unauthorized / unregistered & deactivated devices
    console.log('11. Testing unauthorized & deactivated machine rejection...');
    const unauthRes = await apiCall(baseUrl, '/api/biometrics/push?SN=SN-UNKNOWN-999', {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-26 11:00:00' }
    });
    assert.strictEqual(unauthRes.status, 403);

    const inactRes = await apiCall(baseUrl, `/api/biometrics/push?SN=${devInactive.sn}`, {
      method: 'POST',
      body: { enrollNumber: emp1Punch, punchTime: '2026-11-26 11:00:00' }
    });
    assert.strictEqual(inactRes.status, 403);

    // 12. Verify all results in PostgreSQL & /api/state
    console.log('12. Verifying DB attendance_monthly & /api/state synchronization...');
    const stateRes = await apiCall(baseUrl, `/api/state?org=${orgKey}`, { token: adminToken });
    assert.strictEqual(stateRes.status, 200);
    const depts = stateRes.data.orgStore[orgKey].departments;
    const allEmps = depts.flatMap(d => d.employees || []);
    const sEmp1 = allEmps.find(e => e.empKey === emp1Key);
    const sEmp2 = allEmps.find(e => e.empKey === emp2Key);
    assert.ok(sEmp1 && sEmp2, 'Both employees must appear in /api/state');

    const e1Days = sEmp1.monthlyDays[10];
    const e1Det = sEmp1.monthlyDayDetails[10];
    // Day 16: Same location
    assert.strictEqual(e1Days['16'], 'P');
    assert.strictEqual(e1Det['16'].inLocation, 'Bigwing');
    assert.strictEqual(e1Det['16'].outLocation, 'Bigwing');
    assert.strictEqual(e1Det['16'].isCrossLocation, false);

    // Day 17: Bigwing -> Redwing
    assert.strictEqual(e1Days['17'], 'P');
    assert.strictEqual(e1Det['17'].inLocation, 'Bigwing');
    assert.strictEqual(e1Det['17'].outLocation, 'Redwing');
    assert.strictEqual(e1Det['17'].isCrossLocation, true);
    assert.strictEqual(e1Det['17'].inDeviceSn, devA.sn);
    assert.strictEqual(e1Det['17'].outDeviceSn, devB.sn);

    // Day 19: Thu -> Showroom Shift (10:00-19:00), Redwing -> Bigwing -> Phursungi
    assert.strictEqual(e1Days['19'], 'P');
    assert.strictEqual(e1Det['19'].shiftInfo.start, '10:00');
    assert.strictEqual(e1Det['19'].inLocation, 'Redwing');
    assert.strictEqual(e1Det['19'].outLocation, 'Phursungi');
    assert.strictEqual(e1Det['19'].punchLocations.length, 3);

    // Day 20: Repeated morning tap within 2m -> MP (not Absent)
    assert.strictEqual(e1Days['20'], 'MP');

    // Day 21: Single punch-out without punch-in -> MP
    assert.strictEqual(e1Days['21'], 'MP');

    // Day 23: Out-of-order -> paired into P (09:32 IN Bigwing, 18:31 OUT Phursungi)
    assert.strictEqual(e1Days['23'], 'P');
    assert.strictEqual(e1Det['23'].inTime, '09:32');
    assert.strictEqual(e1Det['23'].outTime, '18:31');
    assert.strictEqual(e1Det['23'].inLocation, 'Bigwing');
    assert.strictEqual(e1Det['23'].outLocation, 'Phursungi');

    // Day 24 (emp2): Overnight shift 22:02 Bigwing -> 07:05 Redwing on Day 25 -> paired onto Day 24!
    const e2Days = sEmp2.monthlyDays[10];
    const e2Det = sEmp2.monthlyDayDetails[10];
    assert.strictEqual(e2Days['24'], 'P', 'Overnight shift should mark Day 24 as P');
    assert.strictEqual(e2Det['24'].inTime, '22:02');
    assert.strictEqual(e2Det['24'].outTime, '07:05');
    assert.strictEqual(e2Det['24'].inLocation, 'Bigwing');
    assert.strictEqual(e2Det['24'].outLocation, 'Redwing');
    assert.strictEqual(e2Det['24'].duration, '09:03');

    console.log('\nALL 12 MULTI-LOCATION & OVERNIGHT SHIFT E2E SCENARIOS PASSED!');
  } finally {
    await query(`DELETE FROM raw_biometric_punches WHERE org_key = $1 AND matched_emp_key = ANY($2::text[])`, [orgKey, createdEmpKeys]).catch(() => {});
    await query(`DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = ANY($2::text[])`, [orgKey, createdEmpKeys]).catch(() => {});
    await query(`DELETE FROM provisioned_users WHERE org_key = $1 AND emp_key = ANY($2::text[])`, [orgKey, createdEmpKeys]).catch(() => {});
    await query(`DELETE FROM org_employees WHERE org_key = $1 AND emp_key = ANY($2::text[])`, [orgKey, createdEmpKeys]).catch(() => {});
    await query(`DELETE FROM biometric_devices WHERE device_id = ANY($1::text[])`, [[devA.id, devB.id, devC.id, devInactive.id]]).catch(() => {});
    await query(`DELETE FROM org_shifts WHERE org_key = $1 AND shift_id = $2`, [orgKey, nightShiftId]).catch(() => {});
    server.close();
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('MULTI-LOCATION E2E FAILED:', err);
    process.exit(1);
  });
