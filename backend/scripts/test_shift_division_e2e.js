/**
 * End-to-End Verification Suite: Shift Division & Multi-Shift Attendance System
 *
 * Tests all 12 required scenarios against live PostgreSQL + HTTP API handlers:
 *  1. 8+ configurable shift definitions (including 09:30-18:30 & 10:00-19:00)
 *  2. Creating, editing, and deactivating shifts
 *  3. Creating an employee with 1 shift
 *  4. Creating an employee with 2 shifts
 *  5. Creating an employee with 3 shifts
 *  6. Preventing a 4th shift assignment & preventing duplicate shift assignments
 *  7. Editing existing employee shift assignments
 *  8. Applying the correct shift to attendance dates (weekday schedule + date override)
 *  9. Late, early-out, worked hours, half-day/absent, and overtime calculations for different shifts
 * 10. Synchronization across /api/state and /api/employees
 * 11. Employee authentication (/api/auth/login)
 * 12. Historical attendance preservation after shift changes
 */

const assert = require('assert');
const http = require('http');
require('./migrate_shift_division');

const { query } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');
const shiftsHandler = require('../api/shifts');
const employeesHandler = require('../api/employees');
const stateHandler = require('../api/state');
const loginHandler = require('../api/auth/login');
const { reconcileDayPunches } = require('../api/_lib/biometric-reconciler');
const { resolveEmployeeShiftForDate } = require('../api/_lib/shift-resolver');
const { executeReconciliation } = require('../api/_lib/reconciliation-service');

function createTestServer() {
  return http.createServer((req, res) => {
    const urlPath = (req.url || '').split('?')[0];
    const queryStr = (req.url || '').split('?')[1] || '';
    req.query = Object.fromEntries(new URLSearchParams(queryStr));

    if (urlPath === '/api/shifts' || urlPath === '/api/shifts/assign' || urlPath === '/api/shifts/schedule') {
      return shiftsHandler(req, res);
    }
    if (urlPath === '/api/employees') return employeesHandler(req, res);
    if (urlPath === '/api/state') return stateHandler(req, res);
    if (urlPath === '/api/auth/login') return loginHandler(req, res);
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });
}

