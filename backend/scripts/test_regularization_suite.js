/**
 * Regression Test Suite: Punch Regularization Persistence & Leave/Regularization Reconciliation
 * Tests live backend HTTP API (http://localhost:3001) + PostgreSQL database persistence.
 */
const fs = require('fs');
const path = require('path');

// Load backend/.env.local
const envPath = path.join(process.cwd(), 'backend', '.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const idx = t.indexOf('=');
    if (idx === -1) continue;
    const k = t.slice(0, idx).trim();
    let v = t.slice(idx + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

const { query: pgQuery, closePool } = require('../api/_lib/db');

const BASE_URL = 'http://localhost:3001';
let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${msg}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${msg}`);
  }
}

async function api(method, endpoint, body = null, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

async function main() {
  console.log('\n=== Punch Regularization & Attendance Reconciliation Suite ===');

  const empLogin = await api('POST', '/api/auth/login', {
    phone: '9822000004',
    password: 'EmployeeTest@2026',
    orgKey: 'yashhonda'
  });
  assert(empLogin.status === 200 && empLogin.data?.token, 'Employee login succeeds');
  const empToken = empLogin.data?.token;
  const empKey = empLogin.data?.user?.empKey || 'punc_1042';

  const adminLogin = await api('POST', '/api/auth/login', {
    phone: '9822000001',
    password: 'AdminTest@2026',
    orgKey: 'yashhonda'
  });
  assert(adminLogin.status === 200 && adminLogin.data?.token, 'Admin login succeeds');
  const adminToken = adminLogin.data?.token;

  // Snapshot attendance_monthly for Nov 2026 (year=2026, month_idx=10) so we can restore cleanly
  const snapRes = await pgQuery(
    `SELECT days, day_details, stats FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10`,
    ['yashhonda', empKey]
  );
  const hadSnapshot = snapRes.rows.length > 0;
  const origSnapshot = hadSnapshot ? snapRes.rows[0] : null;

  const createdIds = [];

  try {
    // 1. Validation tests
    const badReason = await api('POST', '/api/regularizations', {
      year: 2026, monthIdx: 10, dayNum: 28, requestedStatus: 'P', reason: '   '
    }, empToken);
    assert(badReason.status === 400, 'Rejects empty regularization reason (400)');

    const badTime = await api('POST', '/api/regularizations', {
      year: 2026, monthIdx: 10, dayNum: 28, requestedStatus: 'P', inTime: '25:99', reason: 'Test'
    }, empToken);
    assert(badTime.status === 400, 'Rejects invalid time format 25:99 (400)');

    const badStatus = await api('POST', '/api/regularizations', {
      year: 2026, monthIdx: 10, dayNum: 28, requestedStatus: 'XYZ', reason: 'Test'
    }, empToken);
    assert(badStatus.status === 400, 'Rejects invalid requestedStatus XYZ (400)');

    // 2. Cross-employee submission blocked
    const crossEmp = await api('POST', '/api/regularizations', {
      empKey: 'punc_9999', year: 2026, monthIdx: 10, dayNum: 28, requestedStatus: 'P', reason: 'Spoof'
    }, empToken);
    assert(crossEmp.status === 403, 'Blocks employee from submitting regularization for another employee (403)');

    // 3. Employee submits valid regularization for Day 28
    const createRes = await api('POST', '/api/regularizations', {
      empKey,
      employeeName: 'Aman Sharma',
      punchCode: '1042',
      year: 2026,
      monthIdx: 10,
      dayNum: 28,
      requestedStatus: 'P',
      inTime: '09:30',
      outTime: '18:30',
      reasonCategory: 'Forgot Punch-In (Clock-in missed)',
      reason: 'Biometric scanner offline at morning shift'
    }, empToken);
    assert(createRes.status === 201 && createRes.data?.ok && createRes.data?.regularization?.id, 'Employee submits regularization request (201)');
    const regId1 = createRes.data?.regularization?.id;
    if (regId1) createdIds.push(regId1);

    // 4. Duplicate PENDING request for same day blocked
    const dupRes = await api('POST', '/api/regularizations', {
      year: 2026, monthIdx: 10, dayNum: 28, requestedStatus: 'P', reason: 'Duplicate'
    }, empToken);
    assert(dupRes.status === 400, 'Prevents duplicate PENDING regularization for same day (400)');

    // 5. Employee cannot approve own request
    const empApprove = await api('POST', '/api/regularizations/action', {
      requestId: regId1, action: 'APPROVE'
    }, empToken);
    assert(empApprove.status === 403, 'Blocks employee from approving regularization request (403)');

    // 6. Employee and Admin GET /api/regularizations
    const empList = await api('GET', '/api/regularizations?orgKey=yashhonda', null, empToken);
    assert(
      empList.status === 200 && Array.isArray(empList.data?.regularizations) && empList.data.regularizations.some(r => r.id === regId1),
      'Employee GET /api/regularizations includes own request'
    );
    assert(
      empList.data.regularizations.every(r => r.emp_key === empKey),
      'Employee GET /api/regularizations only returns own records'
    );

    const adminList = await api('GET', '/api/regularizations?orgKey=yashhonda', null, adminToken);
    assert(
      adminList.status === 200 && adminList.data?.regularizations?.some(r => r.id === regId1 && r.status === 'PENDING'),
      'Admin GET /api/regularizations sees pending employee request'
    );

    // 7. Admin approves request -> updates DB status, attendance_monthly, and audit_logs
    const approveRes = await api('POST', '/api/regularizations/action', {
      requestId: regId1, action: 'APPROVE', adminRemark: 'Verified with security log'
    }, adminToken);
    assert(
      approveRes.status === 200 && approveRes.data?.regularization?.status === 'APPROVED',
      'Admin APPROVE updates request status to APPROVED'
    );

    const attAfterApprove = await pgQuery(
      `SELECT days, day_details FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10`,
      ['yashhonda', empKey]
    );
    const daysObj = attAfterApprove.rows[0]?.days || {};
    const detailsObj = attAfterApprove.rows[0]?.day_details || {};
    assert(daysObj['28'] === 'P', 'Approved regularization sets attendance_monthly days["28"] = "P"');
    assert(detailsObj['28']?.inTime === '09:30' && detailsObj['28']?.outTime === '18:30', 'Approved regularization persists inTime/outTime in day_details');

    const auditApprove = await pgQuery(
      `SELECT action FROM audit_logs WHERE target_key = $1 AND action = 'REGULARIZATION_REQUEST_APPROVED'`,
      [regId1]
    );
    assert(auditApprove.rows.length === 1, 'Audit log records REGULARIZATION_REQUEST_APPROVED');

    // 8. Re-actioning already APPROVED request fails
    const reAction = await api('POST', '/api/regularizations/action', {
      requestId: regId1, action: 'REJECT'
    }, adminToken);
    assert(reAction.status === 400, 'Prevents re-actioning an already APPROVED request (400)');

    // 9. Second request -> Admin REJECTs -> must NOT modify attendance_monthly
    const createRes2 = await api('POST', '/api/regularizations', {
      year: 2026, monthIdx: 10, dayNum: 29, requestedStatus: 'HD', reason: 'Half day field visit'
    }, empToken);
    assert(createRes2.status === 201 && createRes2.data?.regularization?.id, 'Employee submits second regularization for Day 29 (201)');
    const regId2 = createRes2.data?.regularization?.id;
    if (regId2) createdIds.push(regId2);

    const rejectRes = await api('POST', '/api/regularizations/action', {
      requestId: regId2, action: 'REJECT', adminRemark: 'No field visit log'
    }, adminToken);
    assert(rejectRes.status === 200 && rejectRes.data?.regularization?.status === 'REJECTED', 'Admin REJECT updates request status to REJECTED');

    const attAfterReject = await pgQuery(
      `SELECT days FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10`,
      ['yashhonda', empKey]
    );
    assert(attAfterReject.rows[0]?.days?.['29'] !== 'HD', 'Rejected regularization does NOT modify attendance_monthly Day 29');

    // 10. Verify /api/state returns updated attendance_monthly for frontend Today/Monthly/Muster Matrix
    const stateRes = await api('GET', '/api/state?orgKey=yashhonda', null, empToken);
    assert(stateRes.status === 200 && stateRes.data?.ok, 'GET /api/state succeeds for authenticated employee');
  } finally {
    // Cleanup test regularizations & audit logs and restore attendance_monthly snapshot
    if (createdIds.length > 0) {
      await pgQuery(`DELETE FROM audit_logs WHERE target_key = ANY($1::text[])`, [createdIds]);
      await pgQuery(`DELETE FROM org_regularization_requests WHERE id = ANY($1::text[])`, [createdIds]);
    }
    if (hadSnapshot && origSnapshot) {
      await pgQuery(
        `UPDATE attendance_monthly SET days = $1::jsonb, day_details = $2::jsonb, stats = $3::jsonb WHERE org_key = $4 AND emp_key = $5 AND year = 2026 AND month_idx = 10`,
        [JSON.stringify(origSnapshot.days), JSON.stringify(origSnapshot.day_details), JSON.stringify(origSnapshot.stats), 'yashhonda', empKey]
      );
    }
    await closePool();
  }

  console.log(`\nResults: ${passed} PASSED, ${failed} FAILED\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal suite error:', err);
  process.exit(1);
});
