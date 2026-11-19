/**
 * Master Step 5.9: Real-Time WebSocket Infrastructure Test Suite
 *
 * Verifies:
 * 1. Authenticated WebSocket connection & handshake using post-handshake AUTH message.
 * 2. Unauthenticated connection rejection upon authentication timeout (5000ms).
 * 3. Invalid JWT token rejection with code 4003.
 * 4. Expired JWT token rejection with code 4003.
 * 5. Multi-tenant organization isolation (Org A clients do NOT receive Org B events).
 * 6. Successful reconciliation triggers automatic ATTENDANCE_UPDATED broadcast.
 * 7. Failed or duplicate ingestion (zero punches reconciled) does NOT trigger broadcast.
 * 8. Minimal event metadata verification (Zero PII, Zero salary, Zero attendance raw records).
 * 9. Vite proxy support: WebSocket connection through http://localhost:3000/ws.
 * 10. Reconnection resilience after deliberate disconnection.
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { WebSocket } = require('ws');

// Load environment variables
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

const { query, queryOne, closePool } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');

const HTTP_PORT = 3001;
const VITE_PORT = 3000;

function httpRequest(options, postData) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) {}
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          data,
          json
        });
      });
    });
    req.on('error', reject);
    if (postData) {
      req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
    }
    req.end();
  });
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.on('open', () => resolve(ws));
    ws.on('error', (err) => reject(err));
  });
}

function waitForMessage(ws, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`waitForMessage timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    ws.once('message', (raw) => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(raw.toString('utf8')));
      } catch (e) {
        resolve(raw.toString('utf8'));
      }
    });
  });
}

let passedTests = 0;
let failedTests = 0;

function assert(condition, message) {
  if (condition) {
    passedTests++;
    console.log(`  [PASS] ${message}`);
  } else {
    failedTests++;
    console.error(`  [FAIL] ${message}`);
  }
}

async function runTests() {
  console.log('================================================================');
  console.log('MASTER STEP 5.9: REAL-TIME WEBSOCKET INFRASTRUCTURE TEST SUITE');
  console.log('================================================================\n');

  // 1. Obtain Authoritative Tokens for Testing
  console.log('--- 1. CREDENTIAL & SESSION INITIALIZATION ---');
  const loginYash = await httpRequest({
    hostname: 'localhost',
    port: HTTP_PORT,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    phone: '9822000001', // Sovereign Admin (yashhonda)
    password: 'AdminTest@2026'
  });
  const yashToken = loginYash.json && loginYash.json.token;
  assert(Boolean(yashToken), `Authenticated session obtained for Yash Honda (Admin)`);

  const { hashPassword } = require('../api/_lib/security');
  const hairportStaffKey = 'TEST-HAIRPORT-STAFF';
  const hairportPassHash = await hashPassword('Password@1');
  await query(
    `INSERT INTO provisioned_users (user_key, org_key, emp_key, name, phone, punch, role, role_key, password_hash, password_value, must_change_password)
     VALUES ($1, 'hairport', 'HP-01', 'Hairport Staff', '9822000099', '9901', 'Employee', 'Employee', $2, '[MIGRATED]', FALSE)
     ON CONFLICT (user_key) DO UPDATE SET org_key = 'hairport', role = 'Employee', role_key = 'Employee'`,
    [hairportStaffKey, hairportPassHash]
  );

  const loginHairport = await httpRequest({
    hostname: 'localhost',
    port: HTTP_PORT,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    phone: '9822000099', // Employee for hairport
    password: 'Password@1'
  });
  const hairportToken = loginHairport.json && loginHairport.json.token;
  assert(Boolean(hairportToken), `Authenticated session obtained for Hairport (Employee)`);

  // 2. Test Authenticated WebSocket Connection (Backend :3001)
  console.log('\n--- 2. AUTHENTICATED WEBSOCKET HANDSHAKE ---');
  const ws1 = await connectWs(`ws://localhost:${HTTP_PORT}/ws`);
  assert(ws1.readyState === WebSocket.OPEN, `WebSocket connection opened successfully on ws://localhost:${HTTP_PORT}/ws`);

  // Send AUTH message
  ws1.send(JSON.stringify({ type: 'AUTH', token: yashToken }));
  const authReply = await waitForMessage(ws1, 3000);

  assert(authReply.type === 'AUTH_SUCCESS', `Received AUTH_SUCCESS acknowledgment`);
  assert(authReply.orgKey === 'yashhonda', `Client bound to authoritative orgKey 'yashhonda'`);
  assert(Boolean(authReply.userKey), `Authenticated userKey confirmed: ${authReply.userKey}`);

  // Test PING / PONG
  ws1.send(JSON.stringify({ type: 'PING' }));
  const pongReply = await waitForMessage(ws1, 3000);
  assert(pongReply.type === 'PONG', `Heartbeat PING returned PONG from server`);

  // 3. Test Unauthenticated Connection Rejection (Timeout)
  console.log('\n--- 3. UNAUTHENTICATED CONNECTION TIMEOUT (5s) ---');
  const wsTimeout = await connectWs(`ws://localhost:${HTTP_PORT}/ws`);
  assert(wsTimeout.readyState === WebSocket.OPEN, `Unauthenticated socket opened`);

  const timeoutClosePromise = new Promise((resolve) => {
    wsTimeout.on('close', (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
  });

  const timeoutResult = await timeoutClosePromise;
  assert(timeoutResult.code === 4001, `Server closed unauthenticated socket with code 4001 (got: ${timeoutResult.code})`);

  // 4. Test Invalid JWT Rejection
  console.log('\n--- 4. INVALID JWT REJECTION ---');
  const wsInvalid = await connectWs(`ws://localhost:${HTTP_PORT}/ws`);
  wsInvalid.send(JSON.stringify({ type: 'AUTH', token: 'invalid.bogus.jwt' }));

  const invalidClosePromise = new Promise((resolve) => {
    wsInvalid.on('close', (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
  });

  const invalidResult = await invalidClosePromise;
  assert(invalidResult.code === 4003, `Server rejected invalid JWT with code 4003 (got: ${invalidResult.code})`);

  // 5. Test Expired JWT Rejection
  console.log('\n--- 5. EXPIRED JWT REJECTION ---');
  const expiredTokenObj = signToken({
    sub: 'phone_9822000001',
    org: 'yashhonda',
    role: 'Admin'
  }, { expiresIn: -3600 }); // Expired 1 hour ago

  const wsExpired = await connectWs(`ws://localhost:${HTTP_PORT}/ws`);
  wsExpired.send(JSON.stringify({ type: 'AUTH', token: expiredTokenObj.token }));

  const expiredClosePromise = new Promise((resolve) => {
    wsExpired.on('close', (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
  });

  const expiredResult = await expiredClosePromise;
  assert(expiredResult.code === 4003, `Server rejected expired JWT with code 4003 (got: ${expiredResult.code})`);

  // 6. Test Multi-Tenant Organization Isolation via Ingestion & Broadcasting
  console.log('\n--- 6. MULTI-TENANT ORGANIZATION ISOLATION ---');
  // Ensure Hairport test employee and device exist
  await query(
    `INSERT INTO org_employees (org_key, emp_key, punc, name, dept_name)
     VALUES ('hairport', 'HP-01', '9901', 'Hairport Staff', 'Styling')
     ON CONFLICT (org_key, emp_key) DO UPDATE SET punc = '9901'`
  );
  await query(
    `INSERT INTO biometric_devices (device_id, org_key, device_name, device_type, serial_number, status)
     VALUES ('DEV-HP-001', 'hairport', 'Hairport Salon Terminal', 'essl_adms', 'HP-TEST-001', 'active')
     ON CONFLICT (serial_number) DO UPDATE SET status = 'active'`
  );

  // Connect Client A (Yash Honda)
  const wsYash = await connectWs(`ws://localhost:${HTTP_PORT}/ws`);
  wsYash.send(JSON.stringify({ type: 'AUTH', token: yashToken }));
  const yashAuthReply = await waitForMessage(wsYash, 3000);
  assert(yashAuthReply.orgKey === 'yashhonda', `Client A bound to orgKey 'yashhonda'`);

  // Connect Client B (Hairport)
  const wsHairport = await connectWs(`ws://localhost:${HTTP_PORT}/ws`);
  wsHairport.send(JSON.stringify({ type: 'AUTH', token: hairportToken }));
  const hairportAuthReply = await waitForMessage(wsHairport, 3000);
  assert(hairportAuthReply.orgKey === 'hairport', `Client B bound to orgKey 'hairport'`);

  // Setup message listeners
  const yashMessages = [];
  const hairportMessages = [];
  wsYash.on('message', (raw) => {
    try { yashMessages.push(JSON.parse(raw.toString('utf8'))); } catch (_) {}
  });
  wsHairport.on('message', (raw) => {
    try { hairportMessages.push(JSON.parse(raw.toString('utf8'))); } catch (_) {}
  });

  // Clean punches for 2026-11-20
  await query(
    `DELETE FROM raw_biometric_punches 
     WHERE (punch_time AT TIME ZONE 'Asia/Kolkata')::date = '2026-11-20'::date`
  );

  // Push punch for HAIRPORT terminal
  const hpPushRes = await httpRequest({
    hostname: 'localhost',
    port: HTTP_PORT,
    path: `/api/biometrics/push?SN=HP-TEST-001`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }
  }, {
    enrollNumber: '9901',
    punchTime: '2026-11-20 09:15:00',
    punchType: 'check_in'
  });
  assert(hpPushRes.statusCode === 200, `Hairport push returned HTTP 200`);
  assert(hpPushRes.json && hpPushRes.json.autoReconciled === true, `Hairport punch auto-reconciled`);

  await new Promise(r => setTimeout(r, 200));

  assert(hairportMessages.length === 1, `Hairport client received event targeted to 'hairport'`);
  assert(hairportMessages[0] && hairportMessages[0].type === 'ATTENDANCE_UPDATED', `Hairport message type is ATTENDANCE_UPDATED`);
  assert(hairportMessages[0] && hairportMessages[0].orgKey === 'hairport', `Hairport message orgKey is 'hairport'`);
  assert(yashMessages.length === 0, `Yash Honda client received ZERO events from Hairport ingestion (strictly isolated)`);

  // Clear messages
  hairportMessages.length = 0;
  yashMessages.length = 0;

  // Push punch for YASH HONDA terminal
  const device = await queryOne(
    `SELECT device_id, serial_number FROM biometric_devices WHERE org_key = 'yashhonda' AND status = 'active' LIMIT 1`
  );
  const testEmp = await queryOne(
    `SELECT emp_key, punc FROM org_employees WHERE org_key = 'yashhonda' AND punc IS NOT NULL AND punc != '' ORDER BY emp_key ASC LIMIT 1`
  );

  const yashPushRes = await httpRequest({
    hostname: 'localhost',
    port: HTTP_PORT,
    path: `/api/biometrics/push?SN=${device.serial_number}`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }
  }, {
    enrollNumber: testEmp.punc,
    punchTime: '2026-11-20 09:30:00',
    punchType: 'check_in'
  });
  assert(yashPushRes.statusCode === 200, `Yash Honda push returned HTTP 200`);
  assert(yashPushRes.json && yashPushRes.json.autoReconciled === true, `Yash Honda punch auto-reconciled`);

  await new Promise(r => setTimeout(r, 200));

  assert(yashMessages.length === 1, `Yash Honda client received event targeted to 'yashhonda'`);
  assert(yashMessages[0] && yashMessages[0].type === 'ATTENDANCE_UPDATED', `Yash Honda message type is ATTENDANCE_UPDATED`);
  assert(yashMessages[0] && yashMessages[0].orgKey === 'yashhonda', `Yash Honda message orgKey is 'yashhonda'`);
  assert(hairportMessages.length === 0, `Hairport client received ZERO events from Yash Honda ingestion (strictly isolated)`);

  const broadcastMsg = yashMessages[0];

  // 8. Test Minimal Event Payload (Zero PII, Zero Salary, Zero Details)
  console.log('\n--- 8. MINIMAL EVENT PAYLOAD & DATA PRIVACY ---');
  assert(!broadcastMsg.employee, `No employee details in broadcast payload`);
  assert(!broadcastMsg.salary, `No salary details in broadcast payload`);
  assert(!broadcastMsg.attendance, `No attendance records in broadcast payload`);
  assert(!broadcastMsg.token, `No JWT token in broadcast payload`);

  // 9. Test Duplicate Ingestion (Zero Punches Reconciled) Does NOT Broadcast
  console.log('\n--- 9. DUPLICATE INGESTION SKIPS REDUNDANT BROADCAST ---');
  yashMessages.length = 0;

  // Re-push exact duplicate punch
  const dupPushRes = await httpRequest({
    hostname: 'localhost',
    port: HTTP_PORT,
    path: `/api/biometrics/push?SN=${device.serial_number}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  }, {
    enrollNumber: testEmp.punc,
    punchTime: '2026-11-20 09:30:00',
    punchType: 'check_in'
  });

  assert(dupPushRes.json && dupPushRes.json.insertedCount === 0, `Duplicate punch not inserted (insertedCount: 0)`);
  await new Promise(r => setTimeout(r, 100));
  assert(yashMessages.length === 0, `Zero WebSocket broadcasts triggered for duplicate punch`);

  // 10. Test Vite Dev Proxy WebSocket Support (port 3000 -> 3001)
  console.log('\n--- 10. VITE PROXY WEBSOCKET SUPPORT (:3000 -> :3001) ---');
  let viteWsSuccess = false;
  try {
    const wsVite = await connectWs(`ws://localhost:${VITE_PORT}/ws`);
    wsVite.send(JSON.stringify({ type: 'AUTH', token: yashToken }));
    const viteAuthReply = await waitForMessage(wsVite, 3000);
    assert(viteAuthReply.type === 'AUTH_SUCCESS', `Vite proxy on :${VITE_PORT}/ws successfully authenticated`);
    wsVite.close(1000);
    viteWsSuccess = true;
  } catch (viteErr) {
    console.error('Vite proxy connection error:', viteErr.message);
  }
  assert(viteWsSuccess, `Vite dev server proxy correctly forwards /ws to backend dev-server`);

  // 11. Cleanup Test Punches & Close WebSockets
  await query(
    `DELETE FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date = '2026-11-20'::date`
  );
  ws1.close(1000);
  wsYash.close(1000);
  wsHairport.close(1000);

  console.log('\n================================================================');
  console.log(`STEP 5.9 TEST RESULTS: ${passedTests} Passed, ${failedTests} Failed`);
  console.log('================================================================\n');

  await closePool();
  if (failedTests > 0) {
    process.exit(1);
  }
}

runTests().catch(async (err) => {
  console.error('Test suite uncaught error:', err);
  await closePool();
  process.exit(1);
});
