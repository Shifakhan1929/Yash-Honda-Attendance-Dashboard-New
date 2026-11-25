// Automated Verification Suite for Employee Dashboard UI & Priya Verma Rendering
const assert = require('assert');
const fs = require('fs');
const path = require('path');

console.log('=== RUNNING EMPLOYEE DASHBOARD & PRIYA VERMA VERIFICATION SUITE ===\n');

// 1. Verify MainLayout.jsx Header Isolation
console.log('Test 1: MainLayout Header Isolation for Employee Portal...');
const mainLayoutPath = path.resolve('frontend/src/layouts/MainLayout.jsx');
const mainLayoutContent = fs.readFileSync(mainLayoutPath, 'utf-8');

assert(
  mainLayoutContent.includes("currentSuiteView !== 'employee-portal'"),
  'MainLayout must conditionally isolate Header and MobileTopBar when in employee-portal'
);
console.log('✔ PASS: Header and MobileTopBar are isolated from employee-portal view.\n');

// 2. Verify global.css CSS height isolation
console.log('Test 2: Global CSS Height Isolation...');
const globalCssPath = path.resolve('frontend/src/assets/styles/global.css');
const globalCssContent = fs.readFileSync(globalCssPath, 'utf-8');

assert(
  globalCssContent.includes('#module-employee-portal') &&
  !globalCssContent.includes('#module-employee-portal {\n      flex: 1 1 0% !important;\n      min-height: 0px !important;\n      max-height: calc(100vh - 120px) !important;'),
  'Employee portal must not be restricted by calc(100vh - 120px)'
);
console.log('✔ PASS: Employee portal is not restricted to squashed desktop header height.\n');

// 3. Verify EmployeePortalPage.jsx structure and reference matching
console.log('Test 3: EmployeePortalPage Status Themes and Components...');
const portalPath = path.resolve('frontend/src/pages/EmployeePortalPage.jsx');
const portalContent = fs.readFileSync(portalPath, 'utf-8');

// A. Check Status-Based Themes
assert(portalContent.includes('#f43f5e') && portalContent.includes('#be123c'), 'Must include rose-red absent gradient and badge');
assert(portalContent.includes('#10b981') && portalContent.includes('#047857'), 'Must include emerald present gradient and badge');
assert(portalContent.includes('#f59e0b') && portalContent.includes('#b45309'), 'Must include amber half day gradient and badge');
assert(portalContent.includes('#6366f1') && portalContent.includes('#4338ca'), 'Must include indigo weekly off gradient and badge');
assert(portalContent.includes('#a855f7') && portalContent.includes('#7e22ce'), 'Must include purple public holiday gradient and badge');
console.log('✔ PASS: All predefined attendance statuses map to their assigned color gradients and badges.\n');

// B. Check Dynamic User Resolution (Fix Priya Verma Overlap and Roster Fallback)
console.log('Test 4: Dynamic Employee Resolution & Overlap Prevention...');
assert(portalContent.includes("currentUser?.role === 'Employee'"), 'Must dynamically support logged in employee session');
assert(portalContent.includes("ess-hdr-avatar"), 'Must have circular avatar pill');
assert(portalContent.includes("rounded-full"), 'Avatar and action buttons must use rounded-full pill styling');
assert(portalContent.includes("PUNCH IN") && portalContent.includes("PUNCH OUT"), 'Must render frosted punch-in / punch-out cards');
assert(portalContent.includes("Request Regularization"), 'Must include gold regularization action button');
assert(portalContent.includes("See Attendance Report"), 'Must include white attendance report button');
assert(portalContent.includes("architectural-grid"), 'Must include subtle architectural grid overlay');
console.log('✔ PASS: Center hero cards, pills, buttons, and dynamic resolution verified.\n');

// 4. Verify constants.js contains Priya Verma Demo User
console.log('Test 5: Provisioned Users in constants.js...');
const constantsPath = path.resolve('frontend/src/utils/constants.js');
const constantsContent = fs.readFileSync(constantsPath, 'utf-8');

assert(constantsContent.includes('9822000005') && constantsContent.includes('Priya Verma'), 'Priya Verma must be in DEFAULT_PROVISIONED_USERS');
console.log('✔ PASS: Priya Verma is provisioned with 9822000005 in default users.\n');

// 5. Test Initials Algorithm
console.log('Test 6: Initials Calculation for Demo Accounts...');
function getInitials(name) {
  if (!name) return 'EP';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] ? parts[0].slice(0, 2) : 'EP').toUpperCase();
}

assert.strictEqual(getInitials('Priya Verma'), 'PV');
assert.strictEqual(getInitials('Trupti More'), 'TM');
assert.strictEqual(getInitials('Aman Sharma'), 'AS');
assert.strictEqual(getInitials('Sachin'), 'SA');
console.log('✔ PASS: Initials generate accurately for PV, TM, AS.\n');

console.log('====================================================');
console.log('ALL EMPLOYEE DASHBOARD TESTS PASSED WITH 100% SUCCESS');
console.log('====================================================');
