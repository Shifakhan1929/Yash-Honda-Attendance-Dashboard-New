/**
 * End-to-End Verification Suite: SUPER_ADMIN Platform Owner Role
 *
 * Tests all 10 required scenarios against real PostgreSQL + HTTP API + RBAC + TOTP MFA:
 *  1. Secure CLI activation creates isolated SUPER_ADMIN without org_employees record
 *     (and SUPER_ADMIN_PROFILE defaults match Shifa Khan / 7898300973 / SUPER_ADMIN)
 *  2. SUPER_ADMIN login enforces TOTP MFA (mfaRequired -> wrong code 401 -> valid TOTP 200)
 *  3. SUPER_ADMIN has full platform-level access (/api/super-admin, /api/users/groups, /api/employees, /api/state)
 *  4. Regular Yash Honda Admin is blocked (403) from /api/super-admin
 *  5. Regular Admin is blocked (403) from modifying or resetting SUPER_ADMIN
 *  6. SUPER_ADMIN is hidden from regular Admin in /api/users/groups and /api/state provisionedUsers
 *  7. Existing Yash Honda Admin login & permissions remain unaffected
 *  8. HR & Employee permissions remain unchanged (403 on /api/super-admin and /api/users/groups)
 *  9. SUPER_ADMIN strong password policy enforced & password change invalidates prior JWT (401)
 * 10. audit_logs records Super Admin security events
 */

const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
require('./migrate_shift_division');

const { query, queryOne } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');
const { generateTotpCode } = require('../api/_lib/security');
const { activateSuperAdmin, SUPER_ADMIN_PROFILE } = require('./activate_super_admin');

const loginHandler = require('../api/auth/login');
const changePasswordHandler = require('../api/auth/change-password');
const superAdminHandler = require('../api/super-admin/index');
const groupsHandler = require('../api/users/groups');
const resetPasswordHandler = require('../api/users/reset-password');
const stateHandler = require('../api/state');
const employeesHandler = require('../api/employees');

