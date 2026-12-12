import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

import {
  recalculateEmployeeWithRules,
  getEmployeeDayBiometric,
  resolveConfiguredSinglePunchStatus
} from '../frontend/src/utils/attendanceCalculations.js';
import { resolveCellAttendanceStatus } from '../frontend/src/utils/dateHelpers.js';
import {
  resolveEssDayStatus,
  buildTodayStatusContent,
  getLedgerStatusExplanation
} from '../frontend/src/utils/essStatusMessages.js';
import { classifyDayMetrics } from '../frontend/src/utils/daywiseCounts.js';
import { createBridgeService } from '../whatsapp-bridge/index.js';

const require = createRequire(import.meta.url);
process.env.DB_MODE = 'mock';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_sp_wa_secret_' + crypto.randomBytes(8).toString('hex');
process.env.WHATSAPP_BRIDGE_SECRET = 'test_sp_wa_bridge_secret_123';

const jwt = require('../backend/api/_lib/jwt');
const waLib = require('../backend/api/_lib/whatsapp-bridge');
const { resolveTodayAbsentCutoff } = require('../backend/api/_lib/shift-resolver');
const configHandler = require('../backend/api/whatsapp/config');
const sessionSyncHandler = require('../backend/api/whatsapp/session-sync');
const statusHandler = require('../backend/api/whatsapp/status');

console.log('\n=== RUNNING SINGLE PUNCH EMPLOYEE SYNC & AUTO WHATSAPP TRIGGER TESTS ===\n');

const ORG_SHIFTS = [
  { shift_id: 's_10', name: '10 AM', start_time: '10:00', end_time: '19:00', grace_minutes: 10 }
];
const TODAY_IST = { year: 2026, monthIdx: 11, day: 12 };

function makeSinglePunchEmp({ dayNum = 12, inTime = '10:05', outTime = '', status = 'MP', isManual = false, overrides = {} } = {}) {
  const dStr = String(dayNum);
  return {
    id: 'emp_sp_1',
    empKey: 'punc_1021',
    punc: '1021',
    name: 'Atish Dudhal',
    loc: 'Hairport Salunke Vihar',
    doj: '2025-01-01',
    assignedShiftId: 's_10',
    assignedShifts: [{ shiftId: 's_10', slotOrder: 1, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }],
    _year: 2026,
    _monthIdx: 11,
    days: { [dStr]: status },
    dayDetails: {
      [dStr]: {
        inTime,
        outTime,
        singlePunch: true,
        status,
        ...(isManual ? { is_manual: true } : {})
      }
    },
    ...overrides
  };
}

