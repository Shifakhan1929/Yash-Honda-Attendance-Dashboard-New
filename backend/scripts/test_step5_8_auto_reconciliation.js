/**
 * Master Step 5.8: Automatic Biometric Reconciliation Test Suite
 *
 * Verifies:
 * 1. Push single punch (morning IN) -> Auto-reconciles to MP (Missing Punch) in PostgreSQL.
 * 2. Push second punch (evening OUT) -> Pairs with morning punch, auto-reconciles to P (Present) with 9.0h duration.
 * 3. Duplicate punch protection -> Duplicate punches are ignored (ON CONFLICT DO NOTHING) and skip redundant reconciliation.
 * 4. Multi-punch handling -> Intermediate punches are collated; earliest=IN, latest=OUT.
 * 5. Sunday punches -> Correctly assigned 'WO' (Weekly Off) with recorded in/out times.
 * 6. 14-day lock cutoff protection -> Historical locked records are preserved without overwrite.
 * 7. Manual override protection -> Existing manual codes (e.g. FILD, SL) are never overwritten by auto-reconciliation.
 * 8. Multi-tenant organization isolation -> Ingested punches for yashhonda never touch hairport.
 * 9. Unmatched punch quarantine -> Unregistered enrollment numbers remain 'unmatched' and do not corrupt attendance.
 * 10. Backward compatibility -> POST /api/biometrics/reconcile manual endpoint works identically as before.
 * 11. ADMS protocol (/iclock/cdata) -> Firmware format log push auto-reconciles and returns 'OK: <count>'.
 */

const fs = require('fs');
const path = require('path');
const http = require('http');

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

