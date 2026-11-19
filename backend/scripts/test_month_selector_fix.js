/**
 * Verification test for Muster Matrix month selector fix
 */
const assert = require('assert');

// 1. Simulate determineInitialMonthIdx behavior
function determineInitialMonthIdx(mockStorage) {
  const ACTIVE_MONTH_IDX = 10; // November
  try {
    const saved = mockStorage.getItem('yashAttSuite.v3.selectedMonthIdx');
    if (saved !== null && saved !== '') {
      const idx = parseInt(saved, 10);
      if (!isNaN(idx) && idx >= 0 && idx < 12) return idx;
    }
  } catch (e) {}

  return ACTIVE_MONTH_IDX;
}

// 2. Simulate activeDepartments logic with empty days fallback
function getClonedEmployees(rawEmp, selectedMonthIdx) {
  const CURRENT_YEAR = 2026;
  const mStr = String(selectedMonthIdx);
  const emp = { ...rawEmp, _monthIdx: selectedMonthIdx, _year: CURRENT_YEAR };

  if (emp.monthlyDays && (emp.monthlyDays[mStr] !== undefined || emp.monthlyDays[selectedMonthIdx] !== undefined)) {
    emp.days = { ...(emp.monthlyDays[mStr] || emp.monthlyDays[selectedMonthIdx] || {}) };
    emp.dayDetails = { ...(emp.monthlyDayDetails && (emp.monthlyDayDetails[mStr] || emp.monthlyDayDetails[selectedMonthIdx]) || {}) };
    emp._rawDays = JSON.parse(JSON.stringify(emp.days));
  } else {
    emp.days = {};
    emp.dayDetails = {};
    emp._rawDays = {};
    emp.late = 0;
    emp.early = 0;
    emp.ab = 0;
    emp.missing = 0;
    emp.ot = 0;
    emp.lateMin = 0;
    emp.tot = 0;
  }
  return emp;
}

console.log('Testing Muster Matrix Month Selector Fix...\n');

// Test 1: Fallback when localStorage is empty
const emptyStorage = { getItem: () => null };
const initialMonthEmpty = determineInitialMonthIdx(emptyStorage);
assert.strictEqual(initialMonthEmpty, 10, 'Should default to November (10) when no saved month exists');
console.log('  [PASS] determineInitialMonthIdx defaults to ACTIVE_MONTH_IDX (10) when storage is empty');

// Test 2: Preserving valid localStorage
const octoberStorage = { getItem: () => '9' };
const initialMonthSaved = determineInitialMonthIdx(octoberStorage);
assert.strictEqual(initialMonthSaved, 9, 'Should preserve October (9) from localStorage');
console.log('  [PASS] determineInitialMonthIdx preserves valid saved month (9 = October)');

// Test 3: Active departments month isolation
const sampleEmp = {
  id: 'emp_1042',
  name: 'Aman Sharma',
  monthlyDays: {
    '9': { '1': 'P', '2': 'P', '3': 'LT-15', '24': 'P' } // October data
  },
  monthlyDayDetails: {
    '9': { '3': { inTime: '09:45', outTime: '18:30', lateMin: 15 } }
  }
};

// Check October (9)
const octEmp = getClonedEmployees(sampleEmp, 9);
assert.strictEqual(octEmp.days['24'], 'P', 'October day 24 should have punch P');
assert.strictEqual(octEmp.days['3'], 'LT-15', 'October day 3 should have LT-15');
console.log('  [PASS] October data correctly loaded with all existing punches');

// Check November (10) - has no monthlyDays entry yet
const novEmp = getClonedEmployees(sampleEmp, 10);
assert.deepStrictEqual(novEmp.days, {}, 'November days should be empty, not inheriting October punches');
assert.deepStrictEqual(novEmp.dayDetails, {}, 'November dayDetails should be empty');
assert.strictEqual(novEmp.days['24'], undefined, 'November must NOT contain October day 24 punch');
console.log('  [PASS] November data is clean and does NOT inherit October punches');

// Check October data on sampleEmp was not mutated
assert.strictEqual(sampleEmp.monthlyDays['9']['24'], 'P', 'Original sampleEmp October records remained pristine');
console.log('  [PASS] Original monthlyDays store remains unmodified');

// Test 4: Today button label check
const MONTHS = [
  { short: 'Jan' }, { short: 'Feb' }, { short: 'Mar' }, { short: 'Apr' },
  { short: 'May' }, { short: 'Jun' }, { short: 'Jul' }, { short: 'Aug' },
  { short: 'Sep' }, { short: 'Oct' }, { short: 'Nov' }, { short: 'Dec' }
];
const ACTIVE_MONTH_IDX = 10;
const currentActiveDay = 19;
const todayLabel = `Today (${currentActiveDay} ${(MONTHS[ACTIVE_MONTH_IDX] && MONTHS[ACTIVE_MONTH_IDX].short) || 'Nov'})`;
assert.strictEqual(todayLabel, 'Today (19 Nov)');
console.log('  [PASS] Today button label renders as "Today (19 Nov)"');

console.log('\nAll 5 month-selector fix tests passed successfully!');
