/**
 * End-to-End Verification Suite: Admin-Controlled Employee Password Reset & Mandatory Change
 *
 * Tests all 13 required scenarios against real PostgreSQL + HTTP API handlers:
 *  1. Admin resets password of selected employee
 *  2. Password reset to employee's registered mobile number (scrypt-hashed, no plaintext exposure)
 *  3. Employee logs in with temporary password (mobile number)
 *  4. Employee flagged with mustChangePassword = true
 *  5. Employee blocked from /api/state (403) before changing password
 *  6. Employee changes password via /api/auth/change-password
 *  7. Employee logs in with new password and accesses /api/state (200)
 *  8. Old temporary password rejected (401) after change
 *  9. Admin resets same employee's password again & invalidates active employee JWT (401)
 * 10. Unauthorized employee cannot reset another employee's password (403)
 * 11. Unauthenticated request rejected (401) & nonexistent employee rejected (404)
 * 12. Admin authentication & APIs remain unaffected
 * 13. Password hashes and audit_logs contain zero plaintext passwords
 */

const assert = require('assert');
const http = require('http');
require('./migrate_shift_division');

const { query, queryOne } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');
const resetHandler = require('../api/users/reset-password');
const loginHandler = require('../api/auth/login');
const changePasswordHandler = require('../api/auth/change-password');
const employeesHandler = require('../api/employees');
const stateHandler = require('../api/state');