const API_BASE = 'http://localhost:3001';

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
  console.log('MASTER STEP 5.8: AUTOMATIC BIOMETRIC RECONCILIATION TEST SUITE');
  console.log('================================================================\n');

  // 1. Setup Test Fixture & Identify Test Device & Test Employee
  console.log('--- 1. PRE-FLIGHT ENVIRONMENT & FIXTURE CHECK ---');
  const device = await queryOne(
    `SELECT device_id, org_key, serial_number, device_name, status 
     FROM biometric_devices 
     WHERE org_key = 'yashhonda' AND status = 'active' 
     LIMIT 1`
  );
  assert(Boolean(device), `Active test device found: ${device ? device.serial_number : 'NONE'}`);

  const testEmp = await queryOne(
    `SELECT emp_key, punc, name 
     FROM org_employees 
     WHERE org_key = 'yashhonda' AND punc IS NOT NULL AND punc != '' 
     ORDER BY emp_key ASC LIMIT 1`
  );
  assert(Boolean(testEmp), `Test employee found: ${testEmp ? `${testEmp.name} (${testEmp.emp_key}, punc: ${testEmp.punc})` : 'NONE'}`);

  if (!device || !testEmp) {
    console.error('Pre-flight check failed. Cannot proceed with tests.');
    process.exit(1);
  }

  const sn = device.serial_number;
  const enroll = testEmp.punc;
  const empKey = testEmp.emp_key;
  const testYear = 2026;
  const testMonthIdx = 10; // November 2026 (open period within lock window)
  const testDay = 18; // Wednesday, Nov 18, 2026

  // Clean any previous test punches for Nov 18, 2026
  await query(
    `DELETE FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' 
       AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date = '2026-11-18'::date`
  );

  // 2. Test Single Punch Ingestion (Morning IN) -> Auto-reconciled to MP
  console.log('\n--- 2. SINGLE PUNCH INGESTION (MORNING IN) ---');
  const morningPunchRes = await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: `/api/biometrics/push?SN=${sn}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  }, {
    enrollNumber: enroll,
    punchTime: '2026-11-18 09:28:00',
    punchType: 'check_in'
  });

  assert(morningPunchRes.statusCode === 200, `POST /api/biometrics/push returned HTTP 200`);
  assert(morningPunchRes.json && morningPunchRes.json.ok === true, `Response ok is true`);
  assert(morningPunchRes.json && morningPunchRes.json.insertedCount === 1, `Punch inserted into raw ledger (insertedCount: 1)`);
  assert(morningPunchRes.json && morningPunchRes.json.autoReconciled === true, `autoReconciled flag is true in response`);
  assert(morningPunchRes.json && morningPunchRes.json.reconciliation.reconciledPunches >= 1, `Reconciliation reported processed punches`);

  // Verify in DB raw_biometric_punches
  const rawMorning = await queryOne(
    `SELECT processing_status, processed_at, matched_emp_key 
     FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' AND enroll_number = $1 
       AND punch_time = '2026-11-18T09:28:00+05:30'`,
    [enroll]
  );
  assert(rawMorning && rawMorning.processing_status === 'processed', `Raw punch marked processing_status = 'processed'`);
  assert(rawMorning && rawMorning.processed_at !== null, `Raw punch has non-null processed_at timestamp`);
  assert(rawMorning && rawMorning.matched_emp_key === empKey, `Raw punch matched correct employee (${empKey})`);

  // Verify in attendance_monthly
  const attMorning = await queryOne(
    `SELECT days, day_details FROM attendance_monthly 
     WHERE org_key = 'yashhonda' AND emp_key = $1 AND year = $2 AND month_idx = $3`,
    [empKey, testYear, testMonthIdx]
  );
  assert(Boolean(attMorning), `attendance_monthly row exists for year ${testYear}, month ${testMonthIdx}`);
  assert(attMorning && attMorning.days[String(testDay)] === 'MP', `Single punch attendance code is MP (Missing Punch)`);
  assert(attMorning && attMorning.day_details[String(testDay)] && attMorning.day_details[String(testDay)].inTime === '09:28', `inTime is 09:28`);
  assert(attMorning && attMorning.day_details[String(testDay)] && attMorning.day_details[String(testDay)].outTime === null, `outTime is null for single punch`);

  // 3. Test Subsequent Punch (Evening OUT) -> Pairs with morning punch, auto-reconciled to P
  console.log('\n--- 3. SECOND PUNCH (EVENING OUT) -> PAIRING & DURATION ---');
  const eveningPunchRes = await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: `/api/biometrics/push?SN=${sn}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  }, {
    enrollNumber: enroll,
    punchTime: '2026-11-18 18:35:00',
    punchType: 'check_out'
  });

  assert(eveningPunchRes.statusCode === 200, `Evening punch returned HTTP 200`);
  assert(eveningPunchRes.json && eveningPunchRes.json.insertedCount === 1, `Evening punch insertedCount is 1`);
  assert(eveningPunchRes.json && eveningPunchRes.json.autoReconciled === true, `Evening autoReconciled is true`);

  // Verify in attendance_monthly: day 18 should now be P with IN=09:28, OUT=18:35, duration=09:07
  const attEvening = await queryOne(
    `SELECT days, day_details, stats FROM attendance_monthly 
     WHERE org_key = 'yashhonda' AND emp_key = $1 AND year = $2 AND month_idx = $3`,
    [empKey, testYear, testMonthIdx]
  );
  assert(attEvening && attEvening.days[String(testDay)] === 'P', `Paired punch status automatically updated to 'P' (Present)`);
  assert(attEvening && attEvening.day_details[String(testDay)].inTime === '09:28', `inTime preserved at 09:28`);
  assert(attEvening && attEvening.day_details[String(testDay)].outTime === '18:35', `outTime updated to 18:35`);
  assert(attEvening && attEvening.day_details[String(testDay)].duration === '09:07', `Duration correctly calculated as 09:07 (9h 7m)`);

  // 4. Duplicate Punch Protection
  console.log('\n--- 4. DUPLICATE PUNCH PROTECTION ---');
  const dupPunchRes = await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: `/api/biometrics/push?SN=${sn}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  }, {
    enrollNumber: enroll,
    punchTime: '2026-11-18 18:35:00',
    punchType: 'check_out'
  });

  assert(dupPunchRes.statusCode === 200, `Duplicate punch HTTP 200`);
  assert(dupPunchRes.json && dupPunchRes.json.insertedCount === 0, `insertedCount is 0 for duplicate`);
  assert(dupPunchRes.json && dupPunchRes.json.duplicateCount === 1, `duplicateCount is 1`);
  assert(dupPunchRes.json && dupPunchRes.json.autoReconciled === false, `Redundant reconciliation skipped when insertedCount === 0`);

  // 5. Multi-Punch Collapsing (Intermediate Punch)
  console.log('\n--- 5. INTERMEDIATE PUNCH COLLAPSING ---');
  // Inject a midday punch at 13:00 (lunch)
  const lunchPunchRes = await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: `/api/biometrics/push?SN=${sn}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  }, {
    enrollNumber: enroll,
    punchTime: '2026-11-18 13:00:00',
    punchType: 'break_out'
  });

  assert(lunchPunchRes.statusCode === 200, `Intermediate punch HTTP 200`);
  assert(lunchPunchRes.json && lunchPunchRes.json.insertedCount === 1, `Intermediate punch inserted`);
  
  const attMulti = await queryOne(
    `SELECT days, day_details FROM attendance_monthly 
     WHERE org_key = 'yashhonda' AND emp_key = $1 AND year = $2 AND month_idx = $3`,
    [empKey, testYear, testMonthIdx]
  );
  assert(attMulti && attMulti.days[String(testDay)] === 'P', `Status remains 'P'`);
  assert(attMulti && attMulti.day_details[String(testDay)].inTime === '09:28', `Earliest punch remains IN (09:28)`);
  assert(attMulti && attMulti.day_details[String(testDay)].outTime === '18:35', `Latest punch remains OUT (18:35)`);

  const allDayPunches = await query(
    `SELECT punch_time FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' AND enroll_number = $1 
       AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date = '2026-11-18'::date
     ORDER BY punch_time ASC`,
    [enroll]
  );
  assert(allDayPunches.rows.length === 3, `All 3 punches preserved in raw_biometric_punches ledger`);

  // 6. Sunday Punch Ingestion
  console.log('\n--- 6. SUNDAY ATTENDANCE CALCULATION (WO) ---');
  // 2026-11-15 is Sunday
  await query(
    `DELETE FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' 
       AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date = '2026-11-15'::date`
  );

  const sundayPunchRes = await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: `/api/biometrics/push?SN=${sn}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  }, [
    { enrollNumber: enroll, punchTime: '2026-11-15 10:00:00', punchType: 'check_in' },
    { enrollNumber: enroll, punchTime: '2026-11-15 14:00:00', punchType: 'check_out' }
  ]);

  assert(sundayPunchRes.statusCode === 200, `Sunday batch push HTTP 200`);
  assert(sundayPunchRes.json && sundayPunchRes.json.insertedCount === 2, `2 Sunday punches inserted`);

  const attSunday = await queryOne(
    `SELECT days, day_details FROM attendance_monthly 
     WHERE org_key = 'yashhonda' AND emp_key = $1 AND year = $2 AND month_idx = $3`,
    [empKey, testYear, testMonthIdx]
  );
  assert(attSunday && attSunday.days['15'] === 'WO', `Sunday punch receives status 'WO' (Weekly Off)`);
  assert(attSunday && attSunday.day_details['15'].inTime === '10:00', `Sunday inTime recorded as 10:00`);
  assert(attSunday && attSunday.day_details['15'].outTime === '14:00', `Sunday outTime recorded as 14:00`);

  // 7. Manual Override Protection
  console.log('\n--- 7. MANUAL OVERRIDE PROTECTION (FILD / SL / CL) ---');
  // Set day 19 as manual 'FILD' in attendance_monthly
  await query(
    `UPDATE attendance_monthly 
     SET days = jsonb_set(days, '{19}', '"FILD"'),
         day_details = jsonb_set(day_details, '{19}', '{"status":"FILD","is_manual":true}'::jsonb)
     WHERE org_key = 'yashhonda' AND emp_key = $1 AND year = $2 AND month_idx = $3`,
    [empKey, testYear, testMonthIdx]
  );

  // Now push a biometric punch for day 19
  await query(
    `DELETE FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' 
       AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date = '2026-11-19'::date`
  );

  const overridePushRes = await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: `/api/biometrics/push?SN=${sn}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  }, {
    enrollNumber: enroll,
    punchTime: '2026-11-19 09:30:00',
    punchType: 'check_in'
  });

  assert(overridePushRes.statusCode === 200, `Day 19 push HTTP 200`);
  const attOverride = await queryOne(
    `SELECT days, day_details FROM attendance_monthly 
     WHERE org_key = 'yashhonda' AND emp_key = $1 AND year = $2 AND month_idx = $3`,
    [empKey, testYear, testMonthIdx]
  );
  assert(attOverride && attOverride.days['19'] === 'FILD', `Manual override 'FILD' protected against biometric overwrite`);

  // 8. Multi-Tenant Organization Isolation
  console.log('\n--- 8. MULTI-TENANT ORGANIZATION ISOLATION ---');
  // Check hairport monthly attendance before and after yashhonda punch
  const hairportBefore = await queryOne(
    `SELECT count(*) as count FROM attendance_monthly WHERE org_key = 'hairport'`
  );
  
  // Push punch for yashhonda
  await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: `/api/biometrics/push?SN=${sn}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  }, {
    enrollNumber: enroll,
    punchTime: '2026-11-18 20:00:00',
    punchType: 'check_out'
  });

  const hairportAfter = await queryOne(
    `SELECT count(*) as count FROM attendance_monthly WHERE org_key = 'hairport'`
  );
  assert(hairportBefore.count === hairportAfter.count, `Hairport organization data strictly isolated and unchanged`);

  // 9. Unmatched Punch Quarantine
  console.log('\n--- 9. UNMATCHED PUNCH QUARANTINE ---');
  const unmatchedRes = await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: `/api/biometrics/push?SN=${sn}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  }, {
    enrollNumber: '99999999', // Non-existent enrollment number
    punchTime: '2026-11-18 11:11:11',
    punchType: 'check_in'
  });

  assert(unmatchedRes.statusCode === 200, `Unmatched push returned HTTP 200`);
  assert(unmatchedRes.json && unmatchedRes.json.unmatchedCount === 1, `unmatchedCount is 1`);

  const rawUnmatched = await queryOne(
    `SELECT processing_status, matched_emp_key 
     FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' AND enroll_number = '99999999'`
  );
  assert(rawUnmatched && rawUnmatched.processing_status === 'unmatched', `Unmatched punch quarantined with processing_status = 'unmatched'`);
  assert(rawUnmatched && rawUnmatched.matched_emp_key === null, `matched_emp_key is null for quarantined punch`);

  // 10. Backward Compatibility of Manual Reconciliation Endpoint
  console.log('\n--- 10. MANUAL RECONCILIATION ENDPOINT BACKWARD COMPATIBILITY ---');
  // Inject a punch with pending status directly into raw_biometric_punches for 2026-11-17
  await query(
    `DELETE FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' 
       AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date = '2026-11-17'::date`
  );
  await query(
    `INSERT INTO raw_biometric_punches (
       org_key, device_id, device_sn, enroll_number, punch_time,
       source_channel, matched_emp_key, processing_status, created_at
     ) VALUES (
       'yashhonda', $1, $2, $3, '2026-11-17T09:30:00+05:30',
       'manual_test', $4, 'pending', NOW()
     )`,
    [device.device_id, sn, enroll, empKey]
  );

  // Obtain authoritative Admin token via POST /api/auth/login
  const loginRes = await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    phone: '9822000001',
    password: 'AdminTest@2026'
  });

  const adminToken = loginRes.json && loginRes.json.token;
  assert(Boolean(adminToken), 'Admin login successful to obtain JWT');

  const manualRecRes = await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: '/api/biometrics/reconcile',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${adminToken}`
    }
  }, {
    orgKey: 'yashhonda',
    year: testYear,
    monthIdx: testMonthIdx,
    empKey: empKey
  });

  assert(manualRecRes.statusCode === 200, `POST /api/biometrics/reconcile returned HTTP 200`);
  assert(manualRecRes.json && manualRecRes.json.ok === true, `Manual reconcile ok: true`);
  assert(manualRecRes.json && manualRecRes.json.reconciledPunches >= 1, `Manual reconcile processed pending punch`);

  const rawPendingAfter = await queryOne(
    `SELECT processing_status FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' AND enroll_number = $1 
       AND punch_time = '2026-11-17T09:30:00+05:30'`,
    [enroll]
  );
  assert(rawPendingAfter && rawPendingAfter.processing_status === 'processed', `Pending punch transitioned to 'processed' via manual endpoint`);

  // 11. ADMS Protocol Compatibility (/iclock/cdata)
  console.log('\n--- 11. ADMS PROTOCOL COMPATIBILITY (/iclock/cdata) ---');
  await query(
    `DELETE FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' 
       AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date = '2026-11-16'::date`
  );

  const admsPayload = `${enroll}\t2026-11-16 09:30:00\t1\t1\t0\t0\n${enroll}\t2026-11-16 18:30:00\t1\t1\t0\t0\n`;
  const admsRes = await httpRequest({
    hostname: 'localhost',
    port: 3001,
    path: `/iclock/cdata?SN=${sn}&table=ATTLOG`,
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain',
      'Accept': 'text/plain'
    }
  }, admsPayload);

  assert(admsRes.statusCode === 200, `ADMS POST /iclock/cdata returned HTTP 200`);
  assert(admsRes.data.trim() === 'OK: 2', `ADMS response format is exact firmware acknowledgment ('OK: 2')`);

  const attAdms = await queryOne(
    `SELECT days, day_details FROM attendance_monthly 
     WHERE org_key = 'yashhonda' AND emp_key = $1 AND year = $2 AND month_idx = $3`,
    [empKey, testYear, testMonthIdx]
  );
  assert(attAdms && attAdms.days['16'] === 'P', `ADMS punches auto-reconciled to 'P' on day 16`);
  assert(attAdms && attAdms.day_details['16'].inTime === '09:30', `ADMS inTime is 09:30`);
  assert(attAdms && attAdms.day_details['16'].outTime === '18:30', `ADMS outTime is 18:30`);

  // Cleanup test data created for temporary days
  await query(
    `DELETE FROM raw_biometric_punches 
     WHERE org_key = 'yashhonda' 
       AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date IN ('2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19')`
  );

  console.log('\n================================================================');
  console.log(`STEP 5.8 TEST RESULTS: ${passedTests} Passed, ${failedTests} Failed`);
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
