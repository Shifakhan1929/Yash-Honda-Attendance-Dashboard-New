import assert from 'node:assert';
import { createRequire } from 'node:module';
import { recalculateEmployeeWithRules } from '../frontend/src/utils/attendanceCalculations.js';
import { calculateEmployeePayslip } from '../frontend/src/utils/payslipEngine.js';

const require = createRequire(import.meta.url);
const { recomputeMonthlyStats } = require('../backend/api/_lib/biometric-reconciler.js');

console.log('=== RUNNING LATENESS PENALTY E2E TEST (ISOLATED / NO REAL DATA) ===\n');

function buildSyntheticEmployee(lateDaysCount, totalPresentDays = 10) {
  const days = {};
  const dayDetails = {};
  for (let d = 1; d <= totalPresentDays; d++) {
    const dStr = String(d);
    if (d <= lateDaysCount) {
      days[dStr] = 'LT-15';
      dayDetails[dStr] = { status: 'LT-15', is_manual: true, lateMin: 15, earlyMin: 0, rawLateMin: 15, rawEarlyMin: 0 };
    } else {
      days[dStr] = 'P';
      dayDetails[dStr] = { status: 'P', is_manual: true, lateMin: 0, earlyMin: 0, rawLateMin: 0, rawEarlyMin: 0 };
    }
  }
  return {
    id: 'test-emp-1',
    name: 'Synthetic Test Staff',
    doj: '2025-01-01',
    salary: 30000,
    days,
    dayDetails
  };
}

function runCase(label, lateCount, rules, expectedLatCut, expectedTot) {
  const emp = buildSyntheticEmployee(lateCount, 10);

  // 1. Backend reconciler stats
  const backendStats = recomputeMonthlyStats(emp.days, emp.dayDetails, rules, 30);
  assert.strictEqual(backendStats.late, lateCount, `${label}: backend late count`);
  assert.strictEqual(backendStats.latCut, expectedLatCut, `${label}: backend latCut`);
  assert.strictEqual(backendStats.tot, expectedTot, `${label}: backend tot`);

  // 2. Frontend muster/drilldown stats
  const feEmp = structuredClone(emp);
  recalculateEmployeeWithRules(feEmp, rules, 10, 30, [], []);
  assert.strictEqual(feEmp.late, lateCount, `${label}: frontend late count`);
  assert.strictEqual(feEmp.latCut, expectedLatCut, `${label}: frontend latCut`);
  assert.strictEqual(feEmp.tot, expectedTot, `${label}: frontend tot`);

  // 3. Frontend payslip engine
  const payslip = calculateEmployeePayslip(structuredClone(emp), 10, rules);
  assert.strictEqual(payslip.latCut, expectedLatCut, `${label}: payslip latCut`);

  console.log(`  [PASS] ${label} -> late=${lateCount}, latCut=${expectedLatCut}, net=${expectedTot}`);
}

const baseRules = {
  lateGraceMinutes: 5,
  earlyGraceMinutes: 5,
  waiveGraceUnderThreshold: true,
  enableLateDeduction: true,
  tier1LateCount: 3,
  tier1DeductionDays: 0.5,
  tier2LateCount: 6,
  tier2DeductionDays: 1.0
};

runCase('Disabled (6 lates, toggle OFF)', 6, { ...baseRules, enableLateDeduction: false }, 0, 10);
runCase('Below Tier 1 (2 lates)', 2, baseRules, 0, 10);
runCase('Tier 1 (3 lates -> -0.5d)', 3, baseRules, 0.5, 9.5);
runCase('Tier 2 (6 lates -> -1.0d)', 6, baseRules, 1.0, 9);
runCase('Custom Tier (4 lates -> -2.5d)', 4, {
  ...baseRules,
  tier1LateCount: 2,
  tier1DeductionDays: 1.5,
  tier2LateCount: 4,
  tier2DeductionDays: 2.5
}, 2.5, 7.5);