// PART 1: Admin vs Employee Screen Single Punch parity across MP, A, P, HD
{
  const expectedBadgeByCode = {
    MP: 'MP (MISSING PUNCH)',
    A: 'ABSENT',
    P: 'PRESENT',
    HD: 'HALF DAY (HD)'
  };

  for (const targetCode of ['MP', 'A', 'P', 'HD']) {
    // 1a. Global rule Single Punch Policy (IN-only and OUT-only)
    for (const [label, inT, outT] of [
      ['IN-only', '10:05', ''],
      ['OUT-only', '', '19:05']
    ]) {
      const rules = { singlePunchPolicy: targetCode, fullDayMinHours: 7.5, halfDayMinHours: 4.0, absentCeilingHours: 4.0 };
      const emp = recalculateEmployeeWithRules(
        makeSinglePunchEmp({ dayNum: 12, inTime: inT, outTime: outT, status: 'MP' }),
        rules,
        11,
        31,
        ORG_SHIFTS
      );

      assert.strictEqual(emp.days['12'], targetCode, `1a (${label}): Admin recalculated days[12] must be ${targetCode}`);
      const bio = getEmployeeDayBiometric(emp, 12, rules, false);
      assert.strictEqual(bio.status, targetCode, `1a (${label}): biometric status must be ${targetCode}`);

      const essStatus = resolveEssDayStatus({
        bio,
        rawCode: emp.days['12'],
        emp,
        rules,
        scheduledSpanMinutes: 540
      });
      assert.strictEqual(essStatus, targetCode, `1a (${label}): Employee screen status must equal ${targetCode}`);

      const hero = buildTodayStatusContent({
        todayStatus: essStatus,
        todayRaw: emp.days['12'],
        todayBio: bio,
        dayDetail: emp.dayDetails['12'],
        rules
      });
      assert.strictEqual(hero.statusText, expectedBadgeByCode[targetCode], `1a (${label}): Employee Hero badge must match ${targetCode}`);

      const ledgerExplain = getLedgerStatusExplanation({ status: essStatus, inTime: bio.inTime, outTime: bio.outTime }, rules);
      assert.ok(ledgerExplain.shortLabel.length > 0, `1a (${label}): Ledger explanation present for ${targetCode}`);

      const daywiseMetrics = classifyDayMetrics(emp, 12, { year: 2026, monthIdx: 11, totalDays: 31, rules, istToday: TODAY_IST });
      if (targetCode === 'MP') assert.ok(daywiseMetrics.has('MISSING') && daywiseMetrics.has('PRESENT'));
      if (targetCode === 'A') assert.ok(daywiseMetrics.has('ABSENT'));
      if (targetCode === 'P') assert.ok(daywiseMetrics.has('PRESENT') && !daywiseMetrics.has('MISSING'));
      if (targetCode === 'HD') assert.ok(daywiseMetrics.has('HALF_DAY') && daywiseMetrics.has('PRESENT'));
    }

    // 1b. Manual Admin override on Muster (is_manual = true) even when global rule is MP
    const globalMpRules = { singlePunchPolicy: 'MP', fullDayMinHours: 7.5, halfDayMinHours: 4.0, absentCeilingHours: 4.0 };
    const manualEmp = recalculateEmployeeWithRules(
      makeSinglePunchEmp({ dayNum: 12, inTime: '10:02', outTime: '', status: targetCode, isManual: true }),
      globalMpRules,
      11,
      31,
      ORG_SHIFTS
    );
    assert.strictEqual(manualEmp.days['12'], targetCode, `1b: Manual override ${targetCode} must survive recalculation`);
    const manualBio = getEmployeeDayBiometric(manualEmp, 12, globalMpRules, false);
    const manualEss = resolveEssDayStatus({
      bio: manualBio,
      rawCode: manualEmp.days['12'],
      emp: manualEmp,
      rules: globalMpRules
    });
    assert.strictEqual(manualEss, targetCode, `1b: Employee screen must display manual Single Punch status ${targetCode}`);
  }

  // 1c. Shift/Branch override precedence & un-evaluated fallback consistency
  const scopedRules = {
    singlePunchPolicy: 'MP',
    singlePunchPolicyByBranch: { 'Hairport Salunke Vihar': 'A' },
    singlePunchPolicyByShift: { s_10: 'HD' }
  };
  const bareEmp = makeSinglePunchEmp({ dayNum: 12, inTime: '10:05', outTime: '', status: '' });
  bareEmp.days = {};
  bareEmp.dayDetails['12'] = { inTime: '10:05', outTime: '', status: '', singlePunch: true, shiftInfo: { shiftId: 's_10' } };
  assert.strictEqual(resolveConfiguredSinglePunchStatus(bareEmp, bareEmp.dayDetails['12'], scopedRules), 'HD');
  const cellRes = resolveCellAttendanceStatus({
    rawPunch: '',
    dayDetail: bareEmp.dayDetails['12'],
    dayNum: 12,
    monthIdx: 11,
    year: 2026,
    emp: bareEmp,
    rules: scopedRules,
    istDate: TODAY_IST
  });
  const bioBare = getEmployeeDayBiometric(bareEmp, 12, scopedRules, false);
  const essBare = resolveEssDayStatus({ bio: bioBare, rawCode: '', emp: bareEmp, rules: scopedRules });
  assert.strictEqual(cellRes.status, 'HD');
  assert.strictEqual(bioBare.status, 'HD');
  assert.strictEqual(essBare, 'HD');

  // 1d. Weekly Off / Leave protection still preserved on single punch
  const woEmp = makeSinglePunchEmp({ dayNum: 6, inTime: '10:05', outTime: '', status: 'WO', isManual: true });
  assert.strictEqual(resolveEssDayStatus({ bio: getEmployeeDayBiometric(woEmp, 6, { singlePunchPolicy: 'A' }), rawCode: 'WO', emp: woEmp, rules: { singlePunchPolicy: 'A' } }), 'WO');

  console.log('  [PASS] 1. Single Punch sync (MP, A, P, HD) matches 100% across Admin & Employee screens');
}