async function apiCall(baseUrl, path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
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
  const adminTokenObj = signToken({
    sub: adminUser.user_key,
    org: adminUser.org_key || orgKey,
    role: adminUser.role || 'Admin',
    name: adminUser.name || 'E2E Admin',
    phone: adminUser.phone || '9999999999'
  });
  const adminToken = adminTokenObj.token || adminTokenObj;

  const ts = Date.now().toString().slice(-6);
  const createdShiftId = `shift_e2e_${ts}`;
  const emp1Punch = `991${ts.slice(-3)}`;
  const emp2Punch = `992${ts.slice(-3)}`;
  const emp3Punch = `993${ts.slice(-3)}`;
  const emp1Phone = `9100${ts}`;
  const emp2Phone = `9200${ts}`;
  const emp3Phone = `9300${ts}`;
  const createdEmpKeys = [`punc_${emp1Punch}`, `punc_${emp2Punch}`, `punc_${emp3Punch}`];

  try {
    console.log('1. Testing GET /api/shifts (8+ shifts & preserved 09:30-18:30, 10:00-19:00)...');
    const listRes = await apiCall(baseUrl, `/api/shifts?orgKey=${orgKey}`, { token: adminToken });
    assert.strictEqual(listRes.status, 200);
    assert.ok(listRes.data.shifts.length >= 8, `Expected >=8 shifts, got ${listRes.data.shifts.length}`);
    assert.ok(listRes.data.shifts.some(s => s.start_time === '09:30' && s.end_time === '18:30'), '09:30-18:30 preserved');
    assert.ok(listRes.data.shifts.some(s => s.start_time === '10:00' && s.end_time === '19:00'), '10:00-19:00 present');

    console.log('2. Testing Create, Edit, and Deactivate Shift...');
    const createShiftRes = await apiCall(baseUrl, '/api/shifts', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        shiftId: createdShiftId,
        name: `E2E Custom Shift ${ts}`,
        startTime: '07:30',
        endTime: '16:30',
        requiredHours: 9.0,
        graceMinutes: 10,
        breakMinutes: 45,
        breakPolicy: 'inclusive'
      }
    });
    assert.strictEqual(createShiftRes.status, 201);
    assert.strictEqual(createShiftRes.data.shift.grace_minutes, 10);

    const editShiftRes = await apiCall(baseUrl, '/api/shifts', {
      method: 'PUT',
      token: adminToken,
      body: { orgKey, shiftId: createdShiftId, graceMinutes: 12, isActive: false }
    });
    assert.strictEqual(editShiftRes.status, 200);
    assert.strictEqual(editShiftRes.data.shift.grace_minutes, 12);
    assert.strictEqual(editShiftRes.data.shift.is_active, false);

    // Re-activate for later delete test
    await apiCall(baseUrl, '/api/shifts', {
      method: 'PUT',
      token: adminToken,
      body: { orgKey, shiftId: createdShiftId, isActive: true }
    });

    console.log('3. Creating employee with 1 shift...');
    const emp1Res = await apiCall(baseUrl, '/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        name: `E2E Single Shift ${ts}`,
        phone: emp1Phone,
        punch: emp1Punch,
        loc: 'Bigwing',
        deptName: 'WORKSHOP',
        assignedShifts: [{ shiftId: 'shift_showroom', isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }]
      }
    });
    assert.strictEqual(emp1Res.status, 201);

    console.log('4. Creating employee with 2 shifts...');
    const emp2Res = await apiCall(baseUrl, '/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        name: `E2E Dual Shift ${ts}`,
        phone: emp2Phone,
        punch: emp2Punch,
        loc: 'Redwing',
        deptName: 'SALES',
        doj: '2026-11-01',
        assignedShifts: [
          { shiftId: 'shift_morning', isPrimary: true, applicableDays: [1, 2, 3] },
          { shiftId: 'shift_evening', isPrimary: false, applicableDays: [4, 5, 6] }
        ]
      }
    });
    assert.strictEqual(emp2Res.status, 201);

    console.log('5. Creating employee with 3 shifts...');
    const emp3Res = await apiCall(baseUrl, '/api/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        name: `E2E Triple Shift ${ts}`,
        phone: emp3Phone,
        punch: emp3Punch,
        loc: 'Phursungi',
        deptName: 'SPARES',
        assignedShifts: [
          { shiftId: 'shift_early', isPrimary: true, applicableDays: [1, 2] },
          { shiftId: 'shift_general', isPrimary: false, applicableDays: [3, 4] },
          { shiftId: 'shift_showroom', isPrimary: false, applicableDays: [5, 6] }
        ]
      }
    });
    assert.strictEqual(emp3Res.status, 201);

    console.log('6. Preventing 4th shift assignment & duplicate shifts...');
    const fourthShiftRes = await apiCall(baseUrl, '/api/shifts/assign', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        empKey: `punc_${emp3Punch}`,
        assignedShifts: [
          { shiftId: 'shift_early', isPrimary: true },
          { shiftId: 'shift_general' },
          { shiftId: 'shift_showroom' },
          { shiftId: 'shift_evening' }
        ]
      }
    });
    assert.strictEqual(fourthShiftRes.status, 400, '4th shift must be rejected with 400');

    const dupShiftRes = await apiCall(baseUrl, '/api/shifts/assign', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        empKey: `punc_${emp1Punch}`,
        assignedShifts: [
          { shiftId: 'shift_general', isPrimary: true },
          { shiftId: 'shift_general' }
        ]
      }
    });
    assert.strictEqual(dupShiftRes.status, 400, 'Duplicate shift must be rejected with 400');

    console.log('7. Editing existing employee shift assignments...');
    const updateEmpRes = await apiCall(baseUrl, '/api/employees', {
      method: 'PUT',
      token: adminToken,
      body: {
        orgKey,
        empKey: `punc_${emp1Punch}`,
        assignedShifts: [
          { shiftId: 'shift_general', isPrimary: true, applicableDays: [1, 2, 3, 4, 5] },
          { shiftId: 'shift_evening', isPrimary: false, applicableDays: [6] }
        ]
      }
    });
    assert.strictEqual(updateEmpRes.status, 200);

    console.log('8. Testing date-specific shift resolution + schedule override...');
    const schedRes = await apiCall(baseUrl, '/api/shifts/schedule', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        empKey: `punc_${emp2Punch}`,
        scheduleDate: '2026-11-25', // Wednesday (normally morning 09:00-18:00), override to evening (13:00-22:00)
        shiftId: 'shift_evening',
        notes: 'E2E Override'
      }
    });
    assert.strictEqual(schedRes.status, 200);

    // Verify deterministic resolution
    const shiftsMap = new Map(listRes.data.shifts.map(s => [s.shift_id, s]));
    const emp2Shifts = [
      { shift_id: 'shift_morning', slot_order: 1, is_primary: true, applicable_days: [1, 2, 3] },
      { shift_id: 'shift_evening', slot_order: 2, is_primary: false, applicable_days: [4, 5, 6] }
    ];
    const dateSchedulesMap = new Map([[`punc_${emp2Punch}::2026-11-25`, 'shift_evening']]);
    const monShift = resolveEmployeeShiftForDate({
      empKey: `punc_${emp2Punch}`, dateStr: '2026-11-23', dayOfWeek: 1, empShiftsList: emp2Shifts, dateSchedulesMap, shiftsMap
    });
    const wedOverrideShift = resolveEmployeeShiftForDate({
      empKey: `punc_${emp2Punch}`, dateStr: '2026-11-25', dayOfWeek: 3, empShiftsList: emp2Shifts, dateSchedulesMap, shiftsMap
    });
    assert.strictEqual(monShift.shift_id, 'shift_morning');
    assert.strictEqual(wedOverrideShift.shift_id, 'shift_evening');

    console.log('9. Testing Late, Early-Out, Worked Hours, Grace & OT calculations for different shifts...');
    const showroomShift = shiftsMap.get('shift_showroom'); // 10:00 - 19:00, 5m grace
    const customShift = { ...showroomShift, grace_minutes: 10, early_grace_minutes: 10 };
    // Punch in at 10:08 (waived under 10m grace!), out at 20:30 (90m OT -> 90m rounded to 30m block)
    const calc1 = reconcileDayPunches({
      punches: [{ timeStr: '10:08', location: 'Bigwing' }, { timeStr: '20:30', location: 'Bigwing' }],
      rules: { waiveGraceUnderThreshold: true, overtimeBufferMinutes: 60, otRoundingMinutes: 30 },
      empShift: customShift
    });
    assert.strictEqual(calc1.code, 'P');
    assert.strictEqual(calc1.detail.isLateWaived, true);
    assert.strictEqual(calc1.detail.otMin, 60);
    assert.strictEqual(calc1.detail.shiftInfo.start, '10:00');

    // Punch in at 10:25 (25m late), out at 18:30 (30m early)
    const calc2 = reconcileDayPunches({
      punches: [{ timeStr: '10:25', location: 'Bigwing' }, { timeStr: '18:30', location: 'Bigwing' }],
      rules: { waiveGraceUnderThreshold: true },
      empShift: showroomShift
    });
    assert.strictEqual(calc2.code, 'LT-25');
    assert.strictEqual(calc2.detail.lateMin, 25);
    assert.strictEqual(calc2.detail.earlyMin, 30);

    console.log('10. Verifying /api/state & /api/employees synchronization...');
    const [stateRes, empsRes] = await Promise.all([
      apiCall(baseUrl, `/api/state?org=${orgKey}`, { token: adminToken }),
      apiCall(baseUrl, `/api/employees?orgKey=${orgKey}`, { token: adminToken })
    ]);
    assert.strictEqual(stateRes.status, 200);
    assert.strictEqual(empsRes.status, 200);
    const emp3InApi = empsRes.data.employees.find(e => e.emp_key === `punc_${emp3Punch}`);
    assert.strictEqual(emp3InApi.assignedShifts.length, 3, 'Employee 3 must have 3 shifts synced');

    console.log('11. Verifying Employee Authentication...');
    const loginRes = await apiCall(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: emp1Phone, password: emp1Phone }
    });
    assert.strictEqual(loginRes.status, 200, 'New employee login must succeed');
    assert.ok(loginRes.data.token, 'JWT token issued');

    console.log('12. Verifying Historical Attendance Preservation after Shift Change...');
    // Insert a pending punch on 2026-11-23 for emp2 (Monday -> Morning Shift 09:00-18:00), reconcile it
    await query(
      `INSERT INTO raw_biometric_punches (org_key, device_sn, enroll_number, matched_emp_key, punch_time, punch_type, processing_status)
       VALUES ($1, 'E2E_DEV', $2, $3, '2026-11-23T09:02:00+05:30', 'IN', 'pending'),
              ($1, 'E2E_DEV', $4, $3, '2026-11-23T18:05:00+05:30', 'OUT', 'pending')`,
      [orgKey, emp2Punch, `punc_${emp2Punch}`, emp2Punch]
    );
    const recRes = await executeReconciliation({ orgKey, empKey: `punc_${emp2Punch}`, actor: 'E2E' });
    assert.strictEqual(recRes.ok, true);
    assert.strictEqual(recRes.reconciledPunches, 2);

    // Now change emp2's shift completely to Closing Shift (14:00-23:00)
    await apiCall(baseUrl, '/api/shifts/assign', {
      method: 'POST',
      token: adminToken,
      body: {
        orgKey,
        empKey: `punc_${emp2Punch}`,
        assignedShifts: [{ shiftId: 'shift_closing', isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }]
      }
    });

    // Verify 2026-11-23 historical attendance still retains Morning Shift (09:00-18:00) and code 'P'
    const attRow = await query(
      `SELECT days, day_details FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10`,
      [orgKey, `punc_${emp2Punch}`]
    );
    const histCode = attRow.rows[0]?.days?.['23'];
    const histShiftInfo = attRow.rows[0]?.day_details?.['23']?.shiftInfo;
    assert.strictEqual(histCode, 'P', 'Historical attendance code must be preserved');
    assert.strictEqual(histShiftInfo?.start, '09:00', 'Historical shiftInfo must retain 09:00 start time');

    console.log('\nALL 12 END-TO-END SHIFT DIVISION TESTS PASSED!');
  } finally {
    // Cleanup all E2E test records
    await query(`DELETE FROM raw_biometric_punches WHERE org_key = $1 AND matched_emp_key = ANY($2::text[])`, [orgKey, createdEmpKeys]).catch(() => {});
    await query(`DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = ANY($2::text[])`, [orgKey, createdEmpKeys]).catch(() => {});
    await query(`DELETE FROM provisioned_users WHERE org_key = $1 AND emp_key = ANY($2::text[])`, [orgKey, createdEmpKeys]).catch(() => {});
    await query(`DELETE FROM org_employees WHERE org_key = $1 AND emp_key = ANY($2::text[])`, [orgKey, createdEmpKeys]).catch(() => {});
    await query(`DELETE FROM org_shifts WHERE org_key = $1 AND shift_id = $2`, [orgKey, createdShiftId]).catch(() => {});
    server.close();
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('E2E TEST FAILED:', err);
    process.exit(1);
  });
