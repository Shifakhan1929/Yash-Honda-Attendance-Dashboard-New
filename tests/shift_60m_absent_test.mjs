import assert from 'node:assert';
import { createRequire } from 'node:module';
import {
  NO_PUNCH_ABSENT_GRACE_MINUTES,
  resolveShiftCutoffMinutesForDay,
  shouldAutoMarkAbsentAfterShift,
  applyAutoAbsentAfterShift,
  recalculateEmployeeWithRules,
  getEmployeeDayBiometric
} from '../frontend/src/utils/attendanceCalculations.js';
import { classifyDayMetrics, buildDaywiseIndex } from '../frontend/src/utils/daywiseCounts.js';

const require = createRequire(import.meta.url);
const { reconcileDayPunches } = require('../backend/api/_lib/biometric-reconciler.js');

console.log('=== RUNNING SHIFT + 60M AUTO-ABSENT & PRESERVATION TESTS ===\n');

const ORG_SHIFTS = [
  { shift_id: 's_10', name: '10 AM', start_time: '10:00', end_time: '19:00', grace_minutes: 10 },
  { shift_id: 's_11', name: '11 AM', start_time: '11:00', end_time: '20:00', grace_minutes: 10 },
  { shift_id: 's_12', name: '12 PM', start_time: '12:00', end_time: '21:00', grace_minutes: 10 },
  { shift_id: 's_09', name: '09 AM', start_time: '09:00', end_time: '18:00', grace_minutes: 10 }
];

// Fixed Tuesday 2026-12-08 in IST
const TODAY_IST = { year: 2026, monthIdx: 11, day: 8 };
const DAYS_IN_DEC = 31;
const BASE_RULES = {
  lateGraceMinutes: 10,
  earlyGraceMinutes: 10,
  waiveGraceUnderThreshold: true,
  fullDayMinHours: 7.5,
  halfDayMinHours: 4.0,
  absentCeilingHours: 4.0
};

function makeEmp(overrides = {}) {
  return {
    id: 'emp_test',
    empKey: 'punc_1001',
    name: 'Test Employee',
    loc: 'Hairport',
    doj: '2025-01-01',
    _year: 2026,
    _monthIdx: 11,
    days: {},
    dayDetails: {},
    assignedShifts: [{ shiftId: 's_10', slotOrder: 1, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }],
    ...overrides
  };
}

// 1. Single shift: blank at 59 mins, Absent at 60 mins & later
{
  assert.strictEqual(NO_PUNCH_ABSENT_GRACE_MINUTES, 60);

  const empBefore = recalculateEmployeeWithRules(makeEmp(), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(empBefore, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 10, minutes: 59, totalMinutes: 10 * 60 + 59 }
  });
  assert.strictEqual(empBefore.days['8'] || '', '', '1a. 59 mins after 10:00 shift remains blank');
  assert.strictEqual(empBefore.ab, 0);

  const empAt60 = recalculateEmployeeWithRules(makeEmp(), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(empAt60, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 11, minutes: 0, totalMinutes: 11 * 60 }
  });
  assert.strictEqual(empAt60.days['8'], 'A', '1b. Exactly 60 mins after 10:00 shift (11:00) marks A');
  assert.strictEqual(empAt60.dayDetails['8']?.autoAbsentShiftMissed, true);
  assert.strictEqual(empAt60.dayDetails['8']?.shiftStart, '10:00');
  assert.strictEqual(empAt60.ab, 1);

  const bio = getEmployeeDayBiometric(empAt60, 8, BASE_RULES);
  assert.strictEqual(bio.status, 'A');
  const dayMetrics = classifyDayMetrics(empAt60, 8, { year: 2026, monthIdx: 11, totalDays: DAYS_IN_DEC, rules: BASE_RULES, istToday: TODAY_IST });
  assert.ok(dayMetrics.has('ABSENT'), '1c. Daywise classifies auto-absent today as ABSENT');
  console.log('  [PASS] 1. Single shift cutoff: blank at +59m, A at +60m, syncs with bio & daywise');
}

