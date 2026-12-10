import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';

const results = { passed: [], failed: [] };

function test(name, fn) {
  try {
    fn();
    results.passed.push(name);
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    results.failed.push({ name, error: err.message });
    console.error(`  [FAIL] ${name}:`, err.message);
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    results.passed.push(name);
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    results.failed.push({ name, error: err.message });
    console.error(`  [FAIL] ${name}:`, err.stack || err.message);
  }
}

function loadLocalEnv() {
  const envPath = path.resolve(process.cwd(), 'backend', '.env.local');
  if (!fs.existsSync(envPath)) return false;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (k && !(k in process.env)) {
      process.env[k] = v;
    }
  }
  return true;
}

function formatIstDateTimeForAdms(dateObj) {
  const ist = new Date(dateObj.getTime() + 330 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  const ss = String(ist.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

async function waitForCondition(predicate, timeoutMs = 2000, intervalMs = 25) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return predicate();
}

// =========================================================================
// SECTION 1: Service Worker & Static Integrity Verification
// =========================================================================
console.log('\n--- 1. PWA SERVICE WORKER & FILE INTEGRITY ---');

const swSource = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'public', 'sw.js'), 'utf8');

test('sw.js preserves existing cache name yash-attendance-static-v5', () => {
  assert(swSource.includes("yash-attendance-static-v5"));
});

test('sw.js preserves /api/, /iclock, and /ws exclusions from cache', () => {
  assert(swSource.includes('/api/'));
  assert(swSource.includes('/iclock'));
  assert(swSource.includes('/ws'));
});

test('sw.js implements push and notificationclick event listeners', () => {
  assert(swSource.includes("addEventListener('push'"));
  assert(swSource.includes("addEventListener('notificationclick'"));
  assert(swSource.includes('showNotification'));
  assert(swSource.includes('clients.matchAll'));
});

test('Rollback SQL avoids CASCADE and only removes Web Push tables and indexes', () => {
  const rbSql = fs.readFileSync(
    path.resolve(process.cwd(), 'backend', 'migrations', '20261207_012_pwa_web_push_rollback.sql'),
    'utf8'
  );
  assert.strictEqual(/\bCASCADE\b/i.test(rbSql), false, 'Rollback SQL must not use CASCADE');
  assert(rbSql.includes('DROP TABLE IF EXISTS push_notification_deliveries RESTRICT'));
  assert(rbSql.includes('DROP TABLE IF EXISTS pwa_push_subscriptions RESTRICT'));
});

// =========================================================================
// SECTION 2: Mock Mode Push Logic Unit & Delivery Tests
// =========================================================================
console.log('\n--- 2. MOCK MODE WEB PUSH & IDEMPOTENCY TESTS ---');

delete process.env.DATABASE_URL;
process.env.DB_MODE = 'mock';
process.env.VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || 'BTestPublicKeyForLocalMockValidationOnly123456789012345678901234567890123456789012345';
process.env.VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || 'TestPrivateKeyForLocalMockValidationOnly1234';
process.env.VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:test@yashhonda.com';

const pushLibMod = await import('../backend/api/_lib/push-notifications.js');
const pushLib = pushLibMod.default || pushLibMod;

const sentTransportLog = [];
let mockFailStatusByEndpoint = new Map();

pushLib.setWebPushClient({
  setVapidDetails() {},
  async sendNotification(sub, payloadStr) {
    const errStatus = mockFailStatusByEndpoint.get(sub.endpoint);
    if (errStatus) {
      const err = new Error(`Mock Push Error ${errStatus}`);
      err.statusCode = errStatus;
      throw err;
    }
    sentTransportLog.push({
      endpoint: sub.endpoint,
      keys: sub.keys,
      payload: JSON.parse(payloadStr)
    });
    return { statusCode: 201 };
  }
});

test('getVapidConfig reports configured keys cleanly', () => {
  const cfg = pushLib.getVapidConfig();
  assert.strictEqual(cfg.configured, true);
  assert(cfg.publicKey.length > 20);
  assert(cfg.privateKey.length > 10);
});

await testAsync('Employee registers multiple devices & receives Punch IN + OUT notifications', async () => {
  pushLib.resetMockPushStore();
  sentTransportLog.length = 0;
  mockFailStatusByEndpoint.clear();

  await pushLib.upsertPushSubscription({
    orgKey: 'mock_org',
    userKey: 'u_emp_1',
    empKey: 'emp_1',
    userName: 'Rahul Sharma',
    role: 'Employee',
    dept: 'Sales',
    loc: 'Showroom',
    userAgent: 'Mozilla/5.0 (Linux; Android 14)',
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/mock-phone-1',
      keys: { p256dh: 'keyP256_1', auth: 'auth_1' }
    }
  });

  await pushLib.upsertPushSubscription({
    orgKey: 'mock_org',
    userKey: 'u_emp_1',
    empKey: 'emp_1',
    userName: 'Rahul Sharma',
    role: 'Employee',
    dept: 'Sales',
    loc: 'Showroom',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/125.0',
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/mock-desktop-1',
      keys: { p256dh: 'keyP256_2', auth: 'auth_2' }
    }
  });

  const subs = await pushLib.listOrgSubscriptions({ orgKey: 'mock_org', userKey: 'u_emp_1', empKey: 'emp_1', ownOnly: true });
  assert.strictEqual(subs.length, 2);
  assert.strictEqual('p256dh' in subs[0], false, 'Public list must not expose cryptographic keys');
  assert.strictEqual('auth' in subs[0], false, 'Public list must not expose cryptographic auth');

  const nowIso = new Date().toISOString();
  const resIn = await pushLib.notifyEmployeePunchEvents({
    orgKey: 'mock_org',
    events: [{ rawPunchId: 1001, empKey: 'emp_1', direction: 'in', punchTimeIso: nowIso, timeStr: '09:30' }]
  });
  assert.strictEqual(resIn.processed, 1);
  assert.strictEqual(resIn.sent, 2);
  assert.strictEqual(sentTransportLog.length, 2);
  assert.strictEqual(sentTransportLog[0].payload.title, 'Attendance Marked');
  assert(sentTransportLog[0].payload.body.includes('Good morning Rahul Sharma, your Punch IN is recorded at 09:30 AM'));

  // Duplicate prevention on identical punch ID + direction
  const resDup = await pushLib.notifyEmployeePunchEvents({
    orgKey: 'mock_org',
    events: [{ rawPunchId: 1001, empKey: 'emp_1', direction: 'in', punchTimeIso: nowIso, timeStr: '09:30' }]
  });
  assert.strictEqual(resDup.skippedDuplicates, 1);
  assert.strictEqual(resDup.sent, 0);
  assert.strictEqual(sentTransportLog.length, 2);

  // Punch OUT
  const resOut = await pushLib.notifyEmployeePunchEvents({
    orgKey: 'mock_org',
    events: [{ rawPunchId: 1002, empKey: 'emp_1', direction: 'out', punchTimeIso: nowIso, timeStr: '18:30', location: 'Showroom' }]
  });
  assert.strictEqual(resOut.sent, 2);
  assert.strictEqual(sentTransportLog.length, 4);
  assert.strictEqual(sentTransportLog[2].payload.title, 'Punch OUT Successful');
  assert(sentTransportLog[2].payload.body.includes('Good evening Rahul Sharma, your Punch OUT has been recorded at 06:30 PM (Showroom)'));
});

