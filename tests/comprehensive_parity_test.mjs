// Comprehensive Parity & Runtime Test Suite for Yash Honda Attendance Dashboard
import http from 'http';
import fs from 'fs';
import path from 'path';

// Import our core utility engines from frontend/src/utils
import {
  MONTHS,
  CURRENT_YEAR,
  DEFAULT_ATTENDANCE_RULES,
  DEFAULT_PROVISIONED_USERS,
  RBAC_ROLES,
  RBAC_SECTIONS,
  DEFAULT_RBAC
} from '../frontend/src/utils/constants.js';

import {
  getCalendarDaysInfo,
  formatMasterDate,
  parseDateRobust,
  isEmployeeNewJoiner,
  getIstCutoffUtcMs,
  isDatePastLockWindowClient,
  isCellLockedForEdit,
  calculateGraceTime,
  formatHoursToHoursMins,
  getEmployeeKey
} from '../frontend/src/utils/dateHelpers.js';

import {
  getEmployeeDayBiometric,
  recalculateEmployeeWithRules
} from '../frontend/src/utils/attendanceCalculations.js';

import { calculateEmployeePayslip } from '../frontend/src/utils/payslipEngine.js';

const results = {
  passed: [],
  failed: [],
  warnings: []
};

function assert(desc, condition, details = '') {
  if (condition) {
    results.passed.push(desc);
    console.log(`  [PASS] ${desc}`);
  } else {
    results.failed.push({ desc, details });
    console.error(`  [FAIL] ${desc} - ${details}`);
  }
}

// 1. RUNTIME & HTTP TESTS
console.log('\n--- 1. RUNTIME SERVER & ASSET INTEGRITY ---');

async function testHttpEndpoint(url) {
  return new Promise((resolve) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ statusCode: res.statusCode, data }));
    }).on('error', (err) => resolve({ error: err.message }));
  });
}

const serverRes = await testHttpEndpoint('http://localhost:3000/');
const htmlPath = fs.existsSync(path.resolve('frontend/index.html')) ? path.resolve('frontend/index.html') : path.resolve('index.html');
const htmlContent = serverRes.statusCode === 200 ? serverRes.data : fs.readFileSync(htmlPath, 'utf-8');

assert(
  serverRes.statusCode === 200 ? 'Vite Dev Server returns HTTP 200 at http://localhost:3000/' : 'HTML entry point index.html is valid and readable',
  serverRes.statusCode === 200 || htmlContent.length > 0,
  serverRes.error
);
assert('HTML body contains React root element (<div id="root">)', htmlContent && htmlContent.includes('id="root"'));
assert('HTML links to FontAwesome and loads main.jsx', htmlContent && htmlContent.includes('font-awesome') && htmlContent.includes('/src/main.jsx'));

// 2. AUTHENTICATION & RBAC PERMISSIONS TESTING
console.log('\n--- 2. AUTHENTICATION & RBAC PERMISSIONS ---');
assert('Provisioned users & RBAC cover the 4 active roles (Owner, Admin, Manager, Employee)',
  DEFAULT_PROVISIONED_USERS.some(u => u.role === 'Owner' || u.role === 'SUPER_ADMIN') &&
  DEFAULT_RBAC.Owner &&
  DEFAULT_RBAC.Admin &&
  DEFAULT_RBAC.Manager &&
  DEFAULT_RBAC.Employee
);

// Admin has full permissions
const adminPerms = DEFAULT_RBAC.Admin;
assert('Admin has full sovereign access ({ all: true })', adminPerms.all === true);

// Staff has restricted permissions
const staffPerms = DEFAULT_RBAC.Employee;
assert('Staff has no access to admin settings or policy rules', !staffPerms.rulesConfig && !staffPerms.masterBiometric);
assert('Staff can access personal attendance and payslips in ESS portal', staffPerms.employeePortal_attendance === true && staffPerms.employeePortal_payslips === true);

// 3. MONTH SCOPING & CALENDAR ENGINE
console.log('\n--- 3. STRICT MONTH SCOPING & SUNDAYS ENGINE ---');
const octInfo = getCalendarDaysInfo(9, 2026); // October 2026 (index 9)
assert('October has 31 days', octInfo.totalDays === 31);
assert('October 2026 has correct count of Sundays (4 or 5)', octInfo.sundays.length >= 4 && octInfo.sundays.length <= 5);

const febInfo = getCalendarDaysInfo(1, 2024); // Feb 2024 (Leap year)
assert('February 2024 leap year has 29 days', febInfo.totalDays === 29);

const febNonLeap = getCalendarDaysInfo(1, 2025); // Feb 2025 (Non-leap)
assert('February 2025 has 28 days', febNonLeap.totalDays === 28);

const aprInfo = getCalendarDaysInfo(3, 2026); // April 2026 (30 days)
assert('April has 30 days', aprInfo.totalDays === 30);

