import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

process.env.DB_MODE = 'mock';

const require = createRequire(import.meta.url);
const jwt = require('../backend/api/_lib/jwt');
const historyHandler = require('../backend/api/biometrics/history');

console.log('=== RUNNING MASTER ATTENDANCE PUNCH IN / OUT HISTORY TESTS ===\n');

historyHandler.resetMockBiometricHistoryStore();

// Seed employees, devices, attendance_monthly & raw_biometric_punches
historyHandler.mockStore.employees.push(
  { org_key: 'yashhonda', emp_key: 'punc_1017', sl: 1, punc: '1017', name: 'Nainaz Fd', dept_name: 'Front Desk', desig: 'Front Desk', loc: 'Hairport', shift: '10:00 - 19:00' },
  { org_key: 'yashhonda', emp_key: 'punc_1028', sl: 2, punc: '1028', name: 'Binita Bohara', dept_name: 'Beauty', desig: 'Beautician', loc: 'Hairport', shift: '11:00 - 20:00' }
);

historyHandler.mockStore.devices.push(
  { org_key: 'yashhonda', device_id: 'dev_hairport', device_name: 'HAIRPORT', serial_number: 'BKU7192160271', location_name: 'Hairport' },
  { org_key: 'yashhonda', device_id: 'dev_bigwing', device_name: 'BIGWING', serial_number: 'BW001', location_name: 'Bigwing' }
);

historyHandler.mockStore.attendanceMonthly.push({
  org_key: 'yashhonda',
  emp_key: 'punc_1017',
  year: 2026,
  month_idx: 11,
  days: { '8': 'P', '7': 'MP' },
  day_details: {
    '8': { shiftInfo: { start: '10:00', end: '19:00' }, duration: '08:58' },
    '7': { shiftInfo: { start: '10:00', end: '19:00' }, singlePunch: true }
  }
});

// Punches on Dec 8 & Dec 7 + unmatched scan
historyHandler.mockStore.punches.push(
  { id: 1, org_key: 'yashhonda', device_id: 'dev_hairport', device_sn: 'BKU7192160271', enroll_number: '1017', matched_emp_key: 'punc_1017', punch_time: '2026-12-08T10:02:15+05:30', punch_type: 'check_in', verify_mode: 'fingerprint', source_channel: 'adms_push', processing_status: 'processed' },
  { id: 2, org_key: 'yashhonda', device_id: 'dev_hairport', device_sn: 'BKU7192160271', enroll_number: '1017', matched_emp_key: 'punc_1017', punch_time: '2026-12-08T13:15:00+05:30', punch_type: 'check_in', verify_mode: 'fingerprint', source_channel: 'adms_push', processing_status: 'processed' },
  { id: 3, org_key: 'yashhonda', device_id: 'dev_bigwing', device_sn: 'BW001', enroll_number: '1017', matched_emp_key: 'punc_1017', punch_time: '2026-12-08T19:00:45+05:30', punch_type: 'check_in', verify_mode: 'fingerprint', source_channel: 'adms_push', processing_status: 'processed' },
  { id: 4, org_key: 'yashhonda', device_id: 'dev_hairport', device_sn: 'BKU7192160271', enroll_number: '1017', matched_emp_key: 'punc_1017', punch_time: '2026-12-07T10:12:00+05:30', punch_type: 'check_in', verify_mode: 'fingerprint', source_channel: 'adms_push', processing_status: 'processed' },
  { id: 5, org_key: 'yashhonda', device_id: 'dev_hairport', device_sn: 'BKU7192160271', enroll_number: '1028', matched_emp_key: 'punc_1028', punch_time: '2026-12-08T11:14:00+05:30', punch_type: 'check_in', verify_mode: 'face', source_channel: 'adms_push', processing_status: 'processed' },
  { id: 6, org_key: 'yashhonda', device_id: 'dev_hairport', device_sn: 'BKU7192160271', enroll_number: '1028', matched_emp_key: 'punc_1028', punch_time: '2026-12-08T20:04:00+05:30', punch_type: 'check_in', verify_mode: 'face', source_channel: 'adms_push', processing_status: 'processed' },
  { id: 7, org_key: 'yashhonda', device_id: 'dev_hairport', device_sn: 'BKU7192160271', enroll_number: '99999', matched_emp_key: null, punch_time: '2026-12-08T12:00:00+05:30', punch_type: 'check_in', verify_mode: 'fingerprint', source_channel: 'adms_push', processing_status: 'unmatched' }
);

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '').split('?')[0];
  if (urlPath === '/api/biometrics/history') return historyHandler(req, res);
  res.statusCode = 404;
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

