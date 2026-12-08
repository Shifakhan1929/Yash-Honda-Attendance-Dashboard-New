import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

process.env.DB_MODE = 'mock';
process.env.VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || 'BO_test_public_key_placeholder_1234567890abcdef1234567890abcdef1234567890';
process.env.VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || 'test_private_key_placeholder_1234567890abc';

const require = createRequire(import.meta.url);
const jwt = require('../backend/api/_lib/jwt');
const pushLib = require('../backend/api/_lib/push-notifications');
const empNotifLib = require('../backend/api/_lib/employee-notifications');
const waBridge = require('../backend/api/_lib/whatsapp-bridge');
const sendHandler = require('../backend/api/pwa/send');
const historyHandler = require('../backend/api/employee/notifications');

console.log('=== RUNNING EMPLOYEE NOTIFICATION HISTORY E2E TESTS ===\n');

empNotifLib.resetMockEmployeeNotifications();
pushLib.resetMockPushStore();
waBridge.resetMockWhatsAppStore();

let pushSentPayloads = [];
pushLib.setWebPushClient({
  setVapidDetails() {},
  async sendNotification(sub, rawPayload) {
    pushSentPayloads.push({ endpoint: sub.endpoint, payload: JSON.parse(rawPayload) });
    return { statusCode: 201 };
  }
});

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '').split('?')[0];
  if (urlPath === '/api/pwa/send') return sendHandler(req, res);
  if (urlPath === '/api/employee/notifications') return historyHandler(req, res);
  res.statusCode = 404;
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

