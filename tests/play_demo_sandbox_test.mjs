import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Ensure local test runs use isolated deterministic env without requiring live Postgres
process.env.DB_MODE = 'mock';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-for-play-demo-sandbox-123456';
process.env.PLAY_DEMO_ENABLED = 'true';
process.env.PLAY_DEMO_PHONE = '9999900000';
process.env.PLAY_DEMO_PASSWORD = 'Demo@123';

const loginHandler = require('../backend/api/auth/login.js');
const stateHandler = require('../backend/api/state.js');
const employeesHandler = require('../backend/api/employees.js');
const leavesHandler = require('../backend/api/leaves.js');
const regularizationsHandler = require('../backend/api/regularizations.js');
const notificationsHandler = require('../backend/api/employee/notifications.js');
const geofenceHandler = require('../backend/api/geofence.js');
const shiftsHandler = require('../backend/api/shifts.js');
const rulesHandler = require('../backend/api/rules.js');
const holidaysHandler = require('../backend/api/holidays.js');
const branchesHandler = require('../backend/api/branches.js');
const departmentsHandler = require('../backend/api/departments.js');
const rbacHandler = require('../backend/api/rbac.js');
const realtimeHandler = require('../backend/api/realtime.js');
const auditLogsHandler = require('../backend/api/audit-logs.js');
const changePasswordHandler = require('../backend/api/auth/change-password.js');
const groupsHandler = require('../backend/api/users/groups.js');
const devicesHandler = require('../backend/api/biometrics/devices.js');
const pwaSubscribeHandler = require('../backend/api/pwa/subscribe.js');
const whatsappPrefHandler = require('../backend/api/whatsapp/preference.js');
const { isDemoUser } = require('../backend/api/_lib/demo-sandbox.js');

async function invokeHandler(handler, { method = 'GET', url = '/api/test', body = null, token = '', query = {} } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.query = query;
  req.headers = {
    host: 'localhost:3001',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(body ? { 'content-type': 'application/json' } : {})
  };

  let resBody = '';
  const headers = {};
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      Object.entries(hdrs).forEach(([k, v]) => { headers[k.toLowerCase()] = v; });
    },
    end(chunk = '') {
      resBody += String(chunk || '');
      this.headersSent = true;
    }
  };

  const promise = handler(req, res);
  if (body !== null) {
    process.nextTick(() => {
      req.emit('data', Buffer.from(JSON.stringify(body)));
      req.emit('end');
    });
  } else {
    process.nextTick(() => req.emit('end'));
  }

  await promise;
  let parsed = null;
  try { parsed = JSON.parse(resBody); } catch { parsed = resBody; }
  return { status: res.statusCode, data: parsed, headers };
}

console.log('=== RUNNING PLAY STORE VIRTUAL DEMO EMPLOYEE SANDBOX TESTS ===\n');