// 2. Multi-shift employee (10:00, 11:00, 12:00): waits until latest shift + 60m (13:00)
{
  const multiAssigned = [
    { shiftId: 's_10', slotOrder: 1, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] },
    { shiftId: 's_11', slotOrder: 2, isPrimary: false, applicableDays: [0, 1, 2, 3, 4, 5, 6] },
    { shiftId: 's_12', slotOrder: 3, isPrimary: false, applicableDays: [0, 1, 2, 3, 4, 5, 6] }
  ];

  const emp1115 = recalculateEmployeeWithRules(makeEmp({ assignedShifts: multiAssigned }), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(emp1115, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 11, minutes: 15, totalMinutes: 11 * 60 + 15 }
  });
  assert.strictEqual(emp1115.days['8'] || '', '', '2a. Multi-shift remains blank at 11:15 (has 12:00 shift)');

  const emp1259 = recalculateEmployeeWithRules(makeEmp({ assignedShifts: multiAssigned }), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(emp1259, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 12, minutes: 59, totalMinutes: 12 * 60 + 59 }
  });
  assert.strictEqual(emp1259.days['8'] || '', '', '2b. Multi-shift remains blank at 12:59 (59m after 12:00 shift)');

  const emp1300 = recalculateEmployeeWithRules(makeEmp({ assignedShifts: multiAssigned }), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(emp1300, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 13, minutes: 0, totalMinutes: 13 * 60 }
  });
  assert.strictEqual(emp1300.days['8'], 'A', '2c. Multi-shift marks A at 13:00 (60m after 12:00 shift)');
  assert.strictEqual(emp1300.dayDetails['8']?.shiftStart, '12:00');
  console.log('  [PASS] 2. Multi-shift pool waits for latest applicable shift + 60m');
}

// 3. Explicit date override (shiftSchedules) & weekday exclusion
{
  const schedEmp = recalculateEmployeeWithRules(
    makeEmp({
      assignedShifts: [
        { shiftId: 's_12', slotOrder: 1, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }
      ],
      shiftSchedules: { '2026-12-08': 's_09' }
    }),
    BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []
  );
  applyAutoAbsentAfterShift(schedEmp, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 10, minutes: 0, totalMinutes: 10 * 60 }
  });
  assert.strictEqual(schedEmp.days['8'], 'A', '3a. Date schedule override 09:00 marks A at 10:00');
  assert.strictEqual(schedEmp.dayDetails['8']?.shiftStart, '09:00');

  // Tuesday = dayOfWeek 2. Exclude day 2 from assignedShifts.
  const offDayEmp = recalculateEmployeeWithRules(
    makeEmp({
      assignedShifts: [{ shiftId: 's_10', slotOrder: 1, isPrimary: true, applicableDays: [1, 3, 4, 5, 6] }]
    }),
    BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []
  );
  applyAutoAbsentAfterShift(offDayEmp, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 16, minutes: 0, totalMinutes: 16 * 60 }
  });
  assert.strictEqual(offDayEmp.days['8'] || '', '', '3b. Weekday-excluded employee is NOT marked absent');

  // Employee with NO assigned shift at all -> never guesses 09:30
  const noShiftEmp = recalculateEmployeeWithRules(
    makeEmp({ assignedShifts: [], assignedShiftId: null, shift: '' }),
    BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []
  );
  applyAutoAbsentAfterShift(noShiftEmp, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 18, minutes: 0, totalMinutes: 18 * 60 }
  });
  assert.strictEqual(noShiftEmp.days['8'] || '', '', '3c. Unassigned-shift employee is NOT marked absent');
  console.log('  [PASS] 3. Date schedule overrides, weekday exclusions & unassigned-shift guards work');
}