async function api(route, { method = 'GET', token = null, body = null } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

try {
  const adminToken = jwt.signToken({
    sub: 'phone_9999000001',
    org: 'yashhonda',
    role: 'Admin',
    name: 'Admin Tester'
  }).token;

  const emp1Token = jwt.signToken({
    sub: 'phone_9999001017',
    org: 'yashhonda',
    role: 'Employee',
    empKey: 'punc_1017',
    punch: '1017',
    phone: '9999001017',
    name: 'Nainaz Fd'
  }).token;

  const emp2Token = jwt.signToken({
    sub: 'phone_9999001028',
    org: 'yashhonda',
    role: 'Employee',
    empKey: 'punc_1028',
    punch: '1028',
    phone: '9999001028',
    name: 'Binita Bohara'
  }).token;

  // Subscribe emp1 device so push notifications record delivery
  await pushLib.upsertPushSubscription({
    orgKey: 'yashhonda',
    userKey: 'phone_9999001017',
    empKey: 'punc_1017',
    userName: 'Nainaz Fd',
    phone: '9999001017',
    role: 'Employee',
    dept: 'Front Desk',
    loc: 'Hairport',
    subscription: {
      endpoint: 'https://push.example.test/emp1',
      keys: { p256dh: 'test_p256dh', auth: 'test_auth' }
    }
  });

  // 1. Invalid Bearer token rejected (401)
  const unauthRes = await api('/api/employee/notifications?orgKey=yashhonda', { token: 'invalid-jwt-token' });
  assert.strictEqual(unauthRes.status, 401, 'Invalid token GET must return 401');
  console.log('  [PASS] 1. Invalid token requests blocked with 401');

  // 2. Record punch IN + direct announcement + WhatsApp dispatch for emp1
  const punchRes = await pushLib.notifyEmployeePunchEvents({
    orgKey: 'yashhonda',
    events: [{
      rawPunchId: 9001,
      empKey: 'punc_1017',
      direction: 'in',
      timeStr: '10:02',
      location: 'Hairport',
      attendanceDate: '2026-12-08',
      punchTimeIso: new Date().toISOString()
    }]
  });
  assert.strictEqual(punchRes.sent, 1, 'Biometric punch IN push must deliver to emp1');

  const sendRes = await api('/api/pwa/send', {
    method: 'POST',
    token: adminToken,
    body: {
      orgKey: 'yashhonda',
      targetType: 'employee',
      targetEmpKey: 'punc_1017',
      title: 'Shift Reminder',
      body: 'Please verify your attendance report for today.'
    }
  });
  assert.strictEqual(sendRes.status, 200);
  assert.strictEqual(sendRes.data.sent, 1, 'Admin direct push must deliver to emp1');

  await waBridge.insertDispatchLogs('yashhonda', [{
    refId: 'wa_test_1',
    empKey: 'punc_1017',
    recipientName: 'Nainaz Fd',
    recipientPhone: '919999001017',
    triggerType: 'Late Alert',
    status: 'Delivered',
    messagePreview: 'Dear Nainaz Fd, your clock-in exceeded grace limit.',
    actor: 'Admin Tester'
  }]);

  // 3. Emp1 sees all 3 notifications (push + announcement + whatsapp) and unreadCount === 3
  const emp1History = await api('/api/employee/notifications?orgKey=yashhonda', { token: emp1Token });
  assert.strictEqual(emp1History.status, 200);
  assert.strictEqual(emp1History.data.totalCount, 3, `Expected 3 notifications for emp1, got ${emp1History.data.totalCount}`);
  assert.strictEqual(emp1History.data.unreadCount, 3, 'All 3 new notifications should initially be unread');
  assert.ok(emp1History.data.items.some(i => i.channel === 'push' && i.title === 'Attendance Marked'));
  assert.ok(emp1History.data.items.some(i => i.channel === 'push' && i.title === 'Shift Reminder' && i.body.includes('verify your attendance report')));
  assert.ok(emp1History.data.items.some(i => i.channel === 'whatsapp' && i.title === 'Late Alert'));
  console.log('  [PASS] 2 & 3. Unified history aggregates Punch Push, Direct Announcements & WhatsApp with accurate unread count');

  // 4. Privacy & Isolation checks
  const emp2History = await api('/api/employee/notifications?orgKey=yashhonda', { token: emp2Token });
  assert.strictEqual(emp2History.status, 200);
  assert.strictEqual(emp2History.data.totalCount, 0, 'Other employees must NOT see emp1 notifications');

  const crossReadBlocked = await api('/api/employee/notifications?orgKey=yashhonda&empKey=punc_1017', { token: emp2Token });
  assert.strictEqual(crossReadBlocked.status, 403, 'Employee trying to read another empKey must get 403 Forbidden');
  console.log('  [PASS] 4. Strict per-employee isolation and 403 cross-employee protection enforced');

  // 5. Admin preview read must NOT clear emp1 unreadCount; emp1 own mark_read clears unreadCount
  const adminPreviewGet = await api('/api/employee/notifications?orgKey=yashhonda&empKey=punc_1017', { token: adminToken });
  assert.strictEqual(adminPreviewGet.status, 200);
  assert.strictEqual(adminPreviewGet.data.totalCount, 3, 'Admin preview returns emp1 history');

  const adminPreviewMark = await api('/api/employee/notifications', {
    method: 'POST',
    token: adminToken,
    body: { orgKey: 'yashhonda', empKey: 'punc_1017', action: 'mark_read' }
  });
  assert.strictEqual(adminPreviewMark.data.previewOnly, true);

  const emp1StillUnread = await api('/api/employee/notifications?orgKey=yashhonda', { token: emp1Token });
  assert.strictEqual(emp1StillUnread.data.unreadCount, 3, 'Admin preview must not wipe employee unread count');

  const markReadRes = await api('/api/employee/notifications', {
    method: 'POST',
    token: emp1Token,
    body: { orgKey: 'yashhonda', action: 'mark_read' }
  });
  assert.strictEqual(markReadRes.status, 200);
  assert.ok(markReadRes.data.lastSeenAt);

  const afterRead = await api('/api/employee/notifications?orgKey=yashhonda', { token: emp1Token });
  assert.strictEqual(afterRead.data.unreadCount, 0, 'Employee mark_read must clear unreadCount to 0');
  console.log('  [PASS] 5. Admin preview isolation & employee mark_read unread reset verified');

  // 6. Broadcast matching matrix check (admins never leak to employees)
  assert.strictEqual(empNotifLib.doesAuditBroadcastMatchEmployee({ targetType: 'all' }, { role: 'Employee' }), true);
  assert.strictEqual(empNotifLib.doesAuditBroadcastMatchEmployee({ targetType: 'admins' }, { role: 'Employee' }), false);
  assert.strictEqual(empNotifLib.doesAuditBroadcastMatchEmployee({ targetType: 'admins' }, { role: 'Admin' }), true);
  assert.strictEqual(empNotifLib.doesAuditBroadcastMatchEmployee({ targetType: 'dept', targetDept: 'Front Desk' }, { dept: 'front desk', role: 'Employee' }), true);
  assert.strictEqual(empNotifLib.doesAuditBroadcastMatchEmployee({ targetType: 'location', targetLocation: 'Hairport' }, { loc: 'Bigwing', role: 'Employee' }), false);
  console.log('  [PASS] 6. Broadcast audience filtering prevents admin alert leakage');

  // 7. Frontend EmployeePortalPage UI contract verification
  const essSource = fs.readFileSync(path.resolve('frontend/src/pages/EmployeePortalPage.jsx'), 'utf8');
  assert.ok(essSource.includes('id="ess-btn-notifications"'), 'Today view must render #ess-btn-notifications icon button');
  assert.ok(essSource.includes('id="ess-btn-notifications-report"'), 'Report view must render #ess-btn-notifications-report icon button');
  assert.ok(essSource.includes('id="ess-notif-history-modal"'), 'Notification history modal must be rendered');
  assert.ok(essSource.includes('fetchEmployeeNotifications') && essSource.includes('markEmployeeNotificationsRead'));
  console.log('  [PASS] 7. EmployeePortalPage notification bell icon & history modal contract verified');

  console.log('\nALL EMPLOYEE NOTIFICATION HISTORY TESTS PASSED!');
} finally {
  pushLib.resetWebPushClient();
  pushLib.resetMockPushStore();
  empNotifLib.resetMockEmployeeNotifications();
  waBridge.resetMockWhatsAppStore();
  server.close();
}