// 1. Login validation & JWT issuance
{
  const badRes = await invokeHandler(loginHandler, {
    method: 'POST',
    url: '/api/auth/login',
    body: { phone: '9999900000', password: 'WrongPassword' }
  });
  assert.strictEqual(badRes.status, 401);
  assert.strictEqual(badRes.data.ok, false);

  const okRes = await invokeHandler(loginHandler, {
    method: 'POST',
    url: '/api/auth/login',
    body: { phone: '+91 9999900000', password: 'Demo@123' }
  });
  assert.strictEqual(okRes.status, 200);
  assert.strictEqual(okRes.data.ok, true);
  assert.strictEqual(okRes.data.demoSandbox, true);
  assert.strictEqual(okRes.data.user.role, 'Employee');
  assert.strictEqual(okRes.data.user.isDemo, true);
  assert.strictEqual(okRes.data.user.mustChangePassword, false);
  assert.ok(okRes.data.token && okRes.data.token.split('.').length === 3, 'Must issue a signed HS256 JWT');
  console.log('  [PASS] 1. Demo credentials (+91 or 10-digit) login cleanly with isolated Employee JWT');

  const demoToken = okRes.data.token;

  // 2. State, Directory & Self-Service Read Endpoints return isolated demo data only
  const stateRes = await invokeHandler(stateHandler, {
    method: 'GET',
    url: '/api/state?org=yashhonda',
    query: { org: 'yashhonda' },
    token: demoToken
  });
  assert.strictEqual(stateRes.status, 200);
  assert.strictEqual(stateRes.data.demoSandbox, true);
  const orgEmps = stateRes.data.orgStore?.yashhonda?.departments?.flatMap(d => d.employees || []) || [];
  assert.strictEqual(orgEmps.length, 1);
  assert.strictEqual(orgEmps[0].empKey, 'demo_9999');
  assert.strictEqual(orgEmps[0].loc, 'Demo Showroom');

  const dirRes = await invokeHandler(employeesHandler, {
    method: 'GET',
    url: '/api/employees?orgKey=yashhonda&directory=1',
    token: demoToken
  });
  assert.strictEqual(dirRes.status, 200);
  assert.strictEqual(dirRes.data.demoSandbox, true);
  assert(dirRes.data.directory.length > 0);
  assert(dirRes.data.directory.every(e => String(e.phone).startsWith('9999900')), 'Directory must expose fake demo phone numbers only');

  const rawEmpsRes = await invokeHandler(employeesHandler, {
    method: 'GET',
    url: '/api/employees?orgKey=yashhonda',
    token: demoToken
  });
  assert.strictEqual(rawEmpsRes.status, 200);
  assert.strictEqual(rawEmpsRes.data.demoSandbox, true);
  assert.strictEqual(rawEmpsRes.data.employees.length, 1);

  for (const [label, h, url, q] of [
    ['shifts', shiftsHandler, '/api/shifts?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['rules', rulesHandler, '/api/rules?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['holidays', holidaysHandler, '/api/holidays?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['branches', branchesHandler, '/api/branches?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['departments', departmentsHandler, '/api/departments?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['rbac', rbacHandler, '/api/rbac?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['realtime', realtimeHandler, '/api/realtime/version?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['leaves', leavesHandler, '/api/leaves?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['regularizations', regularizationsHandler, '/api/regularizations?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['notifications', notificationsHandler, '/api/employee/notifications?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['geofence/me', geofenceHandler, '/api/geofence/me?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['pwa/vapid', pwaSubscribeHandler, '/api/pwa/vapid?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['pwa/subscribe', pwaSubscribeHandler, '/api/pwa/subscribe?orgKey=yashhonda', { orgKey: 'yashhonda' }],
    ['whatsapp/pref', whatsappPrefHandler, '/api/whatsapp/preference?orgKey=yashhonda', { orgKey: 'yashhonda' }]
  ]) {
    const r = await invokeHandler(h, { method: 'GET', url, query: q, token: demoToken });
    assert.strictEqual(r.status, 200, `${label} should return 200 in demo mode`);
    assert.strictEqual(r.data.demoSandbox, true, `${label} must be served by demoSandbox`);
  }
  console.log('  [PASS] 2. All ESS read endpoints return synthetic demo data with zero real staff leakage');

  // 3. Simulated UI interactions (Leave, Regularization, Notif Read, Push Subscribe) succeed without touching DB
  const leaveCreate = await invokeHandler(leavesHandler, {
    method: 'POST',
    url: '/api/leaves',
    body: { orgKey: 'yashhonda', leaveType: 'Casual Leave', fromDate: '2026-12-28', toDate: '2026-12-28', reason: 'Play test' },
    token: demoToken
  });
  assert.strictEqual(leaveCreate.status, 201);
  assert.strictEqual(leaveCreate.data.demoSandbox, true);
  assert.strictEqual(leaveCreate.data.leave.status, 'PENDING');

  const regCreate = await invokeHandler(regularizationsHandler, {
    method: 'POST',
    url: '/api/regularizations',
    body: { orgKey: 'yashhonda', year: 2026, monthIdx: 11, dayNum: 15, requestedStatus: 'P', reason: 'Play test' },
    token: demoToken
  });
  assert.strictEqual(regCreate.status, 201);
  assert.strictEqual(regCreate.data.demoSandbox, true);

  const notifRead = await invokeHandler(notificationsHandler, {
    method: 'POST',
    url: '/api/employee/notifications',
    body: { orgKey: 'yashhonda', action: 'mark_read' },
    token: demoToken
  });
  assert.strictEqual(notifRead.status, 200);
  assert.strictEqual(notifRead.data.demoSandbox, true);
  console.log('  [PASS] 3. Self-service actions simulate safely in demo mode without touching live database');

  // 4. Write protections, password lock, audit-log lock & Admin/Manager RBAC blocks
  for (const [label, h, method, url, body] of [
    ['change-password', changePasswordHandler, 'POST', '/api/auth/change-password', { currentPassword: 'Demo@123', newPassword: 'NewPass@99' }],
    ['state write', stateHandler, 'POST', '/api/state', { orgKey: 'yashhonda', departments: [] }],
    ['geofence punch', geofenceHandler, 'POST', '/api/geofence/punch', { lat: 18.5, lng: 73.9, action: 'login' }],
    ['audit-logs', auditLogsHandler, 'GET', '/api/audit-logs?orgKey=yashhonda', null],
    ['user-groups', groupsHandler, 'GET', '/api/users/groups?orgKey=yashhonda', null],
    ['biometric-devices', devicesHandler, 'GET', '/api/biometrics/devices?orgKey=yashhonda', null],
    ['create-employee', employeesHandler, 'POST', '/api/employees', { orgKey: 'yashhonda', name: 'Hack', phone: '9000000001' }],
    ['edit-rules', rulesHandler, 'PUT', '/api/rules', { orgKey: 'yashhonda', lateGraceMinutes: 99 }],
    ['approve-leave', leavesHandler, 'POST', '/api/leaves/action', { leaveId: 'LV-1', action: 'APPROVE' }],
    ['approve-reg', regularizationsHandler, 'POST', '/api/regularizations/action', { requestId: 'REG-1', action: 'APPROVE' }]
  ]) {
    const r = await invokeHandler(h, { method, url, body, token: demoToken });
    assert.strictEqual(r.status, 403, `${label} must return 403 Forbidden for demo user (got ${r.status})`);
  }
  console.log('  [PASS] 4. Password changes, admin/manager endpoints, audit logs, and live mutations return 403');

  // 5. Forged JWT fails cryptographic check & disabling PLAY_DEMO_ENABLED immediately blocks demo token
  const forgedRes = await invokeHandler(stateHandler, {
    method: 'GET',
    url: '/api/state',
    token: `${demoToken.split('.')[0]}.${demoToken.split('.')[1]}.invalidsignature`
  });
  assert.strictEqual(forgedRes.status, 401);

  process.env.PLAY_DEMO_ENABLED = 'false';
  const disabledStateRes = await invokeHandler(stateHandler, {
    method: 'GET',
    url: '/api/state',
    token: demoToken
  });
  assert.strictEqual(disabledStateRes.status, 401);
  console.log('  [PASS] 5. Forged tokens rejected & toggling PLAY_DEMO_ENABLED=false immediately revokes demo access');
}

// 6. Normal non-demo users never match isDemoUser
assert.strictEqual(isDemoUser({ userKey: 'phone_9999999999', role: 'Admin' }), false);
assert.strictEqual(isDemoUser({ userKey: 'demo_play_reviewer', isDemo: false }), false);
console.log('  [PASS] 6. Normal users cannot accidentally trigger demo sandbox mode');

console.log('\nALL PLAY STORE DEMO SANDBOX ISOLATION TESTS PASSED');
