import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { createRequire } from 'module';
import { createBridgeService } from '../whatsapp-bridge/index.js';

const require = createRequire(import.meta.url);

process.env.DB_MODE = 'mock';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_wa_e2e_secret_' + crypto.randomBytes(8).toString('hex');
process.env.WHATSAPP_BRIDGE_SECRET = 'test_wa_e2e_bridge_secret_123';

const jwt = require('../backend/api/_lib/jwt');
const waLib = require('../backend/api/_lib/whatsapp-bridge');
const statusHandler = require('../backend/api/whatsapp/status');
const qrHandler = require('../backend/api/whatsapp/qr');
const configHandler = require('../backend/api/whatsapp/config');
const sendHandler = require('../backend/api/whatsapp/send');
const logsHandler = require('../backend/api/whatsapp/logs');
const prefHandler = require('../backend/api/whatsapp/preference');
const sessionSyncHandler = require('../backend/api/whatsapp/session-sync');

const results = { passed: [], failed: [] };

async function runTest(name, fn) {
  try {
    await fn();
    results.passed.push(name);
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    results.failed.push({ name, error: err.stack || err.message });
    console.error(`  [FAIL] ${name}:`, err.stack || err.message);
  }
}

async function startBackendTestServer() {
  const routes = {
    '/api/whatsapp/status': statusHandler,
    '/api/whatsapp/qr': qrHandler,
    '/api/whatsapp/config': configHandler,
    '/api/whatsapp/send': sendHandler,
    '/api/whatsapp/logs': logsHandler,
    '/api/whatsapp/preference': prefHandler,
    '/api/whatsapp/session-sync': sessionSyncHandler
  };

  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    req.query = Object.fromEntries(u.searchParams.entries());
    const h = routes[pathname];
    if (!h) {
      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false, error: 'Not found' }));
      return;
    }
    await h(req, res);
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  return {
    server: srv,
    baseUrl: `http://127.0.0.1:${srv.address().port}`
  };
}

function jidToDigits(jid) {
  return String(jid || '').split('@')[0].replace(/\D/g, '');
}

console.log('\n--- WHATSAPP TRIGGERS SCREEN FULL END-TO-END TESTS ---');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yh-wa-trigger-e2e-'));
const authDir = path.join(tempDir, 'auth');
const dataDir = path.join(tempDir, 'data');

let backendServerInfo = null;
let bridge = null;