await testAsync('Historical punches (>24h ago) are skipped silently without push delivery', async () => {
  sentTransportLog.length = 0;
  const oldIso = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
  const resStale = await pushLib.notifyEmployeePunchEvents({
    orgKey: 'mock_org',
    events: [{ rawPunchId: 1003, empKey: 'emp_1', direction: 'in', punchTimeIso: oldIso, timeStr: '09:30' }]
  });
  assert.strictEqual(resStale.skippedStale, 1);
  assert.strictEqual(resStale.sent, 0);
  assert.strictEqual(sentTransportLog.length, 0);
});

await testAsync('Expired 410 Gone endpoint is automatically cleaned up while healthy sibling still delivers', async () => {
  sentTransportLog.length = 0;
  mockFailStatusByEndpoint.set('https://fcm.googleapis.com/fcm/send/mock-phone-1', 410);
  const res = await pushLib.sendPushToOrgAudience({
    orgKey: 'mock_org',
    targetType: 'employee',
    targetEmpKey: 'emp_1',
    respectSkipSundays: false,
    payload: { title: 'Test Cleanup', body: 'Checking 410 removal' }
  });
  assert.strictEqual(res.attempted, 2);
  assert.strictEqual(res.sent, 1);
  assert.strictEqual(res.failed, 1);
  assert.strictEqual(res.cleanedUp, 1);

  const remaining = await pushLib.listOrgSubscriptions({ orgKey: 'mock_org', ownOnly: false });
  assert.strictEqual(remaining.length, 1);
  assert.strictEqual(sentTransportLog.length, 1);
  assert.strictEqual(sentTransportLog[0].endpoint, 'https://fcm.googleapis.com/fcm/send/mock-desktop-1');
  mockFailStatusByEndpoint.clear();
});

await testAsync('Transient 503 failure retries failed endpoint automatically without duplicating healthy sibling', async () => {
  pushLib.resetMockPushStore();
  sentTransportLog.length = 0;
  mockFailStatusByEndpoint.clear();

  await pushLib.upsertPushSubscription({
    orgKey: 'mock_retry_org',
    userKey: 'u_retry_1',
    empKey: 'emp_retry_1',
    userName: 'Retry Staff',
    role: 'Employee',
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/retry-phone',
      keys: { p256dh: 'p256_r1', auth: 'auth_r1' }
    }
  });
  await pushLib.upsertPushSubscription({
    orgKey: 'mock_retry_org',
    userKey: 'u_retry_1',
    empKey: 'emp_retry_1',
    userName: 'Retry Staff',
    role: 'Employee',
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/retry-desktop',
      keys: { p256dh: 'p256_r2', auth: 'auth_r2' }
    }
  });

  // Fail phone twice with 503, succeed on 3rd attempt; desktop succeeds on 1st attempt
  let phoneAttempts = 0;
  pushLib.setWebPushClient({
    setVapidDetails() {},
    async sendNotification(sub, payloadStr) {
      if (sub.endpoint.endsWith('retry-phone') && phoneAttempts < 2) {
        phoneAttempts++;
        const err = new Error('Temporary 503');
        err.statusCode = 503;
        throw err;
      }
      if (sub.endpoint.endsWith('retry-phone')) phoneAttempts++;
      sentTransportLog.push({ endpoint: sub.endpoint, payload: JSON.parse(payloadStr) });
      return { statusCode: 201 };
    }
  });

  pushLib.setRetryDelaysMs([10, 15, 25]);
  const nowIso = new Date().toISOString();
  const initialRes = await pushLib.notifyEmployeePunchEvents({
    orgKey: 'mock_retry_org',
    events: [{ rawPunchId: 2001, empKey: 'emp_retry_1', attendanceDate: '2026-12-07', direction: 'in', punchTimeIso: nowIso, timeStr: '09:15' }]
  });

  assert.strictEqual(initialRes.sent, 1, 'Initial attempt delivers immediately to healthy desktop');
  await pushLib.flushPendingPushRetriesForTest();

  // Total deliveries across initial + retries must be exactly 2 (no duplicate on desktop)
  assert.strictEqual(sentTransportLog.length, 2);
  assert.strictEqual(sentTransportLog.filter((x) => x.endpoint.endsWith('retry-desktop')).length, 1);
  assert.strictEqual(sentTransportLog.filter((x) => x.endpoint.endsWith('retry-phone')).length, 1);

  // Subsequent call for same attendance day must still be skipped as idempotent duplicate
  const dupRes = await pushLib.notifyEmployeePunchEvents({
    orgKey: 'mock_retry_org',
    events: [{ rawPunchId: 2002, empKey: 'emp_retry_1', attendanceDate: '2026-12-07', direction: 'in', punchTimeIso: nowIso, timeStr: '09:16' }]
  });
  assert.strictEqual(dupRes.skippedDuplicates, 1);
  assert.strictEqual(sentTransportLog.length, 2);
});

