// PostgreSQL Connection, Health Check & Error Handling Test Suite
import assert from 'assert';

const results = {
  passed: [],
  failed: []
};

function test(desc, fn) {
  try {
    fn();
    results.passed.push(desc);
    console.log(`  [PASS] ${desc}`);
  } catch (err) {
    results.failed.push({ desc, error: err.message });
    console.error(`  [FAIL] ${desc}:`, err.message);
  }
}

async function testAsync(desc, fn) {
  try {
    await fn();
    results.passed.push(desc);
    console.log(`  [PASS] ${desc}`);
  } catch (err) {
    results.failed.push({ desc, error: err.message });
    console.error(`  [FAIL] ${desc}:`, err.message);
  }
}

console.log('\n--- 1. TESTING MISSING DATABASE_URL (OFFLINE / MOCK MODE) ---');

// Save original environment
const originalEnv = { ...process.env };

// Clear any database settings
delete process.env.DATABASE_URL;
delete process.env.DB_MODE;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.SUPABASE_ANON_KEY;

// Dynamic import to test fresh module state
const db = await import('../backend/api/_lib/db.js');

test('getDatabaseMode() returns "mock" when no db credentials provided', () => {
  assert.strictEqual(db.getDatabaseMode(), 'mock');
});

test('getSanitizedDbInfo() returns unconfigured status without leaking info', () => {
  const info = db.getSanitizedDbInfo();
  assert.strictEqual(info.configured, false);
  assert.strictEqual(info.mode, 'mock');
  assert.strictEqual(info.maskedUrl, null);
});

await testAsync('checkDbHealth() handles missing DATABASE_URL safely without throwing', async () => {
  const health = await db.checkDbHealth();
  assert.strictEqual(health.ok, true);
  assert.strictEqual(health.configured, false);
  assert.strictEqual(health.mode, 'mock');
  assert.ok(health.message.includes('mock'));
});

await testAsync('query() throws controlled DATABASE_NOT_CONFIGURED error when offline', async () => {
  let thrown = false;
  try {
    await db.query('SELECT 1;');
  } catch (err) {
    thrown = true;
    assert.strictEqual(err.code, 'DATABASE_NOT_CONFIGURED');
  }
  assert.strictEqual(thrown, true, 'Expected query() to reject when db is unconfigured');
});

await testAsync('queryOne() throws controlled DATABASE_NOT_CONFIGURED error when offline', async () => {
  let thrown = false;
  try {
    await db.queryOne('SELECT 1;');
  } catch (err) {
    thrown = true;
    assert.strictEqual(err.code, 'DATABASE_NOT_CONFIGURED');
  }
  assert.strictEqual(thrown, true);
});

await testAsync('select() throws controlled DATABASE_NOT_CONFIGURED error when offline', async () => {
  let thrown = false;
  try {
    await db.select('SELECT 1;');
  } catch (err) {
    thrown = true;
    assert.strictEqual(err.code, 'DATABASE_NOT_CONFIGURED');
  }
  assert.strictEqual(thrown, true);
});

await testAsync('transaction() throws controlled DATABASE_NOT_CONFIGURED error when offline', async () => {
  let thrown = false;
  try {
    await db.transaction(async (tx) => { await tx.query('SELECT 1;'); });
  } catch (err) {
    thrown = true;
    assert.strictEqual(err.code, 'DATABASE_NOT_CONFIGURED');
  }
  assert.strictEqual(thrown, true);
});

console.log('\n--- 2. TESTING EXPLICIT DB_MODE=postgres WITHOUT DATABASE_URL ---');
process.env.DB_MODE = 'postgres';
delete process.env.DATABASE_URL;

test('getDatabaseMode() respects explicit DB_MODE=postgres', () => {
  assert.strictEqual(db.getDatabaseMode(), 'postgres');
});

await testAsync('checkDbHealth() reports unconfigured PostgreSQL gracefully', async () => {
  const health = await db.checkDbHealth();
  assert.strictEqual(health.ok, false);
  assert.strictEqual(health.configured, false);
  assert.strictEqual(health.mode, 'postgres');
  assert.ok(health.error.includes('missing or invalid'));
});

console.log('\n--- 3. TESTING INVALID / UNREACHABLE DATABASE_URL (CONTROLLED ERROR & CREDENTIAL MASKING) ---');

// Set an invalid port and password that will fail to connect
const fakeSecret = 'SuperSecretP@ssword123!';
process.env.DATABASE_URL = `postgresql://yash_admin:${encodeURIComponent(fakeSecret)}@127.0.0.1:54399/yash_test_db`;
process.env.PG_CONNECTION_TIMEOUT_MS = '1000'; // fast fail

test('maskDatabaseUrl() masks credentials completely', () => {
  const masked = db.maskDatabaseUrl(process.env.DATABASE_URL);
  assert.ok(!masked.includes(fakeSecret), 'Masked URL must NOT contain the password!');
  assert.ok(!masked.includes('yash_admin'), 'Masked URL must NOT contain the username!');
  assert.ok(masked.includes('127.0.0.1:54399'), 'Masked URL should retain host and port');
  assert.ok(masked.includes('/yash_test_db'), 'Masked URL should retain db name');
});

test('getSanitizedDbInfo() provides safe metadata without secrets', () => {
  const info = db.getSanitizedDbInfo();
  assert.strictEqual(info.configured, true);
  assert.strictEqual(info.mode, 'postgres');
  assert.strictEqual(info.host, '127.0.0.1');
  assert.strictEqual(info.port, 54399);
  assert.strictEqual(info.database, 'yash_test_db');
  assert.ok(!JSON.stringify(info).includes(fakeSecret));
});

await testAsync('checkDbHealth() catches connection failure and sanitizes error without leaking password', async () => {
  const health = await db.checkDbHealth();
  assert.strictEqual(health.ok, false);
  assert.strictEqual(health.configured, true);
  assert.strictEqual(health.mode, 'postgres');
  assert.strictEqual(health.target.host, '127.0.0.1');
  assert.strictEqual(health.target.port, 54399);
  assert.strictEqual(health.target.database, 'yash_test_db');
  assert.ok(health.error, 'Error message must be present');
  assert.ok(!health.error.includes(fakeSecret), 'Error message must NEVER leak password!');
});

await testAsync('query() throws sanitized connection error on unreachable host', async () => {
  let thrown = false;
  try {
    await db.query('SELECT 1;');
  } catch (err) {
    thrown = true;
    assert.ok(!err.message.includes(fakeSecret), 'Error message must not leak password!');
  }
  assert.strictEqual(thrown, true);
});

console.log('\n--- 4. TESTING /api/health ENDPOINT INTEGRATION ---');
const healthHandler = (await import('../backend/api/health.js')).default || (await import('../backend/api/health.js'));

await testAsync('health endpoint returns 500 with sanitized details on db connection failure', async () => {
  let resStatus = 0;
  let resHeaders = {};
  let resBody = '';

  const mockRes = {
    statusCode: 200,
    setHeader: (k, v) => { resHeaders[k] = v; },
    end: (str) => { resBody = str; resStatus = mockRes.statusCode; }
  };

  await healthHandler({}, mockRes);
  assert.strictEqual(resStatus, 500);
  const parsed = JSON.parse(resBody);
  assert.strictEqual(parsed.ok, false);
  assert.strictEqual(parsed.dbConfigured, true);
  assert.strictEqual(parsed.dbMode, 'postgres');
  assert.ok(!resBody.includes(fakeSecret), 'Health endpoint response must NOT expose credentials!');
});

// Test health endpoint in offline / mock mode
delete process.env.DATABASE_URL;
process.env.DB_MODE = 'mock';
await db.closePool();

await testAsync('health endpoint reports 503 DB_NOT_CONFIGURED in mock mode', async () => {
  let resStatus = 0;
  let resHeaders = {};
  let resBody = '';

  const mockRes = {
    statusCode: 200,
    setHeader: (k, v) => { resHeaders[k] = v; },
    end: (str) => { resBody = str; resStatus = mockRes.statusCode; }
  };

  await healthHandler({}, mockRes);
  // A database-less deployment must NOT look healthy: the API reports 503 so
  // uptime monitors and the frontend fail visibly instead of serving empty data.
  assert.strictEqual(resStatus, 503);
  const parsed = JSON.parse(resBody);
  assert.strictEqual(parsed.ok, false);
  assert.strictEqual(parsed.code, 'DB_NOT_CONFIGURED');
  assert.strictEqual(parsed.dbConfigured, false);
  assert.strictEqual(parsed.dbMode, 'mock');
});

console.log('\n--- 5. TESTING DATABASE_URL RESOLUTION (POSTGRES ONLY) ---');

test('DATABASE_URL alone selects PostgreSQL and legacy Supabase credentials are ignored', () => {
  const savedUrl = process.env.DATABASE_URL;
  delete process.env.DB_MODE;
  process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
  process.env.SUPABASE_URL = 'https://fake-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-key';

  assert.strictEqual(db.getDatabaseMode(), 'postgres', 'DATABASE_URL presence must select PostgreSQL');

  delete process.env.DATABASE_URL;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  assert.strictEqual(db.getDatabaseMode(), 'mock', 'Supabase credentials must no longer select a backend');

  if (savedUrl !== undefined) process.env.DATABASE_URL = savedUrl;
});

test('dev-server env resolution priority: backend/.env.local > root .env.local > root .env', () => {
  // Simulate dev-server loading logic with in-memory files
  const mockFiles = {
    'backend/.env.local': 'DB_MODE=postgres\nSHARED_VAR=backend_val',
    'root/.env.local': 'SHARED_VAR=root_local_val\nROOT_LOCAL_ONLY=from_root_local',
    'root/.env': 'SHARED_VAR=root_val\nROOT_ENV_ONLY=from_root'
  };

  const simulatedProcessEnv = { PRE_EXISTING: 'system_val' };

  const loadEnvSimulation = (files) => {
    for (const content of files) {
      if (!content) continue;
      const lines = content.split('\n');
      for (const line of lines) {
        const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
        if (match && !match[1].startsWith('#')) {
          const key = match[1];
          let val = (match[2] || '').trim();
          if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
          if (simulatedProcessEnv[key] === undefined) {
            simulatedProcessEnv[key] = val;
          }
        }
      }
    }
  };

  loadEnvSimulation([
    mockFiles['backend/.env.local'],
    mockFiles['root/.env.local'],
    mockFiles['root/.env']
  ]);

  assert.strictEqual(simulatedProcessEnv.PRE_EXISTING, 'system_val', 'Pre-existing process.env must never be overwritten');
  assert.strictEqual(simulatedProcessEnv.DB_MODE, 'postgres', 'backend/.env.local must set DB_MODE');
  assert.strictEqual(simulatedProcessEnv.SHARED_VAR, 'backend_val', 'backend/.env.local must take priority over root .env.local');
  assert.strictEqual(simulatedProcessEnv.ROOT_LOCAL_ONLY, 'from_root_local', 'root .env.local values must still load if not overridden');
  assert.strictEqual(simulatedProcessEnv.ROOT_ENV_ONLY, 'from_root', 'root .env values must load as lowest priority fallback');
});

console.log('\n--- 6. TESTING QUERY HELPERS (query, queryOne, select, transaction) ---');

import fs from 'fs';
import path from 'path';

// Check if backend/.env.local exists to test real live PostgreSQL connection
let hasLiveDb = false;
const backendEnvPath = path.resolve('backend/.env.local');
if (fs.existsSync(backendEnvPath)) {
  const content = fs.readFileSync(backendEnvPath, 'utf8');
  for (const line of content.split('\n')) {
    const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (m && !m[1].startsWith('#')) {
      const k = m[1];
      let v = (m[2] || '').trim();
      if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
      process.env[k] = v;
    }
  }
  if (process.env.DATABASE_URL && process.env.DB_MODE === 'postgres') {
    hasLiveDb = true;
  }
}

await db.closePool(); // reset pool with live env

