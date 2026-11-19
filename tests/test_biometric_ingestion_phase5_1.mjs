// Phase 5.1 Biometric Ingestion & Parser Verification Suite
// Tests eSSL/BioMax parser, SHA-256 deduplication, raw punch ledger, and RBAC isolation

import assert from 'assert';
import crypto from 'crypto';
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
const parser = await import('../backend/api/_lib/biometric-parser.js');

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

async function runPhase51Tests() {
  console.log('\n================================================================');
  console.log('PHASE 5.1: BIOMETRIC FILE PARSER & RAW LEDGER INGESTION TESTS');
  console.log('================================================================');

  // -------------------------------------------------------------
  // 1. UNIT TESTING: BIOMETRIC PARSER ENGINE
  // -------------------------------------------------------------
  console.log('\n--- 1. PARSER ENGINE TESTS (eSSL, BioMax, Malformed Lines) ---');

  // 1.1 Valid eSSL tab-delimited format
  const validEssl = [
    '# eSSL AttLog Dump',
    '1042\t2026-10-15 09:32:10\t0\t1\t0\t0',
    '1042\t2026-10-15 18:35:22\t1\t1\t0\t0',
    '1003\t2026-10-15 09:15:00\t0\t4\t0\t0'
  ].join('\n');
  const esslResult = parser.parseBiometricDat(validEssl);
  test('eSSL tab-delimited format parsed accurately', esslResult.validCount === 3 && esslResult.errorCount === 0);
  test('eSSL status codes mapped correctly (0=check_in, 1=check_out)',
    esslResult.records[0].punchType === 'check_in' && esslResult.records[1].punchType === 'check_out');
  test('eSSL verify modes mapped correctly (1=fingerprint, 4=face)',
    esslResult.records[0].verifyMode === 'fingerprint' && esslResult.records[2].verifyMode === 'face');

  // 1.2 Valid BioMax comma-delimited format
  const validBiomax = [
    '1042,2026-10-16 09:30:00,0,1',
    '1042,2026-10-16 18:30:00,1,1'
  ].join('\n');
  const biomaxResult = parser.parseBiometricDat(validBiomax);
  test('BioMax comma-delimited format parsed accurately', biomaxResult.validCount === 2 && biomaxResult.errorCount === 0);

  // 1.3 Space-delimited format
  const validSpace = [
    '1042 2026-10-17 09:30:00 0 1',
    '1042 2026-10-17 18:30:00 1 1'
  ].join('\n');
  const spaceResult = parser.parseBiometricDat(validSpace);
  test('Space-delimited terminal format parsed accurately', spaceResult.validCount === 2 && spaceResult.errorCount === 0);

  // 1.4 Split date and time columns
  const splitDateTime = '1042\t2026-10-18\t09:30:00\t0\t1';
  const splitResult = parser.parseBiometricDat(splitDateTime);
  test('Split date and time columns parsed and unified', splitResult.validCount === 1 && splitResult.records[0].punchTime.startsWith('2026-10-18T09:30:00'));

  // 1.5 Malformed lines and corrupt timestamp isolation
  const mixedFile = [
    '1042\t2026-10-19 09:30:00\t0\t1',
    'CORRUPT_LINE_NO_DELIMITERS',
    '1042\t2026-02-31 09:30:00\t0\t1', // invalid calendar date (Feb 31)
    '1042\t2026-10-19 25:00:00\t0\t1', // invalid hour (25)
    '1042\t2026-10-19 18:30:00\t1\t1'
  ].join('\n');
  const mixedResult = parser.parseBiometricDat(mixedFile);
  test('Malformed lines handled gracefully without crashing batch', mixedResult.validCount === 2 && mixedResult.errorCount === 3);
  test('Corrupt calendar date (Feb 31) detected and reported in error list',
    mixedResult.errors.some(e => e.error.includes('Feb') || e.error.includes('month 2')));

  // 1.6 Empty file handling
  const emptyResult = parser.parseBiometricDat('');
  test('Empty file returns 0 records and 0 errors', emptyResult.validCount === 0 && emptyResult.errorCount === 0);

  // -------------------------------------------------------------
  // 2. ENDPOINT SECURITY & RBAC AUTHORIZATION
  // -------------------------------------------------------------
  console.log('\n--- 2. ENDPOINT SECURITY & RBAC AUTHORIZATION ---');

  const adminToken = jwt.signToken({ sub: 'DEMO-ADMIN', org: 'yashhonda', role: 'Admin', name: 'Admin Director' }).token;
  const hrToken = jwt.signToken({ sub: 'DEMO-HR', org: 'yashhonda', role: 'HR', name: 'HR Manager' }).token;
  const empToken = jwt.signToken({ sub: 'DEMO-EMP', org: 'yashhonda', role: 'Employee', name: 'Staff Tester' }).token;

  // 2.1 Unauthenticated request returns HTTP 401
  const unauthRes = await fetch(`${baseUrl}/api/biometrics/import-dat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileContent: '1042\t2026-10-20 09:30:00\t0\t1' })
  });
  test('Unauthenticated request to POST /api/biometrics/import-dat rejected with HTTP 401', unauthRes.status === 401);

  // 2.2 Unauthorized role (Employee lacks dataIngestion) returns HTTP 403
  const empRes = await fetch(`${baseUrl}/api/biometrics/import-dat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${empToken}` },
    body: JSON.stringify({ fileContent: '1042\t2026-10-20 09:30:00\t0\t1' })
  });
  test('Employee role (lacking dataIngestion) rejected with HTTP 403', empRes.status === 403);

  // 2.3 Non-POST HTTP methods rejected with HTTP 405
  const getRes = await fetch(`${baseUrl}/api/biometrics/import-dat`, {
    method: 'GET',
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  test('Non-POST HTTP method rejected with HTTP 405', getRes.status === 405);

  // 2.4 Missing file content returns HTTP 400
  const emptyPayloadRes = await fetch(`${baseUrl}/api/biometrics/import-dat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({})
  });
  test('Missing fileContent rejected with HTTP 400', emptyPayloadRes.status === 400);

  // -------------------------------------------------------------
  // 3. DATABASE TRANSACTION & LEDGER INGESTION
  // -------------------------------------------------------------
  console.log('\n--- 3. DATABASE INGESTION, SHA-256 DEDUPLICATION & LEDGER INTEGRITY ---');

  // Unique timestamp suffix to ensure test isolation
  const runId = Date.now();
  const testFileA = [
    `1042\t2026-10-21 09:30:00\t0\t1\t0\t${runId}`,
    `1042\t2026-10-21 18:30:00\t1\t1\t0\t${runId}`,
    `9999\t2026-10-21 09:45:00\t0\t1\t0\t${runId}` // unmapped employee punch
  ].join('\n');

  // 3.1 Initial valid ingestion via Admin
  const importRes1 = await fetch(`${baseUrl}/api/biometrics/import-dat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      fileName: `test_batch_${runId}.dat`,
      fileContent: testFileA,
      deviceSn: `TEST-SN-${runId}`,
      orgKey: 'yashhonda'
    })
  });
  const data1 = await importRes1.json();
  test('Initial valid .dat file ingestion returns HTTP 200 with batch metadata',
    importRes1.status === 200 && data1.ok === true && typeof data1.batchId === 'string' || typeof data1.batchId === 'number');
  test('Batch record counts verified: 3 total, 3 inserted, 0 duplicate, 0 failed',
    data1.totalRecords === 3 && data1.insertedRecords === 3 && data1.duplicateRecords === 0 && data1.failedRecords === 0);
  test('Employee mapping: 2 matched (punch 1042), 1 unmatched (punch 9999)',
    data1.matchedRecords === 2 && data1.unmatchedRecords === 1);

  // 3.2 Re-importing identical file returns HTTP 409 Conflict (SHA-256 deduplication)
  const duplicateFileRes = await fetch(`${baseUrl}/api/biometrics/import-dat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      fileName: `test_batch_${runId}.dat`,
      fileContent: testFileA,
      deviceSn: `TEST-SN-${runId}`,
      orgKey: 'yashhonda'
    })
  });
  const dupData = await duplicateFileRes.json();
  test('Re-uploading identical file triggers SHA-256 collision and returns HTTP 409 Conflict',
    duplicateFileRes.status === 409 && dupData.ok === false && dupData.existingBatch !== undefined);

  // 3.3 Verify database records in PostgreSQL directly
  const batchRow = await db.queryOne('SELECT * FROM dat_import_batches WHERE id = $1', [data1.batchId]);
  test('PostgreSQL dat_import_batches row populated with status=completed and matching file_hash',
    batchRow !== null && batchRow.status === 'completed' && batchRow.file_hash === data1.fileHash);

  const punchRows = await db.select(
    'SELECT * FROM raw_biometric_punches WHERE import_batch_id = $1 ORDER BY punch_time ASC',
    [data1.batchId]
  );
  test('PostgreSQL raw_biometric_punches ledger has exactly 3 rows for batch', punchRows.length === 3);

  const matchedPunch = punchRows.find(p => p.enroll_number === '1042');
  const unmatchedPunch = punchRows.find(p => p.enroll_number === '9999');
  test('Matched punch has matched_emp_key set and processing_status=pending',
    matchedPunch && matchedPunch.matched_emp_key !== null && matchedPunch.processing_status === 'pending');
  test('Unmapped punch has matched_emp_key=null and processing_status=unmatched (quarantined)',
    unmatchedPunch && unmatchedPunch.matched_emp_key === null && unmatchedPunch.processing_status === 'unmatched');

  // 3.4 Ingest file containing duplicate punches for same device & timestamp
  // File B has new hash, but one punch is identical to an already ingested punch from File A
  const testFileB = [
    `1042\t2026-10-21 09:30:00\t0\t1\t0\t${runId}`, // Duplicate of File A punch
    `1042\t2026-10-22 09:30:00\t0\t1\t0\t${runId}`  // Brand new punch
  ].join('\n');

  const importRes2 = await fetch(`${baseUrl}/api/biometrics/import-dat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      fileName: `test_batch_partial_dup_${runId}.dat`,
      fileContent: testFileB,
      deviceSn: `TEST-SN-${runId}`,
      orgKey: 'yashhonda'
    })
  });
  const data2 = await importRes2.json();
  test('Partial duplicate ingestion succeeds with 1 inserted and 1 duplicate count',
    importRes2.status === 200 && data2.insertedRecords === 1 && data2.duplicateRecords === 1);

  // -------------------------------------------------------------
  // 4. MULTI-ORGANIZATION ISOLATION
  // -------------------------------------------------------------
  console.log('\n--- 4. MULTI-ORGANIZATION ISOLATION & PRIVILEGE ENFORCEMENT ---');

  // 4.1 Scoped HR cannot override org_key in payload
  const hrFile = `1042\t2026-10-23 09:30:00\t0\t1\t0\t${runId}`;
  const hrCrossOrgRes = await fetch(`${baseUrl}/api/biometrics/import-dat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hrToken}` },
    body: JSON.stringify({
      fileName: `hr_test_${runId}.dat`,
      fileContent: hrFile,
      orgKey: 'hairport' // Scoped HR tries to import into hairport
    })
  });
  const hrData = await hrCrossOrgRes.json();
  // Server must strictly scope HR to their authorized organization (yashhonda), never hairport
  test('Scoped HR import is strictly bound to authorized organization (yashhonda)',
    hrCrossOrgRes.status === 200 && hrData.orgKey === 'yashhonda');

  // Clean up synthetic test records from database
  await db.query('DELETE FROM raw_biometric_punches WHERE device_sn = $1', [`TEST-SN-${runId}`]);
  await db.query('DELETE FROM dat_import_batches WHERE id IN ($1, $2, $3)', [data1.batchId, data2.batchId, hrData.batchId]);

  console.log('\n================================================================');
  console.log(`PHASE 5.1 TEST EXECUTION SUMMARY: Passed: ${results.passed.length}, Failed: ${results.failed.length}`);
  console.log('================================================================\n');

  await db.closePool();

  if (results.failed.length > 0) {
    process.exit(1);
  }
}

runPhase51Tests().catch(async (err) => {
  console.error('Fatal test runner error:', err);
  await db.closePool();
  process.exit(1);
});