// 4. Holiday & Exception Day guards
{
  const holidays = [{ holiday_date: '2026-12-08', branch: 'Hairport', is_active: true, name: 'Local Fair' }];
  const empHol = recalculateEmployeeWithRules(makeEmp({ loc: 'Hairport' }), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(empHol, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    holidays, istToday: TODAY_IST, istTime: { hours: 15, minutes: 0, totalMinutes: 15 * 60 }
  });
  assert.strictEqual(empHol.days['8'] || '', '', '4a. Branch holiday protects employee from auto-absent');

  const empOtherBranch = recalculateEmployeeWithRules(makeEmp({ loc: 'Bigwing' }), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(empOtherBranch, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    holidays, istToday: TODAY_IST, istTime: { hours: 15, minutes: 0, totalMinutes: 15 * 60 }
  });
  assert.strictEqual(empOtherBranch.days['8'], 'A', '4b. Non-holiday branch still marks A');

  // special_working_day overrides holiday
  const specialWork = [{ exception_date: '2026-12-08', branch: 'ALL', exception_type: 'special_working_day', is_active: true }];
  const empSwd = recalculateEmployeeWithRules(makeEmp({ loc: 'Hairport' }), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(empSwd, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    holidays, exceptions: specialWork, istToday: TODAY_IST, istTime: { hours: 11, minutes: 5, totalMinutes: 11 * 60 + 5 }
  });
  assert.strictEqual(empSwd.days['8'], 'A', '4c. special_working_day overrides holiday and marks A at +60m');

  // modified_working_hours custom_start_time 11:30 -> blank at 12:25, A at 12:30
  const modEx = [{ exception_date: '2026-12-08', branch: 'Hairport', exception_type: 'modified_working_hours', custom_start_time: '11:30', is_active: true }];
  const cutoffMod = resolveShiftCutoffMinutesForDay({
    emp: makeEmp(), yr: 2026, monthIdx: 11, dayNum: 8, orgShifts: ORG_SHIFTS, exceptions: modEx
  });
  assert.strictEqual(cutoffMod.absentAfterMin, 12 * 60 + 30, '4d. modified_working_hours overrides shift start to 11:30 (+60m = 12:30)');
  console.log('  [PASS] 4. Holiday, special_working_day & modified_working_hours protections hold');
}

