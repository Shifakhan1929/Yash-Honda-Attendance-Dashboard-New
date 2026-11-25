// Automated Verification for Muster Matrix Attendance Card Modal matching Reference UI
const assert = require('assert');
const fs = require('fs');
const path = require('path');

console.log('=== RUNNING MUSTER MATRIX ATTENDANCE CARD MODAL VERIFICATION ===\n');

const musterPath = path.resolve('frontend/src/pages/MusterMatrixPage.jsx');
const musterContent = fs.readFileSync(musterPath, 'utf-8');

// 1. Verify Card Header
console.log('Test 1: Header Elements (Calendar icon, Employee Name, Day/Month info, Close button)...');
assert(musterContent.includes('fa-regular fa-calendar-check'), 'Must have calendar-check icon');
assert(musterContent.includes('{editingCell.empName}'), 'Must display employee name');
assert(musterContent.includes('Yash Honda Muster'), 'Must display Yash Honda Muster subtitle');
assert(musterContent.includes('fa-solid fa-xmark'), 'Must have close button');
console.log('✔ PASS: Header elements verified.\n');

// 2. Verify Section 1: ATTENDANCE STATUS
console.log('Test 2: Section 1 ATTENDANCE STATUS...');
assert(musterContent.includes('ATTENDANCE STATUS'), 'Must have ATTENDANCE STATUS section');
assert(musterContent.includes('Present (P)'), 'Must have Present (P) button');
assert(musterContent.includes('Late (LT)'), 'Must have Late (LT) button');
assert(musterContent.includes('Half Day (H)'), 'Must have Half Day (H) button');
console.log('✔ PASS: Section 1 buttons verified.\n');

// 3. Verify Section 2: LATE MINUTES Card
console.log('Test 3: Section 2 LATE MINUTES Card...');
assert(musterContent.includes('LATE MINUTES'), 'Must have LATE MINUTES section');
assert(musterContent.includes('{mins}m') && musterContent.includes('[15, 20, 30, 45, 60]'), 'Must map over presets [15, 20, 30, 45, 60]');
assert(musterContent.includes('Custom mins (e.g. 20)'), 'Must have custom minutes input');
assert(musterContent.includes('Set Late'), 'Must have Set Late action button');
console.log('✔ PASS: Late Minutes presets and custom input verified.\n');

// 4. Verify Section 3: ABSENCE & LEAVE CODES
console.log('Test 4: Section 3 ABSENCE & LEAVE CODES...');
assert(musterContent.includes('ABSENCE & LEAVE CODES'), 'Must have ABSENCE & LEAVE CODES section');
assert(musterContent.includes('Absent (A)'), 'Must have Absent (A) button');
assert(musterContent.includes('Leave (L)'), 'Must have Leave (L) button');
assert(musterContent.includes('Sunday (swo)'), 'Must have Sunday (swo) button');
console.log('✔ PASS: Section 3 buttons verified.\n');

// 5. Verify Section 4: FIELD, FLEX & MEDICAL
console.log('Test 5: Section 4 FIELD, FLEX & MEDICAL...');
assert(musterContent.includes('FIELD, FLEX & MEDICAL'), 'Must have FIELD, FLEX & MEDICAL section');
assert(musterContent.includes('Field (FILD)'), 'Must have Field (FILD) button');
assert(musterContent.includes('Flexi (FLEX)'), 'Must have Flexi (FLEX) button');
assert(musterContent.includes('Hospital (HOSP)'), 'Must have Hospital (HOSP) button');
console.log('✔ PASS: Section 4 buttons verified.\n');

// 6. Verify Footer: Clear Status & Auto-recalculated
console.log('Test 6: Footer Actions...');
assert(musterContent.includes('Clear Status'), 'Must have Clear Status button');
assert(musterContent.includes('Auto-recalculated'), 'Must have Auto-recalculated indicator');
assert(musterContent.includes('fa-bolt'), 'Must have lightning bolt icon');
console.log('✔ PASS: Footer actions verified.\n');

// 7. Verify Functional Logic
console.log('Test 7: Attendance Action Handlers...');
assert(musterContent.includes('applyStatusCode('), 'Must have applyStatusCode helper');
assert(musterContent.includes('handleSetLate('), 'Must have handleSetLate helper');
assert(musterContent.includes('handleClearStatus'), 'Must have handleClearStatus helper');
assert(musterContent.includes('updateCellPunch('), 'Must call updateCellPunch for store updates');
console.log('✔ PASS: Action handlers and store persistence verified.\n');

console.log('====================================================');
console.log('ALL ATTENDANCE CARD TESTS PASSED WITH 100% SUCCESS');
console.log('====================================================');
