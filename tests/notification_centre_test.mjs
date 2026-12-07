import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

const results = { passed: [], failed: [] };

function test(name, fn) {
  try {
    fn();
    results.passed.push(name);
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    results.failed.push({ name, error: err.message });
    console.error(`  [FAIL] ${name}:`, err.stack || err.message);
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

// =========================================================================
// SECTION 1: Unit Tests — Settings Normalization, Quiet Hours & UI Files
// =========================================================================
console.log('\n--- 1. NOTIFICATION CENTRE UNIT & STATIC CHECKS ---');

loadLocalEnv();
if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
  const keys = webpush.generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = 'mailto:alerts@yashhonda.com';
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_nc_jwt_secret_' + crypto.randomBytes(8).toString('hex');

const db = require('../backend/api/_lib/db');
const jwt = require('../backend/api/_lib/jwt');
const pushLib = require('../backend/api/_lib/push-notifications');
const nc = require('../backend/api/_lib/notification-centre');
const subHandler = require('../backend/api/pwa/subscribe');
const sendHandler = require('../backend/api/pwa/send');
const notifHandler = require('../backend/api/pwa/notifications');
const ingestHandler = require('../backend/api/ingest');

test('Navigation & AdminPanel expose notification-centre tab with Admin-only gating', () => {
  const navSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'src', 'utils', 'navigationRegistry.js'), 'utf8');
  const adminSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'src', 'pages', 'AdminPanelPage.jsx'), 'utf8');
  const swSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'public', 'sw.js'), 'utf8');
  assert(navSrc.includes("id: 'notification-centre'"));
  assert(navSrc.includes('adminOnly: true'));
  assert(adminSrc.includes("effectiveAdminTab === 'notification-centre' && isSovereign"));
  assert(swSrc.includes('PUSH_NAVIGATE'));
  const tabSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'src', 'components', 'admin', 'NotificationCentreTab.jsx'), 'utf8');
  assert(tabSrc.includes('Array.isArray(allRosterEmployees)'));
  assert(tabSrc.includes("{ value: '/?view=home', label: 'Dashboard Home' }"));
  assert(tabSrc.includes("{ value: '/?view=emp', label: 'Employee Portal' }"));
  assert(!tabSrc.includes('CEO Executive Overview'));
  assert(!tabSrc.includes('Attendance Register'));
  assert(!tabSrc.includes('Setup Rules'));
  assert(tabSrc.includes('.nc-rule-row') && tabSrc.includes('justify-content: space-between;'));
});

test('normalizeNotificationSettings preserves WhatsApp paused state and clamps inputs', () => {
  const out = nc.normalizeNotificationSettings({
    criteria: {
      lateArrival: { enabled: false },
      lateStreak: { enabled: true, threshold: 99 },
      absentToday: { enabled: true }
    },
    adminAlerts: {
      whatsappDisconnected: true, // Should remain false while WhatsApp integration is paused
      attendanceUploaded: false,
      lockWarning: true
    },
    schedule: {
      triggerMode: 'scheduled_time',
      delayMinutes: 9999,
      scheduledTimeIst: '19:45',
      skipSundaysHolidays: true,
      quietHoursEnabled: true,
      quietStartIst: '21:00',
      quietEndIst: '08:00'
    }
  });
  assert.strictEqual(out.criteria.lateArrival.enabled, false);
  assert.strictEqual(out.criteria.lateStreak.threshold, 31);
  assert.strictEqual(out.criteria.absentToday.enabled, true);
  assert.strictEqual(out.adminAlerts.whatsappDisconnected, false);
  assert.strictEqual(out.adminAlerts.attendanceUploaded, false);
  assert.strictEqual(out.schedule.triggerMode, 'scheduled_time');
  assert.strictEqual(out.schedule.delayMinutes, 720);
  assert.strictEqual(out.schedule.skipSundaysHolidays, true);
});