function runComboCase(label, daySpecs, rules, expectedLatCut, expectedTot, expectedPenaltyCount = null) {
  const days = {};
  const dayDetails = {};
  daySpecs.forEach((spec, idx) => {
    const dStr = String(idx + 1);
    days[dStr] = spec.code;
    dayDetails[dStr] = { ...spec.detail };
  });
  const emp = {
    id: 'test-emp-combo',
    name: 'Combo Staff',
    doj: '2025-01-01',
    _year: 2026,
    salary: 30000,
    days,
    dayDetails
  };

  const backendStats = recomputeMonthlyStats(emp.days, emp.dayDetails, rules, 30);
  assert.strictEqual(backendStats.latCut, expectedLatCut, `${label}: backend latCut`);
  assert.strictEqual(backendStats.tot, expectedTot, `${label}: backend tot`);
  if (expectedPenaltyCount !== null) {
    assert.strictEqual(backendStats.penaltyCount, expectedPenaltyCount, `${label}: backend penaltyCount`);
  }

  const feEmp = structuredClone(emp);
  recalculateEmployeeWithRules(feEmp, rules, 10, 30, [], []);
  assert.strictEqual(feEmp.latCut, expectedLatCut, `${label}: frontend latCut`);
  assert.strictEqual(feEmp.tot, expectedTot, `${label}: frontend tot`);
  if (expectedPenaltyCount !== null) {
    assert.strictEqual(feEmp.penaltyCount, expectedPenaltyCount, `${label}: frontend penaltyCount`);
  }

  const payslip = calculateEmployeePayslip(structuredClone(emp), 10, rules);
  assert.strictEqual(payslip.latCut, expectedLatCut, `${label}: payslip latCut`);

  console.log(`  [PASS] ${label} -> latCut=${expectedLatCut}, net=${expectedTot}`);
}

const mkLt = () => ({ code: 'LT-15', detail: { status: 'LT-15', is_manual: true, lateMin: 15, earlyMin: 0, rawLateMin: 15, rawEarlyMin: 0 } });
const mkEg = () => ({ code: 'EG-20', detail: { status: 'EG-20', is_manual: true, lateMin: 0, earlyMin: 20, rawLateMin: 0, rawEarlyMin: 20 } });
const mkMp = () => ({ code: 'MP', detail: { status: 'MP', inTime: '10:00', singlePunch: true, lateMin: 0, earlyMin: 0 } });
const mkP = () => ({ code: 'P', detail: { status: 'P', is_manual: true, lateMin: 0, earlyMin: 0 } });

runComboCase(
  'Combo 1 LT + 1 EG + 1 Single Punch (3 -> -0.5d Tier 1)',
  [mkLt(), mkEg(), mkMp(), mkP(), mkP(), mkP(), mkP(), mkP(), mkP(), mkP()],
  baseRules,
  0.5,
  8.5,
  3
);

runComboCase(
  '3 Early Goers only (EG-20 x3 -> -0.5d Tier 1)',
  [mkEg(), mkEg(), mkEg(), mkP(), mkP(), mkP(), mkP()],
  baseRules,
  0.5,
  6.5,
  3
);

runComboCase(
  '3 Single Punches only (MP x3 -> -0.5d Tier 1)',
  [mkMp(), mkMp(), mkMp(), mkP(), mkP(), mkP(), mkP()],
  baseRules,
  0.5,
  3.5,
  3
);

runComboCase(
  'Combo 2 LT + 2 EG + 2 Single Punch (6 -> -1.0d Tier 2)',
  [mkLt(), mkLt(), mkEg(), mkEg(), mkMp(), mkMp(), mkP(), mkP(), mkP(), mkP()],
  baseRules,
  1.0,
  7.0,
  6
);

runComboCase(
  'Below threshold (1 LT + 1 EG = 2 -> 0 cut)',
  [mkLt(), mkEg(), mkP(), mkP(), mkP()],
  baseRules,
  0,
  5,
  2
);

runComboCase(
  'Same-day overlap guard (1 day w/ LT+EG + 1 MP = 2 -> 0 cut)',
  [
    { code: 'LT-15', detail: { status: 'LT-15', is_manual: true, lateMin: 15, earlyMin: 15, rawLateMin: 15, rawEarlyMin: 15 } },
    mkMp(),
    mkP(),
    mkP()
  ],
  baseRules,
  0,
  3,
  2
);

runComboCase(
  'Forgiven manual Single Punch (singlePunch->P + 1 LT + 1 EG = 2 -> 0 cut)',
  [
    { code: 'P', detail: { status: 'P', is_manual: true, singlePunch: true, inTime: '10:00', lateMin: 0, earlyMin: 0 } },
    mkLt(),
    mkEg(),
    mkP(),
    mkP()
  ],
  baseRules,
  0,
  5,
  2
);

console.log('\nALL LATENESS, EARLY-GO & SINGLE-PUNCH PENALTY E2E TESTS PASSED (0 DB TOUCHES)');
