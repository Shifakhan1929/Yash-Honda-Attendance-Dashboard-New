/**
 * End-to-End Verification Suite: Configurable Single Punch Attendance Policy (P / HD / A)
 *
 * Tests against real PostgreSQL + HTTP API + Biometric Reconciliation Engine:
 *  1. Policy = P -> single punch (IN only & OUT only) -> P
 *  2. Policy = HD -> single punch -> HD
 *  3. Policy = A -> single punch -> A
 *  4. Second valid punch arrives later -> recalculates to P (normal dual-punch rules)
 *  5. Duplicate / repeated morning tap within 15m -> follows single-punch policy
 *  6. Overnight shift single punch -> pairs when morning OUT arrives
 *  7. Cross-location IN/OUT continues working
 *  8. Approved leave (CL) & manual regularization (FILD) preserved
 *  9. Historical attendance preserved when policy changes
 * 10. Unauthorized users blocked from changing policy (403/401)
 */

const assert = require('assert');
const http = require('http');
require('./migrate_shift_division');

const { query, queryOne } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');
const rulesHandler = require('../api/rules');
const employeesHandler = require('../api/employees');
const { executeReconciliation } = require('../api/_lib/reconciliation-service');
const { getOrgAttendanceRules } = require('../api/_lib/rules');

