/**
 * Comprehensive Error Handling, Standardized API Response & Notification Test Suite
 * Covers all 14 scenarios requested in the Error Handling & Notification System audit.
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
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

const { query, queryOne, closePool, sanitizeError } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');
const { sendJson, sendSuccess, sendError } = require('../api/_lib/supabase');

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

  const ts = Date.now().toString().slice(-6);
  const punch = `771${ts.slice(-3)}`;
  const empKey = `punc_${punch}`;
  const phone = `9877${ts}`;
  let createdLeaveId = null;
  let createdRegId = null;

  const adminRow = await queryOne("SELECT user_key, role, name FROM provisioned_users WHERE role IN ('Admin','CEO','Owner') LIMIT 1");
  const adminToken = signToken({
    sub: adminRow?.user_key || 'DEMO-ADMIN',
    org: ORG_KEY,
    role: adminRow?.role || 'Admin',
    name: adminRow?.name || 'Admin'
  }).token;

  try {
    console.log('\n=== 1. EMPLOYEE LIFECYCLE SUCCESS & ERROR HANDLING ===');

    // 1. Successful employee creation
    const createOk = await api('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: { orgKey: ORG_KEY, name: `Audit Emp ${ts}`, phone, punch, loc: 'Bigwing', deptName: 'WORKSHOP' }
    });
    check('1. Successful employee creation (201, ok:true, success:true)', createOk.status === 201 && createOk.data.ok === true && createOk.data.success === true);

    // 2. Employee creation with invalid data
    const createInvalid = await api('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: { orgKey: ORG_KEY, name: '', phone: '123', punch: '' }
    });
    check('2. Invalid employee creation rejected (400, success:false, code:VALIDATION_ERROR)', createInvalid.status === 400 && createInvalid.data.success === false && createInvalid.data.code === 'VALIDATION_ERROR' && Boolean(createInvalid.data.message));

    // 3. Duplicate employee creation
    const createDup = await api('/api/employees', {
      method: 'POST',
      token: adminToken,
      body: { orgKey: ORG_KEY, name: `Audit Emp Dup ${ts}`, phone, punch, loc: 'Bigwing', deptName: 'WORKSHOP' }
    });
    check('3. Duplicate employee creation rejected (409, success:false, code:CONFLICT)', createDup.status === 409 && createDup.data.success === false && createDup.data.code === 'CONFLICT');

    // 4. Successful employee update
    const updOk = await api('/api/employees', {
      method: 'PUT',
      token: adminToken,
      body: { orgKey: ORG_KEY, empKey, name: `Audit Emp Updated ${ts}`, desig: 'Senior Tech' }
    });
    check('4. Successful employee update (200, ok:true, success:true)', updOk.status === 200 && updOk.data.ok === true && updOk.data.success === true);

    // 5. Failed employee update (nonexistent employee)
    const updFail = await api('/api/employees', {
      method: 'PUT',
      token: adminToken,
      body: { orgKey: ORG_KEY, empKey: 'punc_NONEXISTENT_999999', name: 'Ghost' }
    });
    check('5. Failed employee update on nonexistent record (404, success:false, code:NOT_FOUND)', updFail.status === 404 && updFail.data.success === false && updFail.data.code === 'NOT_FOUND');

    console.log('\n=== 2. LEAVE, REGULARIZATION & ATTENDANCE API ERROR HANDLING ===');

    const empToken = signToken({
      sub: `phone_${phone}`,
      empKey,
      org: ORG_KEY,
      role: 'Employee',
      name: `Audit Emp Updated ${ts}`
    }).token;

    // Seed provisioned_users row for empToken authoritative DB check
    await query(
      `INSERT INTO provisioned_users (user_key, org_key, emp_key, name, phone, punch, role, role_key, location, dept, desig, password_value, must_change_password, token_version, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'Employee', 'Employee', 'Bigwing', 'WORKSHOP', 'Senior Tech', '[RESET_REQUIRED]', FALSE, 1, NOW(), NOW())
       ON CONFLICT (user_key) DO UPDATE SET emp_key = EXCLUDED.emp_key, must_change_password = FALSE`,
      [`phone_${phone}`, ORG_KEY, empKey, `Audit Emp Updated ${ts}`, phone, punch]
    );

    // 6 & 7. Leave creation, unauthorized approval, and authorized approval
    const lvCreate = await api('/api/leaves', {
      method: 'POST',
      token: empToken,
      body: { orgKey: ORG_KEY, empKey, leaveType: 'Casual Leave', fromDate: '2026-11-28', toDate: '2026-11-28', durationType: 'FULL_DAY', reason: 'Audit test leave' }
    });
    if (!(lvCreate.status >= 200 && lvCreate.status < 300 && lvCreate.data.success === true)) {
      console.error('lvCreate response:', lvCreate);
    }
    check('Leave request created (200/201, success:true)', (lvCreate.status === 200 || lvCreate.status === 201) && lvCreate.data.success === true);
    createdLeaveId = lvCreate.data.leave?.id || lvCreate.data.request?.id;

    const lvUnauth = await api('/api/leaves/action', {
      method: 'POST',
      token: empToken,
      body: { orgKey: ORG_KEY, id: createdLeaveId, action: 'APPROVE', remark: 'Self approve attempt' }
    });
    check('7. Unauthorized leave approval blocked (403, success:false, code:FORBIDDEN)', lvUnauth.status === 403 && lvUnauth.data.success === false && lvUnauth.data.code === 'FORBIDDEN');

    const lvApprove = await api('/api/leaves/action', {
      method: 'POST',
      token: adminToken,
      body: { orgKey: ORG_KEY, id: createdLeaveId, action: 'APPROVE', remark: 'Approved in audit' }
    });
    check('6. Successful leave approval by Admin (200, success:true)', lvApprove.status === 200 && lvApprove.data.success === true);

    // 8. Successful attendance regularization
    const regCreate = await api('/api/regularizations', {
      method: 'POST',
      token: empToken,
      body: { orgKey: ORG_KEY, empKey, year: 2026, monthIdx: 10, dayNum: 27, requestedStatus: 'P', inTime: '09:30', outTime: '18:30', reason: 'Audit biometric sync issue' }
    });
    check('8a. Regularization submitted (201, success:true)', regCreate.status === 201 && regCreate.data.success === true);
    createdRegId = regCreate.data.request?.id || regCreate.data.regularization?.id || regCreate.data.id;

    const regApprove = await api('/api/regularizations/action', {
      method: 'POST',
      token: adminToken,
      body: { orgKey: ORG_KEY, requestId: createdRegId, action: 'APPROVE', adminRemark: 'Verified' }
    });
    if (!(regApprove.status === 200 && regApprove.data.success === true)) {
      console.error('regApprove response:', regApprove, 'regCreate:', regCreate.data);
    }
    check('8b. Successful attendance regularization approval (200, success:true)', regApprove.status === 200 && regApprove.data.success === true);

    // 9. Failed attendance API request (invalid monthIdx)
    const attFail = await api('/api/ingest', {
      method: 'POST',
      token: adminToken,
      body: { orgKey: ORG_KEY, monthIdx: 99, employees: [] }
    });
    check('9. Failed attendance ingest request (400, success:false, code:VALIDATION_ERROR)', attFail.status === 400 && attFail.data.success === false && attFail.data.code === 'VALIDATION_ERROR');

    console.log('\n=== 3. SESSION EXPIRATION, NETWORK, TIMEOUT & DB SANITIZATION ===');

    // 12. Session expiration / invalid JWT
    const expiredRes = await api('/api/employees?orgKey=yashhonda', { token: 'invalid.jwt.token' });
    check('12. Invalid/expired session rejected (401, success:false, code:UNAUTHORIZED)', expiredRes.status === 401 && expiredRes.data.success === false && expiredRes.data.code === 'UNAUTHORIZED');

    // 10 & 11 & 13. Frontend apiFetch offline, unreachable server, and timeout handling
    const apiClientUrl = new URL('../../frontend/src/api/apiClient.js', `file://${__filename.replace(/\\/g, '/')}`).href;
    const apiClient = await import(apiClientUrl);

    // 11. Backend server unavailable (closed port)
    const unavailRes = await apiClient.apiFetch('http://127.0.0.1:59999/api/health');
    check('11. Backend server unavailable returns clean NETWORK_ERROR', unavailRes.ok === false && unavailRes.success === false && unavailRes.code === 'NETWORK_ERROR' && !String(unavailRes.error).includes('ECONNREFUSED'));

    // 10. Network disconnection (offline simulation)
    const origNav = global.navigator;
    Object.defineProperty(global, 'navigator', { value: { onLine: false }, configurable: true });
    const offlineRes = await apiClient.apiFetch('http://127.0.0.1:3001/api/employees', { method: 'POST', body: '{}' });
    Object.defineProperty(global, 'navigator', { value: origNav, configurable: true });
    check('10. Offline mutation returns OFFLINE error without network call', offlineRes.ok === false && offlineRes.offline === true && offlineRes.code === 'OFFLINE');

    // 13. Request timeout via AbortController
    const slowServer = http.createServer((req, res) => {
      setTimeout(() => { res.end(JSON.stringify({ ok: true })); }, 500);
    });
    await new Promise(r => slowServer.listen(0, '127.0.0.1', r));
    const slowPort = slowServer.address().port;
    const timeoutRes = await apiClient.apiFetch(`http://127.0.0.1:${slowPort}/slow`, { timeoutMs: 80 });
    slowServer.close();
    check('13. Request timeout returns REQUEST_TIMEOUT cleanly', timeoutRes.ok === false && timeoutRes.timeout === true && timeoutRes.code === 'REQUEST_TIMEOUT');

    // 14. Database error sanitization (never leaks password/SQL/stack)
    const fakeDbErr = new Error('connect ECONNREFUSED postgresql://postgres:SuperSecretPass123@db.internal:5432/prod');
    fakeDbErr.code = 'ECONNREFUSED';
    const sanitized = sanitizeError(fakeDbErr);
    check('14a. DB sanitizeError masks credentials and connection strings', !sanitized.message.includes('SuperSecretPass123') && sanitized.message.includes('***'));

    // Check sendError & sendSuccess helpers
    let capturedBody = '';
    const mockRes = { statusCode: 0, setHeader() {}, end(b) { capturedBody = b; } };
    sendError(mockRes, 503, 'Database temporarily unavailable.');
    const parsedErr = JSON.parse(capturedBody);
    check('14b. sendError outputs standardized { ok:false, success:false, message, code:SERVICE_UNAVAILABLE }', parsedErr.ok === false && parsedErr.success === false && parsedErr.code === 'SERVICE_UNAVAILABLE');

    sendSuccess(mockRes, 200, 'Settings saved successfully.', { updated: true });
    const parsedOk = JSON.parse(capturedBody);
    check('14c. sendSuccess outputs standardized { ok:true, success:true, message, data }', parsedOk.ok === true && parsedOk.success === true && parsedOk.message === 'Settings saved successfully.' && parsedOk.data.updated === true);

    console.log(`\n=== ALL ${passed} ERROR HANDLING & NOTIFICATION TESTS PASSED ===`);
  } finally {
    // Clean up test records
    if (createdLeaveId) await query('DELETE FROM org_leave_requests WHERE id = $1', [createdLeaveId]).catch(() => {});
    if (createdRegId) await query('DELETE FROM org_regularization_requests WHERE id = $1', [createdRegId]).catch(() => {});
    await query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2', [ORG_KEY, empKey]).catch(() => {});
    await query('DELETE FROM provisioned_users WHERE org_key = $1 AND (emp_key = $2 OR phone = $3)', [ORG_KEY, empKey, phone]).catch(() => {});
    await query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key = $2', [ORG_KEY, empKey]).catch(() => {});
    await closePool();
  }
}

run().catch(err => {
  console.error('TEST SUITE FAILED:', err);
  process.exit(1);
});