// PART 2: WhatsApp End-of-Day Automatic Trigger & Scheduled Execution Verification
{
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yh-wa-auto-sched-'));
  const authDir = path.join(tempDir, 'auth');
  const dataDir = path.join(tempDir, 'data');

  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const p = u.pathname.replace(/\/+$/, '') || '/';
    req.query = Object.fromEntries(u.searchParams.entries());
    if (p === '/api/whatsapp/config') return configHandler(req, res);
    if (p === '/api/whatsapp/status') return statusHandler(req, res);
    if (p === '/api/whatsapp/session-sync') return sessionSyncHandler(req, res);
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;

  const sentMessages = [];
  const bridge = createBridgeService({
    port: 0,
    bridgeSecret: process.env.WHATSAPP_BRIDGE_SECRET,
    backendSyncUrl: `${baseUrl}/api/whatsapp/session-sync`,
    sessionKey: 'auto-sched-test',
    minIntervalMs: 15,
    maxJitterMs: 5,
    dailyMaxMessages: 50,
    typingSimulationMs: 0,
    authDir,
    dataDir,
    enableScheduler: false,
    socketFactory: async ({ authDir: dir, onOpen }) => {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'creds.json'), JSON.stringify({ me: { id: '919425652018:1@s.whatsapp.net' } }));
      onOpen('919425652018');
      return {
        user: { id: '919425652018:1@s.whatsapp.net' },
        sendPresenceUpdate: async () => {},
        sendMessage: async (jid, content) => {
          const msgId = `AUTO-${sentMessages.length + 1}`;
          sentMessages.push({ jid, digits: String(jid).split('@')[0], text: content.text, msgId });
          return { key: { id: msgId } };
        },
        logout: async () => {},
        end: () => {}
      };
    }
  });

  try {
    waLib.resetMockWhatsAppStore();
    const bridgePort = await bridge.start({ autoConnect: true });
    process.env.WA_BRIDGE_URL = `http://127.0.0.1:${bridgePort}`;
    await new Promise((r) => setTimeout(r, 80));

    const adminToken = jwt.signToken({
      sub: 'owner_e2e',
      org: 'yashhonda',
      role: 'Owner',
      name: 'Yash Owner',
      phone: '9900000002'
    }).token;

    // Seed employees & today's attendance on 2026-12-12 (Saturday)
    const testDateIso = '2026-12-12';
    const dayKey = '12';
    waLib.mockStore.employeesByOrg.set('yashhonda', [
      { empKey: 'emp_a1', name: 'Neha Verma', phone: '9833333333', role: 'Employee', dept: 'Sales', loc: 'HQ', doj: '2025-01-01', extraMeta: {} },
      { empKey: 'emp_lt1', name: 'Rohan Kulkarni', phone: '9811111111', role: 'Employee', dept: 'Sales', loc: 'HQ', doj: '2025-01-01', extraMeta: {} },
      { empKey: 'emp_exit1', name: 'Former Staff', phone: '9877777777', role: 'Employee', dept: 'Sales', loc: 'HQ', doj: '2025-01-01', extraMeta: { status: 'inactive', terminated: true, leftDate: '2026-12-10' } }
    ]);
    const attMap = new Map();
    attMap.set('emp_a1', { days: { [dayKey]: 'A' }, dayDetails: {} });
    attMap.set('emp_lt1', { days: { [dayKey]: 'LT-20' }, dayDetails: { [dayKey]: { inTime: '10:20' } } });
    attMap.set('emp_exit1', { days: { [dayKey]: 'A' }, dayDetails: {} });
    waLib.mockStore.attendanceByOrg.set('yashhonda::2026::11', attMap);

    // Owner configures Criteria + Scheduled Daily Time 21:30 IST (with Save Trigger)
    const saveRes = await fetch(`${baseUrl}/api/whatsapp/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        orgKey: 'yashhonda',
        criteria: {
          lateArrival: { enabled: true },
          absentToday: { enabled: true },
          earlyLogout: { enabled: false },
          halfDay: { enabled: false },
          lateStreak: { enabled: false, threshold: 3 }
        },
        schedule: {
          triggerMode: 'scheduled_time',
          triggerActive: true,
          delaySeconds: 10,
          scheduledTimeIst: '21:30',
          skipSundaysHolidays: false,
          quietHoursEnabled: false
        }
      })
    });
    assert.strictEqual(saveRes.status, 200);

    // 2a. Before 21:30 IST (21:29 IST = 15:59 UTC): must NOT fire
    const beforeTarget = new Date(`${testDateIso}T15:59:00Z`);
    const tickBefore = await waLib.processScheduledWhatsAppAutoAlerts(beforeTarget);
    assert.strictEqual(tickBefore.ok, true);
    assert.strictEqual(tickBefore.processedOrgs, 0, '2a: Must NOT send before configured scheduled time 21:30 IST');
    assert.strictEqual(sentMessages.length, 0);

    // 2b. At 21:30 IST (16:00 UTC): MUST fire automatically without manual intervention
    const atTarget = new Date(`${testDateIso}T16:00:00Z`);
    const tickAt = await waLib.processScheduledWhatsAppAutoAlerts(atTarget);
    assert.strictEqual(tickAt.ok, true);
    assert.strictEqual(tickAt.processedOrgs, 1);
    assert.strictEqual(tickAt.summary.yashhonda.absentToday.queued, 1);
    assert.strictEqual(tickAt.summary.yashhonda.lateArrival.queued, 1);

    await new Promise((r) => setTimeout(r, 150));
    const phones = sentMessages.map((m) => m.digits);
    assert.ok(phones.includes('919833333333'), '2b: Absent employee received automatic end-of-day WhatsApp alert');
    assert.ok(phones.includes('919811111111'), '2b: Late employee received automatic end-of-day WhatsApp alert');
    assert.ok(!phones.includes('919877777777'), '2b: Exited employee skipped cleanly');
    assert.ok(sentMessages[0].text.includes('official Yash Honda HR number'), '2b: Contact footer appended');

    // 2c. Next minute 21:31 IST (16:01 UTC): must deduplicate and send 0 duplicates
    const prevCount = sentMessages.length;
    const afterTarget = new Date(`${testDateIso}T16:01:00Z`);
    const tickAfter = await waLib.processScheduledWhatsAppAutoAlerts(afterTarget);
    assert.strictEqual(tickAfter.summary.yashhonda.absentToday.queued, 0, '2c: Absent deduplicated on subsequent tick');
    assert.strictEqual(tickAfter.summary.yashhonda.lateArrival.queued, 0, '2c: Late deduplicated on subsequent tick');
    assert.strictEqual(sentMessages.length, prevCount);

    // 2d. Shared resolveTodayAbsentCutoff sanity (used by both reconciliation-service and whatsapp-bridge)
    const shiftsMap = new Map([['s_10', ORG_SHIFTS[0]]]);
    const cutoffOk = resolveTodayAbsentCutoff({
      dateStr: testDateIso,
      dayOfWeek: 6,
      empMeta: { loc: 'Hairport Salunke Vihar', assigned_shift_id: 's_10' },
      empShiftsList: [{ shift_id: 's_10', is_primary: true, applicable_days: [0, 1, 2, 3, 4, 5, 6] }],
      shiftsMap,
      orgHolidays: [],
      orgExceptions: [],
      graceMinutes: 60
    });
    assert.strictEqual(cutoffOk.shouldCheckCutoff, true);
    assert.strictEqual(cutoffOk.absentAfterMin, 11 * 60);

    console.log('  [PASS] 2. WhatsApp auto-trigger fires at scheduled IST time, skips before time, deduplicates & appends HR footer');
  } finally {
    await bridge.stop().catch(() => {});
    await new Promise((r) => srv.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

console.log('\nALL SINGLE PUNCH SYNC & WHATSAPP AUTO-TRIGGER TESTS PASSED!\n');