test('isWithinQuietHours handles overnight IST range (21:00 -> 08:00)', () => {
  const sched = { quietHoursEnabled: true, quietStartIst: '21:00', quietEndIst: '08:00' };
  // 21:30 IST = 16:00 UTC
  assert.strictEqual(nc.isWithinQuietHours(sched, new Date('2026-12-08T16:00:00Z')), true);
  // 07:30 IST = 02:00 UTC
  assert.strictEqual(nc.isWithinQuietHours(sched, new Date('2026-12-08T02:00:00Z')), true);
  // 08:05 IST = 02:35 UTC
  assert.strictEqual(nc.isWithinQuietHours(sched, new Date('2026-12-08T02:35:00Z')), false);
  // 14:00 IST = 08:30 UTC
  assert.strictEqual(nc.isWithinQuietHours(sched, new Date('2026-12-08T08:30:00Z')), false);
  // Disabled quiet hours
  assert.strictEqual(nc.isWithinQuietHours({ ...sched, quietHoursEnabled: false }, new Date('2026-12-08T16:00:00Z')), false);
});

// =========================================================================
// SECTION 2: Live PostgreSQL + HTTP API + Scheduler Integration Tests
// =========================================================================
console.log('\n--- 2. LIVE POSTGRES + API + AUTO RULES INTEGRATION TESTS ---');

const dbHealth = await db.checkDbHealth();
if (!dbHealth.ok || db.getDatabaseMode() !== 'postgres') {
  console.error('Local Postgres unavailable; cannot run Notification Centre E2E tests:', dbHealth);
  process.exit(1);
}

const sentLog = [];
pushLib.setWebPushClient({
  sendNotification: async (subscription, rawPayload) => {
    sentLog.push({
      endpoint: subscription.endpoint,
      payload: JSON.parse(rawPayload)
    });
    return { statusCode: 201 };
  }
});

const ts = Date.now();
const testOrg = `test_nc_org_${ts}`;
const istNow = nc.getIstClockNow(new Date());
const todayKey = String(istNow.dayNum);
const activeDayStr = istNow.dateIso;

const empActiveLateKey = `emp_nc_late_${ts}`;
const empActiveAltKey = `emp_nc_alt_${ts}`;
const empTerminatedKey = `emp_nc_term_${ts}`;

const adminUserKey = `u_nc_admin_${ts}`;
const ownerUserKey = `u_nc_owner_${ts}`;
const hrUserKey = `u_nc_hr_${ts}`;
const empLateUserKey = `u_nc_emp1_${ts}`;
const empAltUserKey = `u_nc_emp2_${ts}`;
const empTermUserKey = `u_nc_emp3_${ts}`;

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  req.query = Object.fromEntries(u.searchParams.entries());
  const pathname = u.pathname;
  if (pathname === '/api/pwa/vapid' || pathname === '/api/pwa/subscribe') return subHandler(req, res);
  if (pathname === '/api/pwa/send') return sendHandler(req, res);
  if (pathname === '/api/pwa/notifications') return notifHandler(req, res);
  if (pathname === '/api/ingest') return ingestHandler(req, res);
  res.statusCode = 404;
  res.end('Not found');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