await testAsync('Total transient failure remains reclaimable on recovery without permanent loss', async () => {
  pushLib.resetMockPushStore();
  sentTransportLog.length = 0;

  await pushLib.upsertPushSubscription({
    orgKey: 'mock_reclaim_org',
    userKey: 'u_rec_1',
    empKey: 'emp_rec_1',
    userName: 'Reclaim Staff',
    role: 'Employee',
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/reclaim-phone',
      keys: { p256dh: 'p256_rc', auth: 'auth_rc' }
    }
  });

  let providerDown = true;
  pushLib.setWebPushClient({
    setVapidDetails() {},
    async sendNotification(sub, payloadStr) {
      if (providerDown) {
        const err = new Error('Network ECONNRESET');
        throw err;
      }
      sentTransportLog.push({ endpoint: sub.endpoint, payload: JSON.parse(payloadStr) });
      return { statusCode: 201 };
    }
  });

  // Disable automatic retries to simulate exhausted/restarted failure state (sent_count=0, failed_count=1)
  pushLib.setRetryDelaysMs([]);
  const nowIso = new Date().toISOString();
  const failedRes = await pushLib.notifyEmployeePunchEvents({
    orgKey: 'mock_reclaim_org',
    events: [{ rawPunchId: 3001, empKey: 'emp_rec_1', attendanceDate: '2026-12-07', direction: 'in', punchTimeIso: nowIso, timeStr: '09:30' }]
  });
  assert.strictEqual(failedRes.sent, 0);
  assert.strictEqual(sentTransportLog.length, 0);

  // Provider recovers -> retry/reclaim succeeds once
  providerDown = false;
  const recoveredRes = await pushLib.notifyEmployeePunchEvents({
    orgKey: 'mock_reclaim_org',
    events: [{ rawPunchId: 3001, empKey: 'emp_rec_1', attendanceDate: '2026-12-07', direction: 'in', punchTimeIso: nowIso, timeStr: '09:30' }]
  });
  assert.strictEqual(recoveredRes.sent, 1);
  assert.strictEqual(sentTransportLog.length, 1);

  // Subsequent duplicate call is blocked permanently now that sent_count > 0
  const postSuccessDup = await pushLib.notifyEmployeePunchEvents({
    orgKey: 'mock_reclaim_org',
    events: [{ rawPunchId: 3001, empKey: 'emp_rec_1', attendanceDate: '2026-12-07', direction: 'in', punchTimeIso: nowIso, timeStr: '09:30' }]
  });
  assert.strictEqual(postSuccessDup.skippedDuplicates, 1);
  assert.strictEqual(sentTransportLog.length, 1);

  // Restore standard mock transport for Section 3
  pushLib.setWebPushClient({
    setVapidDetails() {},
    async sendNotification(sub, payloadStr) {
      const errStatus = mockFailStatusByEndpoint.get(sub.endpoint);
      if (errStatus) {
        const err = new Error(`Mock Push Error ${errStatus}`);
        err.statusCode = errStatus;
        throw err;
      }
      sentTransportLog.push({
        endpoint: sub.endpoint,
        keys: sub.keys,
        payload: JSON.parse(payloadStr)
      });
      return { statusCode: 201 };
    }
  });
  pushLib.setRetryDelaysMs([10, 15, 25]);
});

test('Personalized IST greeting, time formatting & Notification Centre Always-Active status card contract', () => {
  assert.strictEqual(pushLib.getIstGreeting({ timeStr: '09:15' }), 'Good morning');
  assert.strictEqual(pushLib.getIstGreeting({ timeStr: '14:30' }), 'Good afternoon');
  assert.strictEqual(pushLib.getIstGreeting({ timeStr: '19:45' }), 'Good evening');
  assert.strictEqual(pushLib.formatTimeDisplay12h('09:30'), '09:30 AM');
  assert.strictEqual(pushLib.formatTimeDisplay12h('18:30'), '06:30 PM');

  const personalized = pushLib.personalizeMessageForRecipient({
    title: 'Shift Reminder',
    body: 'Please submit your KYC documents.',
    userName: 'Aman Sharma',
    greeting: 'Good morning',
    autoPrefix: true
  });
  assert.strictEqual(personalized.body, 'Good morning Aman Sharma, Please submit your KYC documents.');

  const tokenSubst = pushLib.personalizeMessageForRecipient({
    title: 'Hello {name}',
    body: '{greeting} {name}, please check in before 10:00 AM.',
    userName: 'Priya Verma',
    greeting: 'Good morning',
    autoPrefix: true
  });
  assert.strictEqual(tokenSubst.title, 'Hello Priya Verma');
  assert.strictEqual(tokenSubst.body, 'Good morning Priya Verma, please check in before 10:00 AM.');

  const ncTabSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'frontend', 'src', 'components', 'admin', 'NotificationCentreTab.jsx'),
    'utf8'
  );
  assert(ncTabSrc.includes('nc-card-punch-alerts-always-active'), 'NotificationCentreTab renders Always-Active Punch IN/OUT card');
  assert(ncTabSrc.includes('Real-Time Punch IN / OUT Alerts: Always Active'));
  assert(ncTabSrc.includes('ALWAYS ACTIVE'));
  assert(ncTabSrc.includes('PWA PUSH ONLY'));
  assert(ncTabSrc.includes('nc-personalize-checkbox'));
});