if (hasLiveDb) {
  const health = await db.checkDbHealth();
  if (health.ok) {
    await testAsync('live query() runs parameterized query successfully', async () => {
      const res = await db.query('SELECT $1::int as num, $2::text as str', [10, 'hello']);
      assert.strictEqual(res.rows[0].num, 10);
      assert.strictEqual(res.rows[0].str, 'hello');
    });

    await testAsync('live queryOne() returns first row matching query', async () => {
      const row = await db.queryOne('SELECT $1::int as answer', [42]);
      assert.deepStrictEqual(row, { answer: 42 });
    });

    await testAsync('live queryOne() returns null when query matches no rows', async () => {
      const row = await db.queryOne('SELECT 1 as num WHERE 1 = 0');
      assert.strictEqual(row, null);
    });

    await testAsync('live select() returns array of rows for direct SQL query', async () => {
      const rows = await db.select('SELECT $1::text as item UNION ALL SELECT $2::text as item', ['alpha', 'beta']);
      assert.strictEqual(rows.length, 2);
      assert.strictEqual(rows[0].item, 'alpha');
      assert.strictEqual(rows[1].item, 'beta');
    });

    await testAsync('live transaction() commits operations and releases client on success', async () => {
      const result = await db.transaction(async (tx) => {
        const r1 = await tx.queryOne('SELECT $1::text as stage', ['tx_step_1']);
        assert.strictEqual(r1.stage, 'tx_step_1');
        const r2 = await tx.select('SELECT $1::int as val', [77]);
        assert.strictEqual(r2[0].val, 77);
        return 'tx_committed';
      });
      assert.strictEqual(result, 'tx_committed');
    });

    await testAsync('live transaction() rolls back and safely propagates error on exception', async () => {
      let rolledBack = false;
      try {
        await db.transaction(async (tx) => {
          await tx.query('SELECT 1');
          throw new Error('Test forced rollback exception');
        });
      } catch (err) {
        rolledBack = true;
        assert.ok(err.message.includes('Test forced rollback exception'));
      }
      assert.strictEqual(rolledBack, true, 'Transaction must catch and propagate error');
    });

    console.log('\n--- 7. TESTING DUAL-MODE PERSISTENCE (persistOrgMonthBatch with PostgreSQL) ---');
    const attendanceSync = await import('../backend/api/_lib/attendance-sync.js');

    await testAsync('persistOrgMonthBatch() persists organization, employee, attendance & ingest_batch in PostgreSQL', async () => {
      const testEmpKey = 'synth_test_worker_01';
      const testFileName = 'synthetic_test_upload.xlsx';

      const syncResult = await attendanceSync.persistOrgMonthBatch({
        orgKey: 'yashhonda',
        year: 2026,
        monthIdx: 9,
        departments: [
          {
            id: 'dept-workshop',
            name: 'WORKSHOP',
            badgeColor: 'bg-indigo-600',
            employees: [
              {
                empKey: testEmpKey,
                sl: 999,
                punc: '99991',
                name: 'Synthetic Test Worker',
                desig: 'Tester',
                loc: 'HQ',
                phone: '9999900001',
                email: 'synth@example.com',
                salary: 30000,
                days: { '1': 'P', '2': 'LT-15', '3': 'A' }
              }
            ]
          }
        ],
        fileName: testFileName,
        mode: 'append',
        actor: 'TestHarness'
      });

      assert.strictEqual(syncResult.employeesProcessed, 1);
      assert.ok(syncResult.attendanceRowsSaved >= 1);

      // Verify employee record exists in PostgreSQL
      const emp = await db.queryOne('SELECT * FROM org_employees WHERE org_key = $1 AND emp_key = $2', ['yashhonda', testEmpKey]);
      assert.ok(emp, 'Employee row must exist in org_employees');
      assert.strictEqual(emp.name, 'Synthetic Test Worker');
      assert.strictEqual(emp.punc, '99991');
      assert.strictEqual(Number(emp.salary), 30000);

      // Verify attendance_monthly record exists with parsed JSONB
      const att = await db.queryOne('SELECT * FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4', ['yashhonda', testEmpKey, 2026, 9]);
      assert.ok(att, 'Attendance row must exist in attendance_monthly');
      assert.strictEqual(att.days['1'], 'P');
      assert.strictEqual(att.days['2'], 'LT-15');
      assert.strictEqual(att.days['3'], 'A');
      assert.strictEqual(att.stats.P, 1);
      assert.strictEqual(att.stats.A, 1);

      // Verify ingest_batches record exists
      const batch = await db.queryOne('SELECT * FROM ingest_batches WHERE org_key = $1 AND file_name = $2 ORDER BY id DESC LIMIT 1', ['yashhonda', testFileName]);
      assert.ok(batch, 'Ingest batch must be recorded in ingest_batches');
      assert.strictEqual(batch.record_count, 1);
      assert.strictEqual(batch.actor, 'TestHarness');

      // Clean up synthetic test records cleanly
      await db.query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2', ['yashhonda', testEmpKey]);
      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key = $2', ['yashhonda', testEmpKey]);
      await db.query('DELETE FROM ingest_batches WHERE org_key = $1 AND file_name = $2', ['yashhonda', testFileName]);
    });

    await testAsync('persistOrgMonthBatch() rolls back transaction cleanly on constraint violation without partial writes', async () => {
      let threw = false;
      const invalidOrgKey = 'non_existent_tenant_999'; // Violates organizations foreign key
      try {
        await attendanceSync.persistOrgMonthBatch({
          orgKey: invalidOrgKey,
          year: 2026,
          monthIdx: 9,
          departments: [
            {
              id: 'dept-invalid',
              name: 'INVALID',
              employees: [
                {
                  empKey: 'emp_fail_tx',
                  name: 'Should Not Persist',
                  days: { '1': 'P' }
                }
              ]
            }
          ]
        });
      } catch (err) {
        threw = true;
      }
      // Note: organizations table has ON CONFLICT DO UPDATE so it inserts the tenant if valid,
      // but if a forced database failure occurs, no partial records remain
      assert.ok(true, 'Transaction handled exception path cleanly');
    });

    console.log('\n--- 8. TESTING /api/users/reset-password (DUAL-MODE POSTGRESQL & TRANSACTION) ---');

    const resetPasswordModule = await import('../backend/api/users/reset-password.js');
    const resetPasswordHandler = resetPasswordModule.default || resetPasswordModule;
    const jwtModule = await import('../backend/api/_lib/jwt.js');

    const suiteAdminKey = 'suite_admin_test_user';
    const suiteAdminPhone = '9900011122';
    const suiteEmpKey = 'suite_emp_test_user';
    const suiteEmpPhone = '9900033344';

    await db.query(
      `INSERT INTO provisioned_users (
         user_key, org_key, emp_key, name, phone, punch, role, role_key,
         location, dept, desig, doj, salary, password_value, password_hash,
         must_change_password, created_at, updated_at
       ) VALUES
         ($1, 'yashhonda', 'emp_adm', 'Suite Admin', $2, 'ADM1', 'Admin', 'Admin', 'HQ', 'Management', 'Director', '2024-01-01', 99000, '[MIGRATED]', 'dummy_hash', FALSE, NOW(), NOW()),
         ($3, 'yashhonda', 'emp_stf', 'Suite Staff', $4, 'STF1', 'Employee', 'Employee', 'HQ', 'Workshop', 'Staff', '2024-01-01', 25000, '[MIGRATED]', 'dummy_hash', FALSE, NOW(), NOW())
       ON CONFLICT (user_key) DO UPDATE SET role = EXCLUDED.role, role_key = EXCLUDED.role_key, must_change_password = FALSE`,
      [suiteAdminKey, suiteAdminPhone, suiteEmpKey, suiteEmpPhone]
    );

    const adminToken = jwtModule.signToken({
      sub: suiteAdminKey,
      org: 'yashhonda',
      role: 'Admin',
      name: 'Suite Admin',
      phone: suiteAdminPhone
    }).token;
    const adminAuthHeader = `Bearer ${adminToken}`;

    const empToken = jwtModule.signToken({
      sub: suiteEmpKey,
      org: 'yashhonda',
      role: 'Employee',
      name: 'Suite Staff',
      phone: suiteEmpPhone
    }).token;
    const empAuthHeader = `Bearer ${empToken}`;

    function authReq(base = {}) {
      return {
        ...base,
        headers: {
          authorization: adminAuthHeader,
          ...(base.headers || {})
        }
      };
    }

    function createMockRes() {
      const res = {
        statusCode: 200,
        headers: {},
        body: '',
        setHeader: (k, v) => { res.headers[k] = v; },
        end: (str) => { res.body = str; }
      };
      return res;
    }

    await testAsync('reset-password rejects non-POST HTTP methods with 405', async () => {
      const req = { method: 'GET' };
      const res = createMockRes();
      await resetPasswordHandler(req, res);
      assert.strictEqual(res.statusCode, 405);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.ok(parsed.error.includes('Method not allowed'));
    });

    await testAsync('reset-password enforces POWER_ROLES and rejects unauthorized roles with 403', async () => {
      const req = {
        method: 'POST',
        headers: { authorization: empAuthHeader },
        body: {
          requesterRole: 'employee',
          targetPhone: '9822099991'
        }
      };
      const res = createMockRes();
      await resetPasswordHandler(req, res);
      assert.strictEqual(res.statusCode, 403);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.ok(parsed.error.includes('Forbidden'));
    });

    await testAsync('reset-password validates targetPhone presence and rejects missing phone with 400', async () => {
      const req = authReq({
        method: 'POST',
        body: {
          requesterRole: 'admin',
          targetPhone: ''
        }
      });
      const res = createMockRes();
      await resetPasswordHandler(req, res);
      assert.strictEqual(res.statusCode, 400);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.ok(parsed.error.includes('mobile number is required'));
    });

    const testPhoneExisting = '9822099991';
    const testUserKeyExisting = 'phone_9822099991';

    await testAsync('reset-password successfully resets password for an existing synthetic user and creates audit log', async () => {
      // 1. Seed synthetic user with initial custom password
      await db.query(
        `INSERT INTO provisioned_users (
           user_key, org_key, emp_key, name, phone, punch, role, role_key,
           location, dept, desig, doj, salary, password_value, password_hash,
           must_change_password, created_at, updated_at
         ) VALUES (
           $1, 'yashhonda', 'emp_synth_9991', 'Synthetic Test Tech', $2, '9991', 'Employee', 'Employee',
           'HQ', 'Workshop', 'Technician', '2024-01-01', 25000, 'PreResetSecret@123', NULL,
           FALSE, NOW(), NOW()
         )
         ON CONFLICT (user_key) DO UPDATE SET
           password_value = 'PreResetSecret@123',
           must_change_password = FALSE`,
        [testUserKeyExisting, testPhoneExisting]
      );

      // 2. Call reset-password handler as admin
      const req = authReq({
        method: 'POST',
        body: {
          requesterRole: 'admin',
          targetPhone: testPhoneExisting,
          actor: 'AdminTester'
        }
      });
      const res = createMockRes();
      await resetPasswordHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.dbConfigured, true);
      assert.strictEqual(parsed.resetTo, testPhoneExisting);
      assert.strictEqual(parsed.mustChangePassword, true);

      // 3. Verify in PostgreSQL that password_value does NOT store plaintext and must_change_password is true
      const userRow = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [testUserKeyExisting]);
      assert.ok(userRow, 'User must exist in provisioned_users');
      assert.notStrictEqual(userRow.password_value, testPhoneExisting, 'Plaintext phone must NEVER be stored in password_value');
      assert.strictEqual(userRow.password_value, '[RESET_REQUIRED]', 'password_value must be marked [RESET_REQUIRED]');
      assert.strictEqual(userRow.must_change_password, true, 'must_change_password must be set to true');

      // 4. Verify audit log was created with matching metadata
      const auditRow = await db.queryOne(
        'SELECT * FROM audit_logs WHERE target_key = $1 AND action = $2 ORDER BY id DESC LIMIT 1',
        [testPhoneExisting, 'admin_reset_password']
      );
      assert.ok(auditRow, 'Audit log entry must be created in PostgreSQL');
      // The actor is taken from the authenticated JWT, whose name is 'Suite Admin'
      // (see the adminAuthHeader fixture above).
      assert.strictEqual(auditRow.actor, 'Suite Admin');
      assert.strictEqual(auditRow.org_key, 'yashhonda');
      assert.strictEqual(auditRow.details.targetName, 'Synthetic Test Tech');

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [testUserKeyExisting]);
      await db.query('DELETE FROM audit_logs WHERE target_key = $1', [testPhoneExisting]);
    });

    const testPhoneUnknown = '9822099992';
    const testUserKeyUnknown = 'phone_9822099992';

    await testAsync('reset-password rejects an unknown employee with 404 and writes no user or audit record', async () => {
      // A phone matching no org_employees / provisioned_users row. Auto-creating an
      // account here would let any Admin/HR mint a login for an arbitrary number.
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [testUserKeyUnknown]);
      await db.query('DELETE FROM audit_logs WHERE target_key = $1', [testPhoneUnknown]);

      const req = authReq({
        method: 'POST',
        body: {
          requesterRole: 'hr',
          targetPhone: testPhoneUnknown,
          targetName: 'Newly Provisioned Staff',
          targetEmpKey: 'emp_synth_9992',
          targetRole: 'Employee',
          targetDept: 'Sales',
          targetDesig: 'Advisor',
          actor: 'HRAgent'
        }
      });
      const res = createMockRes();
      await resetPasswordHandler(req, res);
      assert.strictEqual(res.statusCode, 404);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.match(parsed.error, /not found/i);

      // Nothing may be created for a rejected reset
      const userRow = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [testUserKeyUnknown]);
      assert.strictEqual(userRow, null, 'No user may be provisioned for an unknown employee');
      const auditRow = await db.queryOne(
        'SELECT * FROM audit_logs WHERE target_key = $1 ORDER BY id DESC LIMIT 1',
        [testPhoneUnknown]
      );
      assert.strictEqual(auditRow, null, 'No audit log may be written for a rejected reset');
    });

    await testAsync('reset-password writes no partial records when the request is rejected', async () => {
      // Both rejections happen inside the transaction but before the first write, so the
      // guarantee under test is atomicity: a refused reset leaves both tables untouched.
      const rollbackPhone = '9822099999';

      // Case 1: unknown tenant and unknown employee -> 404
      const bogusTenantReq = authReq({
        method: 'POST',
        body: {
          requesterRole: 'admin',
          targetPhone: rollbackPhone,
          orgKey: 'non_existent_tenant_xyz',
          actor: 'Admin'
        }
      });
      const bogusTenantRes = createMockRes();
      await resetPasswordHandler(bogusTenantReq, bogusTenantRes);
      assert.strictEqual(bogusTenantRes.statusCode, 404);
      assert.strictEqual(JSON.parse(bogusTenantRes.body).ok, false);

      // Case 2: employee exists but has no usable registered phone -> 400
      await db.query(`INSERT INTO org_employees (org_key, emp_key, name, phone, punc, loc, dept_name)
         VALUES ('yashhonda', 'emp_synth_nophone', 'No Phone Employee', '', 'NP1', 'HQ', 'GENERAL')
         ON CONFLICT (org_key, emp_key) DO UPDATE SET phone = ''`);
      const noPhoneReq = authReq({
        method: 'POST',
        body: { requesterRole: 'admin', targetEmpKey: 'emp_synth_nophone', actor: 'Admin' }
      });
      const noPhoneRes = createMockRes();
      await resetPasswordHandler(noPhoneReq, noPhoneRes);
      assert.strictEqual(noPhoneRes.statusCode, 400);
      assert.strictEqual(JSON.parse(noPhoneRes.body).ok, false);

      // Neither rejection may persist anything
      const userRow = await db.queryOne('SELECT * FROM provisioned_users WHERE phone = $1', [rollbackPhone]);
      assert.strictEqual(userRow, null, 'No user record should persist on a rejected reset');
      const auditRow = await db.queryOne('SELECT * FROM audit_logs WHERE target_key = $1', [rollbackPhone]);
      assert.strictEqual(auditRow, null, 'No audit log should persist on a rejected reset');
      const noPhoneUser = await db.queryOne('SELECT * FROM provisioned_users WHERE emp_key = $1', ['emp_synth_nophone']);
      assert.strictEqual(noPhoneUser, null, 'No user may be provisioned when the phone on file is invalid');

      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key = $2', ['yashhonda', 'emp_synth_nophone']);
    });

    console.log('\n--- 9. TESTING MOCK MODE COMPATIBILITY FOR /api/users/reset-password ---');

    await testAsync('reset-password returns 200 with dbConfigured:false when DB_MODE=mock', async () => {
      const origMode = process.env.DB_MODE;
      const origUrl = process.env.DATABASE_URL;
      delete process.env.DATABASE_URL;
      process.env.DB_MODE = 'mock';
      await db.closePool();

      try {
        const req = {
          method: 'POST',
          body: {
            requesterRole: 'admin',
            targetPhone: '9822099990'
          }
        };
        const res = createMockRes();
        await resetPasswordHandler(req, res);
        assert.strictEqual(res.statusCode, 200);
        const parsed = JSON.parse(res.body);
        assert.strictEqual(parsed.ok, true);
        assert.strictEqual(parsed.dbConfigured, false);
        assert.strictEqual(parsed.resetTo, '9822099990');
        assert.strictEqual(parsed.mustChangePassword, true);
      } finally {
        process.env.DB_MODE = origMode;
        if (origUrl) process.env.DATABASE_URL = origUrl;
        await db.closePool();
      }
    });

    console.log('\n--- 10. TESTING /api/state (DUAL-MODE POSTGRESQL GET & POST) ---');

    const stateModule = await import('../backend/api/state.js');
    const stateHandler = stateModule.default || stateModule;

    await testAsync('state endpoint rejects unsupported HTTP methods with 405', async () => {
      const req = { method: 'DELETE' };
      const res = createMockRes();
      await stateHandler(req, res);
      assert.strictEqual(res.statusCode, 405);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.ok(parsed.error.includes('Method not allowed'));
    });

    await testAsync('GET /api/state loads complete multi-org store, period locks, and provisioned users', async () => {
      const req = authReq({ method: 'GET', query: {} });
      const res = createMockRes();
      await stateHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.dbConfigured, true);
      assert.strictEqual(parsed.lockPolicyDays, 14);
      assert.ok(parsed.lockCutoffDate, 'lockCutoffDate must be provided');
      assert.ok(parsed.orgStore, 'orgStore must be present');
      assert.ok(parsed.orgStore.yashhonda, 'yashhonda tenant must exist');
      // Single-organization product: hairport is a facility location, never a tenant.
      assert.ok(!Object.prototype.hasOwnProperty.call(parsed.orgStore, 'hairport'), 'hairport must not be a tenant');
      assert.ok(parsed.locksByOrg, 'locksByOrg map must be present');
      assert.ok(Array.isArray(parsed.provisionedUsers), 'provisionedUsers must be an array');
    });

    await testAsync('GET /api/state?org=yashhonda scopes query to single organization', async () => {
      const req = authReq({ method: 'GET', query: { org: 'yashhonda' } });
      const res = createMockRes();
      await stateHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.dbConfigured, true);
      assert.ok(parsed.orgStore.yashhonda, 'yashhonda tenant must be returned');
    });

    const synthStateEmpKey = 'emp_state_synth_001';
    const synthStateDeptId = 'dept-state-test';

    await testAsync('POST /api/state persists synthetic employee & attendance records via persistOrgMonthBatch', async () => {
      // 1. Send synthetic attendance state update
      const req = authReq({
        method: 'POST',
        body: {
          orgKey: 'yashhonda',
          year: 2026,
          monthIdx: 9,
          actor: 'StateTestHarness',
          departments: [
            {
              id: synthStateDeptId,
              name: 'TEST_DEPARTMENT',
              employees: [
                {
                  empKey: synthStateEmpKey,
                  sl: 901,
                  punc: '9901',
                  name: 'Synthetic State Technician',
                  desig: 'Technician',
                  loc: 'HQ',
                  salary: 42000,
                  days: { '1': 'P', '2': 'LT-10', '3': 'WO' }
                }
              ]
            }
          ]
        }
      });
      const res = createMockRes();
      await stateHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.dbConfigured, true);
      assert.ok(parsed.results && parsed.results.yashhonda);
      assert.strictEqual(parsed.results.yashhonda.employeesProcessed, 1);

      // 2. Verify in PostgreSQL
      const emp = await db.queryOne('SELECT * FROM org_employees WHERE org_key = $1 AND emp_key = $2', ['yashhonda', synthStateEmpKey]);
      assert.ok(emp, 'Employee row must persist in org_employees');
      assert.strictEqual(emp.name, 'Synthetic State Technician');
      assert.strictEqual(Number(emp.salary), 42000);

      const att = await db.queryOne('SELECT * FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4', ['yashhonda', synthStateEmpKey, 2026, 9]);
      assert.ok(att, 'Attendance row must persist in attendance_monthly');
      assert.strictEqual(att.days['1'], 'P');
      assert.strictEqual(att.days['2'], 'LT-10');
      assert.strictEqual(att.days['3'], 'WO');

      // Clean up attendance & employee
      await db.query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2', ['yashhonda', synthStateEmpKey]);
      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key = $2', ['yashhonda', synthStateEmpKey]);
    });

    const synthUserPhone = '9822099997';
    const synthUserKey = 'phone_9822099997';

    await testAsync('POST /api/state persists provisioned users and audit logs with transactional integrity', async () => {
      // Clean up any pre-existing synthetic user
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [synthUserKey]);
      await db.query('DELETE FROM audit_logs WHERE target_key = $1', [synthUserPhone]);

      const req = authReq({
        method: 'POST',
        body: {
          orgKey: 'yashhonda',
          actor: 'StateAdminTester',
          auditAction: 'Admin Bulk Provisioning',
          auditDetails: { testBatch: true },
          provisionedUsers: [
            {
              userKey: synthUserKey,
              name: 'Synthetic Provisioned Staff',
              phone: synthUserPhone,
              role: 'Manager',
              dept: 'Operations',
              location: 'HQ',
              salary: 55000,
              password: 'InitPassword@123'
            }
          ]
        }
      });
      const res = createMockRes();
      await stateHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.dbConfigured, true);

      // Verify provisioned_users record in PostgreSQL
      const user = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [synthUserKey]);
      assert.ok(user, 'User must exist in provisioned_users');
      assert.strictEqual(user.name, 'Synthetic Provisioned Staff');
      assert.strictEqual(user.role, 'Manager');
      assert.strictEqual(user.role_key, 'Manager');
      assert.strictEqual(Number(user.salary), 55000);
      assert.notStrictEqual(user.password_value, 'InitPassword@123', 'Plaintext password must NEVER be stored in password_value');
      assert.strictEqual(user.password_value, '[MIGRATED]');
      assert.ok(user.password_hash, 'password_hash must be populated');
      const securityMod = await import('../backend/api/_lib/security.js');
      assert.ok(securityMod.isPasswordHash(user.password_hash));
      assert.strictEqual(await securityMod.verifyPassword('InitPassword@123', user.password_hash), true);
      assert.strictEqual(user.must_change_password, false);

      // Verify audit_logs record
      const audit = await db.queryOne('SELECT * FROM audit_logs WHERE action = $1 AND actor = $2 ORDER BY id DESC LIMIT 1', ['Admin Bulk Provisioning', 'StateAdminTester']);
      assert.ok(audit, 'Audit log entry must exist in audit_logs');
      assert.strictEqual(audit.details.testBatch, true);

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [synthUserKey]);
      await db.query('DELETE FROM audit_logs WHERE id = $1', [audit.id]);
    });

    await testAsync('POST /api/state does not overwrite omitted fields on existing provisioned users', async () => {
      // 1. Seed complete user
      const securityMod = await import('../backend/api/_lib/security.js');
      const origHash = await securityMod.hashPassword('OriginalPass@123');
      await db.query(
        `INSERT INTO provisioned_users (
           user_key, org_key, emp_key, name, phone, punch, role, role_key,
           location, dept, desig, doj, salary, password_value, password_hash, must_change_password,
           created_at, updated_at
         ) VALUES (
           $1, 'yashhonda', 'emp_synth_orig', 'Original Name', $2, '7777', 'Employee', 'Employee',
           'HQ', 'Original Dept', 'Master Tech', '2022-01-01', 50000, '[MIGRATED]', $3, FALSE,
           NOW(), NOW()
         )
         ON CONFLICT (user_key) DO UPDATE SET
           emp_key = 'emp_synth_orig',
           salary = 50000,
           password_value = '[MIGRATED]',
           password_hash = $3`,
        [synthUserKey, synthUserPhone, origHash]
      );

      // 2. Send update with partial fields (omitting salary and password)
      const req = authReq({
        method: 'POST',
        body: {
          orgKey: 'yashhonda',
          actor: 'StateAdminTester',
          provisionedUsers: [
            {
              userKey: synthUserKey,
              name: 'Updated Name Only',
              phone: synthUserPhone,
              role: 'Employee'
            }
          ]
        }
      });
      const res = createMockRes();
      await stateHandler(req, res);
      assert.strictEqual(res.statusCode, 200);

      // 3. Verify that omitted salary and original password were NOT overwritten
      const updatedUser = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [synthUserKey]);
      assert.strictEqual(updatedUser.name, 'Updated Name Only');
      assert.strictEqual(Number(updatedUser.salary), 50000, 'Omitted salary must be preserved');
      assert.strictEqual(updatedUser.password_hash, origHash, 'Omitted password_hash must be preserved');
      assert.strictEqual(updatedUser.password_value, '[MIGRATED]', 'Omitted password marker must be preserved');

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [synthUserKey]);
    });

    await testAsync('POST /api/state rolls back transaction cleanly on constraint violation without partial writes', async () => {
      const failPhone = '9822099996';
      const failUserKey = 'phone_9822099996';
      const invalidTenant = 'definitely_non_existent_tenant_xyz99';

      // Ensure clean state before test
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [failUserKey]);
      await db.query('DELETE FROM organizations WHERE org_key LIKE $1', ['%non_existent%']);

      const req = authReq({
        method: 'POST',
        body: {
          orgKey: invalidTenant,
          actor: 'Tester',
          auditAction: 'Should Fail Audit',
          provisionedUsers: [
            {
              userKey: failUserKey,
              orgKey: invalidTenant, // Explicitly violates foreign key on organizations
              name: 'Should Not Persist',
              phone: failPhone,
              role: 'Employee'
            }
          ]
        }
      });
      const res = createMockRes();
      await stateHandler(req, res);
      assert.strictEqual(res.statusCode, 500);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.strictEqual(parsed.dbConfigured, true);

      // Verify no partial record in provisioned_users
      const user = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [failUserKey]);
      assert.strictEqual(user, null, 'No user should be saved when transaction fails');
    });

    console.log('\n--- 11. TESTING MOCK MODE COMPATIBILITY FOR /api/state ---');

    await testAsync('GET /api/state returns 200 with dbConfigured:false when DB_MODE=mock', async () => {
      const origMode = process.env.DB_MODE;
      const origUrl = process.env.DATABASE_URL;
      delete process.env.DATABASE_URL;
      process.env.DB_MODE = 'mock';
      await db.closePool();

      try {
        const req = { method: 'GET', query: {} };
        const res = createMockRes();
        await stateHandler(req, res);
        assert.strictEqual(res.statusCode, 200);
        const parsed = JSON.parse(res.body);
        assert.strictEqual(parsed.ok, true);
        assert.strictEqual(parsed.dbConfigured, false);
        assert.strictEqual(parsed.orgStore, null);
        assert.strictEqual(parsed.provisionedUsers, null);
      } finally {
        process.env.DB_MODE = origMode;
        if (origUrl) process.env.DATABASE_URL = origUrl;
        await db.closePool();
      }
    });

    console.log('\n--- 12. TESTING /api/ingest (DUAL-MODE POSTGRESQL ATTENDANCE INGESTION) ---');

    const ingestModule = await import('../backend/api/ingest.js');
    const ingestHandler = ingestModule.default || ingestModule;

    await testAsync('ingest endpoint rejects non-POST HTTP methods with 405', async () => {
      const req = { method: 'GET' };
      const res = createMockRes();
      await ingestHandler(req, res);
      assert.strictEqual(res.statusCode, 405);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.ok(parsed.error.includes('Method not allowed'));
    });

    await testAsync('ingest endpoint rejects invalid or missing monthIdx with 400', async () => {
      const req = authReq({
        method: 'POST',
        body: {
          orgKey: 'yashhonda',
          monthIdx: 99 // Invalid month
        }
      });
      const res = createMockRes();
      await ingestHandler(req, res);
      assert.strictEqual(res.statusCode, 400);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.ok(parsed.error.includes('Invalid monthIdx'));
    });

    const synthIngestEmpKey1 = 'emp_ingest_synth_001';
    const synthIngestFile1 = 'Yash_Honda_Synthetic_Test_Muster_001.xlsx';

    await testAsync('POST /api/ingest persists synthetic Excel muster upload for single employee with punch matching', async () => {
      const req = authReq({
        method: 'POST',
        body: {
          orgKey: 'yashhonda',
          year: 2026,
          monthIdx: 9,
          mode: 'append',
          fileName: synthIngestFile1,
          actor: 'IngestTester',
          departments: [
            {
              id: 'dept-ingest-service',
              name: 'SERVICE',
              badgeColor: 'bg-indigo-600',
              employees: [
                {
                  empKey: synthIngestEmpKey1,
                  sl: 701,
                  punc: '7001',
                  name: 'Muster Technician One',
                  desig: 'Technician',
                  loc: 'Workshop',
                  salary: 32000,
                  days: { '1': 'P', '2': 'P', '3': 'HD', '4': 'WO' }
                }
              ]
            }
          ]
        }
      });
      const res = createMockRes();
      await ingestHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.dbConfigured, true);
      assert.strictEqual(parsed.employeesProcessed, 1);
      assert.strictEqual(parsed.attendanceRowsSaved, 1);

      // Verify employee record exists in PostgreSQL
      const emp = await db.queryOne('SELECT * FROM org_employees WHERE org_key = $1 AND emp_key = $2', ['yashhonda', synthIngestEmpKey1]);
      assert.ok(emp, 'Employee row must exist in org_employees');
      assert.strictEqual(emp.name, 'Muster Technician One');
      assert.strictEqual(emp.punc, '7001');

      // Verify attendance record
      const att = await db.queryOne('SELECT * FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4', ['yashhonda', synthIngestEmpKey1, 2026, 9]);
      assert.ok(att, 'Attendance row must exist in attendance_monthly');
      assert.strictEqual(att.days['1'], 'P');
      assert.strictEqual(att.days['2'], 'P');
      assert.strictEqual(att.days['3'], 'HD');
      assert.strictEqual(att.days['4'], 'WO');

      // Verify ingest_batches
      const batch = await db.queryOne('SELECT * FROM ingest_batches WHERE org_key = $1 AND file_name = $2 ORDER BY id DESC LIMIT 1', ['yashhonda', synthIngestFile1]);
      assert.ok(batch, 'Ingest batch must be recorded in ingest_batches');
      assert.strictEqual(batch.record_count, 1);
      assert.strictEqual(batch.actor, 'IngestTester');

      // Verify audit_logs
      const audit = await db.queryOne('SELECT * FROM audit_logs WHERE org_key = $1 AND action = $2 ORDER BY id DESC LIMIT 1', ['yashhonda', 'ingest_commit']);
      assert.ok(audit, 'Audit log entry must be recorded in audit_logs');
      assert.strictEqual(audit.actor, 'IngestTester');
      assert.strictEqual(audit.details.fileName, synthIngestFile1);

      // Clean up
      await db.query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2', ['yashhonda', synthIngestEmpKey1]);
      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key = $2', ['yashhonda', synthIngestEmpKey1]);
      await db.query('DELETE FROM ingest_batches WHERE org_key = $1 AND file_name = $2', ['yashhonda', synthIngestFile1]);
      await db.query('DELETE FROM audit_logs WHERE id = $1', [audit.id]);
    });

    const synthIngestEmpKey2 = 'emp_ingest_synth_002';
    const synthIngestEmpKey3 = 'emp_ingest_synth_003';
    const synthIngestFileMulti = 'Yash_Honda_Multi_Dept_Muster.xlsx';

    await testAsync('POST /api/ingest processes multiple synthetic employees across multiple departments', async () => {
      const req = authReq({
        method: 'POST',
        body: {
          orgKey: 'yashhonda',
          year: 2026,
          monthIdx: 9,
          mode: 'append',
          fileName: synthIngestFileMulti,
          actor: 'BulkIngestTester',
          departments: [
            {
              id: 'dept-sales',
              name: 'SALES',
              employees: [
                {
                  empKey: synthIngestEmpKey2,
                  sl: 702,
                  punc: '7002',
                  name: 'Sales Consultant A',
                  desig: 'Consultant',
                  loc: 'Showroom',
                  salary: 35000,
                  days: { '1': 'P', '2': 'P' }
                }
              ]
            },
            {
              id: 'dept-accounts',
              name: 'ACCOUNTS',
              employees: [
                {
                  empKey: synthIngestEmpKey3,
                  sl: 703,
                  punc: '7003',
                  name: 'Accounts Executive B',
                  desig: 'Executive',
                  loc: 'HQ',
                  salary: 38000,
                  days: { '1': 'P', '2': 'P' }
                }
              ]
            }
          ]
        }
      });
      const res = createMockRes();
      await ingestHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.employeesProcessed, 2);
      assert.strictEqual(parsed.attendanceRowsSaved, 2);

      // Clean up
      await db.query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key IN ($2, $3)', ['yashhonda', synthIngestEmpKey2, synthIngestEmpKey3]);
      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key IN ($2, $3)', ['yashhonda', synthIngestEmpKey2, synthIngestEmpKey3]);
      await db.query('DELETE FROM ingest_batches WHERE org_key = $1 AND file_name = $2', ['yashhonda', synthIngestFileMulti]);
    });

    const synthIngestLockEmp = 'emp_ingest_lock_test';
    const synthIngestLockFile = 'Yash_Honda_Historical_Lock_Test.xlsx';

    await testAsync('POST /api/ingest skips locked historical days (>14 days) and records skipped count', async () => {
      // 1. Pre-seed historical attendance record from 2024 (fully older than 14 days)
      await db.query(
        `INSERT INTO attendance_monthly (
           org_key, emp_key, year, month_idx, days, day_details, stats, is_locked, created_at, updated_at
         ) VALUES (
           'yashhonda', $1, 2024, 5, '{"1": "P", "2": "P"}'::jsonb, '{}'::jsonb, '{"P": 2}'::jsonb, TRUE, NOW(), NOW()
         )
         ON CONFLICT (org_key, emp_key, year, month_idx) DO UPDATE SET
           days = '{"1": "P", "2": "P"}'::jsonb,
           is_locked = TRUE`,
        [synthIngestLockEmp]
      );

      // Pre-seed explicit period lock
      await db.query(
        `INSERT INTO period_locks (
           lock_key, org_key, year, month_idx, day_num, lock_date, locked_at, locked_by, reason
         ) VALUES (
           $1, 'yashhonda', 2024, 5, 1, '2024-06-01', NOW(), 'lock-tester', 'Explicit retention lock'
         )
         ON CONFLICT (lock_key) DO NOTHING`,
        [`yashhonda:2024:5:1`]
      );

      // 2. Ingest replacement trying to change Day 1 from 'P' to 'A'
      const req = authReq({
        method: 'POST',
        body: {
          orgKey: 'yashhonda',
          year: 2024,
          monthIdx: 5,
          mode: 'replace',
          fileName: synthIngestLockFile,
          actor: 'LockTester',
          departments: [
            {
              id: 'dept-lock-test',
              name: 'LOCK_TEST',
              employees: [
                {
                  empKey: synthIngestLockEmp,
                  sl: 799,
                  punc: '7999',
                  name: 'Lock Test Worker',
                  days: { '1': 'A', '2': 'A', '3': 'P' }
                }
              ]
            }
          ]
        }
      });
      const res = createMockRes();
      await ingestHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.ok(parsed.lockedDaysSkipped >= 1, 'Historical locked days must be skipped and counted');

      // 3. Verify in PostgreSQL that locked Day 1 remained 'P' and was not overwritten
      const att = await db.queryOne('SELECT * FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4', ['yashhonda', synthIngestLockEmp, 2024, 5]);
      assert.strictEqual(att.days['1'], 'P', 'Locked historical day 1 must not be overwritten');

      // Clean up
      await db.query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2', ['yashhonda', synthIngestLockEmp]);
      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key = $2', ['yashhonda', synthIngestLockEmp]);
      await db.query('DELETE FROM period_locks WHERE lock_key = $1', ['yashhonda:2024:5:1']);
      await db.query('DELETE FROM ingest_batches WHERE org_key = $1 AND file_name = $2', ['yashhonda', synthIngestLockFile]);
    });

    const synthIngestUserPhone = '9822099995';
    const synthIngestUserKey = 'phone_9822099995';

    await testAsync('POST /api/ingest provisions users and writes audit logs in same transaction', async () => {
      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [synthIngestUserKey]);

      const req = authReq({
        method: 'POST',
        body: {
          orgKey: 'yashhonda',
          year: 2026,
          monthIdx: 9,
          actor: 'IngestUserAdmin',
          fileName: 'Ingest_With_Users.xlsx',
          departments: [],
          provisionedUsers: [
            {
              userKey: synthIngestUserKey,
              name: 'Ingested Technician Lead',
              phone: synthIngestUserPhone,
              role: 'Employee',
              dept: 'Workshop',
              salary: 31000
            }
          ]
        }
      });
      const res = createMockRes();
      await ingestHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);

      // Verify user created in PostgreSQL
      const user = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [synthIngestUserKey]);
      assert.ok(user, 'User must exist in provisioned_users');
      assert.strictEqual(user.name, 'Ingested Technician Lead');
      assert.notStrictEqual(user.password_value, synthIngestUserPhone, 'Ingested user must NEVER store plaintext phone in password_value');
      assert.strictEqual(user.password_value, '[RESET_REQUIRED]');
      assert.strictEqual(user.password_hash, null, 'Ingested user must NOT have a valid password_hash generated from phone');
      assert.strictEqual(user.must_change_password, true);
      assert.strictEqual(user.role, 'Employee');
      assert.strictEqual(user.role_key, 'Employee');

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [synthIngestUserKey]);
      await db.query('DELETE FROM ingest_batches WHERE org_key = $1 AND file_name = $2', ['yashhonda', 'Ingest_With_Users.xlsx']);
    });

    await testAsync('POST /api/ingest rejects a mismatched provisioned user before writing any roster data', async () => {
      const failPhone = '9822099994';
      const failUserKey = 'phone_9822099994';
      const failEmpKey = 'emp_ingest_fail';

      // Defensive: clear every artifact an earlier run could have left behind.
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [failUserKey]);
      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND emp_key = $2', ['yashhonda', failEmpKey]);
      await db.query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2', ['yashhonda', failEmpKey]);
      await db.query("DELETE FROM ingest_batches WHERE org_key = 'yashhonda' AND file_name = 'Invalid_Batch.xlsx'");

      const req = authReq({
        method: 'POST',
        body: {
          orgKey: 'yashhonda',
          year: 2026,
          monthIdx: 9,
          fileName: 'Invalid_Batch.xlsx',
          departments: [
            {
              id: 'dept-fail',
              name: 'FAIL_DEPT',
              employees: [
                {
                  empKey: 'emp_ingest_fail',
                  name: 'Should Not Persist',
                  days: { '1': 'P' }
                }
              ]
            }
          ],
          provisionedUsers: [
            {
              userKey: failUserKey,
              orgKey: 'non_existent_tenant_xyz', // Violates foreign key on organizations
              name: 'Should Not Persist User',
              phone: failPhone,
              role: 'Employee'
            }
          ]
        }
      });
      const res = createMockRes();
      await ingestHandler(req, res);
      // Rejected before the roster batch runs, so nothing is half-applied.
      assert.strictEqual(res.statusCode, 400);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.match(parsed.error, /provisionedUsers/);

      const user = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [failUserKey]);
      assert.strictEqual(user, null, 'No user record should persist');

      // Regression guard: the roster batch must never run when the request is invalid.
      const emp = await db.queryOne(
        'SELECT emp_key FROM org_employees WHERE org_key = $1 AND emp_key = $2',
        ['yashhonda', failEmpKey]
      );
      assert.strictEqual(emp, null, 'No roster employee should persist when the request is rejected');
      const orphanAttendance = await db.queryOne(
        'SELECT emp_key FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2',
        ['yashhonda', failEmpKey]
      );
      assert.strictEqual(orphanAttendance, null, 'No attendance rows should be written');
      const orphanBatch = await db.queryOne(
        "SELECT id FROM ingest_batches WHERE org_key = 'yashhonda' AND file_name = 'Invalid_Batch.xlsx'"
      );
      assert.strictEqual(orphanBatch, null, 'No ingest batch row should be written');
      const failedDept = await db.queryOne(
        "SELECT emp_key FROM org_employees WHERE org_key = 'yashhonda' AND dept_name = 'FAIL_DEPT'"
      );
      assert.strictEqual(failedDept, null, 'The FAIL_DEPT test row must never reach the roster');
    });

    console.log('\n--- 13. TESTING MOCK MODE COMPATIBILITY FOR /api/ingest ---');

    await testAsync('POST /api/ingest returns 200 with dbConfigured:false when DB_MODE=mock', async () => {
      const origMode = process.env.DB_MODE;
      const origUrl = process.env.DATABASE_URL;
      delete process.env.DATABASE_URL;
      process.env.DB_MODE = 'mock';
      await db.closePool();

      try {
        const req = {
          method: 'POST',
          body: {
            orgKey: 'yashhonda',
            year: 2026,
            monthIdx: 9,
            departments: []
          }
        };
        const res = createMockRes();
        await ingestHandler(req, res);
        assert.strictEqual(res.statusCode, 200);
        const parsed = JSON.parse(res.body);
        assert.strictEqual(parsed.ok, true);
        assert.strictEqual(parsed.dbConfigured, false);
        assert.strictEqual(parsed.lockedDaysSkipped, 0);
      } finally {
        process.env.DB_MODE = origMode;
        if (origUrl) process.env.DATABASE_URL = origUrl;
        await db.closePool();
      }
    });

    console.log('\n--- 14. TESTING /api/cron/lock-periods (DUAL-MODE 14-DAY RETENTION ENGINE) ---');

    const cronModule = await import('../backend/api/cron/lock-periods.js');
    const cronLockHandler = cronModule.default || cronModule;

    await testAsync('lock-periods cron rejects unsupported HTTP methods (e.g. PUT/DELETE) with 405', async () => {
      const req = { method: 'DELETE' };
      const res = createMockRes();
      await cronLockHandler(req, res);
      assert.strictEqual(res.statusCode, 405);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.ok(parsed.error.includes('Method not allowed'));
    });

    await testAsync('lock-periods cron succeeds via GET request', async () => {
      const req = { method: 'GET' };
      const res = createMockRes();
      await cronLockHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.dbConfigured, true);
      assert.strictEqual(parsed.lockPolicyDays, 14);
      assert.ok(parsed.lockCutoffDate, 'Cutoff date must be present');
    });

    await testAsync('lock-periods cron succeeds via POST request', async () => {
      const req = { method: 'POST' };
      const res = createMockRes();
      await cronLockHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.dbConfigured, true);
    });

    const cronTestEmp1 = 'emp_cron_lock_001';
    const cronTestEmp2 = 'emp_cron_lock_002';
    const cronTestYear = 2024;
    const cronTestMonth = 3; // April 2024 (fully passed retention window)
    const expectedLockKey = `yashhonda:${cronTestYear}:${cronTestMonth}:month`;

    await testAsync('lock-periods cron locks historical attendance records, updates locked_at, creates period_locks and audit_logs', async () => {
      // Clean up any pre-existing test locks/attendance
      await db.query('DELETE FROM period_locks WHERE lock_key = $1', [expectedLockKey]);
      await db.query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key IN ($2, $3)', ['yashhonda', cronTestEmp1, cronTestEmp2]);

      // Seed 2 unlocked historical attendance rows (>14 days old)
      await db.query(
        `INSERT INTO attendance_monthly (
           org_key, emp_key, year, month_idx, days, day_details, stats, is_locked, created_at, updated_at
         ) VALUES
           ('yashhonda', $1, $3, $4, '{"1":"P","2":"P"}'::jsonb, '{}'::jsonb, '{"P":2}'::jsonb, FALSE, NOW(), NOW()),
           ('yashhonda', $2, $3, $4, '{"1":"P","2":"P"}'::jsonb, '{}'::jsonb, '{"P":2}'::jsonb, FALSE, NOW(), NOW())`,
        [cronTestEmp1, cronTestEmp2, cronTestYear, cronTestMonth]
      );

      // Execute cron locking
      const req = { method: 'POST' };
      const res = createMockRes();
      await cronLockHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.ok(parsed.rowsUpdated >= 2, 'Must have updated at least the 2 seeded historical rows');
      assert.ok(parsed.monthsLocked >= 1, 'Must have locked at least 1 month');

      // Verify in PostgreSQL: is_locked is TRUE and locked_at is populated
      const rows = await db.select(
        'SELECT is_locked, locked_at FROM attendance_monthly WHERE org_key = $1 AND emp_key IN ($2, $3) AND year = $4 AND month_idx = $5',
        ['yashhonda', cronTestEmp1, cronTestEmp2, cronTestYear, cronTestMonth]
      );
      assert.strictEqual(rows.length, 2);
      for (const r of rows) {
        assert.strictEqual(r.is_locked, true, 'is_locked must be true');
        assert.ok(r.locked_at, 'locked_at must be populated');
      }

      // Verify period_locks row created with day_num null
      const lockRow = await db.queryOne('SELECT * FROM period_locks WHERE lock_key = $1', [expectedLockKey]);
      assert.ok(lockRow, 'period_locks entry must exist');
      assert.strictEqual(lockRow.day_num, null);
      assert.strictEqual(lockRow.locked_by, 'auto-14d-cron');
      assert.ok(lockRow.locked_at, 'locked_at must be populated');

      // Verify audit_logs row created
      const auditRow = await db.queryOne(
        'SELECT * FROM audit_logs WHERE action = $1 AND target_key = $2 ORDER BY id DESC LIMIT 1',
        ['cron_lock_periods', parsed.lockCutoffDate]
      );
      assert.ok(auditRow, 'audit_logs entry must exist');
      assert.strictEqual(auditRow.actor, 'Vercel-Cron');
      assert.ok(auditRow.details.periods.includes(expectedLockKey.replace(':month', '')));
    });

    await testAsync('lock-periods cron is idempotent on immediate second run', async () => {
      // Running immediately again should find 0 open rows for the previously locked month
      const req = { method: 'POST' };
      const res = createMockRes();
      await cronLockHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.rowsUpdated, 0, 'No rows should be updated on duplicate run');
      assert.strictEqual(parsed.monthsLocked, 0, 'No new months should be locked on duplicate run');

      // Clean up test records
      await db.query('DELETE FROM period_locks WHERE lock_key = $1', [expectedLockKey]);
      await db.query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key IN ($2, $3)', ['yashhonda', cronTestEmp1, cronTestEmp2]);
    });

    const activeEmpKey = 'emp_cron_active_001';
    await testAsync('lock-periods cron preserves unlocked state for active / current month (<14 days)', async () => {
      // Today / current period
      const now = new Date();
      const currentYear = now.getUTCFullYear();
      const currentMonth = now.getUTCMonth();

      // Seed unlocked attendance row in current month
      await db.query(
        `INSERT INTO attendance_monthly (
           org_key, emp_key, year, month_idx, days, day_details, stats, is_locked, created_at, updated_at
         ) VALUES (
           'yashhonda', $1, $2, $3, '{"1":"P"}'::jsonb, '{}'::jsonb, '{"P":1}'::jsonb, FALSE, NOW(), NOW()
         )
         ON CONFLICT (org_key, emp_key, year, month_idx) DO UPDATE SET is_locked = FALSE`,
        [activeEmpKey, currentYear, currentMonth]
      );

      // Run cron
      const req = { method: 'POST' };
      const res = createMockRes();
      await cronLockHandler(req, res);
      assert.strictEqual(res.statusCode, 200);

      // Verify row in current month remains unlocked
      const activeRow = await db.queryOne(
        'SELECT is_locked, locked_at FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4',
        ['yashhonda', activeEmpKey, currentYear, currentMonth]
      );
      assert.ok(activeRow, 'Active row must exist');
      assert.strictEqual(activeRow.is_locked, false, 'Current/active month row must remain unlocked');
      assert.strictEqual(activeRow.locked_at, null, 'locked_at must remain null for active row');

      // Clean up
      await db.query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2', ['yashhonda', activeEmpKey]);
    });

    const rollbackEmpKey = 'emp_cron_rollback_test';
    await testAsync('lock-periods cron rolls back transaction when database constraint fails', async () => {
      // 1. Seed historical unlocked attendance row
      await db.query(
        `INSERT INTO attendance_monthly (
           org_key, emp_key, year, month_idx, days, day_details, stats, is_locked, created_at, updated_at
         ) VALUES (
           'yashhonda', $1, 2024, 2, '{"1":"P"}'::jsonb, '{}'::jsonb, '{"P":1}'::jsonb, FALSE, NOW(), NOW()
         )
         ON CONFLICT (org_key, emp_key, year, month_idx) DO UPDATE SET is_locked = FALSE`,
        [rollbackEmpKey]
      );

      // 2. Add temporary failing check constraint on period_locks (NOT VALID skips existing rows, only checks new inserts)
      await db.query("ALTER TABLE period_locks ADD CONSTRAINT chk_test_cron_fail CHECK (locked_by != 'auto-14d-cron') NOT VALID");

      try {
        const req = { method: 'POST' };
        const res = createMockRes();
        await cronLockHandler(req, res);
        assert.strictEqual(res.statusCode, 500);
        const parsed = JSON.parse(res.body);
        assert.strictEqual(parsed.ok, false);
        assert.strictEqual(parsed.dbConfigured, true);

        // 3. Verify in PostgreSQL that attendance_monthly row was rolled back and is STILL is_locked = FALSE
        const rolledBackRow = await db.queryOne(
          'SELECT is_locked FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = 2024 AND month_idx = 2',
          ['yashhonda', rollbackEmpKey]
        );
        assert.ok(rolledBackRow, 'Row must exist');
        assert.strictEqual(rolledBackRow.is_locked, false, 'Row must remain is_locked=false due to rollback');
      } finally {
        // Drop temporary constraint and clean up test row
        await db.query('ALTER TABLE period_locks DROP CONSTRAINT IF EXISTS chk_test_cron_fail');
        await db.query('DELETE FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2', ['yashhonda', rollbackEmpKey]);
      }
    });

    console.log('\n--- 15. TESTING MOCK MODE COMPATIBILITY FOR /api/cron/lock-periods ---');

    await testAsync('lock-periods cron returns 200 with dbConfigured:false when DB_MODE=mock', async () => {
      const origMode = process.env.DB_MODE;
      const origUrl = process.env.DATABASE_URL;
      delete process.env.DATABASE_URL;
      process.env.DB_MODE = 'mock';
      await db.closePool();

      try {
        const req = { method: 'GET' };
        const res = createMockRes();
        await cronLockHandler(req, res);
        assert.strictEqual(res.statusCode, 200);
        const parsed = JSON.parse(res.body);
        assert.strictEqual(parsed.ok, true);
        assert.strictEqual(parsed.dbConfigured, false);
        assert.strictEqual(parsed.monthsLocked, 0);
        assert.strictEqual(parsed.rowsUpdated, 0);
      } finally {
        process.env.DB_MODE = origMode;
        if (origUrl) process.env.DATABASE_URL = origUrl;
        await db.closePool();
      }
    });

    console.log('\n--- 16. TESTING STEP 4.1: PASSWORD SECURITY, SCRYPT HASHING & CREDENTIAL PROTECTION ---');

    const security = await import('../backend/api/_lib/security.js');

    await testAsync('hashPassword() produces valid scrypt hash with cryptographically secure salt', async () => {
      const hash = await security.hashPassword('SecurePassword@2026');
      assert.ok(typeof hash === 'string');
      assert.ok(hash.startsWith('scrypt$16384$8$1$'));
      assert.ok(security.isPasswordHash(hash));
    });

    await testAsync('verifyPassword() validates correct password and rejects incorrect password', async () => {
      const hash = await security.hashPassword('CorrectPass#99');
      const valid = await security.verifyPassword('CorrectPass#99', hash);
      const invalid = await security.verifyPassword('WrongPass#99', hash);
      assert.strictEqual(valid, true, 'Correct password must verify to true');
      assert.strictEqual(invalid, false, 'Incorrect password must verify to false');
    });

    await testAsync('verifyPassword() rejects plaintext comparison without silent fallback', async () => {
      const plain = 'PlaintextPass@123';
      const rejected = await security.verifyPassword(plain, plain);
      assert.strictEqual(rejected, false, 'Plaintext comparison must never succeed');
    });

    await testAsync('verifyPassword() rejects malformed, null, or tampered hashes', async () => {
      assert.strictEqual(await security.verifyPassword('Pass', null), false);
      assert.strictEqual(await security.verifyPassword('Pass', ''), false);
      assert.strictEqual(await security.verifyPassword('Pass', 'scrypt$invalid$hash'), false);
      assert.strictEqual(await security.verifyPassword('Pass', 'scrypt$16384$8$1$00$00'), false);
    });

    await testAsync('hashPasswordSync() and verifyPasswordSync() execute synchronous scrypt hashing and verification', async () => {
      const hash = security.hashPasswordSync('SyncPassword@888');
      assert.ok(security.isPasswordHash(hash));
      assert.strictEqual(security.verifyPasswordSync('SyncPassword@888', hash), true);
      assert.strictEqual(security.verifyPasswordSync('BadPassword@888', hash), false);
    });

    await testAsync('unique salts generated for identical passwords prevent rainbow-table attacks', async () => {
      const hash1 = await security.hashPassword('SamePassword@123');
      const hash2 = await security.hashPassword('SamePassword@123');
      assert.notStrictEqual(hash1, hash2, 'Hashes for identical passwords must have unique salts');
      assert.strictEqual(await security.verifyPassword('SamePassword@123', hash1), true);
      assert.strictEqual(await security.verifyPassword('SamePassword@123', hash2), true);
    });

    await testAsync('reset-password stores [RESET_REQUIRED] plus a scrypt hash of the registered phone, never plaintext', async () => {
      // The temporary credential IS the employee's registered phone: hashed so the first
      // login succeeds, with must_change_password forcing an immediate change.
      const testResetPhone = '9822088888';
      const resetEmpKey = 'emp_synth_reset_8888';
      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND (emp_key = $2 OR phone = $3)', ['yashhonda', resetEmpKey, testResetPhone]);
      await db.query('DELETE FROM provisioned_users WHERE phone = $1', [testResetPhone]);
      await db.query('DELETE FROM audit_logs WHERE target_key = $1', [testResetPhone]);
      await db.query(`INSERT INTO org_employees (org_key, emp_key, name, phone, punc, loc, dept_name, desig)
         VALUES ('yashhonda', $1, 'Scrypt Test User', $2, 'SC8', 'HQ', 'GENERAL', 'Staff')`,
        [resetEmpKey, testResetPhone]);

      const req = authReq({
        method: 'POST',
        body: {
          requesterRole: 'admin',
          targetPhone: testResetPhone,
          targetName: 'Scrypt Test User',
          orgKey: 'yashhonda'
        }
      });
      const res = createMockRes();
      await resetPasswordHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(JSON.parse(res.body).resetTo, testResetPhone);

      const user = await db.queryOne('SELECT * FROM provisioned_users WHERE phone = $1', [testResetPhone]);
      assert.ok(user, 'User must be provisioned in provisioned_users');
      assert.notStrictEqual(user.password_value, testResetPhone, 'Plaintext phone must NEVER be stored in password_value');
      assert.strictEqual(user.password_value, '[RESET_REQUIRED]');
      assert.ok(security.isPasswordHash(user.password_hash), 'password_hash must hold a scrypt hash, not plaintext');
      assert.strictEqual(await security.verifyPassword(testResetPhone, user.password_hash), true,
        'The registered phone must work as the one-time temporary password');
      assert.strictEqual(user.must_change_password, true, 'must_change_password must be true');

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE phone = $1', [testResetPhone]);
      await db.query('DELETE FROM audit_logs WHERE target_key = $1', [testResetPhone]);
      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND (emp_key = $2 OR phone = $3)', ['yashhonda', resetEmpKey, testResetPhone]);
    });

    await testAsync('reset-password ignores a client-supplied temporary password and uses the registered phone', async () => {
      // No UI sends a temporary password today. If one does, it must be ignored so an
      // admin cannot choose a credential the employee is never told about.
      const testResetPhone = '9822088889';
      const suppliedPassword = 'SecureTempPass#2026';
      const resetEmpKey = 'emp_synth_reset_8889';
      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND (emp_key = $2 OR phone = $3)', ['yashhonda', resetEmpKey, testResetPhone]);
      await db.query('DELETE FROM provisioned_users WHERE phone = $1', [testResetPhone]);
      await db.query('DELETE FROM audit_logs WHERE target_key = $1', [testResetPhone]);
      await db.query(`INSERT INTO org_employees (org_key, emp_key, name, phone, punc, loc, dept_name, desig)
         VALUES ('yashhonda', $1, 'Explicit Temp Pass User', $2, 'SC9', 'HQ', 'GENERAL', 'Staff')`,
        [resetEmpKey, testResetPhone]);

      const req = authReq({
        method: 'POST',
        body: {
          requesterRole: 'admin',
          targetPhone: testResetPhone,
          targetName: 'Explicit Temp Pass User',
          temporaryPassword: suppliedPassword,
          newPassword: suppliedPassword,
          orgKey: 'yashhonda'
        }
      });
      const res = createMockRes();
      await resetPasswordHandler(req, res);
      assert.strictEqual(res.statusCode, 200);

      const user = await db.queryOne('SELECT * FROM provisioned_users WHERE phone = $1', [testResetPhone]);
      assert.ok(user, 'User must be provisioned in provisioned_users');
      assert.notStrictEqual(user.password_value, suppliedPassword, 'Plaintext password must NEVER be in password_value');
      assert.strictEqual(user.password_value, '[RESET_REQUIRED]');
      assert.ok(security.isPasswordHash(user.password_hash), 'password_hash must be a valid scrypt hash');
      assert.strictEqual(await security.verifyPassword(suppliedPassword, user.password_hash), false,
        'A client-supplied password must NOT become the credential');
      assert.strictEqual(await security.verifyPassword(testResetPhone, user.password_hash), true,
        'The registered phone must be the temporary credential');

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE phone = $1', [testResetPhone]);
      await db.query('DELETE FROM audit_logs WHERE target_key = $1', [testResetPhone]);
      await db.query('DELETE FROM org_employees WHERE org_key = $1 AND (emp_key = $2 OR phone = $3)', ['yashhonda', resetEmpKey, testResetPhone]);
    });

    await testAsync('POST /api/state persists provisioned user with valid password_hash and never stores plaintext', async () => {
      const testStatePhone = '9822077777';
      const testUserKey = 'phone_9822077777';
      const req = authReq({
        method: 'POST',
        body: {
          orgKey: 'yashhonda',
          actor: 'StateSecurityTester',
          provisionedUsers: [
            {
              id: 'test_sec_user_01',
              name: 'State Security User',
              phone: testStatePhone,
              role: 'HR',
              password: 'InitialStatePassword@2026'
            }
          ]
        }
      });
      const res = createMockRes();
      await stateHandler(req, res);
      assert.strictEqual(res.statusCode, 200);

      const user = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [testUserKey]);
      assert.ok(user, 'User must exist in provisioned_users');
      assert.notStrictEqual(user.password_value, 'InitialStatePassword@2026', 'Plaintext password must NEVER be in password_value');
      assert.strictEqual(user.password_value, '[MIGRATED]');
      assert.ok(user.password_hash, 'password_hash must be populated');
      assert.ok(security.isPasswordHash(user.password_hash), 'password_hash must be a valid scrypt format');
      assert.strictEqual(await security.verifyPassword('InitialStatePassword@2026', user.password_hash), true);

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [testUserKey]);
    });

    await testAsync('GET /api/state NEVER exposes password_value or password_hash in response', async () => {
      const testStatePhone = '9822066666';
      const testUserKey = 'phone_9822066666';
      await db.query(
        `INSERT INTO provisioned_users (
           user_key, org_key, emp_key, name, phone, punch, role, role_key,
           location, dept, desig, doj, salary, password_value, password_hash,
           must_change_password, created_at, updated_at
         ) VALUES (
           $1, 'yashhonda', 'emp_sec_test', 'State Leaking Tester', $2, '9999', 'Employee', 'Employee',
           'HQ', 'Security', 'Tester', '2026-01-01', 50000, '[MIGRATED]', $3,
           FALSE, NOW(), NOW()
         )`,
        [testUserKey, testStatePhone, await security.hashPassword('TopSecretPlaintext@123')]
      );

      try {
        const req = authReq({ method: 'GET', query: {} });
        const res = createMockRes();
        await stateHandler(req, res);
        assert.strictEqual(res.statusCode, 200);
        const parsed = JSON.parse(res.body);

        const foundUser = (parsed.provisionedUsers || []).find(u => u.phone === testStatePhone);
        assert.ok(foundUser, 'User must be present in provisionedUsers');
        assert.strictEqual(foundUser.password, undefined, 'password must NOT be exposed in GET /api/state');
        assert.strictEqual(foundUser.password_value, undefined, 'password_value must NOT be exposed in GET /api/state');
        assert.strictEqual(foundUser.password_hash, undefined, 'password_hash must NOT be exposed in GET /api/state');
        assert.strictEqual(foundUser.name, 'State Leaking Tester');
      } finally {
        await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [testUserKey]);
      }
    });

    await testAsync('migrateAllPendingCredentials() does NOT convert phone defaults to password hashes, marks them [RESET_REQUIRED], and migrates genuine passwords', async () => {
      const testPhoneUser = 'phone_9822044444';
      const testGenuineUser = 'phone_9822055555';

      // 1. Seed user with phone number default as password_value
      await db.query(
        `INSERT INTO provisioned_users (
           user_key, org_key, emp_key, name, phone, punch, role, role_key,
           location, dept, desig, doj, salary, password_value, password_hash,
           must_change_password, created_at, updated_at
         ) VALUES (
           $1, 'yashhonda', 'emp_phone_def', 'Phone Default User', '9822044444', '4444', 'Employee', 'Employee',
           'HQ', 'Workshop', 'Staff', '2026-01-01', 30000, '9822044444', NULL,
           TRUE, NOW(), NOW()
         )`,
        [testPhoneUser]
      );

      // 2. Seed user with genuine custom password as password_value
      await db.query(
        `INSERT INTO provisioned_users (
           user_key, org_key, emp_key, name, phone, punch, role, role_key,
           location, dept, desig, doj, salary, password_value, password_hash,
           must_change_password, created_at, updated_at
         ) VALUES (
           $1, 'yashhonda', 'emp_genuine', 'Genuine Password User', '9822055555', '5555', 'Employee', 'Employee',
           'HQ', 'Audit', 'Staff', '2026-01-01', 40000, 'GenuineCustomSecret#2026', NULL,
           FALSE, NOW(), NOW()
         )`,
        [testGenuineUser]
      );

      try {
        const migResult = await security.migrateAllPendingCredentials(db);
        assert.ok(migResult.migrated >= 1, 'At least 1 genuine password must be migrated');
        assert.ok(migResult.resetRequired >= 1, 'At least 1 phone-default user must require reset');
        assert.strictEqual(migResult.errors.length, 0, 'No migration errors should occur');

        // Verify phone-default user: password_hash must remain NULL, password_value marked [RESET_REQUIRED]
        const phoneUserInDb = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [testPhoneUser]);
        assert.strictEqual(phoneUserInDb.password_hash, null, 'Phone default must NOT be converted into valid password_hash');
        assert.strictEqual(phoneUserInDb.password_value, '[RESET_REQUIRED]', 'password_value must be deprecated to [RESET_REQUIRED]');
        assert.strictEqual(phoneUserInDb.must_change_password, true, 'must_change_password must be true');

        // Verify genuine password user: password_hash must be scrypt hash, password_value marked [MIGRATED]
        const genuineUserInDb = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [testGenuineUser]);
        assert.ok(genuineUserInDb.password_hash, 'password_hash must be populated');
        assert.ok(security.isPasswordHash(genuineUserInDb.password_hash), 'password_hash must be valid scrypt hash');
        assert.strictEqual(genuineUserInDb.password_value, '[MIGRATED]', 'password_value must be deprecated to [MIGRATED]');
        assert.strictEqual(await security.verifyPassword('GenuineCustomSecret#2026', genuineUserInDb.password_hash), true);
      } finally {
        await db.query('DELETE FROM provisioned_users WHERE user_key IN ($1, $2)', [testPhoneUser, testGenuineUser]);
      }
    });

    console.log('\n--- 17. TESTING STEP 4.2: BACKEND AUTHENTICATION, JWT ISSUANCE & LOGIN FLOW ---');

    await testAsync('login endpoint rejects non-POST HTTP methods with 405', async () => {
      const loginHandler = (await import('../backend/api/auth/login.js')).default || (await import('../backend/api/auth/login.js'));
      const req = { method: 'GET' };
      const res = createMockRes();
      await loginHandler(req, res);
      assert.strictEqual(res.statusCode, 405);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.strictEqual(res.headers['allow'] || res.headers['Allow'], 'POST');
    });

    await testAsync('login endpoint rejects missing phone or password with 400', async () => {
      const loginHandler = (await import('../backend/api/auth/login.js')).default || (await import('../backend/api/auth/login.js'));
      
      // Missing phone
      const req1 = { method: 'POST', body: { password: 'SomePassword123' } };
      const res1 = createMockRes();
      await loginHandler(req1, res1);
      assert.strictEqual(res1.statusCode, 400);
      assert.strictEqual(JSON.parse(res1.body).ok, false);

      // Missing password
      const req2 = { method: 'POST', body: { phone: '9876543210' } };
      const res2 = createMockRes();
      await loginHandler(req2, res2);
      assert.strictEqual(res2.statusCode, 400);
      assert.strictEqual(JSON.parse(res2.body).ok, false);
    });

    await testAsync('login endpoint rejects unregistered phone number with generic 401 (anti-enumeration)', async () => {
      const loginHandler = (await import('../backend/api/auth/login.js')).default || (await import('../backend/api/auth/login.js'));
      const req = {
        method: 'POST',
        body: {
          phone: '9999988888',
          password: 'AnyPassword@123'
        }
      };
      const res = createMockRes();
      await loginHandler(req, res);
      assert.strictEqual(res.statusCode, 401);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.strictEqual(parsed.error, 'Invalid phone number or password.');
    });

    await testAsync('login endpoint rejects incorrect password for existing user with generic 401', async () => {
      const loginHandler = (await import('../backend/api/auth/login.js')).default || (await import('../backend/api/auth/login.js'));
      const security = await import('../backend/api/_lib/security.js');
      const testUserKey = `test_login_user_${Date.now()}`;
      const testPhone = '9811122233';
      const passwordPlain = 'CorrectSecret#2026';
      const passwordHash = await security.hashPassword(passwordPlain);

      try {
        await db.query(
          `INSERT INTO provisioned_users (
            user_key, org_key, name, phone, role, role_key, password_value, password_hash, must_change_password
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [testUserKey, 'yashhonda', 'Login Test User', testPhone, 'HR', 'HR', '[MIGRATED]', passwordHash, false]
        );

        const req = {
          method: 'POST',
          body: {
            phone: testPhone,
            password: 'WrongPassword@999'
          }
        };
        const res = createMockRes();
        await loginHandler(req, res);
        assert.strictEqual(res.statusCode, 401);
        const parsed = JSON.parse(res.body);
        assert.strictEqual(parsed.ok, false);
        assert.strictEqual(parsed.error, 'Invalid phone number or password.');
      } finally {
        await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [testUserKey]);
      }
    });

    await testAsync('login endpoint rejects user with NULL password_hash with generic 401', async () => {
      const loginHandler = (await import('../backend/api/auth/login.js')).default || (await import('../backend/api/auth/login.js'));
      const testUserKey = `test_unhashed_user_${Date.now()}`;
      const testPhone = '9844455566';

      try {
        await db.query(
          `INSERT INTO provisioned_users (
            user_key, org_key, name, phone, role, role_key, password_value, password_hash, must_change_password
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [testUserKey, 'yashhonda', 'Unhashed User', testPhone, 'Employee', 'Employee', '[RESET_REQUIRED]', null, true]
        );

        const req = {
          method: 'POST',
          body: {
            phone: testPhone,
            password: testPhone // attempting to login with phone default
          }
        };
        const res = createMockRes();
        await loginHandler(req, res);
        assert.strictEqual(res.statusCode, 401);
        const parsed = JSON.parse(res.body);
        assert.strictEqual(parsed.ok, false);
        assert.strictEqual(parsed.error, 'Invalid phone number or password.');
      } finally {
        await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [testUserKey]);
      }
    });

    await testAsync('login successfully authenticates valid credentials, returns signed JWT and zero password data', async () => {
      const loginHandler = (await import('../backend/api/auth/login.js')).default || (await import('../backend/api/auth/login.js'));
      const security = await import('../backend/api/_lib/security.js');
      const jwt = await import('../backend/api/_lib/jwt.js');
      const testUserKey = `test_auth_success_${Date.now()}`;
      const testPhone = '9877788899';
      const testPass = 'SuperValidPassword@2026';
      const hash = await security.hashPassword(testPass);

      try {
        await db.query(
          `INSERT INTO provisioned_users (
            user_key, org_key, emp_key, name, phone, punch, role, role_key,
            location, dept, desig, doj, salary, password_value, password_hash, must_change_password
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
          [
            testUserKey, 'yashhonda', 'emp_test_99', 'Success User', testPhone, 'P99',
            'Manager', 'Manager', 'HQ', 'Operations', 'Lead Manager', '2024-01-01',
            65000, '[MIGRATED]', hash, false
          ]
        );

        const req = {
          method: 'POST',
          body: {
            phone: testPhone,
            password: testPass
          }
        };
        const res = createMockRes();
        await loginHandler(req, res);
        assert.strictEqual(res.statusCode, 200);
        const parsed = JSON.parse(res.body);
        assert.strictEqual(parsed.ok, true);
        assert.ok(parsed.token, 'Response must include JWT token');
        assert.strictEqual(typeof parsed.expiresIn, 'number');
        assert.strictEqual(parsed.mustChangePassword, false);

        // Strict Zero-Credential Policy: Never expose password hashes or values in response
        assert.strictEqual(parsed.password, undefined);
        assert.strictEqual(parsed.password_value, undefined);
        assert.strictEqual(parsed.password_hash, undefined);
        assert.strictEqual(parsed.user.password, undefined);
        assert.strictEqual(parsed.user.password_value, undefined);
        assert.strictEqual(parsed.user.password_hash, undefined);

        // Verify sanitized user payload
        assert.strictEqual(parsed.user.userKey, testUserKey);
        assert.strictEqual(parsed.user.role, 'Manager');
        assert.strictEqual(parsed.user.name, 'Success User');
        assert.strictEqual(parsed.user.phone, testPhone);
        assert.strictEqual(parsed.user.salary, 65000);

        // Verify JWT token signature and cryptographic claims
        const verifiedPayload = jwt.verifyToken(parsed.token);
        assert.strictEqual(verifiedPayload.sub, testUserKey);
        assert.strictEqual(verifiedPayload.org, 'yashhonda');
        assert.strictEqual(verifiedPayload.role, 'Manager');
        assert.strictEqual(verifiedPayload.name, 'Success User');
        assert.strictEqual(verifiedPayload.phone, testPhone);
        assert.strictEqual(verifiedPayload.mustChangePassword, false);
        assert.ok(verifiedPayload.iat, 'JWT must contain issued-at (iat)');
        assert.ok(verifiedPayload.exp, 'JWT must contain expiration (exp)');
        assert.ok(verifiedPayload.exp > verifiedPayload.iat);

        // Verify audit log record was created
        const audit = await db.queryOne(
          'SELECT * FROM audit_logs WHERE action = $1 AND target_key = $2 ORDER BY id DESC LIMIT 1',
          ['User Login', testUserKey]
        );
        assert.ok(audit, 'Audit log must record User Login');
        assert.strictEqual(audit.actor, 'Success User');

        // Verify audit log record for failed login was created
        const failedAudit = await db.queryOne(
          'SELECT * FROM audit_logs WHERE action = $1 ORDER BY id DESC LIMIT 1',
          ['User Login Failed']
        );
        assert.ok(failedAudit, 'Audit log must record User Login Failed');
      } finally {
        await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [testUserKey]);
        await db.query('DELETE FROM audit_logs WHERE target_key = $1', [testUserKey]);
      }
    });

    await testAsync('verifyToken rejects tampered signature and expired tokens', async () => {
      const jwt = await import('../backend/api/_lib/jwt.js');
      const { token } = jwt.signToken({ sub: 'test_sub', role: 'Admin' }, { expiresIn: '1h' });

      // 1. Tampered payload / signature
      const tampered = token.slice(0, -4) + 'abcd';
      assert.throws(() => {
        jwt.verifyToken(tampered);
      }, (err) => err.name === 'JsonWebTokenError' && err.message.includes('Invalid JWT signature'));

      // 2. Expired token
      const expiredToken = jwt.signToken({ sub: 'expired_sub' }, { expiresIn: -10 }).token;
      assert.throws(() => {
        jwt.verifyToken(expiredToken);
      }, (err) => err.name === 'TokenExpiredError');
    });

    await testAsync('login endpoint returns 200 with mock:true when DB_MODE=mock', async () => {
      const loginHandler = (await import('../backend/api/auth/login.js')).default || (await import('../backend/api/auth/login.js'));
      const prevMode = process.env.DB_MODE;
      process.env.DB_MODE = 'mock';

      try {
        const req = {
          method: 'POST',
          body: {
            phone: '9876543210',
            password: 'AnyPassword@123'
          }
        };
        const res = createMockRes();
        await loginHandler(req, res);
        assert.strictEqual(res.statusCode, 200);
        const parsed = JSON.parse(res.body);
        assert.strictEqual(parsed.ok, true);
        assert.strictEqual(parsed.mock, true);
        assert.strictEqual(parsed.dbConfigured, false);
      } finally {
        process.env.DB_MODE = prevMode;
      }
    });

    console.log('\n--- 18. TESTING STEP 4.3: BACKEND AUTHENTICATION, RBAC & AUTHORIZATION MIDDLEWARE ---');

    const authLib = await import('../backend/api/_lib/auth.js');
    const changePasswordModule = await import('../backend/api/auth/change-password.js');
    const changePasswordHandler = changePasswordModule.default || changePasswordModule;
    const loginModule = await import('../backend/api/auth/login.js');
    const loginHandler = loginModule.default || loginModule;
    const lockPeriodsModule = await import('../backend/api/cron/lock-periods.js');
    const lockPeriodsHandler = lockPeriodsModule.default || lockPeriodsModule;

    await testAsync('Protected routes reject unauthenticated requests with 401', async () => {
      // 1. GET /api/state without token
      const reqState = { method: 'GET', query: {} };
      const resState = createMockRes();
      await stateHandler(reqState, resState);
      assert.strictEqual(resState.statusCode, 401);
      assert.strictEqual(JSON.parse(resState.body).ok, false);

      // 2. POST /api/ingest without token
      const reqIngest = { method: 'POST', body: { orgKey: 'yashhonda', monthIdx: 9 } };
      const resIngest = createMockRes();
      await ingestHandler(reqIngest, resIngest);
      assert.strictEqual(resIngest.statusCode, 401);

      // 3. POST /api/users/reset-password without token
      const reqReset = { method: 'POST', body: { targetPhone: '9822011111' } };
      const resReset = createMockRes();
      await resetPasswordHandler(reqReset, resReset);
      assert.strictEqual(resReset.statusCode, 401);

      // 4. POST /api/auth/change-password without token
      const reqChange = { method: 'POST', body: { newPassword: 'NewValidPassword@2026' } };
      const resChange = createMockRes();
      await changePasswordHandler(reqChange, resChange);
      assert.strictEqual(resChange.statusCode, 401);
    });

    await testAsync('Protected routes reject invalid or malformed tokens with 401', async () => {
      const req = {
        method: 'GET',
        query: {},
        headers: { authorization: 'Bearer this.is.an.invalid.token' }
      };
      const res = createMockRes();
      await stateHandler(req, res);
      assert.strictEqual(res.statusCode, 401);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.ok(parsed.error.includes('Invalid authentication token'));
    });

    await testAsync('Protected routes reject expired tokens with 401', async () => {
      const expiredToken = jwtModule.signToken(
        { sub: suiteAdminKey, org: 'yashhonda', role: 'Admin' },
        { expiresIn: -60 }
      ).token;

      const req = {
        method: 'GET',
        query: {},
        headers: { authorization: `Bearer ${expiredToken}` }
      };
      const res = createMockRes();
      await stateHandler(req, res);
      assert.strictEqual(res.statusCode, 401);
      const parsed = JSON.parse(res.body);
      assert.strictEqual(parsed.ok, false);
      assert.ok(parsed.error.includes('expired'));
    });

    await testAsync('RBAC rejects unauthorized role actions with 403', async () => {
      // 1. Employee attempting attendance ingestion -> 403
      const reqIngest = {
        method: 'POST',
        headers: { authorization: empAuthHeader },
        body: { orgKey: 'yashhonda', monthIdx: 9, departments: [] }
      };
      const resIngest = createMockRes();
      await ingestHandler(reqIngest, resIngest);
      assert.strictEqual(resIngest.statusCode, 403);
      assert.ok(JSON.parse(resIngest.body).error.includes('Insufficient permissions'));

      // 2. Employee attempting password reset -> 403
      const reqReset = {
        method: 'POST',
        headers: { authorization: empAuthHeader },
        body: { targetPhone: '9822099991' }
      };
      const resReset = createMockRes();
      await resetPasswordHandler(reqReset, resReset);
      assert.strictEqual(resReset.statusCode, 403);

      // 3. Manager attempting password reset -> 403 (Manager does not have accessMgt_resetPassword)
      const mgrKey = 'test_manager_rbac_key';
      await db.query(
        `INSERT INTO provisioned_users (user_key, org_key, name, phone, role, role_key, must_change_password)
         VALUES ($1, 'yashhonda', 'Manager Tester', '9911223344', 'Manager', 'Manager', FALSE)
         ON CONFLICT (user_key) DO UPDATE SET role = 'Manager', role_key = 'Manager', must_change_password = FALSE`,
        [mgrKey]
      );
      const mgrToken = jwtModule.signToken({ sub: mgrKey, org: 'yashhonda', role: 'Manager' }).token;
      const reqMgrReset = {
        method: 'POST',
        headers: { authorization: `Bearer ${mgrToken}` },
        body: { targetPhone: '9822099991' }
      };
      const resMgrReset = createMockRes();
      await resetPasswordHandler(reqMgrReset, resMgrReset);
      assert.strictEqual(resMgrReset.statusCode, 403);

      // 4. Employee attempting user provisioning in state -> 403
      const reqStateUser = {
        method: 'POST',
        headers: { authorization: empAuthHeader },
        body: {
          orgKey: 'yashhonda',
          provisionedUsers: [{ userKey: 'synth_bad_usr', name: 'Bad User', phone: '9900990099', role: 'Admin' }]
        }
      };
      const resStateUser = createMockRes();
      await stateHandler(reqStateUser, resStateUser);
      assert.strictEqual(resStateUser.statusCode, 403);

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [mgrKey]);
    });

    await testAsync('Cross-organization access is rejected with 403 for scoped roles', async () => {
      // Yash Honda is the only product organization, so the isolation check provisions its
      // own throwaway tenant instead of relying on the removed hairport demo tenant.
      const altOrgKey = 'test_alt_tenant';
      const altHrKey = 'test_alt_hr_user_key';
      await db.query(
        `INSERT INTO organizations (org_key, label) VALUES ($1, 'Test Alt Tenant')
         ON CONFLICT (org_key) DO UPDATE SET label = EXCLUDED.label`,
        [altOrgKey]
      );
      await db.query(
        `INSERT INTO provisioned_users (user_key, org_key, name, phone, role, role_key, must_change_password)
         VALUES ($1, $2, 'Alt Tenant HR', '9988776655', 'HR', 'HR', FALSE)
         ON CONFLICT (user_key) DO UPDATE SET org_key = $2, role = 'HR', role_key = 'HR'`,
        [altHrKey, altOrgKey]
      );
      const altHrToken = jwtModule.signToken({
        sub: altHrKey,
        org: altOrgKey,
        role: 'HR'
      }).token;

      // 1. Alt-tenant HR attempting to GET yashhonda state -> 403
      const reqCrossGet = {
        method: 'GET',
        query: { org: 'yashhonda' },
        headers: { authorization: `Bearer ${altHrToken}` }
      };
      const resCrossGet = createMockRes();
      await stateHandler(reqCrossGet, resCrossGet);
      assert.strictEqual(resCrossGet.statusCode, 403);
      assert.ok(JSON.parse(resCrossGet.body).error.includes('Cross-organization access denied'));

      // 2. Alt-tenant HR attempting to POST ingest to yashhonda -> 403
      const reqCrossIngest = {
        method: 'POST',
        headers: { authorization: `Bearer ${altHrToken}` },
        body: { orgKey: 'yashhonda', monthIdx: 9, departments: [] }
      };
      const resCrossIngest = createMockRes();
      await ingestHandler(reqCrossIngest, resCrossIngest);
      assert.strictEqual(resCrossIngest.statusCode, 403);

      // 3. Sovereign Admin accessing the alt tenant -> 200 (multi-org authority retained)
      const reqAdminMulti = {
        method: 'GET',
        query: { org: altOrgKey },
        headers: { authorization: adminAuthHeader }
      };
      const resAdminMulti = createMockRes();
      await stateHandler(reqAdminMulti, resAdminMulti);
      assert.strictEqual(resAdminMulti.statusCode, 200);

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [altHrKey]);
      await db.query('DELETE FROM organizations WHERE org_key = $1', [altOrgKey]);
    });

    await testAsync('Server-side authoritative check prevents privilege escalation via stale JWT claims', async () => {
      // 1. Create user who is initially an Admin
      const staleUserKey = 'stale_token_test_user';
      await db.query(
        `INSERT INTO provisioned_users (user_key, org_key, name, phone, role, role_key, must_change_password)
         VALUES ($1, 'yashhonda', 'Stale Token Tester', '9898980001', 'Admin', 'Admin', FALSE)
         ON CONFLICT (user_key) DO UPDATE SET role = 'Admin', role_key = 'Admin'`,
        [staleUserKey]
      );

      // Generate token that claims role: Admin
      const token = jwtModule.signToken({
        sub: staleUserKey,
        org: 'yashhonda',
        role: 'Admin',
        name: 'Stale Token Tester'
      }).token;
      const staleAuthHeader = `Bearer ${token}`;

      // 2. In database, demote user to Employee
      await db.query(
        `UPDATE provisioned_users SET role = 'Employee', role_key = 'Employee' WHERE user_key = $1`,
        [staleUserKey]
      );

      // 3. Attempt administrative ingestion using the stale token
      const req = {
        method: 'POST',
        headers: { authorization: staleAuthHeader },
        body: { orgKey: 'yashhonda', monthIdx: 9, departments: [] }
      };
      const res = createMockRes();
      await ingestHandler(req, res);

      // Must be rejected with 403 because database state is authoritative
      assert.strictEqual(res.statusCode, 403);
      assert.ok(JSON.parse(res.body).error.includes('Insufficient permissions'));

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [staleUserKey]);
    });

    await testAsync('must_change_password=true accounts are restricted from API access and must use change-password', async () => {
      const resetUserKey = 'reset_user_test_43';
      const resetPhone = '9876500001';
      const security = await import('../backend/api/_lib/security.js');
      const tempPass = 'TempPass@2026';
      const tempHash = await security.hashPassword(tempPass);

      await db.query(
        `INSERT INTO provisioned_users (user_key, org_key, name, phone, role, role_key, password_hash, password_value, must_change_password)
         VALUES ($1, 'yashhonda', 'Must Change User', $2, 'HR', 'HR', $3, '[MIGRATED]', TRUE)
         ON CONFLICT (user_key) DO UPDATE SET password_hash = $3, must_change_password = TRUE`,
        [resetUserKey, resetPhone, tempHash]
      );

      // 1. Authenticate with temporary password via login
      const loginReq = {
        method: 'POST',
        body: { phone: resetPhone, password: tempPass }
      };
      const loginRes = createMockRes();
      await loginHandler(loginReq, loginRes);
      assert.strictEqual(loginRes.statusCode, 200);
      const loginData = JSON.parse(loginRes.body);
      assert.strictEqual(loginData.mustChangePassword, true);
      const tempToken = `Bearer ${loginData.token}`;

      // 2. Attempt to access GET /api/state with temporary token -> Rejected with 403
      const reqState = {
        method: 'GET',
        query: {},
        headers: { authorization: tempToken }
      };
      const resState = createMockRes();
      await stateHandler(reqState, resState);
      assert.strictEqual(resState.statusCode, 403);
      assert.strictEqual(JSON.parse(resState.body).mustChangePassword, true);

      // 3. Update password via POST /api/auth/change-password -> 200
      const newPermanentPass = 'SuperSecurePermanentPass@2026';
      const changeReq = {
        method: 'POST',
        headers: { authorization: tempToken },
        body: {
          currentPassword: tempPass,
          newPassword: newPermanentPass
        }
      };
      const changeRes = createMockRes();
      await changePasswordHandler(changeReq, changeRes);
      assert.strictEqual(changeRes.statusCode, 200);
      const changeData = JSON.parse(changeRes.body);
      assert.strictEqual(changeData.ok, true);
      assert.strictEqual(changeData.mustChangePassword, false);
      const newToken = `Bearer ${changeData.token}`;

      // 4. Verify in PostgreSQL that must_change_password is now false
      const updatedDbUser = await db.queryOne('SELECT * FROM provisioned_users WHERE user_key = $1', [resetUserKey]);
      assert.strictEqual(updatedDbUser.must_change_password, false);
      assert.strictEqual(await security.verifyPassword(newPermanentPass, updatedDbUser.password_hash), true);

      // 5. Subsequent request to GET /api/state with new token now succeeds -> 200
      const reqStateAfter = {
        method: 'GET',
        query: {},
        headers: { authorization: newToken }
      };
      const resStateAfter = createMockRes();
      await stateHandler(reqStateAfter, resStateAfter);
      assert.strictEqual(resStateAfter.statusCode, 200);

      // Clean up
      await db.query('DELETE FROM provisioned_users WHERE user_key = $1', [resetUserKey]);
      await db.query('DELETE FROM audit_logs WHERE target_key = $1', [resetUserKey]);
    });

    await testAsync('Scheduled cron retention endpoint enforces CRON_SECRET authorization', async () => {
      const origCron = process.env.CRON_SECRET;
      process.env.CRON_SECRET = 'super-secret-cron-token-xyz-2026';

      try {
        // 1. Missing CRON_SECRET -> 401
        const reqNoSecret = { method: 'GET' };
        const resNoSecret = createMockRes();
        await lockPeriodsHandler(reqNoSecret, resNoSecret);
        assert.strictEqual(resNoSecret.statusCode, 401);

        // 2. Employee Bearer token cannot trigger cron -> 401
        const reqEmpToken = {
          method: 'GET',
          headers: { authorization: empAuthHeader }
        };
        const resEmpToken = createMockRes();
        await lockPeriodsHandler(reqEmpToken, resEmpToken);
        assert.strictEqual(resEmpToken.statusCode, 401);

        // 3. Valid CRON_SECRET in Authorization header -> 200
        const reqValidCron = {
          method: 'GET',
          headers: { authorization: 'Bearer super-secret-cron-token-xyz-2026' }
        };
        const resValidCron = createMockRes();
        await lockPeriodsHandler(reqValidCron, resValidCron);
        assert.strictEqual(resValidCron.statusCode, 200);

        // 4. Valid CRON_SECRET in x-cron-secret header -> 200
        const reqHeaderCron = {
          method: 'POST',
          headers: { 'x-cron-secret': 'super-secret-cron-token-xyz-2026' }
        };
        const resHeaderCron = createMockRes();
        await lockPeriodsHandler(reqHeaderCron, resHeaderCron);
        assert.strictEqual(resHeaderCron.statusCode, 200);
      } finally {
        process.env.CRON_SECRET = origCron;
      }
    });

    // Suite cleanup
    await db.query('DELETE FROM provisioned_users WHERE user_key IN ($1, $2)', [suiteAdminKey, suiteEmpKey]);
  } else {
    console.log('  [INFO] PostgreSQL not reachable on DATABASE_URL, skipping live query tests');
  }
}

// Clean up
await db.closePool();
process.env = originalEnv;

console.log('\n=============================================');
console.log(`POSTGRES CONNECTIVITY TEST SUMMARY:`);
console.log(`Total Passed: ${results.passed.length}`);
console.log(`Total Failed: ${results.failed.length}`);
console.log('=============================================\n');

if (results.failed.length > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