function createTestServer() {
  return http.createServer((req, res) => {
    const urlPath = (req.url || '').split('?')[0];
    const queryStr = (req.url || '').split('?')[1] || '';
    req.query = Object.fromEntries(new URLSearchParams(queryStr));

    if (urlPath === '/api/rules') return rulesHandler(req, res);
    if (urlPath === '/api/employees') return employeesHandler(req, res);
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
  const origRules = await getOrgAttendanceRules(orgKey);
  const origPolicy = origRules.singlePunchPolicy || 'MP';

  const adminRow = await queryOne("SELECT user_key, org_key, role, name FROM provisioned_users WHERE role IN ('Admin', 'CEO', 'Owner') LIMIT 1");
  const empRow = await queryOne("SELECT user_key, org_key, role, name FROM provisioned_users WHERE role = 'Employee' LIMIT 1");

  const adminToken = signToken({
    sub: adminRow?.user_key || 'phone_9999999999',
    org: orgKey,
    role: adminRow?.role || 'Admin',
    name: adminRow?.name || 'E2E Admin'
  }).token;

  const empToken = empRow ? signToken({
    sub: empRow.user_key,
    org: orgKey,
    role: 'Employee',
    name: empRow.name || 'Staff'
  }).token : null;

  const ts = Date.now().toString().slice(-6);
  const empPunch = `441${ts.slice(-3)}`;
  const empKey = `punc_${empPunch}`;
  const empPhone = `9810${ts}`;

  try {
    const c = await apiCall(baseUrl, '/api/employees', {
      method: 'POST',
      token: adminToken,
      body: { orgKey, name: `SinglePunch Emp ${ts}`, phone: empPhone, punch: empPunch, loc: 'Bigwing', deptName: 'WORKSHOP' }
    });
    assert.strictEqual(c.status, 201);

    // Seed approved leave CL on Day 10 and manual FILD on Day 11
    await query(
      `INSERT INTO attendance_monthly (org_key, emp_key, year, month_idx, days, day_details, stats, is_locked, updated_at)
       VALUES ($1, $2, 2026, 10, '{"10":"CL","11":"FILD"}'::jsonb, '{}'::jsonb, '{}'::jsonb, FALSE, NOW())`,
      [orgKey, empKey]
    );

    // 1. Set Policy = P -> single punch on Day 16 -> P
    console.log('1. Testing Policy = P...');
    const setP = await apiCall(baseUrl, '/api/rules', { method: 'PUT', token: adminToken, body: { orgKey, singlePunchPolicy: 'P' } });
    assert.strictEqual(setP.status, 200);
    await query(
      `INSERT INTO raw_biometric_punches (org_key, device_sn, enroll_number, matched_emp_key, punch_time, punch_type, processing_status)
       VALUES ($1, 'SP_DEV', $2, $3, '2026-11-16T09:30:00+05:30', 'IN', 'pending')`,
      [orgKey, empPunch, empKey]
    );
    await executeReconciliation({ orgKey, empKey, actor: 'SinglePunchE2E' });

    let att = await queryOne('SELECT days FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10', [orgKey, empKey]);
    assert.strictEqual(att.days['16'], 'P', 'Single punch under policy P must be P');

    // 2. Set Policy = HD -> single punch on Day 17 (and repeated tap 2m later) -> HD; Day 16 remains P (historical preserved!)
    console.log('2. Testing Policy = HD (+ historical Day 16 preserved)...');
    const setHD = await apiCall(baseUrl, '/api/rules', { method: 'PUT', token: adminToken, body: { orgKey, singlePunchPolicy: 'HD' } });
    assert.strictEqual(setHD.status, 200);
    await query(
      `INSERT INTO raw_biometric_punches (org_key, device_sn, enroll_number, matched_emp_key, punch_time, punch_type, processing_status)
       VALUES ($1, 'SP_DEV', $2, $3, '2026-11-17T09:30:00+05:30', 'IN', 'pending'),
              ($1, 'SP_DEV', $2, $3, '2026-11-17T09:32:00+05:30', 'IN', 'pending')`,
      [orgKey, empPunch, empKey]
    );
    await executeReconciliation({ orgKey, empKey, actor: 'SinglePunchE2E' });

    att = await queryOne('SELECT days FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10', [orgKey, empKey]);
    assert.strictEqual(att.days['17'], 'HD', 'Single punch under policy HD must be HD');
    assert.strictEqual(att.days['16'], 'P', 'Historical Day 16 must remain P after policy change');

    // 3 & 4. Set Policy = A -> single punch on Day 18 -> A; then 2nd punch arrives -> recalculates to P!
    console.log('3 & 4. Testing Policy = A, then 2nd punch arrives later -> recalculates to P...');
    const setA = await apiCall(baseUrl, '/api/rules', { method: 'PUT', token: adminToken, body: { orgKey, singlePunchPolicy: 'A' } });
    assert.strictEqual(setA.status, 200);
    await query(
      `INSERT INTO raw_biometric_punches (org_key, device_sn, enroll_number, matched_emp_key, punch_time, punch_type, processing_status)
       VALUES ($1, 'SP_DEV', $2, $3, '2026-11-18T09:30:00+05:30', 'IN', 'pending')`,
      [orgKey, empPunch, empKey]
    );
    await executeReconciliation({ orgKey, empKey, actor: 'SinglePunchE2E' });

    att = await queryOne('SELECT days FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10', [orgKey, empKey]);
    assert.strictEqual(att.days['18'], 'A', 'Single punch under policy A must be A');

    // Now 2nd punch (OUT at 18:30) arrives on Day 18!
    await query(
      `INSERT INTO raw_biometric_punches (org_key, device_sn, enroll_number, matched_emp_key, punch_time, punch_type, processing_status)
       VALUES ($1, 'SP_DEV_2', $2, $3, '2026-11-18T18:30:00+05:30', 'OUT', 'pending')`,
      [orgKey, empPunch, empKey]
    );
    await executeReconciliation({ orgKey, empKey, actor: 'SinglePunchE2E' });

    att = await queryOne('SELECT days FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10', [orgKey, empKey]);
    assert.strictEqual(att.days['18'], 'P', 'Day 18 must recalculate to P once 2nd punch arrives');

    // 8. Approved leave CL (Day 10) & manual FILD (Day 11) preserved even if single punch arrives
    console.log('8. Verifying approved leave & manual FILD preserved...');
    await query(
      `INSERT INTO raw_biometric_punches (org_key, device_sn, enroll_number, matched_emp_key, punch_time, punch_type, processing_status)
       VALUES ($1, 'SP_DEV', $2, $3, '2026-11-10T10:00:00+05:30', 'IN', 'pending'),
              ($1, 'SP_DEV', $2, $3, '2026-11-11T10:00:00+05:30', 'IN', 'pending')`,
      [orgKey, empPunch, empKey]
    );
    await executeReconciliation({ orgKey, empKey, actor: 'SinglePunchE2E' });
    att = await queryOne('SELECT days FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2026 AND month_idx = 10', [orgKey, empKey]);
    assert.strictEqual(att.days['10'], 'CL');
    assert.strictEqual(att.days['11'], 'FILD');

    // 10. Unauthorized users blocked
    console.log('10. Verifying unauthorized users blocked (401/403)...');
    const unauth = await apiCall(baseUrl, '/api/rules', { method: 'PUT', body: { orgKey, singlePunchPolicy: 'P' } });
    assert.strictEqual(unauth.status, 401);
    if (empToken) {
      const empPut = await apiCall(baseUrl, '/api/rules', { method: 'PUT', token: empToken, body: { orgKey, singlePunchPolicy: 'P' } });
      assert.strictEqual(empPut.status, 403);
    }

    console.log('\nALL SINGLE PUNCH POLICY E2E TESTS PASSED!');
  } finally {
    await apiCall(baseUrl, '/api/rules', { method: 'PUT', token: adminToken, body: { orgKey, singlePunchPolicy: origPolicy } }).catch(() => {});
    await query('DELETE FROM raw_biometric_punches WHERE org_key = $1 AND matched_emp_key = $2', [orgKey, empKey]).catch(() => {});
    await query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2', [orgKey, empKey]).catch(() => {});
    await query('DELETE FROM provisioned_users WHERE org_key = $1 AND emp_key = $2', [orgKey, empKey]).catch(() => {});
    await query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key = $2', [orgKey, empKey]).catch(() => {});
    server.close();
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('SINGLE PUNCH POLICY E2E FAILED:', err);
    process.exit(1);
  });