try {
  waLib.resetMockWhatsAppStore();
  backendServerInfo = await startBackendTestServer();
  const baseUrl = backendServerInfo.baseUrl;

  const sentMessages = [];
  let emitQrFirst = true;

  bridge = createBridgeService({
    port: 0,
    bridgeSecret: process.env.WHATSAPP_BRIDGE_SECRET,
    backendSyncUrl: `${baseUrl}/api/whatsapp/session-sync`,
    sessionKey: 'e2e-session',
    minIntervalMs: 25,
    maxJitterMs: 5,
    dailyMaxMessages: 100,
    typingSimulationMs: 0,
    authDir,
    dataDir,
    enableScheduler: false,
    socketFactory: async ({ authDir: dir, onQr, onOpen }) => {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'creds.json'), JSON.stringify({ me: { id: '919425652018:1@s.whatsapp.net' } }));
      if (emitQrFirst) {
        onQr('2@e2e-qr-yash-honda');
      } else {
        onOpen('919425652018');
      }
      return {
        user: { id: '919425652018:1@s.whatsapp.net' },
        sendPresenceUpdate: async () => {},
        sendMessage: async (jid, content) => {
          const msgId = `WA-MSG-${sentMessages.length + 1}`;
          sentMessages.push({ jid, digits: jidToDigits(jid), text: content.text, msgId });
          return { key: { id: msgId } };
        },
        logout: async () => {},
        end: () => {}
      };
    }
  });

  const bridgePort = await bridge.start({ autoConnect: false });
  process.env.WA_BRIDGE_URL = `http://127.0.0.1:${bridgePort}`;

  const adminToken = jwt.signToken({
    sub: 'admin_e2e',
    org: 'yashhonda',
    role: 'Admin',
    name: 'Suyash Admin',
    phone: '9900000001'
  }).token;

  const managerToken = jwt.signToken({
    sub: 'mgr_e2e',
    org: 'yashhonda',
    role: 'Manager',
    name: 'Manager User',
    phone: '9900000002'
  }).token;

  const employeeToken = jwt.signToken({
    sub: 'emp_late',
    org: 'yashhonda',
    role: 'Employee',
    name: 'Rohan Kulkarni',
    phone: '9811111111'
  }).token;

  const noPhoneToken = jwt.signToken({
    sub: 'emp_nophone',
    org: 'yashhonda',
    role: 'Employee',
    name: 'No Phone Staff',
    phone: ''
  }).token;

  const api = async (endpoint, { method = 'GET', token = adminToken, body } = {}) => {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  };

  await runTest('1. Frontend UI contracts & safe zero-active/no-phone edge guards are wired cleanly', () => {
    const tabSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend/src/components/admin/WhatsAppTab.jsx'), 'utf8');
    for (const expected of [
      'Predefined Notification Criteria',
      'Trigger Timing &amp; Delivery Schedule',
      'Delay Between Messages (sec)',
      'delaySeconds',
      'triggerActive',
      'Announcements / Broadcasts',
      'Live WhatsApp Dispatch Log',
      'Send Real Test to Your Mobile',
      'Saved Triggers',
      'wa-saved-triggers-card',
      'handleDeleteTrigger',
      'lateArrival',
      'lateStreak',
      'absentToday',
      'earlyLogout',
      'halfDay',
      'attendanceUploaded',
      'lockWarning',
      'after_update_delay',
      'immediate',
      'scheduled_time',
      'skipSundaysHolidays',
      'quietHoursEnabled',
      'subscriberStats.total > 0 ? subscriberStats.active : activeStaff.length',
      'hasQueuedMessages'
    ]) {
      assert(tabSrc.includes(expected), `Missing expected UI feature/contract in WhatsAppTab.jsx: ${expected}`);
    }
    assert(!tabSrc.includes('Admin System Alerts'), 'Admin System Alerts box must be removed from WhatsAppTab.jsx UI');
    assert(!tabSrc.includes('Skip Sundays / Holidays'), 'Skip Sundays / Holidays box must be removed from WhatsAppTab.jsx UI');
    assert(!tabSrc.includes('Quiet Hours (Do Not Disturb)'), 'Quiet Hours (Do Not Disturb) box must be removed from WhatsAppTab.jsx UI');

    const essSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'src', 'pages', 'EmployeePortalPage.jsx'), 'utf8');
    assert(!essSrc.includes('<WhatsAppAlertsControlCard'), 'Employee Portal must not show WhatsApp toggle');
    assert(!essSrc.includes('<PushNotificationsControlCard'), 'Employee Portal must not show Push toggle');
    assert(essSrc.includes('ensureDefaultBrowserPushNotifications'), 'Employee Portal must ensure default push registration');
  });

  await runTest('2. Session lifecycle: QR scan -> Connected -> Disconnect -> Re-link works end-to-end', async () => {
    // Unconnected QR fetch returns PNG QR code
    const qr1 = await api('/api/whatsapp/qr?orgKey=yashhonda');
    assert.strictEqual(qr1.status, 200);
    assert.strictEqual(qr1.json.status, 'SCAN_QR_CODE');
    assert(qr1.json.qrDataUrl && qr1.json.qrDataUrl.startsWith('data:image/png;base64,'));

    // Simulate scan completing + session start -> WORKING
    emitQrFirst = false;
    await api('/api/whatsapp/qr', { method: 'POST', body: { orgKey: 'yashhonda', action: 'logout' } });
    await new Promise((r) => setTimeout(r, 850));

    const stConnected = await api('/api/whatsapp/status?orgKey=yashhonda');
    assert.strictEqual(stConnected.status, 200);
    assert.strictEqual(stConnected.json.connected, true);
    assert.strictEqual(stConnected.json.phone, '919425652018');

    // Disconnect via Disconnect button -> DISCONNECTED
    const logoutRes = await api('/api/whatsapp/qr', { method: 'POST', body: { orgKey: 'yashhonda', action: 'logout' } });
    assert.strictEqual(logoutRes.status, 200);
    assert.strictEqual(logoutRes.json.status, 'DISCONNECTED');

    const stDisconnected = await api('/api/whatsapp/status?orgKey=yashhonda');
    assert.strictEqual(stDisconnected.json.connected, false);

    // Re-link seamlessly
    await api('/api/whatsapp/qr', { method: 'POST', body: { orgKey: 'yashhonda', action: 'start' } });
    await new Promise((r) => setTimeout(r, 150));
    const stRelinked = await api('/api/whatsapp/status?orgKey=yashhonda');
    assert.strictEqual(stRelinked.json.connected, true);
    assert.strictEqual(stRelinked.json.phone, '919425652018');
  });

  await runTest('3. Partial saves (Save Rules vs Save Trigger) preserve each other, clamp inputs & sync bridge schedule', async () => {
    // Save Rules with out-of-range streak threshold (clamped 2..31)
    const rulesRes = await api('/api/whatsapp/config', {
      method: 'PUT',
      body: {
        orgKey: 'yashhonda',
        criteria: {
          lateArrival: { enabled: true },
          lateStreak: { enabled: true, threshold: 99 },
          absentToday: { enabled: true },
          earlyLogout: { enabled: false },
          halfDay: { enabled: true }
        },
        adminAlerts: {
          attendanceUploaded: true,
          lockWarning: false
        }
      }
    });
    assert.strictEqual(rulesRes.status, 200);
    assert.strictEqual(rulesRes.json.config.criteria.lateStreak.threshold, 31);
    assert.strictEqual(rulesRes.json.config.adminAlerts.lockWarning, false);

    // Update Trigger Schedule alone (delayMinutes=0 allowed, quiet hours, skipSundaysHolidays)
    const trigRes = await api('/api/whatsapp/config', {
      method: 'PUT',
      body: {
        orgKey: 'yashhonda',
        schedule: {
          triggerMode: 'scheduled_time',
          delayMinutes: 0,
          scheduledTimeIst: '20:45',
          skipSundaysHolidays: true,
          quietHoursEnabled: true,
          quietStartIst: '21:30',
          quietEndIst: '07:45'
        }
      }
    });
    assert.strictEqual(trigRes.status, 200);
    assert.strictEqual(trigRes.json.bridgeSynced, true);
    assert.strictEqual(trigRes.json.config.schedule.triggerMode, 'scheduled_time');
    assert.strictEqual(trigRes.json.config.schedule.delayMinutes, 0);
    assert.strictEqual(trigRes.json.config.schedule.scheduledTimeIst, '20:45');
    assert.strictEqual(trigRes.json.config.schedule.skipSundaysHolidays, true);
    // Rules preserved
    assert.strictEqual(trigRes.json.config.criteria.lateStreak.threshold, 31);
    assert.strictEqual(trigRes.json.config.adminAlerts.lockWarning, false);

    // Bridge received updated schedule/config
    const bridgeSched = await (await fetch(`http://127.0.0.1:${bridgePort}/schedule/config`, {
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_BRIDGE_SECRET}` }
    })).json();
    assert.strictEqual(bridgeSched.scheduleConfig.enabled, true);
    assert.strictEqual(bridgeSched.scheduleConfig.timeIST, '20:45');

    // Set streak threshold to 3 for criterion testing
    await api('/api/whatsapp/config', {
      method: 'PUT',
      body: { orgKey: 'yashhonda', criteria: { lateStreak: { enabled: true, threshold: 3 } } }
    });
  });

  // Seed comprehensive roster & today's IST attendance for Criteria 1-5 & Broadcasts 1-6
  const istNow = waLib.getIstClock();
  const todayIso = istNow.dateIso;
  const dayKey = String(istNow.dayNum);
  const year = istNow.year;
  const monthIdx = istNow.monthIdx;
  const yesterdayIso = waLib.getIstClock(new Date(Date.now() - 2 * 86400 * 1000)).dateIso;
  const tomorrowIso = waLib.getIstClock(new Date(Date.now() + 2 * 86400 * 1000)).dateIso;

  waLib.mockStore.employeesByOrg.set('yashhonda', [
    { empKey: 'emp_late', name: 'Rohan Kulkarni', phone: '9811111111', role: 'Employee', dept: 'Sales', loc: 'HQ', doj: '2024-01-01', extraMeta: {} },
    { empKey: 'emp_streak', name: 'Amit Joshi', phone: '9822222222', role: 'Manager', dept: 'Service', loc: 'Branch2', doj: '2024-01-01', extraMeta: {} },
    { empKey: 'emp_absent', name: 'Neha Verma', phone: '9833333333', role: 'Employee', dept: 'Service', loc: 'HQ', doj: '2024-01-01', extraMeta: {} },
    { empKey: 'emp_early', name: 'Vikram Rao', phone: '9844444444', role: 'HR', dept: 'HR', loc: 'Branch2', doj: '2024-01-01', extraMeta: {} },
    { empKey: 'emp_hd', name: 'Pooja Deshmukh', phone: '9855555555', role: 'Employee', dept: 'Accounts', loc: 'HQ', doj: '2024-01-01', extraMeta: {} },
    { empKey: 'emp_hd_optout', name: 'KiranOptOut', phone: '9866666666', role: 'Employee', dept: 'Accounts', loc: 'HQ', doj: '2024-01-01', extraMeta: {} },
    { empKey: 'emp_nophone', name: 'No Phone Staff', phone: '', role: 'Employee', dept: 'Sales', loc: 'HQ', doj: '2024-01-01', extraMeta: {} },
    { empKey: 'emp_exited', name: 'Exited Worker', phone: '9877777777', role: 'Employee', dept: 'Sales', loc: 'HQ', doj: '2024-01-01', extraMeta: { status: 'inactive', terminated: true, leftDate: yesterdayIso } },
    { empKey: 'emp_future', name: 'Future Joiner', phone: '9888888888', role: 'Employee', dept: 'Sales', loc: 'HQ', doj: tomorrowIso, extraMeta: {} },
    { empKey: 'admin_e2e', name: 'Suyash Admin', phone: '9900000001', role: 'Admin', dept: 'Management', loc: 'HQ', doj: '2023-01-01', extraMeta: {} }
  ]);

  const attMap = new Map();
  attMap.set('emp_late', { days: { '6': 'LT-15', [dayKey]: 'LT-15' }, dayDetails: { '6': { inTime: '09:45' }, [dayKey]: { inTime: '09:45' } } });
  attMap.set('emp_streak', { days: { '1': 'LT', '2': 'LT', '3': 'LT-5', [dayKey]: 'P' }, dayDetails: {} });
  attMap.set('emp_absent', { days: { [dayKey]: 'A' }, dayDetails: {} });
  attMap.set('emp_early', { days: { [dayKey]: 'EG' }, dayDetails: { [dayKey]: { outTime: '17:50' } } });
  attMap.set('emp_hd', { days: { [dayKey]: 'HD' }, dayDetails: {} });
  attMap.set('emp_hd_optout', { days: { [dayKey]: 'HD' }, dayDetails: {} });
  attMap.set('emp_nophone', { days: { [dayKey]: 'LT' }, dayDetails: {} });
  attMap.set('emp_exited', { days: { [dayKey]: 'A' }, dayDetails: {} });
  attMap.set('emp_future', { days: { [dayKey]: 'LT' }, dayDetails: {} });
  waLib.mockStore.attendanceByOrg.set(`yashhonda::${year}::${monthIdx}`, attMap);

  // Opt out emp_hd_optout cleanly
  await waLib.setEmployeeWhatsAppPreference({
    orgKey: 'yashhonda',
    userKey: 'emp_hd_optout',
    empKey: 'emp_hd_optout',
    phone: '9866666666',
    enabled: false
  });

  await runTest('4. All 5 Notification Criteria (Send Now) match accurately, skip exited/opted-out/no-phone & escalate Late Streak', async () => {
    sentMessages.length = 0;

    // 4a. Late Arrival -> matches emp_late + emp_nophone (2), queues 1, skips emp_nophone + emp_future
    const lateRes = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'criterion', criterion: 'lateArrival', dateIso: todayIso } });
    assert.strictEqual(lateRes.status, 202);
    assert.strictEqual(lateRes.json.matchedCount, 2);
    assert.strictEqual(lateRes.json.skippedNoPhone, 1);
    assert.strictEqual(lateRes.json.queued, 1);

    // 4b. Late Streak (>=3) -> notifies emp_streak AND escalates to Suyash Admin
    const streakRes = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'criterion', criterion: 'lateStreak', dateIso: todayIso } });
    assert.strictEqual(streakRes.status, 202);
    assert.strictEqual(streakRes.json.matchedCount, 1);
    assert.strictEqual(streakRes.json.queued, 2); // emp_streak + admin_e2e

    // 4c. Absent Today -> only emp_absent (skips emp_exited)
    const absRes = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'criterion', criterion: 'absentToday', dateIso: todayIso } });
    assert.strictEqual(absRes.status, 202);
    assert.strictEqual(absRes.json.matchedCount, 1);
    assert.strictEqual(absRes.json.queued, 1);

    // 4d. Early Logout -> only emp_early
    const earlyRes = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'criterion', criterion: 'earlyLogout', dateIso: todayIso } });
    assert.strictEqual(earlyRes.status, 202);
    assert.strictEqual(earlyRes.json.matchedCount, 1);
    assert.strictEqual(earlyRes.json.queued, 1);

    // 4e. Half Day -> emp_hd sent, emp_hd_optout skipped via optedOut
    const hdRes = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'criterion', criterion: 'halfDay', dateIso: todayIso } });
    assert.strictEqual(hdRes.status, 202);
    assert.strictEqual(hdRes.json.matchedCount, 2);
    assert.strictEqual(hdRes.json.queued, 1);
    assert.strictEqual(hdRes.json.skippedOptOut, 1);

    await new Promise((r) => setTimeout(r, 350));
    const phones = sentMessages.map((m) => m.digits);
    assert(phones.includes('919811111111'), 'emp_late must receive Late Arrival');
    assert(phones.includes('919822222222'), 'emp_streak must receive Late Streak');
    assert(phones.includes('919900000001'), 'Admin must receive Late Streak escalation');
    assert(phones.includes('919833333333'), 'emp_absent must receive Absent Today');
    assert(phones.includes('919844444444'), 'emp_early must receive Early Logout');
    assert(phones.includes('919855555555'), 'emp_hd must receive Half Day');
    assert(!phones.includes('919866666666'), 'Opted-out employee must never receive alert');
    assert(!phones.includes('919877777777'), 'Exited employee must never receive alert');
    assert(!phones.includes('919888888888'), 'Future DOJ employee must never receive alert');

    const stAfter = await api('/api/whatsapp/status?orgKey=yashhonda');
    assert(stAfter.json.logs.length >= 6);
    assert(stAfter.json.logs.every((l) => l.status === 'Delivered'), 'All queued alerts must resolve to Delivered');
  });

  await runTest('5. All 6 Broadcast Target Audiences (all, admins, role, dept, location, employee) & empty-body validation', async () => {
    // Validation errors
    const missingBody = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'broadcast', text: '   ' } });
    assert.strictEqual(missingBody.status, 400);

    // 5a. Admins Only
    sentMessages.length = 0;
    const admBc = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'broadcast', targetType: 'admins', title: 'Audit', text: 'Admin notice' } });
    assert.strictEqual(admBc.status, 202);
    assert.strictEqual(admBc.json.queued, 1);

    // 5b. Specific Role = Manager
    const roleBc = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'broadcast', targetType: 'role', targetRole: 'Manager', text: 'Managers sync' } });
    assert.strictEqual(roleBc.status, 202);
    assert.strictEqual(roleBc.json.queued, 1);

    // 5c. Specific Department = Service (emp_streak + emp_absent)
    const deptBc = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'broadcast', targetType: 'dept', targetDept: 'Service', text: 'Service briefing' } });
    assert.strictEqual(deptBc.status, 202);
    assert.strictEqual(deptBc.json.queued, 2);

    // 5d. Specific Location = Branch2 (emp_streak + emp_early)
    const locBc = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'broadcast', targetType: 'location', targetLocation: 'Branch2', text: 'Branch2 inspection' } });
    assert.strictEqual(locBc.status, 202);
    assert.strictEqual(locBc.json.queued, 2);

    // 5e. Specific Employee = emp_hd
    const empBc = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'broadcast', targetType: 'employee', targetEmpKey: 'emp_hd', text: 'Personal HR note' } });
    assert.strictEqual(empBc.status, 202);
    assert.strictEqual(empBc.json.queued, 1);

    // 5f. Specific opted-out Employee returns helpful 400
    const optOutBc = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'broadcast', targetType: 'employee', targetEmpKey: 'emp_hd_optout', text: 'Should skip' } });
    assert.strictEqual(optOutBc.status, 400);
    assert(optOutBc.json.error.includes('opted out'));

    // 5g. All Active Staff (6 active opted-in w/ phone: emp_late, emp_streak, emp_absent, emp_early, emp_hd, admin_e2e)
    const allBc = await api('/api/whatsapp/send', { method: 'POST', body: { orgKey: 'yashhonda', mode: 'broadcast', targetType: 'all', title: 'Townhall', text: 'All hands today' } });
    assert.strictEqual(allBc.status, 202);
    assert.strictEqual(allBc.json.queued, 6);
    assert.strictEqual(allBc.json.skippedOptOut, 1);
    assert.strictEqual(allBc.json.skippedNoPhone, 1);

    await new Promise((r) => setTimeout(r, 600));
    assert.strictEqual(sentMessages.length, 13);
  });

  await runTest('6. Admin System Alerts, Quiet Hours, Skip Sundays, Immediate Reconcile Hook & Auto Dedup', async () => {
    await api('/api/whatsapp/logs?orgKey=yashhonda', { method: 'DELETE' });

    // Enable both admin alerts + set immediate triggerMode + Quiet Hours 21:00..08:00 + skipSundaysHolidays
    await api('/api/whatsapp/config', {
      method: 'PUT',
      body: {
        orgKey: 'yashhonda',
        adminAlerts: { attendanceUploaded: true, lockWarning: true },
        schedule: {
          triggerMode: 'immediate',
          delayMinutes: 0,
          scheduledTimeIst: '20:30',
          skipSundaysHolidays: true,
          quietHoursEnabled: true,
          quietStartIst: '21:00',
          quietEndIst: '08:00'
        }
      }
    });

    // Admin System Alert (enabled -> goes to Admins ONLY, deduplicated by dedupKey)
    sentMessages.length = 0;
    const admAlert1 = await waLib.dispatchWhatsAppAdminAlert({
      orgKey: 'yashhonda',
      alertKey: 'lockWarning',
      title: '14-Day Lock Warning',
      body: 'Period locked',
      dedupKey: `wa_lock_e2e_${todayIso}`
    });
    assert.strictEqual(admAlert1.ok, true);
    assert.strictEqual(admAlert1.queued, 1);

    const admAlertDup = await waLib.dispatchWhatsAppAdminAlert({
      orgKey: 'yashhonda',
      alertKey: 'lockWarning',
      title: '14-Day Lock Warning',
      body: 'Period locked',
      dedupKey: `wa_lock_e2e_${todayIso}`
    });
    assert.strictEqual(admAlertDup.queued, 0);

    // Disable lockWarning -> skipped cleanly
    await api('/api/whatsapp/config', { method: 'PUT', body: { orgKey: 'yashhonda', adminAlerts: { lockWarning: false } } });
    const admDisabled = await waLib.dispatchWhatsAppAdminAlert({
      orgKey: 'yashhonda',
      alertKey: 'lockWarning',
      title: 'Ignored',
      body: 'Ignored',
      dedupKey: 'wa_lock_e2e_disabled'
    });
    assert.strictEqual(admDisabled.reason, 'rule_disabled');

    // Quiet hours check: 22:30 IST = 17:00 UTC -> skipped!
    const quietDate = new Date('2026-12-08T17:00:00Z');
    const quietAuto = await waLib.evaluateAndDispatchWhatsAppCriterion({
      orgKey: 'yashhonda',
      criterion: 'lateArrival',
      mode: 'auto',
      nowDate: quietDate,
      targetDateIso: todayIso
    });
    assert.strictEqual(quietAuto.reason, 'quiet_hours');

    // Skip Sunday check: 2026-12-06 is Sunday, 10:30 IST = 05:00 UTC -> skipped even with LT-15 on day 6!
    const sundayDate = new Date('2026-12-06T05:00:00Z');
    const sunAuto = await waLib.evaluateAndDispatchWhatsAppCriterion({
      orgKey: 'yashhonda',
      criterion: 'lateArrival',
      mode: 'auto',
      nowDate: sundayDate
    });
    assert.strictEqual(sunAuto.matchedCount, 0);

    // Normal weekday 11:00 IST on todayIso -> Immediate reconcile runs + deduplicates second run!
    const weekdayDate = new Date(`${todayIso}T05:30:00Z`);
    if (weekdayDate.getUTCDay() === 0) {
      await api('/api/whatsapp/config', { method: 'PUT', body: { orgKey: 'yashhonda', schedule: { skipSundaysHolidays: false } } });
    }
    const immRes = await waLib.triggerWhatsAppAutoCriteriaAfterReconcile({
      orgKey: 'yashhonda',
      nowDate: weekdayDate
    });
    assert(immRes.lateArrival && immRes.lateArrival.queued === 1, 'Immediate reconcile must auto-dispatch enabled Late Arrival');
    const immDedup = await waLib.triggerWhatsAppAutoCriteriaAfterReconcile({
      orgKey: 'yashhonda',
      nowDate: weekdayDate
    });
    assert.strictEqual(immDedup.lateArrival.queued, 0, 'Repeat reconcile tick same IST date must deduplicate');

    await new Promise((r) => setTimeout(r, 250));
  });

  await runTest('7. Employee Portal preference locks out employee opt-out, Subscriber Stats accuracy, Test Send & Clear Log', async () => {
    // Missing phone user still reports hasPhone: false on read, and Employees are blocked (403) from toggling
    const noPhoneGet = await api('/api/whatsapp/preference?orgKey=yashhonda', { token: noPhoneToken });
    assert.strictEqual(noPhoneGet.status, 200);
    assert.strictEqual(noPhoneGet.json.hasPhone, false);

    const empOptOutTry = await api('/api/whatsapp/preference', { method: 'PUT', token: employeeToken, body: { orgKey: 'yashhonda', enabled: false } });
    assert.strictEqual(empOptOutTry.status, 403);

    const noPhoneAdminEnable = await api('/api/whatsapp/preference', { method: 'PUT', token: adminToken, body: { orgKey: 'yashhonda', empKey: 'emp_nophone', enabled: true } });
    assert.strictEqual(noPhoneAdminEnable.status, 400);

    // Org subscriber scope blocked for Employee & Manager (403 without whatsapp_view), allowed for Admin (200)
    const empOrgScope = await api('/api/whatsapp/preference?orgKey=yashhonda&scope=org', { token: employeeToken });
    assert.strictEqual(empOrgScope.status, 403);

    const mgrOrgScope = await api('/api/whatsapp/preference?orgKey=yashhonda&scope=org', { token: managerToken });
    assert.strictEqual(mgrOrgScope.status, 403);

    const admOrgScope = await api('/api/whatsapp/preference?orgKey=yashhonda&scope=org', { token: adminToken });
    assert.strictEqual(admOrgScope.status, 200);
    assert.strictEqual(admOrgScope.json.activeCount, 6);
    assert.strictEqual(admOrgScope.json.optedOutCount, 1);
    assert.strictEqual(admOrgScope.json.missingPhoneCount, 1);

    // Send Real Test -> immediate Delivered log
    const testSend = await api('/api/whatsapp/send', {
      method: 'POST',
      body: { orgKey: 'yashhonda', mode: 'test', phone: '+91 98123 45678', type: 'Late Alert', text: 'E2E test ping' }
    });
    assert.strictEqual(testSend.status, 200);
    assert.strictEqual(testSend.json.logs[0].status, 'Delivered');

    // Clear Log empties log table
    const clr = await api('/api/whatsapp/logs?orgKey=yashhonda', { method: 'DELETE' });
    assert.strictEqual(clr.status, 200);
    const stEmpty = await api('/api/whatsapp/status?orgKey=yashhonda');
    assert.strictEqual(stEmpty.json.logs.length, 0);
  });
} finally {
  if (bridge) await bridge.stop().catch(() => {});
  if (backendServerInfo?.server) {
    await new Promise((resolve) => backendServerInfo.server.close(resolve));
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
}

console.log('\n=============================================');
console.log('WHATSAPP TRIGGER SCREEN E2E SUMMARY:');
console.log(`Total Passed: ${results.passed.length}`);
console.log(`Total Failed: ${results.failed.length}`);
console.log('=============================================\n');

if (results.failed.length > 0) {
  process.exit(1);
}
process.exit(0);