function createTestServer() {
  return http.createServer((req, res) => {
    const urlPath = (req.url || '').split('?')[0];
    const queryStr = (req.url || '').split('?')[1] || '';
    req.query = Object.fromEntries(new URLSearchParams(queryStr));

    if (urlPath === '/api/users/reset-password') return resetHandler(req, res);
    if (urlPath === '/api/auth/login') return loginHandler(req, res);
    if (urlPath === '/api/auth/change-password') return changePasswordHandler(req, res);
    if (urlPath === '/api/employees') return employeesHandler(req, res);
    if (urlPath === '/api/state') return stateHandler(req, res);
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
  const adminRow = await queryOne("SELECT user_key, org_key, role, name FROM provisioned_users WHERE role IN ('Admin', 'CEO', 'Owner') LIMIT 1");
  const adminToken = signToken({
    sub: adminRow?.user_key || 'phone_9999999999',
    org: orgKey,
    role: adminRow?.role || 'Admin',
    name: adminRow?.name || 'E2E Admin'
  }).token;

  const ts = Date.now().toString().slice(-6);
  const emp1Punch = `661${ts.slice(-3)}`;
  const emp2Punch = `662${ts.slice(-3)}`;
  const emp1Phone = `9610${ts}`;
  const emp2Phone = `9620${ts}`;
  const emp1Key = `punc_${emp1Punch}`;
  const emp2Key = `punc_${emp2Punch}`;
  const createdEmpKeys = [emp1Key, emp2Key];

  try {
    // Setup 2 employees
    for (const [p, ph, nm] of [[emp1Punch, emp1Phone, `Reset Target ${ts}`], [emp2Punch, emp2Phone, `Other Staff ${ts}`]]) {
      const c = await apiCall(baseUrl, '/api/employees', {
        method: 'POST',
        token: adminToken,
        body: { orgKey, name: nm, phone: ph, punch: p, loc: 'Bigwing', deptName: 'WORKSHOP' }
      });
      assert.strictEqual(c.status, 201);
    }

    // 1 & 2. Admin resets emp1's password
    console.log('1 & 2. Admin resetting employee password...');
    const reset1 = await apiCall(baseUrl, '/api/users/reset-password', {
      method: 'POST',
      token: adminToken,
      body: { orgKey, targetEmpKey: emp1Key, targetPhone: emp1Phone }
    });
    assert.strictEqual(reset1.status, 200);
    assert.strictEqual(reset1.data.mustChangePassword, true);
    assert.strictEqual(reset1.data.resetTo, undefined, 'Password/phone must NOT be exposed in reset response');

    // 3 & 4. Employee logs in with temporary password (registered mobile number)
    console.log('3 & 4. Employee logging in with temporary password...');
    const loginTemp = await apiCall(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: emp1Phone, password: emp1Phone }
    });
    assert.strictEqual(loginTemp.status, 200);
    assert.strictEqual(loginTemp.data.user.mustChangePassword, true);
    const tempToken = loginTemp.data.token;

    // 5. Employee cannot access portal/state API before changing password
    console.log('5. Verifying employee is blocked (403) before changing password...');
    const blockedState = await apiCall(baseUrl, `/api/state?org=${orgKey}`, { token: tempToken });
    assert.strictEqual(blockedState.status, 403);
    assert.strictEqual(blockedState.data.mustChangePassword, true);

    // 6. Employee changes password
    console.log('6. Employee setting new secure password...');
    const newPass = `YashHonda#${ts}`;
    const changeRes = await apiCall(baseUrl, '/api/auth/change-password', {
      method: 'POST',
      token: tempToken,
      body: { newPassword: newPass }
    });
    assert.strictEqual(changeRes.status, 200);
    assert.strictEqual(changeRes.data.user.mustChangePassword, false);

    // 7. Employee logs in with new password and accesses /api/state
    console.log('7. Employee logging in with new password & accessing /api/state...');
    const loginNew = await apiCall(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: emp1Phone, password: newPass }
    });
    assert.strictEqual(loginNew.status, 200);
    assert.strictEqual(loginNew.data.user.mustChangePassword, false);
    const activeEmpToken = loginNew.data.token;

    const allowedState = await apiCall(baseUrl, `/api/state?org=${orgKey}`, { token: activeEmpToken });
    assert.strictEqual(allowedState.status, 200);

    // 8. Old temporary password no longer works
    console.log('8. Verifying old temporary password is rejected (401)...');
    const oldTempLogin = await apiCall(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: emp1Phone, password: emp1Phone }
    });
    assert.strictEqual(oldTempLogin.status, 401);

    // 9. Admin resets same employee's password again -> invalidates activeEmpToken!
    console.log('9. Admin resetting password again & verifying session invalidation...');
    const reset2 = await apiCall(baseUrl, '/api/users/reset-password', {
      method: 'POST',
      token: adminToken,
      body: { orgKey, targetEmpKey: emp1Key }
    });
    assert.strictEqual(reset2.status, 200);
    const invalidatedSessionRes = await apiCall(baseUrl, `/api/state?org=${orgKey}`, { token: activeEmpToken });
    assert.strictEqual(invalidatedSessionRes.status, 401, 'Old JWT must be invalidated after password reset');

    // 10. Unauthorized employee cannot reset another employee's password
    console.log('10. Verifying unauthorized employee cannot reset another employee password (403)...');
    const emp2Login = await apiCall(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: emp2Phone, password: emp2Phone }
    });
    const emp2Token = emp2Login.data.token;
    const unauthEmpReset = await apiCall(baseUrl, '/api/users/reset-password', {
      method: 'POST',
      token: emp2Token,
      body: { orgKey, targetEmpKey: emp1Key }
    });
    assert.strictEqual(unauthEmpReset.status, 403);

    // 11. Unauthenticated request rejected (401) & nonexistent employee rejected (404)
    console.log('11. Verifying unauthenticated (401) and nonexistent employee (404)...');
    const noAuthReset = await apiCall(baseUrl, '/api/users/reset-password', {
      method: 'POST',
      body: { orgKey, targetEmpKey: emp1Key }
    });
    assert.strictEqual(noAuthReset.status, 401);

    const notFoundReset = await apiCall(baseUrl, '/api/users/reset-password', {
      method: 'POST',
      token: adminToken,
      body: { orgKey, targetEmpKey: 'punc_NONEXISTENT_99999' }
    });
    assert.strictEqual(notFoundReset.status, 404);

    // 12. Admin APIs remain unaffected
    console.log('12. Verifying Admin APIs remain unaffected...');
    const adminCheck = await apiCall(baseUrl, `/api/employees?orgKey=${orgKey}`, { token: adminToken });
    assert.strictEqual(adminCheck.status, 200);

    // 13. Password hashes and audit logs contain no plaintext password
    console.log('13. Verifying scrypt hash & audit_logs security...');
    const dbUser = await queryOne('SELECT password_value, password_hash, must_change_password, token_version FROM provisioned_users WHERE emp_key = $1', [emp1Key]);
    assert.strictEqual(dbUser.password_value, '[RESET_REQUIRED]');
    assert.ok(dbUser.password_hash.startsWith('scrypt$'), 'Password must be scrypt hashed');
    assert.strictEqual(dbUser.must_change_password, true);
    assert.ok(dbUser.token_version >= 2, 'token_version must increment on reset');

    const auditRow = await queryOne(
      "SELECT actor, target_key, details FROM audit_logs WHERE action = 'admin_reset_password' AND target_key = $1 ORDER BY created_at DESC LIMIT 1",
      [emp1Key]
    );
    assert.ok(auditRow, 'Audit log entry must exist');
    const auditStr = JSON.stringify(auditRow);
    assert.ok(!auditStr.includes(emp1Phone), 'Audit log must not expose temporary password/phone');

    console.log('\nALL 13 PASSWORD RESET E2E TESTS PASSED!');
  } finally {
    await query('DELETE FROM provisioned_users WHERE org_key = $1 AND emp_key = ANY($2::text[])', [orgKey, createdEmpKeys]).catch(() => {});
    await query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key = ANY($2::text[])', [orgKey, createdEmpKeys]).catch(() => {});
    server.close();
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('PASSWORD RESET E2E FAILED:', err);
    process.exit(1);
  });
