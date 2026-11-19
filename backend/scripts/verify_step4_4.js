// Step 4.4 Frontend Authentication & API Integration Verification Script

const fs = require('fs');
const path = require('path');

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

  console.log('\n--- VERIFYING STEP 4.4 FRONTEND AUTH & API INTEGRATION ---');

  // 1. Verify successful login with valid credentials
  const validRes = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000001', password: 'Password@1' })
  });
  const validData = await validRes.json();
  assert(validRes.status === 200 && validData.ok === true && typeof validData.token === 'string', 'Valid login returns HTTP 200 with JWT token');
  assert(validData.user && validData.user.name === 'Admin Director' && validData.user.role === 'Admin', 'Valid login returns sanitized user profile');
  assert(validData.user.password === undefined && validData.user.password_hash === undefined, 'Zero credential exposure in user profile');

  // 2. Verify rejection of invalid credentials
  const badPassRes = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000001', password: 'WrongPassword999' })
  });
  assert(badPassRes.status === 401, 'Rejection of incorrect password returns HTTP 401');

  const unknownPhoneRes = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9999999999', password: 'Password@1' })
  });
  assert(unknownPhoneRes.status === 401, 'Rejection of unregistered phone returns HTTP 401');

  const missingFieldsRes = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000001' })
  });
  assert(missingFieldsRes.status === 400, 'Rejection of missing password returns HTTP 400');

  // 3. Verify mandatory password setup enforcement
  const resetUserRes = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9822000005', password: 'TempPassword@1' })
  });
  const resetUserData = await resetUserRes.json();
  assert(resetUserRes.status === 200 && resetUserData.mustChangePassword === true, 'Login flags mustChangePassword=true for unrotated account');

  // Blocked access to protected resource with mustChangePassword=true
  const blockedStateRes = await fetch(baseUrl + '/api/state', {
    headers: { 'Authorization': 'Bearer ' + resetUserData.token }
  });
  assert(blockedStateRes.status === 403, 'Protected /api/state returns HTTP 403 when mustChangePassword=true');

  // Perform password change
  const changeRes = await fetch(baseUrl + '/api/auth/change-password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + resetUserData.token
    },
    body: JSON.stringify({ currentPassword: 'TempPassword@1', newPassword: 'NewVerifiedPassword@1' })
  });
  const changeData = await changeRes.json();
  assert(changeRes.status === 200 && changeData.ok === true && changeData.mustChangePassword === false, 'change-password updates password and clears mustChangePassword');

  // New token now allows access
  const unblockedStateRes = await fetch(baseUrl + '/api/state', {
    headers: { 'Authorization': 'Bearer ' + changeData.token }
  });
  assert(unblockedStateRes.status === 200, 'Fresh token unlocks access to /api/state after password setup');

  // 4. Verify token transmission on protected API calls
  const stateWithToken = await fetch(baseUrl + '/api/state', {
    headers: { 'Authorization': 'Bearer ' + validData.token }
  });
  assert(stateWithToken.status === 200, 'Bearer token successfully authenticates protected /api/state call');

  // 5. Verify 401 session expiration behavior
  const stateWithoutToken = await fetch(baseUrl + '/api/state');
  assert(stateWithoutToken.status === 401, 'Unauthenticated call to /api/state returns HTTP 401');

  const stateWithBogusToken = await fetch(baseUrl + '/api/state', {
    headers: { 'Authorization': 'Bearer invalid.bogus.jwt.token' }
  });
  assert(stateWithBogusToken.status === 401, 'Malformed / tampered token call returns HTTP 401');

  console.log('\n=============================================');
  console.log(`STEP 4.4 VERIFICATION SUMMARY: Passed: ${passed}, Failed: ${failed}`);
  console.log('=============================================\n');

  // Re-seed demo users
  const { execSync } = require('child_process');
  execSync('node backend/scripts/seed_demo_users.js', { stdio: 'inherit' });

  if (failed > 0) process.exit(1);
}

runVerification().catch(err => {
  console.error(err);
  process.exit(1);
});
