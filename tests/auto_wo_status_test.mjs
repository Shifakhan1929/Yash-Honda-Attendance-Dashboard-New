import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { DEFAULT_ATTENDANCE_RULES } from '../frontend/src/utils/constants.js';
import { recalculateEmployeeWithRules, getEmployeeDayBiometric } from '../frontend/src/utils/attendanceCalculations.js';
import { buildTodayStatusContent, getLedgerStatusExplanation } from '../frontend/src/utils/essStatusMessages.js';
import { classifyDayMetrics } from '../frontend/src/utils/daywiseCounts.js';

const require = createRequire(import.meta.url);
const { DEFAULT_ATTENDANCE_RULES: BACKEND_DEFAULT_RULES, getOrgAttendanceRules, saveOrgAttendanceRules } = require('../backend/api/_lib/rules.js');

console.log('=== RUNNING AUTO-WO RULE ACTIVATION & WO STATUS TESTS ===\n');

// 1. Default rules align frontend + backend with Auto-WO enabled for absentToWoCount=4
assert.strictEqual(DEFAULT_ATTENDANCE_RULES.enableAbsentToWo, true, '1a. Frontend DEFAULT_ATTENDANCE_RULES enables Auto-WO by default');
assert.strictEqual(DEFAULT_ATTENDANCE_RULES.absentToWoCount, 4, '1b. Frontend default Auto-WO cap is 4');
assert.strictEqual(BACKEND_DEFAULT_RULES.enableAbsentToWo, true, '1c. Backend DEFAULT_ATTENDANCE_RULES enables Auto-WO by default');
assert.strictEqual(BACKEND_DEFAULT_RULES.absentToWoCount, 4, '1d. Backend default Auto-WO cap is 4');
console.log('  [PASS] 1. Frontend & Backend defaults enable Auto-WO (4 Days)');

// 2. Converting A -> WO sets status to WO (not P), updates dayDetails, increments wo & convertedWo (not tpd)
{
  const emp = {
    id: 'emp-awo-1',
    name: 'Test Auto WO',
    doj: '2025-01-01',
    _year: 2026,
    _monthIdx: 10,
    days: { '1': 'P', '2': 'A', '3': 'A', '4': 'P', '5': 'A' },
    dayDetails: {
      '2': { status: 'A', inTime: '10:00', outTime: '11:00', duration: '01:00' },
      '3': { status: 'A' },
      '5': { status: 'A' }
    }
  };
  const out = recalculateEmployeeWithRules(emp, { ...DEFAULT_ATTENDANCE_RULES, absentToWoCount: 2 }, 10, 30, [], []);
  assert.strictEqual(out.days['2'], 'WO', '2a. First A converted to WO, not P');
  assert.strictEqual(out.days['3'], 'WO', '2b. Second A converted to WO up to cap=2');
  assert.strictEqual(out.days['5'], 'A', '2c. Third A stays A once cap=2 exhausted');
  assert.strictEqual(out.dayDetails['2']?.status, 'WO', '2d. dayDetails[2].status synced to WO');
  assert.strictEqual(out.dayDetails['2']?.autoWoConverted, true, '2e. dayDetails[2].autoWoConverted marked true');
  assert.strictEqual(out.autoWoDays['2'], true, '2f. autoWoDays records Day 2');
  assert.strictEqual(out.tpd, 2, '2g. Present (tpd) stays 2 (WO never counted as P)');
  assert.strictEqual(out.wo, 2, '2h. Weekly off (wo) increments to 2');
  assert.strictEqual(out.convertedWo, 2, '2i. convertedWo equals 2');
  assert.strictEqual(out.ab, 1, '2j. Remaining absent equals 1');

  const bio2 = getEmployeeDayBiometric(out, 2, DEFAULT_ATTENDANCE_RULES);
  assert.strictEqual(bio2.status, 'WO', '2k. getEmployeeDayBiometric returns WO even with short punches');
  assert.strictEqual(bio2.autoWoConverted, true, '2l. getEmployeeDayBiometric exposes autoWoConverted');

  const metrics2 = classifyDayMetrics(out, 2, { year: 2026, monthIdx: 10, totalDays: 30, rules: DEFAULT_ATTENDANCE_RULES, istToday: { year: 2026, monthIdx: 10, day: 10 } });
  assert.strictEqual(metrics2.has('PRESENT'), false, '2m. Daywise metrics do NOT count converted WO as PRESENT');
  assert.strictEqual(metrics2.has('ABSENT'), false, '2n. Daywise metrics do NOT count converted WO as ABSENT');

  const essContent = buildTodayStatusContent({
    todayStatus: 'WO',
    todayRaw: 'WO',
    todayBio: bio2,
    dayDetail: out.dayDetails['2'],
    rules: DEFAULT_ATTENDANCE_RULES
  });
  assert.strictEqual(essContent.statusText, 'WEEKLY OFF (WO)', '2o. ESS Today hero displays WEEKLY OFF (WO)');
  assert.ok(essContent.titleText.includes('Auto-WO'), '2p. ESS Today title reflects Auto-WO relief');
  assert.strictEqual(getLedgerStatusExplanation({ status: 'WO' }).shortLabel, 'Weekly Off (WO)', '2q. ESS ledger displays Weekly Off (WO)');
  console.log('  [PASS] 2. Auto-WO converts A -> WO (never P) across stats, bio, daywise, and ESS');
}

// 3. Static checks: Muster & CEO Drilldown render WO visibly instead of hiding it like blank P
{
  const musterSrc = fs.readFileSync(new URL('../frontend/src/pages/MusterMatrixPage.jsx', import.meta.url), 'utf8');
  assert.strictEqual(
    musterSrc.includes('else if (!rawPunch || /^WO\\b|^SWO\\b/i.test(rawPunch))'),
    false,
    '3a. MusterMatrixPage no longer hides WO/SWO as blank cells'
  );
  assert.ok(
    musterSrc.includes("else if (/^WO\\b|^SWO\\b/i.test(rawPunch))"),
    '3b. MusterMatrixPage explicitly renders WO/SWO status'
  );

  const ceoDrawerSrc = fs.readFileSync(new URL('../frontend/src/components/common/CeoDrilldownDrawer.jsx', import.meta.url), 'utf8');
  assert.strictEqual(
    ceoDrawerSrc.includes("const displayCode = /^(WO|SWO)\\b/i.test(selectedDayRow.status) ? '—'"),
    false,
    '3c. CeoDrilldownDrawer no longer masks WO as — (which fell into ON TIME / PRESENT)'
  );
  assert.ok(
    ceoDrawerSrc.includes("WEEKLY OFF (WO)"),
    '3d. CeoDrilldownDrawer Level 3 explicitly labels WO as WEEKLY OFF'
  );
  assert.strictEqual(typeof getOrgAttendanceRules, 'function');
  assert.strictEqual(typeof saveOrgAttendanceRules, 'function');
  console.log('  [PASS] 3. Muster & Owner Drilldown explicitly render WO status instead of blank/Present');
}

console.log('\nALL AUTO-WO STATUS TESTS PASSED!');