// 5. Existing status, DOJ, LEFT, cleared, punch evidence, late arrival replacement & A->WO safety
{
  const protectedCodes = ['P', 'LT-15', 'EG-20', 'HD', 'MP', 'CL', 'SL', 'PL', 'WO', 'SWO', 'H', 'FILD'];
  for (const code of protectedCodes) {
    const e = recalculateEmployeeWithRules(makeEmp({ days: { '8': code } }), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
    applyAutoAbsentAfterShift(e, {
      yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
      istToday: TODAY_IST, istTime: { hours: 18, minutes: 0, totalMinutes: 18 * 60 }
    });
    assert.strictEqual(e.days['8'], code, `5a. Existing code "${code}" is never overwritten`);
  }

  // Cleared by Admin
  const clearedEmp = recalculateEmployeeWithRules(
    makeEmp({ days: { '8': '' }, dayDetails: { '8': { status: '', cleared: true, is_manual: false } } }),
    BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []
  );
  applyAutoAbsentAfterShift(clearedEmp, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 18, minutes: 0, totalMinutes: 18 * 60 }
  });
  assert.strictEqual(clearedEmp.days['8'] || '', '', '5b. Admin Cleared Status stays blank');

  // Pre-DOJ & Post-Exit
  const preDoj = recalculateEmployeeWithRules(makeEmp({ doj: '2026-12-10' }), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(preDoj, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 18, minutes: 0, totalMinutes: 18 * 60 }
  });
  assert.strictEqual(preDoj.days['8'] || '', '', '5c. Pre-DOJ date stays blank');

  const postExit = recalculateEmployeeWithRules(
    makeEmp({ terminated: true, terminationDate: '2026-12-05' }),
    BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []
  );
  applyAutoAbsentAfterShift(postExit, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 18, minutes: 0, totalMinutes: 18 * 60 }
  });
  assert.strictEqual(postExit.days['8'], 'LEFT', '5d. Post-exit employee keeps LEFT');

  // Historical / non-today month untouched
  const novEmp = recalculateEmployeeWithRules(makeEmp({ _monthIdx: 10 }), BASE_RULES, 10, 30, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(novEmp, {
    yr: 2026, monthIdx: 10, daysInMonth: 30, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 18, minutes: 0, totalMinutes: 18 * 60 }
  });
  assert.strictEqual(novEmp.days['8'] || '', '', '5e. Past months are never auto-mutated');

  // enableAbsentToWo does NOT turn today's shift-missed auto-absent into Paid WO!
  const aToWoRules = { ...BASE_RULES, enableAbsentToWo: true, absentToWoCount: 1 };
  const empWoGuard = recalculateEmployeeWithRules(makeEmp(), aToWoRules, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(empWoGuard, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 18, minutes: 0, totalMinutes: 18 * 60 }
  });
  assert.strictEqual(empWoGuard.days['8'], 'A', '5f. enableAbsentToWo does NOT turn today auto-absent into WO');

  // Backend reconciler overwrites auto-marked A cleanly when employee later punches in
  const latePunchRec = reconcileDayPunches({
    punches: [{ timeStr: '11:25' }, { timeStr: '20:00' }],
    rules: BASE_RULES,
    empShift: { shift_id: 's_10', name: '10 AM', start_time: '10:00', end_time: '19:00', grace_minutes: 10 },
    existingDayCode: 'A',
    existingDetail: { status: 'A', autoAbsentShiftMissed: true, shiftStart: '10:00', cutoffMinutes: 60 }
  });
  assert.strictEqual(latePunchRec.code, 'LT-85', '5g. Late arrival punch at 11:25 overrides auto-A cleanly to LT-85');
  console.log('  [PASS] 5. Existing status, cleared, DOJ, LEFT, past-month, A->WO & late-punch override guards hold');
}

// 6. Daywise index check
{
  const e = recalculateEmployeeWithRules(makeEmp(), BASE_RULES, 11, DAYS_IN_DEC, ORG_SHIFTS, []);
  applyAutoAbsentAfterShift(e, {
    yr: 2026, monthIdx: 11, daysInMonth: DAYS_IN_DEC, orgShifts: ORG_SHIFTS,
    istToday: TODAY_IST, istTime: { hours: 11, minutes: 5, totalMinutes: 11 * 60 + 5 }
  });
  const idx = buildDaywiseIndex([e], { year: 2026, monthIdx: 11, totalDays: DAYS_IN_DEC, effectiveMaxDay: 8, rules: BASE_RULES, istToday: TODAY_IST });
  assert.ok(idx.daySets.get(e)[8].has('ABSENT'));
  console.log('  [PASS] 6. Daywise index tallies auto-absent today consistently');
}

// 7. shouldAutoMarkAbsentAfterShift overnight safety (shift starting 23:30 + 60m = 1470 > 1440)
{
  const nightEmp = makeEmp({ shift: '23:30 - 08:30', assignedShifts: [], assignedShiftId: null });
  const morningCheck = shouldAutoMarkAbsentAfterShift({
    emp: nightEmp, year: 2026, monthIdx: 11, dayNum: 8,
    orgShifts: [], istToday: TODAY_IST, istTime: { hours: 0, minutes: 35, totalMinutes: 35 }
  });
  assert.strictEqual(morningCheck.markAbsent, false, '7. Overnight 23:30 shift does NOT falsely mark absent at 00:35 AM before shift starts');
  console.log('  [PASS] 7. Late-night shift boundary check passed');
}

console.log('\nALL SHIFT + 60M AUTO-ABSENT TESTS PASSED!');
