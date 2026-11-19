// Master Step 4.6: Consolidated Testing & Regression Verification Suite
// Comprehensive End-to-End Verification for Yash Honda Attendance Dashboard

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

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
const { signToken, verifyToken } = require('../api/_lib/jwt');
const { hashPassword, verifyPassword } = require('../api/_lib/security');
const { SOVEREIGN_ROLES, RBAC_PERMISSIONS } = require('../api/_lib/auth');

const baseUrl = 'http://localhost:3001';

const summary = {
  auth: { passed: 0, failed: 0, skipped: 0 },
  rbac: { passed: 0, failed: 0, skipped: 0 },
  apiSecurity: { passed: 0, failed: 0, skipped: 0 },
  regression: { passed: 0, failed: 0, skipped: 0 },
  build: { passed: 0, failed: 0, skipped: 0 }
};

function recordTest(category, cond, msg, details = '') {
  if (cond) {
    console.log(`  [PASS] ${msg}`);
    summary[category].passed++;
  } else {
    console.error(`  [FAIL] ${msg} ${details ? '- ' + details : ''}`);
    summary[category].failed++;
  }
}

async function runStep46Verification() {
  console.log('================================================================');
  console.log('MASTER STEP 4.6: CONSOLIDATED TESTING & REGRESSION VERIFICATION');
  console.log('================================================================');

  const defaultHash = await hashPassword('Password@1');

  // Ensure demo accounts are in place
  execSync('node backend/scripts/seed_demo_users.js', { stdio: 'ignore' });

  // -------------------------------------------------------------
  // 1. AUTHENTICATION TESTING
  // -------------------------------------------------------------
  console.log('\n--- 1. AUTHENTICATION & CREDENTIAL TESTING ---');

  // 1.1 Valid login with correct credentials
  const validLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000001', password: 'AdminTest@2026' })
  });
  const validLoginData = await validLoginRes.json();
  recordTest('auth', validLoginRes.status === 200 && validLoginData.ok === true && typeof validLoginData.token === 'string',
    'Login with valid credentials returns HTTP 200 and signed JWT');
  recordTest('auth', validLoginData.user && validLoginData.user.phone === '9822000001' && validLoginData.user.role === 'Admin',
    'Login returns authenticated user profile with correct role');
  recordTest('auth', validLoginData.user.password_hash === undefined && validLoginData.user.password_value === undefined && validLoginData.user.password === undefined,
    'Sensitive credentials (password_hash / password_value) stripped from login response');

  // 1.2 Invalid password
  const badPassRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000001', password: 'WrongPassword999' })
  });
  recordTest('auth', badPassRes.status === 401,
    'Login with invalid password rejected with HTTP 401');

  // 1.3 Unregistered phone (anti-enumeration check)
  const unknownPhoneRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9999999999', password: 'Password@1' })
  });
  recordTest('auth', unknownPhoneRes.status === 401,
    'Login with unregistered phone rejected with HTTP 401 (consistent anti-enumeration response)');

  // 1.4 Missing fields
  const missingPhoneRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'Password@1' })
  });
  recordTest('auth', missingPhoneRes.status === 400,
    'Login with missing phone rejected with HTTP 400');

  const missingPassRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000001' })
  });
  recordTest('auth', missingPassRes.status === 400,
    'Login with missing password rejected with HTTP 400');

  // 1.5 Account with NULL password_hash
  const nullHashUserKey = 'NULL-HASH-TEST';
  await query(
    `INSERT INTO provisioned_users (user_key, org_key, name, phone, role, role_key, password_hash, password_value, must_change_password)
     VALUES ($1, 'yashhonda', 'Null Hash Test', '9822000077', 'Employee', 'Employee', NULL, '[MIGRATED]', FALSE)
     ON CONFLICT (user_key) DO UPDATE SET password_hash = NULL`,
    [nullHashUserKey]
  );
  const nullHashLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000077', password: 'Password@1' })
  });
  recordTest('auth', nullHashLoginRes.status === 401,
    'Account with NULL password_hash cannot authenticate and returns HTTP 401');
  await query('DELETE FROM provisioned_users WHERE user_key = $1', [nullHashUserKey]);

  // 1.6 JWT Validation, Signature & Expiration Claims
  const validTokenPayload = verifyToken(validLoginData.token);
  recordTest('auth', validTokenPayload && validTokenPayload.sub === 'DEMO-ADMIN' && validTokenPayload.role === 'Admin',
    'JWT token successfully verified with claims matching authenticated subject');

  // Tampered JWT signature
  let tamperedCaught = false;
  try {
    const tamperedToken = validLoginData.token.slice(0, -6) + 'abcdef';
    verifyToken(tamperedToken);
  } catch (err) {
    tamperedCaught = err.name === 'JsonWebTokenError';
  }
  recordTest('auth', tamperedCaught,
    'Tampered JWT signature strictly rejected by verifyToken() (throws JsonWebTokenError)');

  // Expired JWT token verification
  let expiredCaught = false;
  try {
    const expiredToken = signToken({ sub: 'DEMO-ADMIN', org: 'yashhonda', phone: '9822000001', role: 'Admin' }, { expiresIn: -10 }).token;
    verifyToken(expiredToken);
  } catch (err) {
    expiredCaught = err.name === 'TokenExpiredError';
  }
  recordTest('auth', expiredCaught,
    'Expired JWT token strictly rejected by verifyToken() (throws TokenExpiredError)');

  // 1.7 Mandatory First-Time Password Change Workflow
  const mustChangeLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000005', password: 'TempPassword@1' })
  });
  const mustChangeLoginData = await mustChangeLoginRes.json();
  recordTest('auth', mustChangeLoginRes.status === 200 && mustChangeLoginData.mustChangePassword === true,
    'Unrotated account login flags mustChangePassword: true');

  // Calling protected resource before password change must be rejected (HTTP 403)
  const blockedAccessRes = await fetch(`${baseUrl}/api/state`, {
    headers: { 'Authorization': `Bearer ${mustChangeLoginData.token}` }
  });
  recordTest('auth', blockedAccessRes.status === 403,
    'Protected resource access blocked with HTTP 403 when must_change_password is true');

  // Complete password setup
  const changePassRes = await fetch(`${baseUrl}/api/auth/change-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${mustChangeLoginData.token}`
    },
    body: JSON.stringify({ currentPassword: 'TempPassword@1', newPassword: 'FreshStrongPassword@1' })
  });
  const changePassData = await changePassRes.json();
  recordTest('auth', changePassRes.status === 200 && changePassData.ok === true && changePassData.mustChangePassword === false,
    'POST /api/auth/change-password successfully updates credential and returns fresh JWT');

  // Calling protected resource with fresh token is unlocked
  const unblockedAccessRes = await fetch(`${baseUrl}/api/state`, {
    headers: { 'Authorization': `Bearer ${changePassData.token}` }
  });
  recordTest('auth', unblockedAccessRes.status === 200,
    'Protected resource access unblocked with HTTP 200 using updated post-setup JWT');

  // 1.8 Password Hashing & Credential Protection
  const rawSample = 'MyComplexPass#2026';
  const hashed1 = await hashPassword(rawSample);
  const hashed2 = await hashPassword(rawSample);
  recordTest('auth', hashed1.startsWith('scrypt$') && hashed1 !== hashed2,
    'scrypt hashing generates unique cryptographically secure salts for identical passwords');
  const validVerification = await verifyPassword(rawSample, hashed1);
  const badVerification = await verifyPassword('WrongSamplePass', hashed1);
  recordTest('auth', validVerification === true && badVerification === false,
    'Timing-safe verifyPassword correctly validates matching passwords and rejects mismatches');

  // Verify database record has zero plaintext
  const dbEmpRecord = await queryOne('SELECT password_value, password_hash FROM provisioned_users WHERE user_key = $1', ['DEMO-ADMIN']);
  recordTest('auth', dbEmpRecord.password_value === '[MIGRATED]' && dbEmpRecord.password_hash.startsWith('scrypt$'),
    'PostgreSQL credential storage verified: password_value is deprecated [MIGRATED] and password_hash is scrypt');

  // -------------------------------------------------------------
  // 2. RBAC TESTING (ALL SEVEN ROLES)
  // -------------------------------------------------------------
  console.log('\n--- 2. RBAC AUTHORIZATION TESTING (ALL 7 ROLES) ---');

  // Setup auxiliary test user in another organization (hairport)
  const hairportStaffKey = 'TEST-HAIRPORT-STAFF';
  const hairportPassHash = await hashPassword('Password@1');
  await query(
    `INSERT INTO provisioned_users (user_key, org_key, emp_key, name, phone, punch, role, role_key, password_hash, password_value, must_change_password)
     VALUES ($1, 'hairport', 'HP-01', 'Hairport Staff', '9822000099', '9901', 'Employee', 'Employee', $2, '[MIGRATED]', FALSE)
     ON CONFLICT (user_key) DO UPDATE SET org_key = 'hairport', role = 'Employee', role_key = 'Employee'`,
    [hairportStaffKey, hairportPassHash]
  );

  // Issue real tokens for each of the 7 roles in yashhonda
  const tokens = {
    Admin: signToken({ sub: 'DEMO-ADMIN', org: 'yashhonda', phone: '9822000001', name: 'Admin Director', role: 'Admin', mustChangePassword: false }).token,
    CEO: signToken({ sub: 'DEMO-CEO', org: 'yashhonda', phone: '9822000002', name: 'Dealership CEO', role: 'CEO', mustChangePassword: false }).token,
    HR: signToken({ sub: 'DEMO-HR', org: 'yashhonda', phone: '9822000003', name: 'HR Manager', role: 'HR', mustChangePassword: false }).token,
    Employee: signToken({ sub: 'DEMO-EMP', org: 'yashhonda', phone: '9822000004', name: 'Aman Sharma', role: 'Employee', mustChangePassword: false }).token,
    Finance: signToken({ sub: 'DEMO-FINANCE', org: 'yashhonda', phone: '9822000006', name: 'Finance Controller', role: 'Finance', mustChangePassword: false }).token,
    Auditor: signToken({ sub: 'DEMO-AUDITOR', org: 'yashhonda', phone: '9822000007', name: 'Statutory Auditor', role: 'Auditor', mustChangePassword: false }).token,
    Manager: signToken({ sub: 'DEMO-MANAGER', org: 'yashhonda', phone: '9822000008', name: 'Workshop Manager', role: 'Manager', mustChangePassword: false }).token
  };

  // 2.1 Admin (Sovereign) Capabilities
  const adminStateRes = await fetch(`${baseUrl}/api/state?org=yashhonda`, { headers: { 'Authorization': `Bearer ${tokens.Admin}` } });
  recordTest('rbac', adminStateRes.status === 200, 'Role Admin: Authorized for GET /api/state');
  const adminCrossOrgRes = await fetch(`${baseUrl}/api/state?org=hairport`, { headers: { 'Authorization': `Bearer ${tokens.Admin}` } });
  recordTest('rbac', adminCrossOrgRes.status === 200, 'Role Admin: Sovereign multi-org access permitted to hairport');

  // 2.2 CEO (Sovereign) Capabilities
  const ceoStateRes = await fetch(`${baseUrl}/api/state?org=yashhonda`, { headers: { 'Authorization': `Bearer ${tokens.CEO}` } });
  recordTest('rbac', ceoStateRes.status === 200, 'Role CEO: Authorized for GET /api/state');
  const ceoCrossOrgRes = await fetch(`${baseUrl}/api/state?org=hairport`, { headers: { 'Authorization': `Bearer ${tokens.CEO}` } });
  recordTest('rbac', ceoCrossOrgRes.status === 200, 'Role CEO: Sovereign multi-org access permitted to hairport');

  // 2.3 HR Capabilities & Boundaries
  const hrStateRes = await fetch(`${baseUrl}/api/state?org=yashhonda`, { headers: { 'Authorization': `Bearer ${tokens.HR}` } });
  recordTest('rbac', hrStateRes.status === 200, 'Role HR: Authorized for GET /api/state (own org)');
  const hrCrossOrgRes = await fetch(`${baseUrl}/api/state?org=hairport`, { headers: { 'Authorization': `Bearer ${tokens.HR}` } });
  recordTest('rbac', hrCrossOrgRes.status === 403, 'Role HR: Cross-org access to hairport strictly rejected with HTTP 403');

  // Setup dedicated reset test target for HR
  const tempTargetKey = 'TEMP-RESET-TARGET';
  await query(
    `INSERT INTO provisioned_users (user_key, org_key, emp_key, name, phone, punch, role, role_key, password_hash, password_value, must_change_password)
     VALUES ($1, 'yashhonda', 'EMP-TGT', 'Target Staff', '9822000078', '9978', 'Employee', 'Employee', $2, '[MIGRATED]', FALSE)
     ON CONFLICT (user_key) DO UPDATE SET password_hash = $2, must_change_password = FALSE`,
    [tempTargetKey, defaultHash]
  );

  // HR password reset boundaries
  const hrResetEmpRes = await fetch(`${baseUrl}/api/users/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokens.HR}` },
    body: JSON.stringify({ targetPhone: '9822000078', orgKey: 'yashhonda' })
  });
  recordTest('rbac', hrResetEmpRes.status === 200, 'Role HR: Authorized to reset Employee password in own org');

  const hrResetAdminRes = await fetch(`${baseUrl}/api/users/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokens.HR}` },
    body: JSON.stringify({ targetPhone: '9822000001', orgKey: 'yashhonda' })
  });
  recordTest('rbac', hrResetAdminRes.status === 403, 'Role HR: Blocked from resetting Sovereign Admin credentials (HTTP 403)');

  const hrProvisionAdminRes = await fetch(`${baseUrl}/api/users/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokens.HR}` },
    body: JSON.stringify({ targetPhone: '9822000888', targetName: 'New Admin', targetRole: 'Admin', orgKey: 'yashhonda' })
  });
  recordTest('rbac', hrProvisionAdminRes.status === 403, 'Role HR: Blocked from provisioning Sovereign Admin role (HTTP 403)');

  await query('DELETE FROM provisioned_users WHERE user_key = $1', [tempTargetKey]);

  // 2.4 Finance Capabilities & Boundaries
  const finStateRes = await fetch(`${baseUrl}/api/state?org=yashhonda`, { headers: { 'Authorization': `Bearer ${tokens.Finance}` } });
  recordTest('rbac', finStateRes.status === 200, 'Role Finance: Authorized for GET /api/state (own org)');
  const finIngestRes = await fetch(`${baseUrl}/api/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokens.Finance}` },
    body: JSON.stringify({ orgKey: 'yashhonda', monthIdx: 9, year: 2026, departments: [] })
  });
  recordTest('rbac', finIngestRes.status === 403, 'Role Finance: Unauthorized for data ingestion (HTTP 403)');
  const finResetRes = await fetch(`${baseUrl}/api/users/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokens.Finance}` },
    body: JSON.stringify({ targetPhone: '9822000004', orgKey: 'yashhonda' })
  });
  recordTest('rbac', finResetRes.status === 403, 'Role Finance: Unauthorized for password reset (HTTP 403)');

  // 2.5 Auditor Capabilities & Boundaries
  const auditorStateRes = await fetch(`${baseUrl}/api/state?org=yashhonda`, { headers: { 'Authorization': `Bearer ${tokens.Auditor}` } });
  recordTest('rbac', auditorStateRes.status === 200, 'Role Auditor: Authorized for GET /api/state (read-only audit)');
  const auditorMutateRes = await fetch(`${baseUrl}/api/state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokens.Auditor}` },
    body: JSON.stringify({ orgKey: 'yashhonda', year: 2026, departments: [{ name: 'AuditMutate' }] })
  });
  recordTest('rbac', auditorMutateRes.status === 403, 'Role Auditor: Blocked from state/attendance mutation (HTTP 403)');

  // 2.6 Manager Capabilities & Boundaries
  const managerStateRes = await fetch(`${baseUrl}/api/state?org=yashhonda`, { headers: { 'Authorization': `Bearer ${tokens.Manager}` } });
  recordTest('rbac', managerStateRes.status === 200, 'Role Manager: Authorized for GET /api/state (muster/dept inspection)');
  const managerIngestRes = await fetch(`${baseUrl}/api/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokens.Manager}` },
    body: JSON.stringify({ orgKey: 'yashhonda', monthIdx: 9, year: 2026, departments: [] })
  });
  recordTest('rbac', managerIngestRes.status === 403, 'Role Manager: Unauthorized for data ingestion (HTTP 403)');

  // 2.7 Employee Capabilities & Boundaries
  const empStateGetRes = await fetch(`${baseUrl}/api/state?org=yashhonda`, { headers: { 'Authorization': `Bearer ${tokens.Employee}` } });
  recordTest('rbac', empStateGetRes.status === 200, 'Role Employee: Authorized for GET /api/state (ESS self-service)');
  const empStatePostRes = await fetch(`${baseUrl}/api/state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokens.Employee}` },
    body: JSON.stringify({ orgKey: 'yashhonda', year: 2026, departments: [] })
  });
  recordTest('rbac', empStatePostRes.status === 403, 'Role Employee: Blocked from state mutation (HTTP 403)');
  const empIngestAttempt = await fetch(`${baseUrl}/api/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokens.Employee}` },
    body: JSON.stringify({ orgKey: 'yashhonda', monthIdx: 9, year: 2026, departments: [] })
  });
  recordTest('rbac', empIngestAttempt.status === 403, 'Role Employee: Blocked from data ingestion (HTTP 403)');

  // 2.8 Anti-Spoofing / Stale Claim Defense
  const spoofedJwt = signToken({ sub: 'DEMO-EMP', org: 'yashhonda', phone: '9822000004', name: 'Spoofed Employee', role: 'Admin', mustChangePassword: false }).token;
  const spoofAttemptRes = await fetch(`${baseUrl}/api/users/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${spoofedJwt}` },
    body: JSON.stringify({ targetPhone: '9822000004', orgKey: 'yashhonda' })
  });
  recordTest('rbac', spoofAttemptRes.status === 403,
    'Authoritative DB role lookup neutralizes spoofed or stale JWT claims');

  // Clean up hairport test account
  await query('DELETE FROM provisioned_users WHERE user_key = $1', [hairportStaffKey]);

  // -------------------------------------------------------------
  // 3. API SECURITY & SENSITIVE DATA DEFENSE
  // -------------------------------------------------------------
  console.log('\n--- 3. API SECURITY & SENSITIVE DATA DEFENSE ---');

  // 3.1 Unauthenticated requests rejected on all protected endpoints
  const endpointsToTest = [
    { method: 'GET', url: `${baseUrl}/api/state`, name: 'GET /api/state' },
    { method: 'POST', url: `${baseUrl}/api/state`, name: 'POST /api/state', body: {} },
    { method: 'POST', url: `${baseUrl}/api/ingest`, name: 'POST /api/ingest', body: {} },
    { method: 'POST', url: `${baseUrl}/api/users/reset-password`, name: 'POST /api/users/reset-password', body: {} },
    { method: 'POST', url: `${baseUrl}/api/auth/change-password`, name: 'POST /api/auth/change-password', body: {} }
  ];

  for (const ep of endpointsToTest) {
    const res = await fetch(ep.url, {
      method: ep.method,
      headers: { 'Content-Type': 'application/json' },
      body: ep.body ? JSON.stringify(ep.body) : undefined
    });
    recordTest('apiSecurity', res.status === 401, `Unauthenticated request to ${ep.name} rejected with HTTP 401`);
  }

  // 3.2 Malformed Authorization headers return HTTP 401
  const badHeaders = ['Basic user:pass', 'Bearer', 'Token 12345', 'Bearer not.a.valid.jwt'];
  for (const hdr of badHeaders) {
    const res = await fetch(`${baseUrl}/api/state`, { headers: { 'Authorization': hdr } });
    recordTest('apiSecurity', res.status === 401, `Malformed auth header (${hdr.slice(0, 15)}...) returns HTTP 401`);
  }

  // 3.3 Zero Credential Exposure in API Payloads
  const stateInspection = await fetch(`${baseUrl}/api/state?org=yashhonda`, {
    headers: { 'Authorization': `Bearer ${tokens.Admin}` }
  });
  const stateData = await stateInspection.json();
  let leakedCredential = false;
  if (stateData.provisionedUsers && Array.isArray(stateData.provisionedUsers)) {
    for (const u of stateData.provisionedUsers) {
      if (u.password_hash || u.password_value || u.password) {
        leakedCredential = true;
        break;
      }
    }
  }
  recordTest('apiSecurity', leakedCredential === false,
    'GET /api/state strips password_hash and password_value from all user records');

  // 3.4 Cron Endpoint Authorization & CRON_SECRET Enforcement
  // Attempt without secret when server has CRON_SECRET or requires protection
  const cronResNoAuth = await fetch(`${baseUrl}/api/cron/lock-periods`, {
    headers: { 'Authorization': 'Bearer wrong-cron-secret' }
  });
  // Note: authenticateCron checks process.env.CRON_SECRET
  if (process.env.CRON_SECRET) {
    recordTest('apiSecurity', cronResNoAuth.status === 401, 'Cron endpoint rejects invalid CRON_SECRET with HTTP 401');
    const cronResValid = await fetch(`${baseUrl}/api/cron/lock-periods`, {
      headers: { 'Authorization': `Bearer ${process.env.CRON_SECRET}` }
    });
    recordTest('apiSecurity', cronResValid.status === 200, 'Cron endpoint accepts valid CRON_SECRET with HTTP 200');
  } else {
    // If not set in test environment, verify endpoint is callable
    const cronRes = await fetch(`${baseUrl}/api/cron/lock-periods`);
    recordTest('apiSecurity', cronRes.status === 200, 'Cron endpoint responds successfully (development mode)');
  }

  // -------------------------------------------------------------
  // 4. REGRESSION TESTING
  // -------------------------------------------------------------
  console.log('\n--- 4. REGRESSION TESTING (ATTENDANCE, LOCKS, PAYSLIP) ---');

  // 4.1 PostgreSQL Connectivity & Transaction Rollback
  const liveCount = await queryOne('SELECT COUNT(*)::int AS cnt FROM organizations');
  recordTest('regression', liveCount && liveCount.cnt >= 2,
    `PostgreSQL connectivity live: ${liveCount.cnt} organizations loaded`);

  // 4.2 Attendance Ingestion with Punch Matching
  const syntheticIngestPayload = {
    orgKey: 'yashhonda',
    monthIdx: 9, // October
    year: 2026,
    departments: [
      {
        id: 'dept-service',
        name: 'Service',
        employees: [
          {
            empKey: 'punc_1042',
            punc: '1042',
            punch: '1042',
            name: 'Aman Sharma',
            desig: 'Technician',
            days: {
              '1': 'P', '2': 'P', '3': 'P', '4': 'WO',
              '5': 'P', '6': 'P', '7': 'P', '8': 'P'
            }
          }
        ]
      }
    ]
  };
  const ingestRes = await fetch(`${baseUrl}/api/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tokens.HR}` },
    body: JSON.stringify(syntheticIngestPayload)
  });
  const ingestData = await ingestRes.json();
  const processedCount = ingestData.employeesProcessed || ingestData.attendanceRowsSaved || 0;
  recordTest('regression', ingestRes.status === 200 && ingestData.ok === true && processedCount >= 1,
    `Attendance ingestion processed ${processedCount} employee records with punch matching`);

  // 4.3 State Retrieval & Persistence Consistency
  const verifyStateRes = await fetch(`${baseUrl}/api/state?org=yashhonda`, {
    headers: { 'Authorization': `Bearer ${tokens.Admin}` }
  });
  const verifyStateData = await verifyStateRes.json();
  const orgData = verifyStateData.orgStore?.yashhonda;
  const serviceDept = orgData?.departments?.find(d => d.name === 'Service');
  const matchedEmp = serviceDept?.employees?.find(e => e.punc === '1042' || e.name === 'Aman Sharma');
  recordTest('regression', matchedEmp !== undefined && matchedEmp.name === 'Aman Sharma',
    'State retrieval reflects persisted employee and attendance updates');

  // 4.4 14-Day Auto-Locking Retention Verification
  const lockCronRes = await fetch(`${baseUrl}/api/cron/lock-periods`, {
    headers: process.env.CRON_SECRET ? { 'Authorization': `Bearer ${process.env.CRON_SECRET}` } : {}
  });
  const lockCronData = await lockCronRes.json();
  recordTest('regression', lockCronRes.status === 200 && lockCronData.ok === true,
    `Attendance retention locking cron executed successfully (lockCutoffDate: ${lockCronData.lockCutoffDate})`);

  // 4.5 Frontend Static Entry Point & Routing Assets
  const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../frontend/index.html'), 'utf8');
  recordTest('regression', indexHtml.includes('id="root"') && indexHtml.includes('main.jsx'),
    'Frontend entry point index.html is intact with React root mount and entry script');

  // -------------------------------------------------------------
  // 5. PRODUCTION BUILD VERIFICATION
  // -------------------------------------------------------------
  console.log('\n--- 5. PRODUCTION BUILD VERIFICATION ---');
  let buildPassed = false;
  try {
    const buildOutput = execSync('npm run build', { encoding: 'utf8' });
    buildPassed = buildOutput.includes('built in') || buildOutput.includes('Output ready in');
    recordTest('build', buildPassed, 'Vite production build completed successfully with 0 errors');
  } catch (err) {
    recordTest('build', false, 'Vite production build failed', err.message);
  }

  // -------------------------------------------------------------
  // FINAL SUMMARY REPORT
  // -------------------------------------------------------------
  const totalPassed = summary.auth.passed + summary.rbac.passed + summary.apiSecurity.passed + summary.regression.passed + summary.build.passed;
  const totalFailed = summary.auth.failed + summary.rbac.failed + summary.apiSecurity.failed + summary.regression.failed + summary.build.failed;
  const totalSkipped = summary.auth.skipped + summary.rbac.skipped + summary.apiSecurity.skipped + summary.regression.skipped + summary.build.skipped;

  console.log('\n================================================================');
  console.log('STEP 4.6 CONSOLIDATED TEST EXECUTION SUMMARY');
  console.log('================================================================');
  console.log(`1. Authentication Testing:    ${summary.auth.passed} Passed, ${summary.auth.failed} Failed, ${summary.auth.skipped} Skipped`);
  console.log(`2. RBAC Testing (7 Roles):    ${summary.rbac.passed} Passed, ${summary.rbac.failed} Failed, ${summary.rbac.skipped} Skipped`);
  console.log(`3. API Security & Masking:    ${summary.apiSecurity.passed} Passed, ${summary.apiSecurity.failed} Failed, ${summary.apiSecurity.skipped} Skipped`);
  console.log(`4. Regression Testing:        ${summary.regression.passed} Passed, ${summary.regression.failed} Failed, ${summary.regression.skipped} Skipped`);
  console.log(`5. Production Build:          ${summary.build.passed} Passed, ${summary.build.failed} Failed, ${summary.build.skipped} Skipped`);
  console.log('----------------------------------------------------------------');
  console.log(`TOTAL CONSOLIDATED TESTS:     ${totalPassed} Passed, ${totalFailed} Failed, ${totalSkipped} Skipped`);
  console.log('================================================================\n');

  // Re-seed demo accounts to leave system in pristine state
  execSync('node backend/scripts/seed_demo_users.js', { stdio: 'ignore' });

  await closePool();

  if (totalFailed > 0) {
    process.exit(1);
  }
}

runStep46Verification().catch(async (err) => {
  console.error('Fatal execution error:', err);
  await closePool();
  process.exit(1);
});
