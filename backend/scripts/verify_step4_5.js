// Step 4.5 Role Permission Matrix Hardening & Audit Verification Script

const fs = require('fs');
const path = require('path');

// Load environment from backend/.env.local
const envFiles = [
  path.resolve(__dirname, '../.env.local'),
  path.resolve(__dirname, '../../.env.local'),
  path.resolve(__dirname, '../../.env')
];
for (const envPath of envFiles) {
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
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

const { query, closePool } = require('../api/_lib/db');
const { signToken } = require('../api/_lib/jwt');
const { hashPassword } = require('../api/_lib/security');

async function runVerification() {
  const baseUrl = 'http://localhost:3001';
  let passed = 0;
  let failed = 0;

  function assert(cond, msg) {
    if (cond) {
      console.log('  [PASS]', msg);
      passed++;
    } else {
      console.error('  [FAIL]', msg);
      failed++;
    }
  }

  console.log('\n--- VERIFYING STEP 4.5 ROLE PERMISSION MATRIX & AUDIT ENFORCEMENT ---');

  // Set up temporary test accounts in DB to test role restrictions
  const hrUserKey = 'DEMO-HR';
  const empUserKey = 'DEMO-EMP';
  const adminUserKey = 'DEMO-ADMIN';
  const otherOrgUserKey = 'AUDIT-OTHER-ORG-TEST';

  const defaultHash = await hashPassword('Password@1');

  // Ensure other-org test account exists in PostgreSQL (hairport)
  await query(
    `INSERT INTO provisioned_users (user_key, org_key, name, phone, role, role_key, password_hash, password_value, must_change_password)
     VALUES ($1, 'hairport', 'Hairport Staff', '9822000099', 'Employee', 'Employee', $2, '[MIGRATED]', FALSE)
     ON CONFLICT (user_key) DO UPDATE SET role = 'Employee', role_key = 'Employee', org_key = 'hairport'`,
    [otherOrgUserKey, defaultHash]
  );

  // Generate verified JWT tokens
  const hrToken = signToken({ sub: hrUserKey, org: 'yashhonda', phone: '9822000003', name: 'HR Tester', role: 'HR', mustChangePassword: false }).token;
  const empToken = signToken({ sub: empUserKey, org: 'yashhonda', phone: '9822000004', name: 'Staff Tester', role: 'Employee', mustChangePassword: false }).token;
  const adminToken = signToken({ sub: adminUserKey, org: 'yashhonda', phone: '9822000001', name: 'Admin Director', role: 'Admin', mustChangePassword: false }).token;

  // 1. HR cannot reset Sovereign Admin/CEO credentials
  const hrResetAdminRes = await fetch(baseUrl + '/api/users/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + hrToken },
    body: JSON.stringify({ targetPhone: '9822000001', orgKey: 'yashhonda' })
  });
  assert(hrResetAdminRes.status === 403, 'HR attempt to reset Sovereign Admin credentials rejected with HTTP 403');

  // 2. HR cannot provision a new Admin account via reset-password
  const hrProvisionAdminRes = await fetch(baseUrl + '/api/users/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + hrToken },
    body: JSON.stringify({ targetPhone: '9822000777', targetName: 'Fake Admin', targetRole: 'Admin', orgKey: 'yashhonda' })
  });
  assert(hrProvisionAdminRes.status === 403, 'HR attempt to provision new Admin account rejected with HTTP 403');

  // 3. HR can reset standard Employee account in their own org
  const hrResetEmpRes = await fetch(baseUrl + '/api/users/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + hrToken },
    body: JSON.stringify({ targetPhone: '9822000004', orgKey: 'yashhonda' })
  });
  assert(hrResetEmpRes.status === 200, 'HR authorized to reset standard Employee credentials in own org');

  // 4. HR cannot reset user belonging to another organization (hairport)
  const hrResetOtherOrgRes = await fetch(baseUrl + '/api/users/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + hrToken },
    body: JSON.stringify({ targetPhone: '9822000099', orgKey: 'hairport' })
  });
  assert(hrResetOtherOrgRes.status === 403, 'Cross-org reset attempt by HR rejected with HTTP 403');

  // 5. Employee cannot reset any passwords
  const empResetRes = await fetch(baseUrl + '/api/users/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + empToken },
    body: JSON.stringify({ targetPhone: '9822000004', orgKey: 'yashhonda' })
  });
  assert(empResetRes.status === 403, 'Employee unauthorized for reset-password (HTTP 403)');

  // 6. Employee cannot perform data ingestion
  const empIngestRes = await fetch(baseUrl + '/api/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + empToken },
    body: JSON.stringify({ orgKey: 'yashhonda', monthIdx: 9, year: 2026, departments: [] })
  });
  assert(empIngestRes.status === 403, 'Employee unauthorized for dataIngestion (HTTP 403)');

  // 7. Employee cannot mutate state or attendance via POST /api/state
  const empStateMutateRes = await fetch(baseUrl + '/api/state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + empToken },
    body: JSON.stringify({ orgKey: 'yashhonda', year: 2026, departments: [{ name: 'Hack' }] })
  });
  assert(empStateMutateRes.status === 403, 'Employee unauthorized for state attendance mutation (HTTP 403)');

  // 8. Sovereign Admin can access cross-org state (hairport)
  const adminCrossOrgRes = await fetch(baseUrl + '/api/state?org=hairport', {
    headers: { 'Authorization': 'Bearer ' + adminToken }
  });
  assert(adminCrossOrgRes.status === 200, 'Sovereign Admin has authorized multi-organization access');

  // 9. Scoped HR role is rejected from cross-org state (hairport)
  const hrCrossOrgRes = await fetch(baseUrl + '/api/state?org=hairport', {
    headers: { 'Authorization': 'Bearer ' + hrToken }
  });
  assert(hrCrossOrgRes.status === 403, 'Scoped HR rejected from cross-organization state access (HTTP 403)');

  // 10. Tampering JWT claims (e.g. Employee token with role: 'Admin' in payload) is defeated by authoritative DB check
  const spoofedToken = signToken({ sub: empUserKey, org: 'yashhonda', phone: '9822000004', name: 'Spoofer', role: 'Admin', mustChangePassword: false }).token;
  const spoofAttemptRes = await fetch(baseUrl + '/api/users/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + spoofedToken },
    body: JSON.stringify({ targetPhone: '9822000004', orgKey: 'yashhonda' })
  });
  assert(spoofAttemptRes.status === 403, 'Stale/spoofed role claim in JWT is neutralized by authoritative DB role check');

  // Cleanup test users
  await query('DELETE FROM provisioned_users WHERE user_key = $1', [otherOrgUserKey]);

  console.log('\n=============================================');
  console.log(`STEP 4.5 VERIFICATION SUMMARY: Passed: ${passed}, Failed: ${failed}`);
  console.log('=============================================\n');

  // Re-seed standard demo accounts
  const { execSync } = require('child_process');
  execSync('node backend/scripts/seed_demo_users.js', { stdio: 'inherit' });

  await closePool();
  if (failed > 0) process.exit(1);
}

runVerification().catch(err => {
  console.error('Verification failed:', err);
  process.exit(1);
});
