/**
 * Master Step 5.9: Local End-to-End Real-Time Verification Script
 *
 * Verifies:
 * 1. Open dashboard WebSocket connection via Vite proxy (ws://localhost:3000/ws).
 * 2. Initial state reflects pre-punch attendance.
 * 3. Ingestion of a simulated biometric punch via POST /api/biometrics/push.
 * 4. Verification that raw punch is stored in raw_biometric_punches with processing_status = 'processed'.
 * 5. Verification that attendance_monthly in PostgreSQL is updated automatically.
 * 6. Verification that open dashboard WebSocket receives ATTENDANCE_UPDATED event in real-time.
 * 7. Verification that reloadFromCloud() fetches latest state containing the new attendance.
 * 8. Subsequent OUT punch pairs dynamically and broadcasts a second real-time event.
 * 9. Zero page reload required.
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

async function runE2E() {
  console.log('================================================================');
  console.log('MASTER STEP 5.9: LOCAL END-TO-END REAL-TIME DASHBOARD VERIFICATION');
  console.log('================================================================\n');

  // 1. Authenticate as Admin
  console.log('--- 1. DASHBOARD AUTHENTICATION & SESSION SETUP ---');
  const loginRes = await httpRequest({
    hostname: 'localhost',
    port: HTTP_PORT,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    phone: '9822000001',
    password: 'AdminTest@2026'
  });
  const token = loginRes.json && loginRes.json.token;
  assert(Boolean(token), `Admin authenticated successfully to open dashboard session`);

  // 2. Open Real-Time WebSocket Connection via Vite dev server proxy (:3000/ws)
  console.log('\n--- 2. OPEN DASHBOARD WEBSOCKET CONNECTION (VITE PROXY) ---');
  const ws = await connectWs(`ws://localhost:${VITE_PORT}/ws`);
  assert(ws.readyState === WebSocket.OPEN, `WebSocket connected to ws://localhost:${VITE_PORT}/ws`);

  const eventsReceived = [];
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf8'));
      eventsReceived.push(msg);
    } catch (_) {}
  });

  // Authenticate socket
  ws.send(JSON.stringify({ type: 'AUTH', token }));
  await new Promise(r => setTimeout(r, 150));

  assert(eventsReceived.length >= 1 && eventsReceived[0].type === 'AUTH_SUCCESS',
    `Dashboard WebSocket authenticated and subscribed to real-time events`);

  // 3. Clean up test day (Nov 21, 2026)
  const testDate = '2026-11-21';
  const testDay = '21';
  await query(
    `DELETE FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date = $1::date`,
    [testDate]
  );

  // 4. Ingest First Biometric Punch (Morning IN 09:30)
  console.log('\n--- 3. BIOMETRIC PUNCH INGESTION (MORNING IN 09:30) ---');
  eventsReceived.length = 0; // Clear events

  const device = await queryOne(
    `SELECT serial_number FROM biometric_devices WHERE org_key = 'yashhonda' AND status = 'active' LIMIT 1`
  );
  const emp = await queryOne(
    `SELECT emp_key, punc FROM org_employees WHERE org_key = 'yashhonda' AND punc IS NOT NULL AND punc != '' ORDER BY emp_key ASC LIMIT 1`
  );

  const punchInRes = await httpRequest({
    hostname: 'localhost',
    port: HTTP_PORT,
    path: `/api/biometrics/push?SN=${device.serial_number}`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }
  }, {
    enrollNumber: emp.punc,
    punchTime: `${testDate} 09:30:00`,
    punchType: 'check_in'
  });

  assert(punchInRes.statusCode === 200, `POST /api/biometrics/push returned HTTP 200`);
  assert(punchInRes.json && punchInRes.json.insertedCount === 1, `Punch inserted into raw_biometric_punches`);
  assert(punchInRes.json && punchInRes.json.autoReconciled === true, `Automatic reconciliation triggered`);

  // 5. Verify PostgreSQL Raw Punch & Attendance
  console.log('\n--- 4. POSTGRESQL PERSISTENCE & RECONCILIATION VERIFICATION ---');
  const rawPunch = await queryOne(
    `SELECT processing_status, processed_at, matched_emp_key 
     FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' AND enroll_number = $1 
       AND punch_time = '2026-11-21T09:30:00+05:30'`,
    [emp.punc]
  );
  assert(rawPunch && rawPunch.processing_status === 'processed', `raw_biometric_punches record status is 'processed'`);
  assert(rawPunch && rawPunch.processed_at !== null, `raw_biometric_punches record has processed_at timestamp`);

  const attRow1 = await queryOne(
    `SELECT days, day_details FROM attendance_monthly 
     WHERE org_key = 'yashhonda' AND emp_key = $1 AND year = 2026 AND month_idx = 10`,
    [emp.emp_key]
  );
  assert(attRow1 && attRow1.days[testDay] === 'MP', `attendance_monthly record updated to 'MP' for single morning punch`);
  assert(attRow1 && attRow1.day_details[testDay] && attRow1.day_details[testDay].inTime === '09:30', `inTime recorded as 09:30`);

  // 6. Verify Dashboard WebSocket Notification
  console.log('\n--- 5. DASHBOARD REAL-TIME NOTIFICATION VERIFICATION ---');
  await new Promise(r => setTimeout(r, 200));

  assert(eventsReceived.length >= 1, `Open dashboard received real-time WebSocket event without page refresh`);
  const event1 = eventsReceived[0];
  assert(event1 && event1.type === 'ATTENDANCE_UPDATED', `Event type is ATTENDANCE_UPDATED`);
  assert(event1 && event1.orgKey === 'yashhonda', `Event orgKey is 'yashhonda'`);

  // 7. Simulate Dashboard reloadFromCloud()
  console.log('\n--- 6. SIMULATED DASHBOARD reloadFromCloud() FETCH ---');
  const stateRes1 = await httpRequest({
    hostname: 'localhost',
    port: HTTP_PORT,
    path: '/api/state?org=yashhonda',
    method: 'GET',
    headers: { 'Authorization': `Bearer ${token}` }
  });
  assert(stateRes1.statusCode === 200, `GET /api/state returned HTTP 200`);
  
  // Find employee in state response
  const yashOrg = stateRes1.json && stateRes1.json.orgStore && stateRes1.json.orgStore.yashhonda;
  let empStateRecord = null;
  if (yashOrg && yashOrg.departments) {
    for (const dept of yashOrg.departments) {
      const match = (dept.employees || []).find(e => e.empKey === emp.emp_key || e.punc === emp.punc);
      if (match) {
        empStateRecord = match;
        break;
      }
    }
  }
  assert(Boolean(empStateRecord), `Employee found in reloaded cloud state`);
  const novDays1 = empStateRecord && empStateRecord.monthlyDays && empStateRecord.monthlyDays['10'];
  assert(novDays1 && novDays1[testDay] === 'MP',
    `Dashboard reloaded state contains latest punch status 'MP' on day ${testDay} without page refresh`);

  // 8. Ingest Second Biometric Punch (Evening OUT 18:30)
  console.log('\n--- 7. SECOND PUNCH (EVENING OUT 18:30) -> REAL-TIME PAIRING ---');
  eventsReceived.length = 0; // Clear events

  const punchOutRes = await httpRequest({
    hostname: 'localhost',
    port: HTTP_PORT,
    path: `/api/biometrics/push?SN=${device.serial_number}`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }
  }, {
    enrollNumber: emp.punc,
    punchTime: `${testDate} 18:30:00`,
    punchType: 'check_out'
  });

  assert(punchOutRes.statusCode === 200, `Evening punch returned HTTP 200`);
  assert(punchOutRes.json && punchOutRes.json.insertedCount === 1, `Evening punch inserted`);
  assert(punchOutRes.json && punchOutRes.json.autoReconciled === true, `Evening punch auto-reconciled`);

  await new Promise(r => setTimeout(r, 200));

  assert(eventsReceived.length >= 1, `Open dashboard received second real-time event for evening punch`);
  assert(eventsReceived[0] && eventsReceived[0].type === 'ATTENDANCE_UPDATED', `Second event type is ATTENDANCE_UPDATED`);

  // 9. Verify Second Simulated reloadFromCloud()
  const stateRes2 = await httpRequest({
    hostname: 'localhost',
    port: HTTP_PORT,
    path: '/api/state?org=yashhonda',
    method: 'GET',
    headers: { 'Authorization': `Bearer ${token}` }
  });
  
  let empStateRecord2 = null;
  const yashOrg2 = stateRes2.json && stateRes2.json.orgStore && stateRes2.json.orgStore.yashhonda;
  if (yashOrg2 && yashOrg2.departments) {
    for (const dept of yashOrg2.departments) {
      const match = (dept.employees || []).find(e => e.empKey === emp.emp_key || e.punc === emp.punc);
      if (match) {
        empStateRecord2 = match;
        break;
      }
    }
  }

  const novDays2 = empStateRecord2 && empStateRecord2.monthlyDays && empStateRecord2.monthlyDays['10'];
  const novDetails2 = empStateRecord2 && empStateRecord2.monthlyDayDetails && empStateRecord2.monthlyDayDetails['10'];
  assert(novDays2 && novDays2[testDay] === 'P',
    `Dashboard reloaded state updated to 'P' (Present) automatically`);
  assert(novDetails2 && novDetails2[testDay] && novDetails2[testDay].duration === '09:00',
    `Duration correctly computed as 09:00 in dashboard state`);

  // 10. Clean up
  await query(
    `DELETE FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date = $1::date`,
    [testDate]
  );
  ws.close(1000);

  console.log('\n================================================================');
  console.log(`END-TO-END VERIFICATION: ${passedTests} Passed, ${failedTests} Failed`);
  console.log('================================================================\n');

  await closePool();
  if (failedTests > 0) {
    process.exit(1);
  }
}

runE2E().catch(async (err) => {
  console.error('End-to-End verification uncaught error:', err);
  await closePool();
  process.exit(1);
});