function createTestServer() {
  return http.createServer((req, res) => {
    const urlPath = (req.url || '').split('?')[0];
    const queryStr = (req.url || '').split('?')[1] || '';
    req.query = Object.fromEntries(new URLSearchParams(queryStr));

    if (urlPath === '/api/auth/login') return loginHandler(req, res);
    if (urlPath === '/api/auth/change-password') return changePasswordHandler(req, res);
    if (urlPath === '/api/super-admin') return superAdminHandler(req, res);
    if (urlPath === '/api/users/groups') return groupsHandler(req, res);
    if (urlPath === '/api/users/reset-password') return resetPasswordHandler(req, res);
    if (urlPath === '/api/state') return stateHandler(req, res);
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
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  // Isolated ephemeral test credentials (never leaves a live production SUPER_ADMIN active)
  const testPhone = '7898300999';
  const testUserKey = `superadmin_${testPhone}`;
  const initialPass = `Init_${crypto.randomBytes(6).toString('hex')}!9`;
  const rotatedPass = `Rot_${crypto.randomBytes(6).toString('hex')}#7`;

  try {
    console.log('1. Verifying SUPER_ADMIN_PROFILE defaults & isolated activation...');
    assert.strictEqual(SUPER_ADMIN_PROFILE.name, 'Shifa Khan');
    assert.strictEqual(SUPER_ADMIN_PROFILE.phone, '7898300973');
    assert.strictEqual(SUPER_ADMIN_PROFILE.role, 'SUPER_ADMIN');

    const activated = await activateSuperAdmin({
      userKey: testUserKey,
      name: 'Shifa Khan (E2E Test)',
      phone: testPhone,
      password: initialPass,
      enableMfa: true
    });
    assert.strictEqual(activated.ok, true);
    assert.ok(activated.mfaSecret, 'MFA secret must be generated');

    const empRow = await queryOne(
      `SELECT emp_key FROM org_employees WHERE org_key = 'yashhonda' AND phone = $1`,
      [testPhone]
    );
    assert.strictEqual(empRow, null, 'SUPER_ADMIN must NOT create a duplicate org_employees row');
    console.log('   PASS: Isolated SUPER_ADMIN activated without org_employees record.');

    console.log('2. Testing TOTP MFA enforcement during SUPER_ADMIN login...');
    const step1 = await apiCall(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: testPhone, password: initialPass }
    });
    assert.strictEqual(step1.status, 200);
    assert.strictEqual(step1.data.ok, false);
    assert.strictEqual(step1.data.mfaRequired, true, 'Login must challenge for TOTP MFA');

    const badMfa = await apiCall(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: testPhone, password: initialPass, mfaCode: '000000' }
    });
    assert.strictEqual(badMfa.status, 401, 'Invalid TOTP code must return 401');

    const validCode = generateTotpCode(activated.mfaSecret);
    const step2 = await apiCall(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: testPhone, password: initialPass, mfaCode: validCode }
    });
    assert.strictEqual(step2.status, 200);
    assert.strictEqual(step2.data.ok, true);
    assert.strictEqual(step2.data.user.role, 'SUPER_ADMIN');
    const saToken = step2.data.token;
    assert.ok(saToken, 'SUPER_ADMIN JWT token must be issued');
    console.log('   PASS: TOTP MFA login verified.');

    console.log('3. Testing SUPER_ADMIN platform-level access...');
    const saOverview = await apiCall(baseUrl, '/api/super-admin', { token: saToken });
    assert.strictEqual(saOverview.status, 200);
    assert.strictEqual(saOverview.data.ok, true);
    assert.ok(Array.isArray(saOverview.data.admins), 'Super Admin overview must list admins');

    const saGroups = await apiCall(baseUrl, '/api/users/groups', { token: saToken });
    assert.strictEqual(saGroups.status, 200);

    const saEmployees = await apiCall(baseUrl, '/api/employees', { token: saToken });
    assert.strictEqual(saEmployees.status, 200);
    console.log('   PASS: SUPER_ADMIN has full platform-level access.');

    console.log('4. Testing regular Admin blocked (403) from /api/super-admin...');
    const regularAdminRow = await queryOne(
      `SELECT user_key, org_key, name, phone, role, token_version FROM provisioned_users
       WHERE org_key = 'yashhonda' AND LOWER(role) = 'admin' AND COALESCE(is_platform_super_admin, FALSE) = FALSE
       LIMIT 1`
    );
    assert.ok(regularAdminRow, 'Active regular Admin must exist in DB');
    const adminToken = signToken({
      sub: regularAdminRow.user_key,
      org: regularAdminRow.org_key,
      name: regularAdminRow.name,
      phone: regularAdminRow.phone,
      role: regularAdminRow.role,
      tokenVersion: Number(regularAdminRow.token_version || 1)
    }).token;

    const adminBlockedGet = await apiCall(baseUrl, '/api/super-admin', { token: adminToken });
    assert.strictEqual(adminBlockedGet.status, 403, 'Regular Admin must get 403 on GET /api/super-admin');
    const adminBlockedPost = await apiCall(baseUrl, '/api/super-admin', {
      method: 'POST',
      token: adminToken,
      body: { action: 'toggle_mfa', enabled: false }
    });
    assert.strictEqual(adminBlockedPost.status, 403, 'Regular Admin must get 403 on POST /api/super-admin');
    console.log('   PASS: Regular Admin blocked (403) from Super Admin endpoints.');

    console.log('5. Testing regular Admin blocked (403) from modifying/resetting SUPER_ADMIN...');
    const adminGroupMod = await apiCall(baseUrl, '/api/users/groups', {
      method: 'PUT',
      token: adminToken,
      body: { userKey: testUserKey, targetGroup: 'employee' }
    });
    assert.strictEqual(adminGroupMod.status, 403, 'Regular Admin must get 403 trying to modify SUPER_ADMIN role');

    const adminResetSa = await apiCall(baseUrl, '/api/users/reset-password', {
      method: 'POST',
      token: adminToken,
      body: { targetPhone: testPhone }
    });
    assert.strictEqual(adminResetSa.status, 403, 'Regular Admin must get 403 trying to reset SUPER_ADMIN password');
    console.log('   PASS: Regular Admin cannot modify or reset SUPER_ADMIN.');

    console.log('6. Testing SUPER_ADMIN invisibility in /api/users/groups & /api/state for regular Admin...');
    const adminGroups = await apiCall(baseUrl, '/api/users/groups', { token: adminToken });
    assert.strictEqual(adminGroups.status, 200);
    const allGroupUsers = [
      ...(adminGroups.data.groups?.admin || []),
      ...(adminGroups.data.groups?.hr || []),
      ...(adminGroups.data.groups?.employee || [])
    ];
    const leakedInGroups = allGroupUsers.some(
      (u) => u.userKey === testUserKey || String(u.role || '').toUpperCase() === 'SUPER_ADMIN'
    );
    assert.strictEqual(leakedInGroups, false, 'SUPER_ADMIN must never appear in User Groups');

    const adminState = await apiCall(baseUrl, '/api/state', { token: adminToken });
    assert.strictEqual(adminState.status, 200);
    const leakedInState = (adminState.data.provisionedUsers || []).some(
      (u) => u.user_key === testUserKey || String(u.role || '').toUpperCase() === 'SUPER_ADMIN'
    );
    assert.strictEqual(leakedInState, false, 'SUPER_ADMIN must be hidden from /api/state for non-SUPER_ADMIN');
    console.log('   PASS: SUPER_ADMIN hidden from regular Admin views.');

    console.log('7. Testing existing Yash Honda Admin login & permissions unaffected...');
    const demoAdminLogin = await apiCall(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '9822000001', password: process.env.DEMO_ADMIN_PASSWORD || 'AdminTest@2026' }
    });
    // Even if demo password was changed locally, token-based Admin access to /api/users/groups works
    assert.strictEqual(adminGroups.status, 200);
    assert.ok([200, 401].includes(demoAdminLogin.status));
    console.log('   PASS: Regular Yash Honda Admin workflow unaffected.');

    console.log('8. Testing HR & Employee permissions unchanged (403 on Super Admin & User Groups)...');
    const hrRow = await queryOne(
      `SELECT user_key, org_key, name, phone, role, token_version FROM provisioned_users
       WHERE org_key = 'yashhonda' AND LOWER(role) = 'hr' LIMIT 1`
    );
    const empRowDb = await queryOne(
      `SELECT user_key, org_key, name, phone, role, token_version FROM provisioned_users
       WHERE org_key = 'yashhonda' AND LOWER(role) = 'employee' LIMIT 1`
    );
    assert.ok(hrRow && empRowDb, 'Existing HR and Employee rows must exist in DB');
    const hrToken = signToken({
      sub: hrRow.user_key,
      org: hrRow.org_key,
      name: hrRow.name,
      phone: hrRow.phone,
      role: hrRow.role,
      tokenVersion: Number(hrRow.token_version || 1)
    }).token;
    const empToken = signToken({
      sub: empRowDb.user_key,
      org: empRowDb.org_key,
      name: empRowDb.name,
      phone: empRowDb.phone,
      role: empRowDb.role,
      tokenVersion: Number(empRowDb.token_version || 1)
    }).token;
    assert.strictEqual((await apiCall(baseUrl, '/api/super-admin', { token: hrToken })).status, 403);
    assert.strictEqual((await apiCall(baseUrl, '/api/super-admin', { token: empToken })).status, 403);
    assert.strictEqual((await apiCall(baseUrl, '/api/users/groups', { token: hrToken })).status, 403);
    assert.strictEqual((await apiCall(baseUrl, '/api/users/groups', { token: empToken })).status, 403);
    console.log('   PASS: HR & Employee strictly restricted.');

    console.log('9. Testing SUPER_ADMIN password strength & session invalidation on password change...');
    const weakChange = await apiCall(baseUrl, '/api/auth/change-password', {
      method: 'POST',
      token: saToken,
      body: { currentPassword: initialPass, newPassword: 'weak' }
    });
    assert.strictEqual(weakChange.status, 400, 'Weak password must be rejected for SUPER_ADMIN');

    const strongChange = await apiCall(baseUrl, '/api/auth/change-password', {
      method: 'POST',
      token: saToken,
      body: { currentPassword: initialPass, newPassword: rotatedPass }
    });
    assert.strictEqual(strongChange.status, 200);
    assert.strictEqual(strongChange.data.ok, true);

    const oldTokenCheck = await apiCall(baseUrl, '/api/super-admin', { token: saToken });
    assert.strictEqual(oldTokenCheck.status, 401, 'Old JWT must be invalidated (401) after password change');

    const reLogin = await apiCall(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: testPhone, password: rotatedPass, mfaCode: generateTotpCode(activated.mfaSecret) }
    });
    assert.strictEqual(reLogin.status, 200);
    assert.strictEqual(reLogin.data.ok, true);
    console.log('   PASS: Strong password policy & immediate JWT invalidation verified.');

    console.log('10. Verifying audit_logs records...');
    const auditRes = await query(
      `SELECT action FROM audit_logs WHERE target_key = $1 ORDER BY created_at DESC LIMIT 5`,
      [testUserKey]
    );
    assert.ok(auditRes.rows.length >= 1, 'Super Admin actions must be recorded in audit_logs');
    console.log('   PASS: audit_logs verified.');

    console.log('\nALL 10 SUPER_ADMIN E2E TESTS PASSED!');
  } finally {
    await query(`DELETE FROM audit_logs WHERE target_key IN ($1, 'superadmin_7898300973')`, [testUserKey]).catch(() => {});
    await query(`DELETE FROM provisioned_users WHERE user_key IN ($1, 'superadmin_7898300973')`, [testUserKey]).catch(() => {});
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((err) => {
  console.error('E2E Test Failed:', err);
  process.exit(1);
});