async function api(route, { token = null } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

try {
  const adminToken = jwt.signToken({ sub: 'admin1', org: 'yashhonda', role: 'Admin', name: 'Admin' }).token;
  const empToken = jwt.signToken({ sub: 'emp1', org: 'yashhonda', role: 'Employee', empKey: 'punc_1017', name: 'Nainaz Fd' }).token;

  // 1. Auth & RBAC enforcement
  const badTokenRes = await api('/api/biometrics/history', { token: 'bad-token' });
  assert.strictEqual(badTokenRes.status, 401);
  const empForbiddenRes = await api('/api/biometrics/history', { token: empToken });
  assert.strictEqual(empForbiddenRes.status, 403, 'Employee role must be rejected with 403');
  console.log('  [PASS] 1. Invalid token (401) & Employee role RBAC block (403) verified');

  // 2. Daily IN / OUT mode aggregation
  const dailyRes = await api('/api/biometrics/history?orgKey=yashhonda&mode=daily&startDate=2026-12-07&endDate=2026-12-08', { token: adminToken });
  assert.strictEqual(dailyRes.status, 200);
  assert.strictEqual(dailyRes.data.summary.totalPunches, 7);
  assert.strictEqual(dailyRes.data.summary.dailyRecords, 4);
  assert.strictEqual(dailyRes.data.summary.singlePunchDays, 2); // Dec 7 Nainaz + Dec 8 Unmatched
  assert.strictEqual(dailyRes.data.summary.unmatchedPunches, 1);

  const nainazDec8 = dailyRes.data.rows.find((r) => r.empKey === 'punc_1017' && r.dateIso === '2026-12-08');
  assert.ok(nainazDec8, 'Nainaz Dec 8 daily record must exist');
  assert.strictEqual(nainazDec8.inTime, '10:02');
  assert.strictEqual(nainazDec8.outTime, '19:00');
  assert.strictEqual(nainazDec8.scanCount, 3);
  assert.strictEqual(nainazDec8.isCrossLocation, true, 'Cross-location IN Hairport -> OUT Bigwing flagged');
  assert.strictEqual(nainazDec8.status, 'P');
  assert.strictEqual(nainazDec8.duration, '08:58');

  const nainazDec7 = dailyRes.data.rows.find((r) => r.empKey === 'punc_1017' && r.dateIso === '2026-12-07');
  assert.strictEqual(nainazDec7.isSinglePunch, true);
  assert.strictEqual(nainazDec7.outTime, '');
  console.log('  [PASS] 2. Daily Punch IN / OUT aggregation, cross-branch detection & single-punch handling verified');

  // 3. Raw scan mode & derived IN/MID/OUT roles
  const rawRes = await api('/api/biometrics/history?orgKey=yashhonda&mode=raw&startDate=2026-12-08&endDate=2026-12-08&empKey=punc_1017', { token: adminToken });
  assert.strictEqual(rawRes.status, 200);
  assert.strictEqual(rawRes.data.rows.length, 3);
  assert.strictEqual(rawRes.data.rows[0].derivedRole, 'out');
  assert.strictEqual(rawRes.data.rows[1].derivedRole, 'mid');
  assert.strictEqual(rawRes.data.rows[2].derivedRole, 'in');
  console.log('  [PASS] 3. Raw scan timeline & Punch IN / Mid Scan / Punch OUT roles verified');

  // 4. Branch, device & punchRole filters
  const devFiltered = await api('/api/biometrics/history?orgKey=yashhonda&mode=raw&startDate=2026-12-07&endDate=2026-12-08&deviceSn=BW001', { token: adminToken });
  assert.strictEqual(devFiltered.data.rows.length, 1);
  assert.strictEqual(devFiltered.data.rows[0].location, 'Bigwing');

  const unmatchedRes = await api('/api/biometrics/history?orgKey=yashhonda&mode=raw&startDate=2026-12-07&endDate=2026-12-08&punchRole=unmatched', { token: adminToken });
  assert.strictEqual(unmatchedRes.data.rows.length, 1);
  assert.strictEqual(unmatchedRes.data.rows[0].enrollNumber, '99999');
  console.log('  [PASS] 4. Machine SN, employee, and unmatched scan filters verified');

  // 5. Frontend wiring & component contracts
  const navSrc = fs.readFileSync(path.resolve('frontend/src/utils/navigationRegistry.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.resolve('frontend/src/layouts/MainLayout.jsx'), 'utf8');
  const mobileBarSrc = fs.readFileSync(path.resolve('frontend/src/layouts/MobileTopBar.jsx'), 'utf8');
  const punchesPageSrc = fs.readFileSync(path.resolve('frontend/src/pages/PunchesPage.jsx'), 'utf8');
  const tabSrc = fs.readFileSync(path.resolve('frontend/src/components/admin/MasterAttendanceTab.jsx'), 'utf8');
  assert.ok(navSrc.includes("id: 'punches'") && navSrc.includes("navLabel: 'Punches'"));
  assert.ok(!navSrc.includes("id: 'master-attendance'"));
  assert.ok(mainSrc.includes("currentSuiteView === 'punches'") && mainSrc.includes('<PunchesPage />'));
  assert.ok(mobileBarSrc.includes('mview-btn-punches') && punchesPageSrc.includes('<MasterAttendanceTab />'));
  assert.ok(tabSrc.includes('master-attendance-daily-table') && tabSrc.includes('master-attendance-raw-table'));
  assert.ok(tabSrc.includes('Punches'));
  console.log('  [PASS] 5. Top-level Punches suite tab registration & UI contracts verified');

  console.log('\nALL MASTER ATTENDANCE PUNCH IN / OUT TESTS PASSED!');
} finally {
  historyHandler.resetMockBiometricHistoryStore();
  server.close();
}