await testAsync('Broadcast personalization delivers per-recipient greeting & name in mock mode', async () => {
  pushLib.resetMockPushStore();
  sentTransportLog.length = 0;

  await pushLib.upsertPushSubscription({
    orgKey: 'mock_pers_org',
    userKey: 'u_p1',
    empKey: 'emp_p1',
    userName: 'Nainaz Fd',
    role: 'Employee',
    subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/pers-1', keys: { p256dh: 'k1', auth: 'a1' } }
  });
  await pushLib.upsertPushSubscription({
    orgKey: 'mock_pers_org',
    userKey: 'u_p2',
    empKey: 'emp_p2',
    userName: 'Atish Dudhal',
    role: 'Employee',
    subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/pers-2', keys: { p256dh: 'k2', auth: 'a2' } }
  });

  const res = await pushLib.sendPushToOrgAudience({
    orgKey: 'mock_pers_org',
    targetType: 'all',
    respectSkipSundays: false,
    personalize: true,
    payload: { title: 'Shift Update', body: 'your Sunday roster is live.' }
  });
  assert.strictEqual(res.sent, 2);
  assert.strictEqual(sentTransportLog.length, 2);
  assert(sentTransportLog.some((x) => /Good (morning|afternoon|evening) Nainaz Fd, your Sunday roster is live\./.test(x.payload.body)));
  assert(sentTransportLog.some((x) => /Good (morning|afternoon|evening) Atish Dudhal, your Sunday roster is live\./.test(x.payload.body)));
});

