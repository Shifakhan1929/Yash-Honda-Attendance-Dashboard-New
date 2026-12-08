import assert from 'node:assert';
import { createRequire } from 'node:module';
import { getEmployeeDayBiometric as getCalcDayBiometric, recalculateEmployeeWithRules } from '../frontend/src/utils/attendanceCalculations.js';
import { getEmployeeDayBiometric as getDateHelperDayBiometric } from '../frontend/src/utils/dateHelpers.js';

const require = createRequire(import.meta.url);
const { mergeMonthlyAttendanceWithLocks } = require('../backend/api/_lib/locks.js');

console.log('=== RUNNING MUSTER STATUS SYNC & PRECEDENCE TESTS ===\n');

// 1. Old mismatch scenario: days='P' + stale dayDetails.status='A'
{
  const emp = {
    doj: '2025-01-01',
    days: { '1': 'P' },
    dayDetails: {
      '1': {
        inTime: '09:58',
        outTime: '19:02',
        status: 'A',
        lateMin: 0,
        earlyMin: 0
      }
    }
  };
  const d1 = getCalcDayBiometric(emp, 1, {});
  assert.strictEqual(d1.status, 'P', 'attendanceCalculations.getEmployeeDayBiometric must prefer main sheet days over stale detail.status');
  const b1 = getDateHelperDayBiometric(emp, 1, {});
  assert.strictEqual(b1.status, 'P', 'dateHelpers.getEmployeeDayBiometric must prefer main sheet days over stale detail.status');
  console.log('  [PASS] 1. Stale dayDetails.status="A" overridden by main sheet days="P"');
}

// 2. Manual override (A -> P, LT-20, EG-20) survives recalculateEmployeeStats with biometric punches
{
  const shifts = [{ id: 's1', name: 'General', startTime: '10:00', endTime: '19:00', graceMinutes: 5 }];
  const rules = { lateGraceMinutes: 5, earlyGraceMinutes: 5, waiveGraceUnderThreshold: true };

  const emp = {
    doj: '2025-01-01',
    assignedShiftId: 's1',
    days: { '2': 'P', '3': 'LT-20', '4': 'EG-20' },
    dayDetails: {
      '2': { inTime: '10:45', outTime: '18:00', status: 'P', is_manual: true, lateMin: 0, earlyMin: 0, rawLateMin: 0, rawEarlyMin: 0 },
      '3': { inTime: '10:00', outTime: '19:00', status: 'LT-20', is_manual: true, lateMin: 20, earlyMin: 0, rawLateMin: 20, rawEarlyMin: 0 },
      '4': { inTime: '10:00', outTime: '19:00', status: 'EG-20', is_manual: true, lateMin: 0, earlyMin: 20, rawLateMin: 0, rawEarlyMin: 20 }
    }
  };

  recalculateEmployeeWithRules(emp, rules, 10, 30, shifts, []);
  assert.strictEqual(emp.days['2'], 'P', 'Manual P must survive recalculation despite late/early punches');
  assert.strictEqual(emp.days['3'], 'LT-20', 'Manual LT-20 must survive recalculation');
  assert.strictEqual(emp.days['4'], 'EG-20', 'Manual EG-20 must survive recalculation');
  console.log('  [PASS] 2. Manual overrides (P, LT-20, EG-20) with is_manual=true survive recalculation');
}

// 3. Backend mergeMonthlyAttendanceWithLocks: save & Clear Status
{
  const existingRow = {
    days: { '1': 'A', '2': 'P' },
    day_details: {
      '1': { inTime: '10:00', outTime: '19:00', status: 'A', lateMin: 0, earlyMin: 0 },
      '2': { status: 'P' }
    }
  };

  // Save A -> LT-20 on day 1, and Clear Status on day 2
  const merged = mergeMonthlyAttendanceWithLocks({
    incomingDays: { '1': 'LT-20', '2': '' },
    incomingDetails: {
      '1': { inTime: '10:00', outTime: '19:00', status: 'LT-20', is_manual: true, lateMin: 20, earlyMin: 0 },
      '2': { status: '', is_manual: false, cleared: true, lateMin: 0, earlyMin: 0 }
    },
    existingRow
  });

  assert.strictEqual(merged.days['1'], 'LT-20', 'Day 1 updated to LT-20');
  assert.strictEqual(merged.dayDetails['1'].is_manual, true, 'Day 1 preserves is_manual=true');
  assert.strictEqual(merged.dayDetails['1'].lateMin, 20, 'Day 1 stores lateMin=20');
  assert.strictEqual('2' in merged.days, false, 'Cleared Day 2 removed from merged.days');
  assert.strictEqual('2' in merged.dayDetails, false, 'Cleared Day 2 removed from merged.dayDetails');
  console.log('  [PASS] 3. locks.js saves manual overrides and removes cleared days cleanly');
}

console.log('\nALL MUSTER STATUS SYNC TESTS PASSED');
