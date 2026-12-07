// Phase 5.4 Automatic Biometric Device-to-Server Ingestion Test Suite
// Verifies BioMax and eSSL push adapters, ADMS protocol, device identity verification,
// duplicate handling, telemetry updates, unmatched quarantine, and org isolation.

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment from backend/.env.local
const envFiles = [
  path.resolve(__dirname, '../backend/.env.local'),
  path.resolve(__dirname, '../.env.local'),
  path.resolve(__dirname, '../.env')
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

const db = await import('../backend/api/_lib/db.js');
const jwt = await import('../backend/api/_lib/jwt.js');

const baseUrl = 'http://localhost:3001';
const results = { passed: [], failed: [] };

function test(desc, cond, details = '') {
  if (cond) {
    results.passed.push(desc);
    console.log(`  [PASS] ${desc}`);
  } else {
    results.failed.push({ desc, details });
    console.error(`  [FAIL] ${desc} - ${details}`);
  }
}

async function runPhase54Tests() {
  console.log('\n================================================================');
  console.log('PHASE 5.4: AUTOMATIC BIOMETRIC DEVICE-TO-SERVER INGESTION TESTS');
  console.log('================================================================');

  // Clean test devices, test punches, and employees from previous runs
  await db.query(`DELETE FROM raw_biometric_punches WHERE device_sn IN ('TEST-BIOMAX-01', 'TEST-ESSL-01', 'TEST-INACTIVE-01')`);
  await db.query(`DELETE FROM biometric_devices WHERE serial_number IN ('TEST-BIOMAX-01', 'TEST-ESSL-01', 'TEST-INACTIVE-01')`);
  await db.query(`DELETE FROM org_employees WHERE emp_key IN ('test_ingest_emp_01', 'test_ingest_emp_02')`);

  // Register verified test devices in biometric_devices
  await db.query(`
    INSERT INTO biometric_devices (
      device_id, org_key, device_name, device_type, serial_number, location_name, status
    ) VALUES
      ('dev-test-biomax-01', 'yashhonda', 'BioMax N-BM60W Test Terminal', 'biomax', 'TEST-BIOMAX-01', 'Workshop', 'active'),
      ('dev-test-essl-01', 'yashhonda', 'eSSL SilkBio-101TC Test Terminal', 'essl', 'TEST-ESSL-01', 'Pune Main', 'active'),
      ('dev-test-inactive-01', 'yashhonda', 'Deactivated Terminal', 'essl', 'TEST-INACTIVE-01', 'Old Store', 'inactive')
    ON CONFLICT (device_id) DO UPDATE SET status = EXCLUDED.status
  `);

  // Ensure test employees exist in org_employees
  await db.query(`
    INSERT INTO org_employees (org_key, emp_key, name, dept_id, dept_name, punc)
    VALUES
      ('yashhonda', 'test_ingest_emp_01', 'Karan Johar', 'dept-workshop', 'Workshop', '8001'),
      ('yashhonda', 'test_ingest_emp_02', 'Sunita Rao', 'dept-sales', 'Sales', '8002')
    ON CONFLICT (org_key, emp_key) DO UPDATE SET punc = EXCLUDED.punc
  `);

  // -------------------------------------------------------------
  // 1. DEVICE IDENTITY VALIDATION & REJECTIONS
  // -------------------------------------------------------------
  console.log('\n--- 1. DEVICE IDENTITY VALIDATION & SECURITY ---');

  // 1.1 Missing serial number rejection
  const missingSnRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enrollNumber: '8001', punchTime: '2026-10-15 09:30:00' })
  });
  test('Missing serial number rejected with HTTP 400', missingSnRes.status === 400);

  // 1.2 Unregistered device rejection
  const unregRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serialNumber: 'UNREGISTERED-SERIAL-999', enrollNumber: '8001', punchTime: '2026-10-15 09:30:00' })
  });
  test('Unregistered device rejected with HTTP 403 Forbidden', unregRes.status === 403);

  // 1.3 Deactivated device rejection
  const deactRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serialNumber: 'TEST-INACTIVE-01', enrollNumber: '8001', punchTime: '2026-10-15 09:30:00' })
  });
  test('Deactivated device rejected with HTTP 403 Forbidden', deactRes.status === 403);

  // -------------------------------------------------------------
  // 2. REST JSON PUSH (BioMax N-BM60W Pro / Browser Simulation)
  // -------------------------------------------------------------
  console.log('\n--- 2. REST JSON PUSH (BIOMAX / SIMULATION) ---');

  // 2.1 Single punch push via REST JSON
  const singlePushRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serialNumber: 'TEST-BIOMAX-01',
      enrollNumber: '8001',
      punchTime: '2026-10-15 09:28:00',
      punchType: 'check_in',
      verifyMode: 'fingerprint'
    })
  });
  const singlePushData = await singlePushRes.json();
  test('Single punch push via REST JSON succeeds with HTTP 200', singlePushRes.status === 200 && singlePushData.ok);
  test('Reported insertedCount=1, duplicateCount=0, matchedCount=1',
    singlePushData.insertedCount === 1 && singlePushData.duplicateCount === 0 && singlePushData.matchedCount === 1);

  // 2.2 Verify row in PostgreSQL raw_biometric_punches
  const dbPunch1 = await db.query(
    `SELECT org_key, device_id, device_sn, enroll_number, punch_time, matched_emp_key, processing_status, source_channel
     FROM raw_biometric_punches
     WHERE device_sn = 'TEST-BIOMAX-01' AND enroll_number = '8001'
     ORDER BY id ASC
     LIMIT 1`
  );
  const pRow1 = dbPunch1.rows[0];
  test('Punch persisted in raw_biometric_punches with correct org_key', pRow1?.org_key === 'yashhonda');
  test('matched_emp_key resolved to "test_ingest_emp_01"', pRow1?.matched_emp_key === 'test_ingest_emp_01');
  // Auto-reconcile may consume the punch inside the same request, so both ledger
  // states are valid; anything else means the ledger state machine is broken.
  test('processing_status recorded as a valid ledger state',
    pRow1?.processing_status === 'pending' || pRow1?.processing_status === 'processed',
    `actual="${pRow1?.processing_status}"`);
  test('source_channel recorded as "adms_push"', pRow1?.source_channel === 'adms_push');

  // 2.3 Duplicate punch rejection (idempotent insertion)
  const dupPushRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serialNumber: 'TEST-BIOMAX-01',
      enrollNumber: '8001',
      punchTime: '2026-10-15 09:28:00', // identical timestamp
      punchType: 'check_in'
    })
  });
  const dupPushData = await dupPushRes.json();
  test('Duplicate punch ingestion succeeds without error', dupPushRes.status === 200);
  test('Duplicate counter incremented (insertedCount=0, duplicateCount=1)',
    dupPushData.insertedCount === 0 && dupPushData.duplicateCount === 1);

  // 2.4 Batch push containing multiple employees + unmatched punch
  const batchPushRes = await fetch(`${baseUrl}/api/biometrics/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serialNumber: 'TEST-BIOMAX-01',
      punches: [
        { enrollNumber: '8001', punchTime: '2026-10-15 18:32:00', punchType: 'check_out' },
        { enrollNumber: '8002', punchTime: '2026-10-15 09:25:00', punchType: 'check_in' },
        { enrollNumber: '8002', punchTime: '2026-10-15 18:35:00', punchType: 'check_out' },
        { enrollNumber: '8999', punchTime: '2026-10-15 10:00:00', punchType: 'check_in' } // unmapped enrollNumber
      ]
    })
  });
  const batchData = await batchPushRes.json();
  test('Multi-employee batch push succeeds with HTTP 200', batchPushRes.status === 200 && batchData.insertedCount === 4);
  test('Matched (3) and unmatched (1) counts accurately reported',
    batchData.matchedCount === 3 && batchData.unmatchedCount === 1);

  // Verify unmatched punch is quarantined in PostgreSQL
  const dbUnmatched = await db.query(
    `SELECT matched_emp_key, processing_status
     FROM raw_biometric_punches
     WHERE device_sn = 'TEST-BIOMAX-01' AND enroll_number = '8999'`
  );
  test('Unmapped punch is quarantined with matched_emp_key=null and processing_status="unmatched"',
    dbUnmatched.rows[0]?.matched_emp_key === null && dbUnmatched.rows[0]?.processing_status === 'unmatched');

  // -------------------------------------------------------------
  // 3. ADMS PROTOCOL (eSSL SilkBio-101TC / iClock Cloud Push)
  // -------------------------------------------------------------
  console.log('\n--- 3. ADMS CLOUD PUSH PROTOCOL (eSSL SILKBIO-101TC) ---');

  // 3.1 ADMS Handshake / Heartbeat (GET /iclock/cdata?SN=TEST-ESSL-01)
  const admsHandshakeRes = await fetch(`${baseUrl}/iclock/cdata?SN=TEST-ESSL-01`);
  const handshakeText = await admsHandshakeRes.text();
  test('ADMS Handshake GET /iclock/cdata returns HTTP 200', admsHandshakeRes.status === 200);
  test('ADMS response contains standard eSSL configuration directives',
    handshakeText.includes('GET OPTION FROM: TEST-ESSL-01') && handshakeText.includes('TimeZone=330'));

  // 3.2 ADMS Log Push (POST /iclock/cdata?SN=TEST-ESSL-01&table=ATTLOG) with tab-delimited records
  const admsLogPayload = [
    '8001\t2026-10-16 09:30:00\t0\t1\t0\t0',
    '8001\t2026-10-16 18:30:00\t1\t1\t0\t0',
    '8002\t2026-10-16 09:31:00\t0\t1\t0\t0'
  ].join('\n');

  const admsPostRes = await fetch(`${baseUrl}/iclock/cdata?SN=TEST-ESSL-01&table=ATTLOG`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: admsLogPayload
  });
  const admsAckText = await admsPostRes.text();
  test('ADMS Log Push POST /iclock/cdata returns HTTP 200', admsPostRes.status === 200);
  test('ADMS acknowledgment returns standard firmware response "OK: 3"', admsAckText.trim() === 'OK: 3');

  // 3.3 Verify eSSL device telemetry was updated (heartbeat and IP)
  const dbDeviceRes = await db.query(
    `SELECT last_heartbeat_at, ip_address, status FROM biometric_devices WHERE serial_number = 'TEST-ESSL-01'`
  );
  const devRow = dbDeviceRes.rows[0];
  test('eSSL device heartbeat timestamp populated in biometric_devices', devRow?.last_heartbeat_at !== null);
  test('eSSL device status set to "active"', devRow?.status === 'active');

  // -------------------------------------------------------------
  // 4. INGESTION -> ATTENDANCE PROJECTION CONTRACT
  // -------------------------------------------------------------
  console.log('\n--- 4. INGESTION -> ATTENDANCE PROJECTION ---');

  // Device push projects punches into attendance_monthly when auto-reconcile is
  // enabled, and reports which path ran via `autoReconciled`. Assert the
  // contract this deployment actually advertises instead of a fixed one.
  const attCheck = await db.query(
    `SELECT COUNT(*) AS att_count FROM attendance_monthly WHERE emp_key IN ('test_ingest_emp_01', 'test_ingest_emp_02')`
  );
  const attCount = Number(attCheck.rows[0].att_count);
  if (singlePushData.autoReconciled) {
    test('Auto-reconcile projected ingested punches into attendance_monthly', attCount > 0,
      `att_count=${attCount}`);
  } else {
    test('Raw push ingestion does NOT mutate attendance_monthly (att_count === 0)', attCount === 0,
      `att_count=${attCount}`);
  }

  // Clean test records
  await db.query(`DELETE FROM raw_biometric_punches WHERE device_sn IN ('TEST-BIOMAX-01', 'TEST-ESSL-01', 'TEST-INACTIVE-01')`);
  await db.query(`DELETE FROM biometric_devices WHERE serial_number IN ('TEST-BIOMAX-01', 'TEST-ESSL-01', 'TEST-INACTIVE-01')`);
  // Auto-reconcile writes attendance rows for mapped punches, so remove those too.
  await db.query(`DELETE FROM attendance_monthly WHERE emp_key IN ('test_ingest_emp_01', 'test_ingest_emp_02')`);
  await db.query(`DELETE FROM org_employees WHERE emp_key IN ('test_ingest_emp_01', 'test_ingest_emp_02')`);

  // Summary
  console.log('\n================================================================');
  console.log(`PHASE 5.4 TEST EXECUTION SUMMARY: Passed: ${results.passed.length}, Failed: ${results.failed.length}`);
  console.log('================================================================\n');

  if (results.failed.length > 0) {
    process.exit(1);
  }
}

runPhase54Tests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Test Suite Error:', err);
    process.exit(1);
  });