try {
  // Seed test organization with existing attendance_rules to verify merge preservation
  await db.query(
    `INSERT INTO organizations (org_key, label, company_profile)
     VALUES ($1, 'Notification Centre Test Org', $2::jsonb)`,
    [testOrg, JSON.stringify({ attendance_rules: { lateGraceMinutes: 10, waiveGraceUnderThreshold: true } })]
  );

  // Seed active & terminated employees
  await db.query(
    `INSERT INTO org_employees (org_key, emp_key, sl, punc, name, dept_id, dept_name, loc, shift, doj, extra_meta)
     VALUES
       ($1, $2, 1, '8001', 'Rohan Late Emp', 'dept-sales', 'Sales', 'Redwing', '09:30 - 18:30', '2025-01-01', '{}'::jsonb),
       ($1, $3, 2, '8002', 'Priya HalfDay Emp', 'dept-service', 'Service', 'Bigwing', '09:30 - 18:30', '2025-01-01', '{}'::jsonb),
       ($1, $4, 3, '8003', 'Terminated Ex Emp', 'dept-sales', 'Sales', 'Redwing', '09:30 - 18:30', '2025-01-01', '{"status":"inactive","terminated":true}'::jsonb)`,
    [testOrg, empActiveLateKey, empActiveAltKey, empTerminatedKey]
  );

  await db.query(
    `INSERT INTO provisioned_users (user_key, org_key, emp_key, name, phone, punch, role, role_key, location, dept, must_change_password)
     VALUES
       ($1, $7, '', 'Test Admin', '9111111101', '', 'Admin', 'Admin', 'Bigwing', 'Admin', FALSE),
       ($2, $7, '', 'Test Owner', '9111111102', '', 'Owner', 'Owner', 'Redwing', 'Management', FALSE),
       ($3, $7, '', 'Test HR', '9111111103', '', 'HR', 'HR', 'Bigwing', 'HR', FALSE),
       ($4, $7, $8, 'Rohan Late Emp', '9111111104', '8001', 'Employee', 'Employee', 'Redwing', 'Sales', FALSE),
       ($5, $7, $9, 'Priya HalfDay Emp', '9111111105', '8002', 'Employee', 'Employee', 'Bigwing', 'Service', FALSE),
       ($6, $7, $10, 'Terminated Ex Emp', '9111111106', '8003', 'Employee', 'Employee', 'Redwing', 'Sales', FALSE)`,
    [adminUserKey, ownerUserKey, hrUserKey, empLateUserKey, empAltUserKey, empTermUserKey, testOrg, empActiveLateKey, empActiveAltKey, empTerminatedKey]
  );

  // Seed monthly attendance records:
  // empActiveLateKey: Late Streak >= 3 in month + LT-12 today
  const lateDaysObj = { '1': 'LT-8', '2': 'LT-9', [todayKey]: 'LT-12' };
  if (Number(todayKey) <= 2) {
    // Ensure >= 3 distinct late days up to dayNum or on other days up to today
    delete lateDaysObj['1'];
    delete lateDaysObj['2'];
    lateDaysObj[todayKey] = 'LT-12';
  }
  const lateDetailObj = { [todayKey]: { inTime: '10:21', outTime: '19:00', status: 'LT-12' } };

  await db.query(
    `INSERT INTO attendance_monthly (org_key, emp_key, year, month_idx, days, day_details, stats, is_locked)
     VALUES
       ($1, $2, $5, $6, $7::jsonb, $8::jsonb, '{}'::jsonb, FALSE),
       ($1, $3, $5, $6, $9::jsonb, $10::jsonb, '{}'::jsonb, FALSE),
       ($1, $4, $5, $6, $11::jsonb, '{}'::jsonb, '{}'::jsonb, FALSE)`,
    [
      testOrg,
      empActiveLateKey,
      empActiveAltKey,
      empTerminatedKey,
      istNow.year,
      istNow.monthIdx,
      JSON.stringify(lateDaysObj),
      JSON.stringify(lateDetailObj),
      JSON.stringify({ [todayKey]: 'HD' }),
      JSON.stringify({ [todayKey]: { inTime: '09:30', outTime: '14:00', status: 'HD' } }),
      JSON.stringify({ [todayKey]: 'LT-25' })
    ]
  );

  const adminToken = jwt.signToken({ sub: adminUserKey, org: testOrg, role: 'Admin', name: 'Test Admin', tokenVersion: 1 }).token;
  const ownerToken = jwt.signToken({ sub: ownerUserKey, org: testOrg, role: 'Owner', name: 'Test Owner', tokenVersion: 1 }).token;
  const hrToken = jwt.signToken({ sub: hrUserKey, org: testOrg, role: 'HR', name: 'Test HR', tokenVersion: 1 }).token;
  const empLateToken = jwt.signToken({ sub: empLateUserKey, org: testOrg, role: 'Employee', empKey: empActiveLateKey, name: 'Rohan Late Emp', tokenVersion: 1 }).token;
  const empAltToken = jwt.signToken({ sub: empAltUserKey, org: testOrg, role: 'Employee', empKey: empActiveAltKey, name: 'Priya HalfDay Emp', tokenVersion: 1 }).token;

  const epAdmin = `https://fcm.googleapis.com/fcm/send/nc-admin-${ts}`;
  const epOwner = `https://fcm.googleapis.com/fcm/send/nc-owner-${ts}`;
  const epHr = `https://fcm.googleapis.com/fcm/send/nc-hr-${ts}`;
  const epEmpLate = `https://fcm.googleapis.com/fcm/send/nc-emp1-${ts}`;
  const epEmpAlt = `https://fcm.googleapis.com/fcm/send/nc-emp2-${ts}`;
  const epEmpTerm = `https://fcm.googleapis.com/fcm/send/nc-emp3-${ts}`;

  for (const [tok, ep] of [
    [adminToken, epAdmin],
    [ownerToken, epOwner],
    [hrToken, epHr],
    [empLateToken, epEmpLate],
    [empAltToken, epEmpAlt]
  ]) {
    const r = await fetch(`${baseUrl}/api/pwa/subscribe`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: testOrg, subscription: { endpoint: ep, keys: { p256dh: 'p256_nc', auth: 'auth_nc' } } })
    });
    assert.strictEqual(r.status, 200);
  }

  // Directly seed terminated employee subscription to confirm exclusion works even with stale subscription row
  await db.query(
    `INSERT INTO pwa_push_subscriptions (sub_key, org_key, user_key, emp_key, user_name, role, dept, loc, endpoint, p256dh, auth, skip_sundays)
     VALUES ($1, $2, $3, $4, 'Terminated Ex Emp', 'Employee', 'Sales', 'Redwing', $5, 'p256_term', 'auth_term', FALSE)`,
    [`sub_term_${ts}`, testOrg, empTermUserKey, empTerminatedKey, epEmpTerm]
  );

  await testAsync('RBAC blocks Employee and HR from GET/PUT/POST /api/pwa/notifications (403) while Owner/Admin succeed', async () => {
    for (const tok of [empLateToken, hrToken]) {
      const rGet = await fetch(`${baseUrl}/api/pwa/notifications?orgKey=${testOrg}`, { headers: { Authorization: `Bearer ${tok}` } });
      assert.strictEqual(rGet.status, 403);
      const rPut = await fetch(`${baseUrl}/api/pwa/notifications`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgKey: testOrg, criteria: { lateArrival: { enabled: false } } })
      });
      assert.strictEqual(rPut.status, 403);
      const rPost = await fetch(`${baseUrl}/api/pwa/notifications`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgKey: testOrg, action: 'send_criterion', criterion: 'lateArrival' })
      });
      assert.strictEqual(rPost.status, 403);
    }

    const rOwner = await fetch(`${baseUrl}/api/pwa/notifications?orgKey=${testOrg}`, {
      headers: { Authorization: `Bearer ${ownerToken}` }
    });
    assert.strictEqual(rOwner.status, 200);
    const data = await rOwner.json();
    assert.strictEqual(data.ok, true);
    assert.strictEqual(data.settings.criteria.lateArrival.enabled, true);
    assert.strictEqual(data.settings.adminAlerts.whatsappDisconnected, false);
  });

  await testAsync('PUT /api/pwa/notifications saves criteria & schedule while preserving attendance_rules', async () => {
    const rPut = await fetch(`${baseUrl}/api/pwa/notifications`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: testOrg,
        criteria: {
          lateArrival: { enabled: false },
          lateStreak: { enabled: true, threshold: istNow.dayNum >= 3 ? 3 : 1 },
          absentToday: { enabled: true },
          earlyLogout: { enabled: false },
          halfDay: { enabled: true }
        },
        adminAlerts: {
          whatsappDisconnected: true, // must stay false
          attendanceUploaded: true,
          lockWarning: true
        },
        schedule: {
          triggerMode: 'after_update_delay',
          delayMinutes: 10,
          scheduledTimeIst: '20:30',
          skipSundaysHolidays: false,
          quietHoursEnabled: false
        }
      })
    });
    assert.strictEqual(rPut.status, 200);
    const body = await rPut.json();
    assert.strictEqual(body.settings.criteria.lateArrival.enabled, false);
    assert.strictEqual(body.settings.adminAlerts.whatsappDisconnected, false);
    assert.strictEqual(body.settings.schedule.quietHoursEnabled, false);

    // Check attendance_rules in organizations table was preserved untouched
    const orgRow = await db.queryOne('SELECT company_profile FROM organizations WHERE org_key = $1', [testOrg]);
    assert.strictEqual(orgRow.company_profile.attendance_rules.lateGraceMinutes, 10);
  });

  await testAsync('Broadcast supports Specific Location and Admins Only audiences with Open Page url & High Priority', async () => {
    sentLog.length = 0;
    const rLoc = await fetch(`${baseUrl}/api/pwa/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: testOrg,
        targetType: 'location',
        targetLocation: 'Redwing',
        title: 'Redwing Safety Brief',
        body: 'Morning huddle at 09:45 AM.',
        url: '/?view=attendance',
        requireInteraction: true
      })
    });
    assert.strictEqual(rLoc.status, 200);
    const locRes = await rLoc.json();
    // Redwing active users: Owner (Redwing) + Rohan Late Emp (Redwing); Terminated Ex Emp must be excluded!
    assert.strictEqual(locRes.sent, 2);
    const sentEps = sentLog.map((x) => x.endpoint).sort();
    assert.deepStrictEqual(sentEps, [epEmpLate, epOwner].sort());
    assert.strictEqual(sentLog[0].payload.data.url, '/?view=attendance');
    assert.strictEqual(sentLog[0].payload.requireInteraction, true);

    sentLog.length = 0;
    const rAliasTest = await fetch(`${baseUrl}/api/pwa/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: testOrg,
        targetType: 'location',
        targetLocation: 'RW',
        title: 'RW Alias Brief',
        body: 'Matches Redwing subscribers'
      })
    });
    assert.strictEqual(rAliasTest.status, 200);
    const aliasData = await rAliasTest.json();
    assert.strictEqual(aliasData.sent, 2);

    sentLog.length = 0;
    const rAdm = await fetch(`${baseUrl}/api/pwa/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: testOrg,
        targetType: 'admins',
        title: 'Admins Broadcast',
        body: 'Only Admins & Owners should receive this.'
      })
    });
    assert.strictEqual(rAdm.status, 200);
    const admRes = await rAdm.json();
    assert.strictEqual(admRes.sent, 2);
    assert.deepStrictEqual(sentLog.map((x) => x.endpoint).sort(), [epAdmin, epOwner].sort());
    assert.strictEqual(sentLog.some((x) => x.endpoint === epHr || x.endpoint === epEmpLate), false);
  });

  await testAsync('Manual Send Now delivers Late Arrival, Late Streak (Employee + Admins Only), and Half Day accurately', async () => {
    sentLog.length = 0;
    // Send Now for Late Arrival
    const rLate = await fetch(`${baseUrl}/api/pwa/notifications`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: testOrg, action: 'send_criterion', criterion: 'lateArrival' })
    });
    assert.strictEqual(rLate.status, 200);
    const dLate = await rLate.json();
    assert.strictEqual(dLate.matchedCount, 1);
    assert.strictEqual(dLate.sent, 1);
    assert.strictEqual(sentLog[0].endpoint, epEmpLate);
    assert(sentLog[0].payload.body.includes('LT-12'));

    // Send Now for Late Streak -> must notify Rohan AND Admin+Owner (NOT HR!)
    sentLog.length = 0;
    const rStreak = await fetch(`${baseUrl}/api/pwa/notifications`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: testOrg, action: 'send_criterion', criterion: 'lateStreak' })
    });
    assert.strictEqual(rStreak.status, 200);
    const dStreak = await rStreak.json();
    assert.strictEqual(dStreak.matchedCount, 1);
    assert.strictEqual(dStreak.sent, 3); // emp + Admin + Owner
    assert.deepStrictEqual(sentLog.map((x) => x.endpoint).sort(), [epEmpLate, epAdmin, epOwner].sort());
    assert.strictEqual(sentLog.some((x) => x.endpoint === epHr), false);

    // Send Now for Half Day -> notifies Priya
    sentLog.length = 0;
    const rHd = await fetch(`${baseUrl}/api/pwa/notifications`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: testOrg, action: 'send_criterion', criterion: 'halfDay' })
    });
    assert.strictEqual(rHd.status, 200);
    const dHd = await rHd.json();
    assert.strictEqual(dHd.matchedCount, 1);
    assert.strictEqual(dHd.sent, 1);
    assert.strictEqual(sentLog[0].endpoint, epEmpAlt);
  });

  await testAsync('Unselected auto-rules STOP automatically; enabled rules fire once per day respecting Quiet Hours', async () => {
    // Step A: lateArrival is currently DISABLED (false) in saved settings
    sentLog.length = 0;
    const autoOff = await nc.evaluateAndDispatchCriterion({
      orgKey: testOrg,
      criterion: 'lateArrival',
      mode: 'auto'
    });
    assert.strictEqual(autoOff.skipped, true);
    assert.strictEqual(autoOff.reason, 'rule_disabled');
    assert.strictEqual(sentLog.length, 0);

    // Step B: Enable lateArrival + Quiet Hours spanning our synthetic timestamps
    await nc.saveNotificationSettings(testOrg, {
      criteria: { lateArrival: { enabled: true } },
      schedule: { quietHoursEnabled: true, quietStartIst: '21:00', quietEndIst: '08:00' }
    }, 'TestAdmin');

    // Synthetic timestamp at 22:00 IST (16:30 UTC on current day) -> suppressed by Quiet Hours
    const quietDate = new Date(`${activeDayStr}T16:30:00Z`);
    const qRes = await nc.evaluateAndDispatchCriterion({
      orgKey: testOrg,
      criterion: 'lateArrival',
      mode: 'auto',
      nowDate: quietDate
    });
    assert.strictEqual(qRes.skipped, true);
    assert.strictEqual(qRes.reason, 'quiet_hours');
    assert.strictEqual(sentLog.length, 0);

    // Disable Quiet Hours and allow auto run -> fires ONCE, second auto run is idempotent!
    await nc.saveNotificationSettings(testOrg, {
      schedule: { quietHoursEnabled: false, triggerMode: 'after_update_delay', delayMinutes: 10, skipSundaysHolidays: false }
    }, 'TestAdmin');

    const autoOn1 = await nc.evaluateAndDispatchCriterion({
      orgKey: testOrg,
      criterion: 'lateArrival',
      mode: 'auto',
      targetDateIso: activeDayStr
    });
    assert.strictEqual(autoOn1.sent, 1);
    assert.strictEqual(sentLog.length, 1);
    assert.strictEqual(sentLog[0].endpoint, epEmpLate);

    sentLog.length = 0;
    const autoOnDup = await nc.evaluateAndDispatchCriterion({
      orgKey: testOrg,
      criterion: 'lateArrival',
      mode: 'auto',
      targetDateIso: activeDayStr
    });
    assert.strictEqual(autoOnDup.sent, 0);
    assert.strictEqual(sentLog.length, 0);
  });

  await testAsync('after_update_delay scheduler triggers enabled rules only after delayMinutes has elapsed', async () => {
    // Enable earlyLogout rule for Priya on todayKey + set delayMinutes = 10
    await db.query(
      `UPDATE attendance_monthly SET days = $3::jsonb WHERE org_key = $1 AND emp_key = $2`,
      [testOrg, empActiveAltKey, JSON.stringify({ [todayKey]: 'EG-18' })]
    );
    await nc.saveNotificationSettings(testOrg, {
      criteria: {
        lateArrival: { enabled: false },
        lateStreak: { enabled: false },
        absentToday: { enabled: false },
        earlyLogout: { enabled: true },
        halfDay: { enabled: false }
      },
      schedule: { triggerMode: 'after_update_delay', delayMinutes: 10, skipSundaysHolidays: false, quietHoursEnabled: false }
    }, 'TestAdmin');

    const nowMs = Date.now();
    // Update happened 3 minutes ago (< 10 mins) -> must NOT send yet
    await nc.recordAttendanceActivity(testOrg, new Date(nowMs - 3 * 60_000).toISOString());
    sentLog.length = 0;
    await nc.processScheduledAutoAlerts(new Date(nowMs));
    assert.strictEqual(sentLog.length, 0, 'Must wait until full 10-minute delay has passed');

    // Update happened 12 minutes ago (>= 10 mins) -> must send earlyLogout to Priya
    await nc.recordAttendanceActivity(testOrg, new Date(nowMs - 12 * 60_000).toISOString());
    await nc.processScheduledAutoAlerts(new Date(nowMs));
    assert.strictEqual(sentLog.length, 1);
    assert.strictEqual(sentLog[0].endpoint, epEmpAlt);
    assert(sentLog[0].payload.body.includes('EG-18'));
  });

  await testAsync('POST /api/ingest & lockWarning Admin System Alerts notify Admins ONLY (not HR/Employee)', async () => {
    sentLog.length = 0;
    const rIngest = await fetch(`${baseUrl}/api/ingest`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: testOrg,
        mode: 'manual',
        fileName: 'Test_Upload.xlsx',
        year: istNow.year,
        monthIdx: istNow.monthIdx,
        employees: []
      })
    });
    assert.strictEqual(rIngest.status, 200);
    assert.deepStrictEqual(sentLog.map((x) => x.endpoint).sort(), [epAdmin, epOwner].sort());
    assert.strictEqual(sentLog.some((x) => x.endpoint === epHr || x.endpoint === epEmpLate), false);

    // Disable lockWarning -> must suppress; Enable -> notifies Admins only
    await nc.saveNotificationSettings(testOrg, { adminAlerts: { lockWarning: false } }, 'TestAdmin');
    sentLog.length = 0;
    const lockDisabled = await nc.dispatchAdminSystemAlert({
      orgKey: testOrg,
      alertKey: 'lockWarning',
      title: '14-Day Lock Warning',
      body: 'Should be skipped when unchecked'
    });
    assert.strictEqual(lockDisabled.skipped, true);
    assert.strictEqual(sentLog.length, 0);

    await nc.saveNotificationSettings(testOrg, { adminAlerts: { lockWarning: true } }, 'TestAdmin');
    const lockEnabled = await nc.dispatchAdminSystemAlert({
      orgKey: testOrg,
      alertKey: 'lockWarning',
      title: '14-Day Lock Warning',
      body: 'Period nearing 14-day retention lock',
      dedupKey: `test_lock:${ts}`
    });
    assert.strictEqual(lockEnabled.sent, 2);
    assert.deepStrictEqual(sentLog.map((x) => x.endpoint).sort(), [epAdmin, epOwner].sort());

    // GET /api/pwa/notifications returns recent push logs sorted latest first
    const rGetAfter = await fetch(`${baseUrl}/api/pwa/notifications?orgKey=${testOrg}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(rGetAfter.status, 200);
    const getBody = await rGetAfter.json();
    assert(Array.isArray(getBody.logs) && getBody.logs.length >= 4);
  });
} finally {
  await db.query(`DELETE FROM push_notification_deliveries WHERE org_key = $1`, [testOrg]).catch(() => {});
  await db.query(`DELETE FROM pwa_push_subscriptions WHERE org_key = $1`, [testOrg]).catch(() => {});
  await db.query(`DELETE FROM audit_logs WHERE org_key = $1`, [testOrg]).catch(() => {});
  await db.query(`DELETE FROM attendance_monthly WHERE org_key = $1`, [testOrg]).catch(() => {});
  await db.query(`DELETE FROM provisioned_users WHERE org_key = $1`, [testOrg]).catch(() => {});
  await db.query(`DELETE FROM org_employees WHERE org_key = $1`, [testOrg]).catch(() => {});
  await db.query(`DELETE FROM organizations WHERE org_key = $1`, [testOrg]).catch(() => {});
  await db.closePool().catch(() => {});
  server.close();
}

pushLib.resetWebPushClient();

console.log('\n====================================================');
console.log(`NOTIFICATION CENTRE TEST SUMMARY: ${results.passed.length} Passed, ${results.failed.length} Failed`);
if (results.failed.length > 0) {
  console.error('Failed checks:', results.failed);
  process.exit(1);
}
console.log('====================================================');