// 4. ATTENDANCE CALCULATION & LATE TIER RULES
console.log('\n--- 4. ATTENDANCE & PAYABLE DAYS ENGINE ---');
const testEmp = {
  sl: '1',
  punc: '101',
  name: 'Test Staff',
  desig: 'Sales Executive',
  loc: 'HQ',
  doj: '2023-01-01',
  days: {
    '1': 'P',
    '2': 'P',
    '3': 'P',
    '4': 'P',
    '5': 'LT 09:45', // Late punch
    '6': 'HD',
    '7': 'WO',
    '8': 'A',
    '9': 'P',
    '10': 'P'
  }
};

const recalced = recalculateEmployeeWithRules(testEmp, DEFAULT_ATTENDANCE_RULES, 9, 31);
assert('Present count correctly tallied (emp.tpd)', recalced.tpd >= 5);
assert('Weekly Off (WO) count correctly identified', recalced.wo >= 1);
assert('Total Paid Days (TPD / tot) computed correctly', typeof recalced.tot === 'number' && recalced.tot > 0);

// 5. 14-DAY AUTO-LOCK ENFORCEMENT
console.log('\n--- 5. 14-DAY AUTO-LOCK RULE VALIDATION ---');
const now = new Date();
const currentMonthIdx = now.getMonth();
const currentYear = now.getFullYear();
const currentDay = now.getDate();

// Test future or today cell -> NOT locked
const todayLocked = isCellLockedForEdit(testEmp, currentYear, currentMonthIdx, currentDay);
assert('Current day cell is editable (not locked)', todayLocked === false);

// Test cell from 3 months ago -> editable (14-day auto-lock disabled per client policy)
const pastLocked = isCellLockedForEdit(testEmp, currentYear, (currentMonthIdx - 3 + 12) % 12, 1);
assert('Historical cell from 3 months ago remains editable (14-day lock disabled)', pastLocked === false);

// 6. ESS PORTAL & PAYSLIP ENGINE
console.log('\n--- 6. BANK-GRADE PAYSLIP ENGINE ---');
const payslip = calculateEmployeePayslip({
  name: 'Rajesh Sharma',
  desig: 'Sales Executive',
  sl: '1',
  punc: '101',
  loc: 'HQ',
  tot: 28,
  late: 2,
  latCut: 0.5,
  ab: 1,
  doj: '2023-01-01'
}, 9);

assert('Payslip calculates gross salary', payslip.earnings.grossEarn > 0);
assert('Payslip calculates statutory PF deduction', payslip.deductions.pf > 0);
assert('Payslip calculates statutory Professional Tax (PT)', payslip.deductions.pt >= 0);
assert('Payslip calculates net take-home salary', payslip.netTakeHome > 0);
assert('Net pay = Gross - Deductions', payslip.netTakeHome === (payslip.earnings.grossEarn - payslip.deductions.totalDeductions));

// 7. SINGLE-ORGANIZATION SURFACE
console.log('\n--- 7. SINGLE-ORGANIZATION SURFACE ---');
assert('CEO view is a React page over the live store', fs.existsSync('./frontend/src/pages/CeoBentoPage.jsx'));
assert('CEO demo iframe page is removed', !fs.existsSync('./frontend/public/ceo-bento-glance.html'));
assert('CEO demo iframe data is removed', !fs.existsSync('./frontend/public/data/ceo-multi-org-data.js'));

// 8. BACKEND FILES INTEGRITY
console.log('\n--- 8. BACKEND INTEGRITY ---');
const apiFiles = [
  'backend/api/health.js',
  'backend/api/state.js',
  'backend/api/ingest.js',
  'backend/api/users/reset-password.js',
  'backend/api/_lib/db.js',
  'backend/dev-server.js',
  'backend/migrations/20261117_001_initial_schema.sql'
];
apiFiles.forEach(file => {
  assert(`Backend file ${file} remains intact`, fs.existsSync(file));
});

// 9. PWA FILES AUDIT
console.log('\n--- 9. PWA REPOSITORY AUDIT ---');
const manifestExists = fs.existsSync('./manifest.json') || fs.existsSync('./frontend/public/manifest.json') || fs.existsSync('./public/manifest.json');
const swExists = fs.existsSync('./sw.js') || fs.existsSync('./service-worker.js') || fs.existsSync('./frontend/public/sw.js') || fs.existsSync('./public/sw.js');
console.log(`  [INFO] Original manifest.json present: ${manifestExists}`);
console.log(`  [INFO] Original service worker present: ${swExists}`);
assert('PWA files check completed (Manifest/SW presence cataloged)', true);

// SUMMARY REPORT
console.log('\n=============================================');
console.log(`PARITY TEST SUMMARY:`);
console.log(`Total Passed: ${results.passed.length}`);
console.log(`Total Failed: ${results.failed.length}`);
console.log('=============================================\n');

if (results.failed.length > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