// =========================================================================
// SECTION 3: Local PostgreSQL + HTTP Routes + ADMS Biometric Integration
// =========================================================================
const hasLocalEnv = loadLocalEnv();
const dbUrl = (process.env.DATABASE_URL || '').trim();
const isSafeLocalPg = Boolean(hasLocalEnv && dbUrl && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1')));

if (!isSafeLocalPg) {
  console.log('\n--- 3. SKIPPING LOCAL POSTGRESQL INTEGRATION (no local .env.local postgres URL found) ---');
} else {
  console.log('\n--- 3. LOCAL POSTGRESQL + HTTP API + BIOMETRIC ADMS INTEGRATION TESTS ---');
  process.env.DB_MODE = 'postgres';

  // Ensure JWT_SECRET exists in local test env
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  }

  const dbMod = await import('../backend/api/_lib/db.js');
  const db = dbMod.default || dbMod;
  const jwtMod = await import('../backend/api/_lib/jwt.js');
  const jwt = jwtMod.default || jwtMod;
  const subHandler = (await import('../backend/api/pwa/subscribe.js')).default;
  const sendHandler = (await import('../backend/api/pwa/send.js')).default;
  const verHandler = (await import('../backend/api/pwa/version.js')).default;
  const pushHandler = (await import('../backend/api/biometrics/push.js')).default;

  const ts = Date.now();
  const testOrg = `test_pwa_org_${ts}`;
  const testSn = `TEST_PWA_SN_${ts}`;
  const testDeviceId = `dev_pwa_${ts}`;
  const testEmpKey = `emp_pwa_${ts}`;
  const testEnroll = `99${String(ts).slice(-5)}`;
  const testAdminUserKey = `u_admin_pwa_${ts}`;
  const testEmpUserKey = `u_emp_pwa_${ts}`;

  // Mount ephemeral HTTP server with exact dev-server request decoration
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, `http://${req.headers.host}`);
    req.query = Object.fromEntries(u.searchParams.entries());
    const pathname = u.pathname;
    if (pathname === '/api/pwa/vapid' || pathname === '/api/pwa/subscribe') return subHandler(req, res);
    if (pathname === '/api/pwa/send') return sendHandler(req, res);
    if (pathname === '/api/pwa/version') return verHandler(req, res);
    if (pathname === '/api/biometrics/push') return pushHandler(req, res);
    res.statusCode = 404;
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Seed isolated local test org, employee, users, and registered ADMS terminal
    await db.query(
      `INSERT INTO organizations (org_key, label, company_profile) VALUES ($1, $2, $3::jsonb)`,
      [testOrg, 'Test PWA Push Org', JSON.stringify({ gracePeriod: 15 })]
    );
    await db.query(
      `INSERT INTO org_employees (org_key, emp_key, sl, punc, name, dept_id, dept_name, loc, shift, doj)
       VALUES ($1, $2, 1, $3, 'Test Push Employee', 'dept-service', 'Service', 'Workshop', '10:00 - 19:00', '2025-01-01')`,
      [testOrg, testEmpKey, testEnroll]
    );
    await db.query(
      `INSERT INTO provisioned_users (user_key, org_key, emp_key, name, phone, punch, role, role_key, location, dept, must_change_password)
       VALUES
         ($1, $2, '', 'Test Admin User', '9000000001', '', 'Admin', 'Admin', 'HQ', 'Admin', FALSE),
         ($3, $2, $4, 'Test Push Employee', '9000000002', $5, 'Employee', 'Employee', 'Workshop', 'Service', FALSE)`,
      [testAdminUserKey, testOrg, testEmpUserKey, testEmpKey, testEnroll]
    );
    await db.query(
      `INSERT INTO biometric_devices (device_id, org_key, device_name, device_type, serial_number, location_name, status)
       VALUES ($1, $2, 'Test Gate Reader', 'zkteco', $3, 'Workshop Gate', 'active')`,
      [testDeviceId, testOrg, testSn]
    );

    const adminToken = jwt.signToken({ sub: testAdminUserKey, org: testOrg, role: 'Admin', name: 'Test Admin User', tokenVersion: 1 }).token;
    const empToken = jwt.signToken({ sub: testEmpUserKey, org: testOrg, role: 'Employee', empKey: testEmpKey, name: 'Test Push Employee', tokenVersion: 1 }).token;

    await testAsync('Unauthenticated requests to /api/pwa/vapid & /api/pwa/subscribe return 401', async () => {
      const r1 = await fetch(`${baseUrl}/api/pwa/vapid`);
      assert.strictEqual(r1.status, 401);
      const r2 = await fetch(`${baseUrl}/api/pwa/subscribe`, { method: 'POST', body: '{}' });
      assert.strictEqual(r2.status, 401);
    });

    await testAsync('GET /api/pwa/vapid returns publicKey without exposing privateKey', async () => {
      const r = await fetch(`${baseUrl}/api/pwa/vapid?orgKey=${testOrg}`, {
        headers: { Authorization: `Bearer ${empToken}` }
      });
      assert.strictEqual(r.status, 200);
      const data = await r.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.configured, true);
      assert(data.publicKey.length > 20);
      assert.strictEqual('privateKey' in data, false);
    });

    const empMobileEp = `https://fcm.googleapis.com/fcm/send/pg-emp-mobile-${ts}`;
    const empDesktopEp = `https://fcm.googleapis.com/fcm/send/pg-emp-desktop-${ts}`;
    const adminEp = `https://fcm.googleapis.com/fcm/send/pg-admin-desktop-${ts}`;

    await testAsync('Employee registers 2 devices and Admin registers 1 device in PostgreSQL', async () => {
      for (const [ep, ua] of [
        [empMobileEp, 'Mozilla/5.0 (Linux; Android 14) Chrome/126'],
        [empDesktopEp, 'Mozilla/5.0 (Windows NT 10.0) Chrome/126']
      ]) {
        const res = await fetch(`${baseUrl}/api/pwa/subscribe`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${empToken}`, 'Content-Type': 'application/json', 'User-Agent': ua },
          body: JSON.stringify({
            orgKey: testOrg,
            skipSundays: false,
            subscription: { endpoint: ep, keys: { p256dh: `p256_${ts}`, auth: `auth_${ts}` } }
          })
        });
        assert.strictEqual(res.status, 200);
        const body = await res.json();
        assert.strictEqual(body.ok, true);
        assert.strictEqual(body.subscription.empKey, testEmpKey);
      }

      const resAdmin = await fetch(`${baseUrl}/api/pwa/subscribe`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgKey: testOrg,
          subscription: { endpoint: adminEp, keys: { p256dh: `p256_adm_${ts}`, auth: `auth_adm_${ts}` } }
        })
      });
      assert.strictEqual(resAdmin.status, 200);
    });

    await testAsync('RBAC blocks Employee from org-wide list (403), sending push (403), and version signal (403)', async () => {
      const rList = await fetch(`${baseUrl}/api/pwa/subscribe?orgKey=${testOrg}&scope=org`, {
        headers: { Authorization: `Bearer ${empToken}` }
      });
      assert.strictEqual(rList.status, 403);

      const rSend = await fetch(`${baseUrl}/api/pwa/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${empToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgKey: testOrg, title: 'Hack', body: 'Test' })
      });
      assert.strictEqual(rSend.status, 403);

      const rVer = await fetch(`${baseUrl}/api/pwa/version`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${empToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgKey: testOrg })
      });
      assert.strictEqual(rVer.status, 403);
    });

    await testAsync('Admin retrieves org subscription status & sends test and announcement push', async () => {
      const rList = await fetch(`${baseUrl}/api/pwa/subscribe?orgKey=${testOrg}&scope=org`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(rList.status, 200);
      const listData = await rList.json();
      assert.strictEqual(listData.count, 3);
      for (const s of listData.subscriptions) {
        assert.strictEqual('p256dh' in s, false);
        assert.strictEqual('auth' in s, false);
        assert.strictEqual('endpoint' in s, false);
        assert.strictEqual('phone' in s, false);
      }

      sentTransportLog.length = 0;
      const rTest = await fetch(`${baseUrl}/api/pwa/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgKey: testOrg, isTest: true, targetType: 'self' })
      });
      assert.strictEqual(rTest.status, 200);
      const testData = await rTest.json();
      assert.strictEqual(testData.sent, 1);
      assert.strictEqual(sentTransportLog.length, 1);
      assert.strictEqual(sentTransportLog[0].endpoint, adminEp);

      sentTransportLog.length = 0;
      const rAnn = await fetch(`${baseUrl}/api/pwa/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgKey: testOrg, targetType: 'all', title: 'Notice', body: 'Workshop briefing at 10 AM' })
      });
      assert.strictEqual(rAnn.status, 200);
      const annData = await rAnn.json();
      assert.strictEqual(annData.sent, 3);
      assert.strictEqual(sentTransportLog.length, 3);
    });

    await testAsync('ADMS Biometric Punch IN triggers async Web Push to all Employee devices & prevents duplicates/double-taps/unmatched', async () => {
      const now = new Date();
      // Create punches within last 4 hours (anchored strictly today so same IST date and >=15m span works 24/7 cleanly!)
      // Wait: to avoid crossing midnight IST during 00:00-02:30 AM, align relative to 2 hours ago within current IST day:
      const istNowMs = now.getTime() + 330 * 60 * 1000;
      const istMidnightUtc = new Date(istNowMs);
      istMidnightUtc.setUTCHours(0, 0, 0, 0);
      const secondsSinceIstMidnight = Math.floor((istNowMs - istMidnightUtc.getTime()) / 1000);

      let inTime;
      let doubleTapTime;
      let outTime;
      if (secondsSinceIstMidnight >= 3 * 3600) {
        // Safe to use -3h for IN, -2h56m for double-tap, -10s for OUT (all within same IST day & within 24h)
        inTime = new Date(now.getTime() - 3 * 3600 * 1000);
        doubleTapTime = new Date(inTime.getTime() + 4 * 60 * 1000);
        outTime = new Date(now.getTime() - 10 * 1000);
      } else {
        // Very early morning IST (<03:00): use start of IST day + 2m for IN, +6m for double-tap, +30m for OUT (still within 24h!)
        const startIstUtcMs = istMidnightUtc.getTime() - 330 * 60 * 1000;
        inTime = new Date(startIstUtcMs + 2 * 60 * 1000);
        doubleTapTime = new Date(startIstUtcMs + 6 * 60 * 1000);
        outTime = new Date(startIstUtcMs + 30 * 60 * 1000);
      }

      const inStr = formatIstDateTimeForAdms(inTime);
      const doubleStr = formatIstDateTimeForAdms(doubleTapTime);
      const outStr = formatIstDateTimeForAdms(outTime);

      // 1. Punch IN via real ADMS push endpoint
      sentTransportLog.length = 0;
      const rIn = await fetch(`${baseUrl}/api/biometrics/push?SN=${testSn}&table=ATTLOG`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `${testEnroll}\t${inStr}\t0\t1`
      });
      assert.strictEqual(rIn.status, 200);
      assert.strictEqual(await rIn.text(), 'OK: 1');

      const deliveredIn = await waitForCondition(() => sentTransportLog.length >= 2);
      assert.strictEqual(deliveredIn, true, 'Punch IN should asynchronously notify both Mobile and Desktop devices');
      const endpointsIn = sentTransportLog.map((x) => x.endpoint).sort();
      assert.deepStrictEqual(endpointsIn, [empDesktopEp, empMobileEp].sort());
      assert.strictEqual(sentTransportLog[0].payload.title, 'Attendance Marked');
      assert(sentTransportLog[0].payload.body.includes('your Punch IN is recorded'));

      // 2. Duplicate ADMS replay of identical Punch IN -> must NOT send duplicates
      sentTransportLog.length = 0;
      const rDup = await fetch(`${baseUrl}/api/biometrics/push?SN=${testSn}&table=ATTLOG`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `${testEnroll}\t${inStr}\t0\t1`
      });
      assert.strictEqual(rDup.status, 200);
      await new Promise((r) => setTimeout(r, 150));
      assert.strictEqual(sentTransportLog.length, 0, 'Duplicate ADMS punch must send 0 notifications');

      // 3. Double-tap (+4 min) -> must NOT falsely fire Punch OUT
      sentTransportLog.length = 0;
      const rTap = await fetch(`${baseUrl}/api/biometrics/push?SN=${testSn}&table=ATTLOG`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `${testEnroll}\t${doubleStr}\t0\t1`
      });
      assert.strictEqual(rTap.status, 200);
      await new Promise((r) => setTimeout(r, 150));
      assert.strictEqual(sentTransportLog.length, 0, 'Double-tap within 15 min must not fire Punch OUT notification');

      // 4. Real Punch OUT (>= 15 min later) -> sends Punch OUT notification to both devices
      sentTransportLog.length = 0;
      const rOut = await fetch(`${baseUrl}/api/biometrics/push?SN=${testSn}&table=ATTLOG`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `${testEnroll}\t${outStr}\t1\t1`
      });
      assert.strictEqual(rOut.status, 200);
      const deliveredOut = await waitForCondition(() => sentTransportLog.length >= 2);
      assert.strictEqual(deliveredOut, true, 'Punch OUT should asynchronously notify both devices');
      assert.strictEqual(sentTransportLog[0].payload.title, 'Punch OUT Successful');
      assert(sentTransportLog[0].payload.body.includes('your Punch OUT has been recorded'));

      // 5. Rejected punches (unregistered terminal / invalid timestamp / pre-DOJ date) send 0 notifications
      sentTransportLog.length = 0;
      const rBadSn = await fetch(`${baseUrl}/api/biometrics/push?SN=UNREGISTERED_${ts}&table=ATTLOG`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `${testEnroll}\t${outStr}\t0\t1`
      });
      assert.strictEqual(rBadSn.status, 403);
      const badText = await rBadSn.text();
      assert(badText.includes('UNREGISTERED_DEVICE'));

      const rInvalid = await fetch(`${baseUrl}/api/biometrics/push?SN=${testSn}&table=ATTLOG`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `${testEnroll}\tINVALID-TIMESTAMP\t0\t1`
      });
      assert.strictEqual(rInvalid.status, 200);

      // Historical / pre-DOJ date for subscribed employee -> ignored without push
      const rPreDoj = await fetch(`${baseUrl}/api/biometrics/push?SN=${testSn}&table=ATTLOG`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `${testEnroll}\t2024-12-01 09:30:00\t0\t1`
      });
      assert.strictEqual(rPreDoj.status, 200);

      await new Promise((r) => setTimeout(r, 150));
      assert.strictEqual(sentTransportLog.length, 0, 'Rejected/invalid/pre-DOJ punches must send 0 notifications');

      // Verify push_notification_deliveries recorded exactly 2 dedup rows (1 IN, 1 OUT)
      const delivRows = await db.select(
        `SELECT dedup_key, event_type, sent_count FROM push_notification_deliveries WHERE org_key = $1 ORDER BY created_at ASC`,
        [testOrg]
      );
      if (delivRows.length !== 2) console.error('Unexpected delivRows:', delivRows);
      assert.strictEqual(delivRows.length, 2);
      assert.strictEqual(delivRows[0].event_type, 'punch_in');
      assert.strictEqual(delivRows[0].sent_count, 2);
      assert.strictEqual(delivRows[1].event_type, 'punch_out');
      assert.strictEqual(delivRows[1].sent_count, 2);

      // 6. 3rd and 4th punches on the same day must NOT repeatedly emit OUT notifications,
      //    while stored attendance_monthly outTime still updates to the latest punch
      sentTransportLog.length = 0;
      const punch3Time = new Date(outTime.getTime() - 5000); // intermediate
      const punch4Time = new Date(outTime.getTime() + 5000); // later than outTime (or still <= now)
      const rPunch3 = await fetch(`${baseUrl}/api/biometrics/push?SN=${testSn}&table=ATTLOG`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: `${testEnroll}\t${formatIstDateTimeForAdms(punch3Time)}\t0\t1\n${testEnroll}\t${formatIstDateTimeForAdms(punch4Time)}\t1\t1`
      });
      assert.strictEqual(rPunch3.status, 200);
      await new Promise((r) => setTimeout(r, 150));
      assert.strictEqual(sentTransportLog.length, 0, '3rd and 4th punches on same day must not send repeated OUT notifications');
    });

    await testAsync('ADMS Multi-punch batch & Overnight shift (22:00 - 06:00) emit exact 1 IN + 1 OUT', async () => {
      const batchEmpKey = `emp_batch_${ts}`;
      const batchEnroll = `88${String(ts).slice(-5)}`;
      const batchEp = `https://fcm.googleapis.com/fcm/send/pg-batch-${ts}`;

      const nightEmpKey = `emp_night_${ts}`;
      const nightEnroll = `77${String(ts).slice(-5)}`;
      const nightEp = `https://fcm.googleapis.com/fcm/send/pg-night-${ts}`;
      const nightShiftId = `shift_night_${ts}`;

      await db.query(
        `INSERT INTO org_shifts (org_key, shift_id, name, start_time, end_time, required_hours, grace_minutes, early_grace_minutes, is_active)
         VALUES ($1, $2, 'Night Shift', '22:00', '06:00', 8.0, 10, 10, TRUE)`,
        [testOrg, nightShiftId]
      );
      await db.query(
        `INSERT INTO org_employees (org_key, emp_key, sl, punc, name, dept_id, dept_name, loc, shift, assigned_shift_id, doj)
         VALUES
           ($1, $2, 2, $3, 'Batch Staff', 'dept-service', 'Service', 'Workshop', '10:00 - 19:00', NULL, '2025-01-01'),
           ($1, $4, 3, $5, 'Night Staff', 'dept-security', 'Security', 'Gate', '22:00 - 06:00', $6, '2025-01-01')`,
        [testOrg, batchEmpKey, batchEnroll, nightEmpKey, nightEnroll, nightShiftId]
      );

      await pushLib.upsertPushSubscription({
        orgKey: testOrg,
        userKey: `u_batch_${ts}`,
        empKey: batchEmpKey,
        userName: 'Batch Staff',
        role: 'Employee',
        subscription: { endpoint: batchEp, keys: { p256dh: 'p256_b', auth: 'auth_b' } }
      });
      await pushLib.upsertPushSubscription({
        orgKey: testOrg,
        userKey: `u_night_${ts}`,
        empKey: nightEmpKey,
        userName: 'Night Staff',
        role: 'Employee',
        subscription: { endpoint: nightEp, keys: { p256dh: 'p256_n', auth: 'auth_n' } }
      });

      const now = new Date();
      const istNowMs = now.getTime() + 330 * 60 * 1000;
      const istMidnightUtc = new Date(istNowMs);
      istMidnightUtc.setUTCHours(0, 0, 0, 0);
      const startIstUtcMs = istMidnightUtc.getTime() - 330 * 60 * 1000;
      const secToday = Math.floor((now.getTime() - startIstUtcMs) / 1000);

      // 4-punch batch on same day (all within last 24h)
      const b1 = secToday >= 5 * 3600 ? new Date(now.getTime() - 5 * 3600 * 1000) : new Date(startIstUtcMs + 60 * 1000);
      const b2 = new Date(b1.getTime() + 60 * 60 * 1000);
      const b3 = new Date(b1.getTime() + 90 * 60 * 1000);
      const b4 = secToday >= 5 * 3600 ? new Date(now.getTime() - 20 * 1000) : new Date(b1.getTime() + 180 * 60 * 1000);

      sentTransportLog.length = 0;
      const rBatch = await fetch(`${baseUrl}/api/biometrics/push?SN=${testSn}&table=ATTLOG`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: [
          `${batchEnroll}\t${formatIstDateTimeForAdms(b1)}\t0\t1`,
          `${batchEnroll}\t${formatIstDateTimeForAdms(b2)}\t1\t1`,
          `${batchEnroll}\t${formatIstDateTimeForAdms(b3)}\t0\t1`,
          `${batchEnroll}\t${formatIstDateTimeForAdms(b4)}\t1\t1`
        ].join('\n')
      });
      assert.strictEqual(rBatch.status, 200);
      const batchSent = await waitForCondition(() => sentTransportLog.filter((x) => x.endpoint === batchEp).length >= 2);
      assert.strictEqual(batchSent, true, '4-punch batch should emit 1 IN and 1 OUT');
      await new Promise((r) => setTimeout(r, 120));
      const batchMsgs = sentTransportLog.filter((x) => x.endpoint === batchEp);
      assert.strictEqual(batchMsgs.length, 2, 'Intermediate 2nd/3rd punches in batch must be ignored');
      assert(batchMsgs.some((m) => m.payload.title === 'Attendance Marked' && m.payload.body.includes('Batch Staff')));
      assert(batchMsgs.some((m) => m.payload.title === 'Punch OUT Successful' && m.payload.body.includes('Batch Staff')));

      // Overnight shift test: yesterday 22:05 IST IN + today morning OUT (when local IST hour < 22)
      if (secToday < 21 * 3600 && secToday >= 30 * 60) {
        const nightIn = new Date(startIstUtcMs - 115 * 60 * 1000); // yesterday 22:05 IST (< 24h old!)
        const morningOut = new Date(Math.min(startIstUtcMs + 350 * 60 * 1000, now.getTime() - 10 * 1000)); // <= 05:50 IST today
        sentTransportLog.length = 0;

        const rNight = await fetch(`${baseUrl}/api/biometrics/push?SN=${testSn}&table=ATTLOG`, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: `${nightEnroll}\t${formatIstDateTimeForAdms(nightIn)}\t0\t1\n${nightEnroll}\t${formatIstDateTimeForAdms(morningOut)}\t1\t1`
        });
        assert.strictEqual(rNight.status, 200);
        const nightSent = await waitForCondition(() => sentTransportLog.filter((x) => x.endpoint === nightEp).length >= 2);
        assert.strictEqual(nightSent, true, 'Overnight shift IN + morning OUT should emit both notifications');
        await new Promise((r) => setTimeout(r, 120));
        const nightMsgs = sentTransportLog.filter((x) => x.endpoint === nightEp);
        assert.strictEqual(nightMsgs.length, 2);
        assert(nightMsgs.some((m) => m.payload.title === 'Attendance Marked' && m.payload.body.includes('Night Staff')));
        assert(nightMsgs.some((m) => m.payload.title === 'Punch OUT Successful' && m.payload.body.includes('Night Staff')));
      }
    });

    await testAsync('PG 410 expired subscription cleanup & Employee DELETE unsubscribe work accurately', async () => {
      mockFailStatusByEndpoint.set(empMobileEp, 410);
      sentTransportLog.length = 0;
      const rSend = await fetch(`${baseUrl}/api/pwa/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgKey: testOrg, targetType: 'employee', targetEmpKey: testEmpKey, title: 'Cleanup', body: 'Check 410' })
      });
      assert.strictEqual(rSend.status, 200);
      const d = await rSend.json();
      assert.strictEqual(d.cleanedUp, 1);
      assert.strictEqual(d.sent, 1);
      mockFailStatusByEndpoint.clear();

      // Confirm PG removed expired mobile endpoint but kept desktop
      const left = await db.select(`SELECT endpoint FROM pwa_push_subscriptions WHERE org_key = $1 AND emp_key = $2`, [testOrg, testEmpKey]);
      assert.strictEqual(left.length, 1);
      assert.strictEqual(left[0].endpoint, empDesktopEp);

      // Employee cannot unsubscribe own device (403); only Admin can manage subscriptions (200)
      const rEmpDel = await fetch(`${baseUrl}/api/pwa/subscribe`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${empToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgKey: testOrg, endpoint: empDesktopEp })
      });
      assert.strictEqual(rEmpDel.status, 403);

      const rDel = await fetch(`${baseUrl}/api/pwa/subscribe`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgKey: testOrg, endpoint: empDesktopEp })
      });
      assert.strictEqual(rDel.status, 200);
      const delJson = await rDel.json();
      assert.strictEqual(delJson.deletedCount, 1);
    });

    await testAsync('Subscribe resolves authoritative org_employees.emp_key by punch when provisioned_users.emp_key is stale', async () => {
      const staleUserKey = `u_stale_${ts}`;
      const staleToken = jwt.signToken({ sub: staleUserKey, org: testOrg, role: 'Employee', name: 'Test Push Employee', tokenVersion: 1 }).token;
      await db.query(
        `INSERT INTO provisioned_users (user_key, org_key, emp_key, name, phone, punch, role, role_key, location, dept, must_change_password)
         VALUES ($1, $2, 'punc_STALE_WRONG', 'Test Push Employee', '9000000099', $3, 'Employee', 'Employee', 'Workshop', 'Service', FALSE)`,
        [staleUserKey, testOrg, testEnroll]
      );

      const staleEp = `https://fcm.googleapis.com/fcm/send/pg-stale-${ts}`;
      const rSub = await fetch(`${baseUrl}/api/pwa/subscribe`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${staleToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgKey: testOrg,
          subscription: { endpoint: staleEp, keys: { p256dh: 'p256_stale', auth: 'auth_stale' } }
        })
      });
      assert.strictEqual(rSub.status, 200);
      const subData = await rSub.json();
      assert.strictEqual(subData.subscription.empKey, testEmpKey, 'Must resolve authoritative empKey via punch instead of stale provisioned_users.emp_key');

      sentTransportLog.length = 0;
      const rSend = await fetch(`${baseUrl}/api/pwa/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgKey: testOrg, targetType: 'employee', targetEmpKey: testEmpKey, title: 'Fixed EmpKey', body: 'Direct staff announcement' })
      });
      assert.strictEqual(rSend.status, 200);
      const sData = await rSend.json();
      assert.strictEqual(sData.sent, 1);
      assert.strictEqual(sentTransportLog.length, 1);
      assert.strictEqual(sentTransportLog[0].endpoint, staleEp);
    });
  } finally {
    // Clean up all synthetic test artifacts from local PG completely
    await db.query(`DELETE FROM push_notification_deliveries WHERE org_key = $1`, [testOrg]).catch(() => {});
    await db.query(`DELETE FROM pwa_push_subscriptions WHERE org_key = $1`, [testOrg]).catch(() => {});
    await db.query(`DELETE FROM audit_logs WHERE org_key = $1`, [testOrg]).catch(() => {});
    await db.query(`DELETE FROM raw_biometric_punches WHERE org_key = $1`, [testOrg]).catch(() => {});
    await db.query(`DELETE FROM attendance_monthly WHERE org_key = $1`, [testOrg]).catch(() => {});
    await db.query(`DELETE FROM biometric_devices WHERE org_key = $1`, [testOrg]).catch(() => {});
    await db.query(`DELETE FROM provisioned_users WHERE org_key = $1`, [testOrg]).catch(() => {});
    await db.query(`DELETE FROM org_employees WHERE org_key = $1`, [testOrg]).catch(() => {});
    await db.query(`DELETE FROM org_shifts WHERE org_key = $1`, [testOrg]).catch(() => {});
    await db.query(`DELETE FROM organizations WHERE org_key = $1`, [testOrg]).catch(() => {});
    await db.closePool().catch(() => {});
    server.close();
  }
}

pushLib.resetWebPushClient();

console.log('\n=================================================');
console.log(`PWA WEB PUSH TEST SUMMARY: ${results.passed.length} Passed, ${results.failed.length} Failed`);
if (results.failed.length > 0) {
  console.error('Failed checks:', results.failed);
  process.exit(1);
}
console.log('=================================================');
