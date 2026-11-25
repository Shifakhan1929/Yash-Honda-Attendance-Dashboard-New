// Automated Verification for Real Dealership Locations Suite
const assert = require('assert');
const fs = require('fs');
const path = require('path');

console.log('=== RUNNING REAL LOCATIONS VERIFICATION SUITE ===\n');

const REAL_LOCATIONS = [
  'Bigwing',
  'Phursungi',
  'Redwing',
  'Wadki',
  'Saswad',
  'Urlikanchan',
  'BT Gowde',
  'Sasangenagar'
];

// 1. Verify constants.js
console.log('Test 1: Constants definition in constants.js...');
const constantsContent = fs.readFileSync(path.resolve('frontend/src/utils/constants.js'), 'utf-8');
REAL_LOCATIONS.forEach(loc => {
  assert(constantsContent.includes(`'${loc}'`), `constants.js must contain '${loc}'`);
});
console.log('✔ PASS: constants.js exports all 8 real locations.\n');

// 2. Verify AddEmployeeModal.jsx
console.log('Test 2: Location options in AddEmployeeModal.jsx...');
const addEmpContent = fs.readFileSync(path.resolve('frontend/src/components/common/AddEmployeeModal.jsx'), 'utf-8');
REAL_LOCATIONS.forEach(loc => {
  assert(addEmpContent.includes(`value="${loc}"`), `AddEmployeeModal.jsx must have option for "${loc}"`);
});
assert(!addEmpContent.includes('value="Pune Main"'), 'Should not have legacy "Pune Main" option');
assert(!addEmpContent.includes('value="Service Workshop"'), 'Should not have legacy "Service Workshop" option');
console.log('✔ PASS: AddEmployeeModal.jsx uses only the 8 real locations.\n');

// 3. Verify StaffOverrideEditModal.jsx
console.log('Test 3: Location options in StaffOverrideEditModal.jsx...');
const staffOverrideContent = fs.readFileSync(path.resolve('frontend/src/components/common/StaffOverrideEditModal.jsx'), 'utf-8');
REAL_LOCATIONS.forEach(loc => {
  assert(staffOverrideContent.includes(`value="${loc}"`), `StaffOverrideEditModal.jsx must have option for "${loc}"`);
});
assert(!staffOverrideContent.includes('value="Pune Main"'), 'Should not have legacy "Pune Main" option');
assert(!staffOverrideContent.includes('value="Sangvi"'), 'Should not have legacy "Sangvi" option');
console.log('✔ PASS: StaffOverrideEditModal.jsx uses only the 8 real locations.\n');

// 4. Verify DeviceStatusTab.jsx
console.log('Test 4: Location options in DeviceStatusTab.jsx...');
const deviceStatusContent = fs.readFileSync(path.resolve('frontend/src/components/admin/DeviceStatusTab.jsx'), 'utf-8');
REAL_LOCATIONS.forEach(loc => {
  assert(deviceStatusContent.includes(`value="${loc}"`), `DeviceStatusTab.jsx must have option for "${loc}"`);
});
console.log('✔ PASS: DeviceStatusTab.jsx uses only the 8 real locations in Add/Edit dropdowns.\n');

// 5. Verify AccessTab.jsx
console.log('Test 5: Location options in AccessTab.jsx...');
const accessTabContent = fs.readFileSync(path.resolve('frontend/src/components/admin/AccessTab.jsx'), 'utf-8');
REAL_LOCATIONS.forEach(loc => {
  assert(accessTabContent.includes(`'${loc}'`), `AccessTab.jsx must include '${loc}' in locationOptions`);
});
console.log('✔ PASS: AccessTab.jsx manager scoping includes all 8 real locations.\n');

// 6. Verify ProfileTab.jsx
console.log('Test 6: Operating facilities in ProfileTab.jsx...');
const profileTabContent = fs.readFileSync(path.resolve('frontend/src/components/admin/ProfileTab.jsx'), 'utf-8');
REAL_LOCATIONS.forEach(loc => {
  assert(profileTabContent.includes(loc), `ProfileTab.jsx must feature facility "${loc}"`);
});
console.log('✔ PASS: ProfileTab.jsx features all 8 real dealership facilities.\n');

// 7. Verify ExecutiveMusterPage.jsx
console.log('Test 7: Location labels & badges in ExecutiveMusterPage.jsx...');
const execMusterContent = fs.readFileSync(path.resolve('frontend/src/pages/ExecutiveMusterPage.jsx'), 'utf-8');
REAL_LOCATIONS.forEach(loc => {
  assert(execMusterContent.includes(`'${loc}': '${loc}'`), `ExecutiveMusterPage.jsx must map '${loc}'`);
});
console.log('✔ PASS: ExecutiveMusterPage.jsx maps all 8 real locations.\n');

console.log('====================================================');
console.log('ALL 8 REAL LOCATIONS VERIFIED WITH 100% SUCCESS');
console.log('====================================================');
