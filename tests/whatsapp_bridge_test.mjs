import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { createRequire } from 'module';
import {
  createBridgeService,
  normalizePhoneToJid,
  appendContactFooter
} from '../whatsapp-bridge/index.js';

const require = createRequire(import.meta.url);

// Force deterministic mock DB mode for backend handler tests
process.env.DB_MODE = 'mock';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_wa_jwt_secret_' + crypto.randomBytes(8).toString('hex');
process.env.WHATSAPP_BRIDGE_SECRET = 'test_wa_bridge_secret_123456';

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
  const addr = srv.address();
  return {
    server: srv,
    baseUrl: `http://127.0.0.1:${addr.port}`
  };
}

console.log('\n--- WHATSAPP BRIDGE END-TO-END TESTS ---');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yh-wa-bridge-test-'));
const authDirA = path.join(tempDir, 'authA');
const dataDirA = path.join(tempDir, 'dataA');
const authDirB = path.join(tempDir, 'authB');
const dataDirB = path.join(tempDir, 'dataB');

let backendServerInfo = null;
let bridgeA = null;
let bridgeB = null;

try {
  waLib.resetMockWhatsAppStore();
  backendServerInfo = await startBackendTestServer();
  const backendBaseUrl = backendServerInfo.baseUrl;

  const sentMessages = [];
  let emitQrFirst = true;

  const createFakeSocketFactory = () => async ({ authDir, onQr, onOpen }) => {
    fs.mkdirSync(authDir, { recursive: true });
    fs.writeFileSync(path.join(authDir, 'creds.json'), JSON.stringify({ me: { id: '919800000001:1@s.whatsapp.net' } }));
    if (emitQrFirst) {
      onQr('2@test-qr-payload-yash-honda');
    } else {
      onOpen('919800000001');
    }
    return {
      user: { id: '919800000001:1@s.whatsapp.net' },
      sendPresenceUpdate: async () => { },
      sendMessage: async (jid, content) => {
        const msgId = `MSG-${sentMessages.length + 1}`;
        sentMessages.push({ jid, text: content.text, msgId });
        return { key: { id: msgId } };
      },
      logout: async () => { },
      end: () => { }
    };
  };

  bridgeA = createBridgeService({
    port: 0,
    bridgeSecret: process.env.WHATSAPP_BRIDGE_SECRET,
    backendSyncUrl: `${backendBaseUrl}/api/whatsapp/session-sync`,
    sessionKey: 'test-session',
    minIntervalMs: 40,
    maxJitterMs: 10,
    dailyMaxMessages: 10,
    typingSimulationMs: 0,
    authDir: authDirA,
    dataDir: dataDirA,
    enableScheduler: false,
    socketFactory: createFakeSocketFactory()
  });

  const portA = await bridgeA.start({ autoConnect: false });
  process.env.WA_BRIDGE_URL = `http://127.0.0.1:${portA}`;

  const adminToken = jwt.signToken({
    sub: 'admin_test',
    org: 'yashhonda',
    role: 'Admin',
    name: 'Admin User',
    phone: '9999999999'
  }).token;

  const employeeToken = jwt.signToken({
    sub: 'emp_test',
    org: 'yashhonda',
    role: 'Employee',
    name: 'Staff User',
    phone: '9888888888'
  }).token;

  await runTest('Phone normalization & footer helpers format Indian & E.164 numbers properly', () => {
    assert.deepStrictEqual(normalizePhoneToJid('9876543210'), { digits: '919876543210', jid: '919876543210@s.whatsapp.net' });
    assert.deepStrictEqual(normalizePhoneToJid('09876543210'), { digits: '919876543210', jid: '919876543210@s.whatsapp.net' });
    assert.deepStrictEqual(normalizePhoneToJid('+91 98765 43210'), { digits: '919876543210', jid: '919876543210@s.whatsapp.net' });
    assert.strictEqual(normalizePhoneToJid('12345'), null);
    const withFooter = appendContactFooter('Hello Team', 'Save this number.');
    assert(withFooter.includes('Hello Team') && withFooter.includes('_Save this number._'));
    assert.strictEqual(appendContactFooter(withFooter, 'Save this number.'), withFooter);
  });

  await runTest('Render bridge rejects unauthorized mutations and allows minimal public /health', async () => {
    const pubHealth = await fetch(`http://127.0.0.1:${portA}/health`);
    assert.strictEqual(pubHealth.status, 200);
    const pubJson = await pubHealth.json();
    assert.strictEqual(pubJson.ok, true);
    assert.strictEqual(pubJson.authenticated, undefined);

    const unauthQr = await fetch(`http://127.0.0.1:${portA}/session/qr`);
    assert.strictEqual(unauthQr.status, 401);

    const unauthSync = await fetch(`${backendBaseUrl}/api/whatsapp/session-sync`);
    assert.strictEqual(unauthSync.status, 401);
  });

  await runTest('RBAC blocks Employee from /api/whatsapp/status, /config, /send, and /logs', async () => {
    for (const [method, ep] of [
      ['GET', '/api/whatsapp/status'],
      ['PUT', '/api/whatsapp/config'],
      ['POST', '/api/whatsapp/send'],
      ['DELETE', '/api/whatsapp/logs']
    ]) {
      const r = await fetch(`${backendBaseUrl}${ep}`, {
        method,
        headers: {
          Authorization: `Bearer ${employeeToken}`,
          'Content-Type': 'application/json'
        },
        body: method === 'GET' ? undefined : JSON.stringify({})
      });
      assert.strictEqual(r.status, 403, `${method} ${ep} must return 403 for Employee`);
    }
  });

  await runTest('Admin QR linking flow returns live QR data URL then transitions to connected', async () => {
    const qrRes1 = await fetch(`${backendBaseUrl}/api/whatsapp/qr?orgKey=yashhonda`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(qrRes1.status, 200);
    const qrJson1 = await qrRes1.json();
    assert.strictEqual(qrJson1.status, 'SCAN_QR_CODE');
    assert(qrJson1.qrDataUrl && qrJson1.qrDataUrl.startsWith('data:image/png;base64,'));

    // Simulate phone scan completing
    emitQrFirst = false;
    await fetch(`${backendBaseUrl}/api/whatsapp/qr`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ orgKey: 'yashhonda', action: 'logout' })
    });

    await new Promise((r) => setTimeout(r, 950));
    const statusRes = await fetch(`${backendBaseUrl}/api/whatsapp/status?orgKey=yashhonda`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const statusJson = await statusRes.json();
    assert.strictEqual(statusJson.ok, true);
    assert.strictEqual(statusJson.configured, true);
    assert.strictEqual(statusJson.connected, true);
    assert.strictEqual(statusJson.phone, '919800000001');
  });

  await runTest('Admin can persist WhatsApp trigger toggles and run test message delivery', async () => {
    const putCfg = await fetch(`${backendBaseUrl}/api/whatsapp/config`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        triggers: { late: true, early: true, absent: false, payslip: true }
      })
    });
    assert.strictEqual(putCfg.status, 200);
    const cfgJson = await putCfg.json();
    assert.strictEqual(cfgJson.config.triggers.early, true);
    assert.strictEqual(cfgJson.config.triggers.payslip, true);

    const testRes = await fetch(`${backendBaseUrl}/api/whatsapp/send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        mode: 'test',
        phone: '9876543210',
        type: 'Late Alert',
        text: 'Hello test alert'
      })
    });
    assert.strictEqual(testRes.status, 200);
    const testJson = await testRes.json();
    assert.strictEqual(testJson.ok, true);
    assert.strictEqual(sentMessages.length, 1);
    assert.strictEqual(sentMessages[0].jid, '919876543210@s.whatsapp.net');
    assert.strictEqual(testJson.logs[0].status, 'Delivered');
  });

  await runTest('Trigger & Broadcast queue delivery updates Postgres dispatch logs via session-sync and deduplicates', async () => {
    const todayIst = waLib.getIstClock().dateIso;
    const dayKey = String(Number(todayIst.slice(8, 10)));
    const year = Number(todayIst.slice(0, 4));
    const monthIdx = Number(todayIst.slice(5, 7)) - 1;

    waLib.mockStore.employeesByOrg.set('yashhonda', [
      { empKey: 'e1', name: 'Rohan Kulkarni', phone: '9811111111', dept: 'Sales', loc: 'HQ', doj: '2024-01-01', extraMeta: {} },
      { empKey: 'e2', name: 'Sneha Patil', phone: '9822222222', dept: 'Service', loc: 'Branch2', doj: '2024-01-01', extraMeta: {} },
      { empKey: 'e3', name: 'No Phone Staff', phone: '', dept: 'Service', loc: 'HQ', doj: '2024-01-01', extraMeta: {} }
    ]);

    const attMap = new Map();
    attMap.set('e1', { days: { [dayKey]: 'LT-12' }, dayDetails: { [dayKey]: { inTime: '09:47' } } });
    attMap.set('e2', { days: { [dayKey]: 'P' }, dayDetails: {} });
    attMap.set('e3', { days: { [dayKey]: 'LT' }, dayDetails: {} });
    waLib.mockStore.attendanceByOrg.set(`yashhonda::${year}::${monthIdx}`, attMap);

    const trigRes = await fetch(`${backendBaseUrl}/api/whatsapp/send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        mode: 'trigger',
        triggerKey: 'late',
        dateIso: todayIst
      })
    });
    assert.strictEqual(trigRes.status, 202);
    const trigJson = await trigRes.json();
    assert.strictEqual(trigJson.queued, 1);
    assert.strictEqual(trigJson.skippedNoPhone, 1);

    // Wait for paced worker + callback sync
    await new Promise((r) => setTimeout(r, 250));

    // Re-running same trigger on same date deduplicates cleanly
    const dupRes = await fetch(`${backendBaseUrl}/api/whatsapp/send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        mode: 'trigger',
        triggerKey: 'late',
        dateIso: todayIst
      })
    });
    const dupJson = await dupRes.json();
    assert.strictEqual(dupJson.queued, 0);

    // Broadcast to Sales department only
    const bcRes = await fetch(`${backendBaseUrl}/api/whatsapp/send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        mode: 'broadcast',
        targetType: 'dept',
        targetDept: 'Sales',
        text: 'Safety meeting at 5 PM.'
      })
    });
    assert.strictEqual(bcRes.status, 202);
    const bcJson = await bcRes.json();
    assert.strictEqual(bcJson.queued, 1);

    await new Promise((r) => setTimeout(r, 250));
    const statusAfter = await (await fetch(`${backendBaseUrl}/api/whatsapp/status?orgKey=yashhonda`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    })).json();
    assert(statusAfter.logs.every((l) => l.status === 'Delivered'), 'Queued logs should transition to Delivered');
  });

  await runTest('Render restart restores Baileys auth files from backend session-sync into fresh disk directory', async () => {
    // Save explicit creds from bridgeA first via session-sync
    await fetch(`${backendBaseUrl}/api/whatsapp/session-sync`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_BRIDGE_SECRET}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        sessionKey: 'test-session',
        authFiles: { 'creds.json': JSON.stringify({ restoredMarker: true }) },
        status: 'WORKING',
        connectedPhone: '919800000001'
      })
    });

    bridgeB = createBridgeService({
      port: 0,
      bridgeSecret: process.env.WHATSAPP_BRIDGE_SECRET,
      backendSyncUrl: `${backendBaseUrl}/api/whatsapp/session-sync`,
      sessionKey: 'test-session',
      authDir: authDirB,
      dataDir: dataDirB,
      enableScheduler: false,
      socketFactory: async ({ authDir, onOpen }) => {
        const restored = JSON.parse(fs.readFileSync(path.join(authDir, 'creds.json'), 'utf8'));
        assert.strictEqual(restored.restoredMarker, true);
        onOpen('919800000001');
        return { end: () => { } };
      }
    });

    const portB = await bridgeB.start({ autoConnect: false });
    const startRes = await fetch(`http://127.0.0.1:${portB}/session/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_BRIDGE_SECRET}` }
    });
    assert.strictEqual(startRes.status, 200);
    const startJson = await startRes.json();
    assert.strictEqual(startJson.connected, true);
    assert(fs.existsSync(path.join(authDirB, 'creds.json')));
  });

  await runTest('Admin can clear dispatch logs via DELETE /api/whatsapp/logs', async () => {
    const delRes = await fetch(`${backendBaseUrl}/api/whatsapp/logs?orgKey=yashhonda`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(delRes.status, 200);
    const st = await (await fetch(`${backendBaseUrl}/api/whatsapp/status?orgKey=yashhonda`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    })).json();
    assert.strictEqual(st.logs.length, 0);
  });

  await runTest('Static integration & Render deployment files are present and wired', () => {
    assert(fs.existsSync(path.resolve(process.cwd(), 'render.yaml')));
    assert(fs.existsSync(path.resolve(process.cwd(), 'whatsapp-bridge', 'package.json')));
    assert(fs.existsSync(path.resolve(process.cwd(), 'whatsapp-bridge', 'index.js')));
    assert(fs.existsSync(path.resolve(process.cwd(), 'backend', 'migrations', '20261208_013_whatsapp_bridge.sql')));
    const devServerSrc = fs.readFileSync(path.resolve(process.cwd(), 'backend', 'dev-server.js'), 'utf8');
    assert(devServerSrc.includes('/api/whatsapp/status'));
    assert(devServerSrc.includes('/api/whatsapp/session-sync'));
    const tabSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'src', 'components', 'admin', 'WhatsAppTab.jsx'), 'utf8');
    assert(tabSrc.includes('Link WhatsApp (QR)'));
    assert(tabSrc.includes('fetchWhatsAppStatus'));
    assert(tabSrc.includes('hasQueuedMessages'));
    assert(tabSrc.includes('Predefined Notification Criteria'));
    assert(tabSrc.includes('Trigger Timing &amp; Delivery Schedule'));
    assert(tabSrc.includes('hasQueuedMessages'));
    assert(tabSrc.includes('Predefined Notification Criteria'));
    assert(tabSrc.includes('Trigger Timing &amp; Delivery Schedule'));
    assert(!tabSrc.includes('yashAttSuite.v2.whatsappConfig'));
    const essSrc = fs.readFileSync(path.resolve(process.cwd(), 'frontend', 'src', 'pages', 'EmployeePortalPage.jsx'), 'utf8');
    assert(!essSrc.includes('<WhatsAppAlertsControlCard'));
    assert(!essSrc.includes('<PushNotificationsControlCard'));
    assert(essSrc.includes('ensureDefaultBrowserPushNotifications'));
  });

  await runTest('Employee defaults to WhatsApp ON and cannot disable; Admin override still controls opt-out cleanly', async () => {
    const todayIst = waLib.getIstClock().dateIso;
    const dayKey = String(Number(todayIst.slice(8, 10)));
    const year = Number(todayIst.slice(0, 4));
    const monthIdx = Number(todayIst.slice(5, 7)) - 1;

    waLib.mockStore.employeesByOrg.set('yashhonda', [
      { empKey: 'emp_test', name: 'Staff User', phone: '9888888888', role: 'Employee', dept: 'Sales', loc: 'HQ', doj: '2024-01-01', extraMeta: {} },
      { empKey: 'adm_test', name: 'Admin User', phone: '9999999999', role: 'Admin', dept: 'Management', loc: 'HQ', doj: '2024-01-01', extraMeta: {} }
    ]);
    const attMap = new Map();
    attMap.set('emp_test', { days: { '1': 'LT', '2': 'LT', [dayKey]: 'HD' }, dayDetails: {} });
    waLib.mockStore.attendanceByOrg.set(`yashhonda::${year}::${monthIdx}`, attMap);

    // Employee defaults ON and cannot disable WhatsApp notifications (403)
    const getPref1 = await (await fetch(`${backendBaseUrl}/api/whatsapp/preference?orgKey=yashhonda`, {
      headers: { Authorization: `Bearer ${employeeToken}` }
    })).json();
    assert.strictEqual(getPref1.ok, true);
    assert.strictEqual(getPref1.enabled, true);

    const empPutRes = await fetch(`${backendBaseUrl}/api/whatsapp/preference`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${employeeToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: 'yashhonda', enabled: false })
    });
    assert.strictEqual(empPutRes.status, 403);

    // Admin override disables emp_test -> Half Day criterion skips
    const putOff = await (await fetch(`${backendBaseUrl}/api/whatsapp/preference`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: 'yashhonda', empKey: 'emp_test', phone: '9888888888', enabled: false })
    })).json();
    assert.strictEqual(putOff.ok, true);
    assert.strictEqual(putOff.enabled, false);

    // Half Day criterion skips opted-out employee
    const hdSkipped = await (await fetch(`${backendBaseUrl}/api/whatsapp/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: 'yashhonda', mode: 'criterion', criterion: 'halfDay', dateIso: todayIst })
    })).json();
    assert.strictEqual(hdSkipped.ok, true);
    assert.strictEqual(hdSkipped.queued, 0);
    assert.strictEqual(hdSkipped.skippedOptOut, 1);

    // Admin re-enables WhatsApp Alerts for employee -> Half Day criterion now queues
    await fetch(`${backendBaseUrl}/api/whatsapp/preference`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: 'yashhonda', empKey: 'emp_test', phone: '9888888888', enabled: true })
    });
    const hdSent = await (await fetch(`${backendBaseUrl}/api/whatsapp/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: 'yashhonda', mode: 'criterion', criterion: 'halfDay', dateIso: todayIst })
    })).json();
    assert.strictEqual(hdSent.ok, true);
    assert.strictEqual(hdSent.queued, 1);
  });

  await runTest('Notification Centre parity config saves schedule, quiet hours, streak threshold & escalates lateStreak to Admin', async () => {
    const putRes = await (await fetch(`${backendBaseUrl}/api/whatsapp/config`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        criteria: {
          lateArrival: { enabled: true },
          lateStreak: { enabled: true, threshold: 2 },
          absentToday: { enabled: false },
          earlyLogout: { enabled: false },
          halfDay: { enabled: true }
        },
        adminAlerts: { attendanceUploaded: true, lockWarning: false },
        schedule: {
          triggerMode: 'after_update_delay',
          delayMinutes: 15,
          scheduledTimeIst: '19:45',
          skipSundaysHolidays: true,
          quietHoursEnabled: true,
          quietStartIst: '22:00',
          quietEndIst: '07:30'
        }
      })
    })).json();
    assert.strictEqual(putRes.ok, true);
    assert.strictEqual(putRes.config.criteria.lateStreak.threshold, 2);
    assert.strictEqual(putRes.config.schedule.delayMinutes, 15);
    assert.strictEqual(putRes.config.adminAlerts.lockWarning, false);

    // Evaluate lateStreak (emp_test has 2 Lates -> matches threshold 2 -> notifies emp_test + escalates to Admin User)
    const todayIst = waLib.getIstClock().dateIso;
    const streakRes = await (await fetch(`${backendBaseUrl}/api/whatsapp/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: 'yashhonda', mode: 'criterion', criterion: 'lateStreak', dateIso: todayIst })
    })).json();
    assert.strictEqual(streakRes.ok, true);
    assert.strictEqual(streakRes.matchedCount, 1);
    assert.strictEqual(streakRes.queued, 2); // 1 employee + 1 admin escalation
  });

  await runTest('Saved Triggers list persists across partial config updates and supports deleting entries', async () => {
    const saveRes = await (await fetch(`${backendBaseUrl}/api/whatsapp/config`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        schedule: { triggerMode: 'scheduled_time', delayMinutes: 0, scheduledTimeIst: '21:15' },
        savedTriggers: [
          { id: 'trig_1', triggerMode: 'scheduled_time', delayMinutes: 0, scheduledTimeIst: '21:15', savedAt: '2026-12-10T06:00:00Z' },
          { id: 'trig_2', triggerMode: 'after_update_delay', delayMinutes: 15, scheduledTimeIst: '20:30', savedAt: '2026-12-10T05:30:00Z' }
        ]
      })
    })).json();
    assert.strictEqual(saveRes.ok, true);
    assert.strictEqual(saveRes.config.savedTriggers.length, 2);
    assert.strictEqual(saveRes.config.savedTriggers[0].triggerMode, 'scheduled_time');
    assert.strictEqual(saveRes.config.savedTriggers[0].scheduledTimeIst, '21:15');

    // Partial save (criteria only) must preserve savedTriggers
    const partialRes = await (await fetch(`${backendBaseUrl}/api/whatsapp/config`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: 'yashhonda', criteria: { earlyLogout: { enabled: true } } })
    })).json();
    assert.strictEqual(partialRes.ok, true);
    assert.strictEqual(partialRes.config.savedTriggers.length, 2);

    // Deleting a saved trigger removes it cleanly
    const deleteRes = await (await fetch(`${backendBaseUrl}/api/whatsapp/config`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        savedTriggers: [partialRes.config.savedTriggers[1]]
      })
    })).json();
    assert.strictEqual(deleteRes.ok, true);
    assert.strictEqual(deleteRes.config.savedTriggers.length, 1);
    assert.strictEqual(deleteRes.config.savedTriggers[0].id, 'trig_2');
  });

  await runTest('Dynamic delaySeconds/minIntervalMs syncs to bridge and triggerActive gates automation', async () => {
    // 1. Fresh org has triggerActive=false -> auto reconcile skips until Admin saves trigger
    waLib.resetMockWhatsAppStore();
    const inactiveRes = await waLib.triggerWhatsAppAutoCriteriaAfterReconcile({
      orgKey: 'fresh_org',
      nowDate: new Date()
    });
    assert.strictEqual(inactiveRes.ok, true);
    assert.strictEqual(inactiveRes.skipped, true);
    assert.strictEqual(inactiveRes.reason, 'trigger_inactive');

    // 2. Saving a dynamic Scheduled Daily Time trigger with delaySeconds=12 activates and syncs minIntervalMs=12000 to bridge
    const putSched = await (await fetch(`${backendBaseUrl}/api/whatsapp/config`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        schedule: {
          triggerMode: 'scheduled_time',
          triggerActive: true,
          delaySeconds: 12,
          scheduledTimeIst: '21:15'
        },
        savedTriggers: [
          { id: 'dyn_1', triggerMode: 'scheduled_time', delaySeconds: 12, scheduledTimeIst: '21:15', savedAt: '2026-12-10T06:30:00Z' }
        ]
      })
    })).json();
    assert.strictEqual(putSched.ok, true);
    assert.strictEqual(putSched.bridgeSynced, true);
    assert.strictEqual(putSched.config.schedule.triggerActive, true);
    assert.strictEqual(putSched.config.schedule.delaySeconds, 12);
    assert.strictEqual(putSched.config.schedule.scheduledTimeIst, '21:15');

    const bridgeSched = await (await fetch(`http://127.0.0.1:${portA}/schedule/config`, {
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_BRIDGE_SECRET}` }
    })).json();
    assert.strictEqual(bridgeSched.scheduleConfig.enabled, true);
    assert.strictEqual(bridgeSched.scheduleConfig.triggerActive, true);
    assert.strictEqual(bridgeSched.scheduleConfig.timeIST, '21:15');
    assert.strictEqual(bridgeSched.scheduleConfig.delaySeconds, 12);
    assert.strictEqual(bridgeSched.scheduleConfig.minIntervalMs, 12000);

    // 3. Reconcile under after_update_delay (0s -> executes immediately when triggerActive=true, skips when deleted/inactive)
    const todayIst = waLib.getIstClock().dateIso;
    const dayKey = String(Number(todayIst.slice(8, 10)));
    const year = Number(todayIst.slice(0, 4));
    const monthIdx = Number(todayIst.slice(5, 7)) - 1;
    waLib.mockStore.employeesByOrg.set('yashhonda', [
      { empKey: 'e_dyn', name: 'Dynamic User', phone: '9899999991', dept: 'Sales', loc: 'HQ', doj: '2024-01-01', extraMeta: {} }
    ]);
    const attMap = new Map();
    attMap.set('e_dyn', { days: { [dayKey]: 'LT' }, dayDetails: { [dayKey]: { inTime: '10:30' } } });
    waLib.mockStore.attendanceByOrg.set(`yashhonda::${year}::${monthIdx}`, attMap);

    await fetch(`${backendBaseUrl}/api/whatsapp/config`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        criteria: { lateArrival: { enabled: true }, lateStreak: { enabled: false }, halfDay: { enabled: false } },
        schedule: {
          triggerMode: 'after_update_delay',
          triggerActive: true,
          delaySeconds: 0,
          scheduledTimeIst: '',
          skipSundaysHolidays: false,
          quietHoursEnabled: false
        }
      })
    });
    const afterDelayRes = await waLib.triggerWhatsAppAutoCriteriaAfterReconcile({
      orgKey: 'yashhonda',
      nowDate: new Date()
    });
    assert(afterDelayRes.lateArrival && afterDelayRes.lateArrival.queued === 1, 'after_update_delay with 0s runs immediately when active');

    // 4. Delete all triggers (triggerActive=false) -> auto reconcile pauses
    await fetch(`${backendBaseUrl}/api/whatsapp/config`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        savedTriggers: [],
        schedule: { triggerActive: false }
      })
    });
    const pausedRes = await waLib.triggerWhatsAppAutoCriteriaAfterReconcile({
      orgKey: 'yashhonda',
      nowDate: new Date()
    });
    assert.strictEqual(pausedRes.reason, 'trigger_inactive');

    // 5. Bridge service with allowDynamicInterval updates queue interval cleanly via /schedule/config and /queue/enqueue
    const tempDirDyn = fs.mkdtempSync(path.join(os.tmpdir(), 'yh-wa-dyn-'));
    const dynSent = [];
    const dynBridge = createBridgeService({
      port: 0,
      bridgeSecret: process.env.WHATSAPP_BRIDGE_SECRET,
      sessionKey: 'dyn-test',
      minIntervalMs: 5000,
      maxJitterMs: 0,
      typingSimulationMs: 0,
      allowDynamicInterval: true,
      authDir: path.join(tempDirDyn, 'auth'),
      dataDir: path.join(tempDirDyn, 'data'),
      enableScheduler: false,
      socketFactory: async ({ onOpen }) => {
        onOpen('919800000099');
        return {
          user: { id: '919800000099@s.whatsapp.net' },
          sendMessage: async (jid, content) => {
            dynSent.push({ jid, text: content.text, at: Date.now() });
            return { key: { id: `DYN-${dynSent.length}` } };
          }
        };
      }
    });
    try {
      const dynPort = await dynBridge.start({ autoConnect: true });
      await new Promise((r) => setTimeout(r, 50));
      await fetch(`http://127.0.0.1:${dynPort}/queue/enqueue`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.WHATSAPP_BRIDGE_SECRET}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          minIntervalMs: 120,
          messages: [
            { phone: '9876543211', text: 'Msg 1' },
            { phone: '9876543212', text: 'Msg 2' }
          ]
        })
      });
      await new Promise((r) => setTimeout(r, 280));
      assert.strictEqual(dynSent.length, 2);
      const elapsedMs = dynSent[1].at - dynSent[0].at;
      assert(elapsedMs >= 100 && elapsedMs < 1500, `Expected dynamic ~120ms wait instead of 5000ms, got ${elapsedMs}ms`);
    } finally {
      await dynBridge.stop().catch(() => {});
      fs.rmSync(tempDirDyn, { recursive: true, force: true });
    }
  });

  await runTest('Early deliveryUpdate callback arriving before insertDispatchLogs preserves Delivered status', async () => {
    const earlyRef = 'WA-EARLY1';
    await waLib.updateDispatchStatusByRef({ refId: earlyRef, status: 'Delivered' });
    await waLib.insertDispatchLogs('yashhonda', [{
      refId: earlyRef,
      recipientName: 'Early Test',
      recipientPhone: '919800000002',
      triggerType: 'Broadcast',
      status: 'Queued',
      messagePreview: 'Hello'
    }]);
    const list = await waLib.listDispatchLogs('yashhonda', 10);
    const found = list.find((item) => item.refId === earlyRef);
    assert(found && found.status === 'Delivered');
  });
} finally {
  if (bridgeA) await bridgeA.stop().catch(() => { });
  if (bridgeB) await bridgeB.stop().catch(() => { });
  if (backendServerInfo?.server) {
    await new Promise((resolve) => backendServerInfo.server.close(resolve));
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
}

console.log('\n=============================================');
console.log(`WHATSAPP BRIDGE TEST SUMMARY:`);
console.log(`Total Passed: ${results.passed.length}`);
console.log(`Total Failed: ${results.failed.length}`);
console.log('=============================================\n');

if (results.failed.length > 0) {
  process.exit(1);
}
process.exit(0);
