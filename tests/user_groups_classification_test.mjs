import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import {
  normalizePhoneTail,
  classifyRoleToGroup,
  buildNormalizedGroupsMap,
  buildInstantGroupsResponse
} from '../frontend/src/utils/userGroupUtils.js';

const require = createRequire(import.meta.url);
const groupsHandler = require('../backend/api/users/groups.js');
const { _buildGroupsFromDbRows: buildGroupsFromDbRows } = groupsHandler;

console.log('=== RUNNING USER GROUP CLASSIFICATION & DEDUPLICATION TESTS ===\n');

// 1. Phone normalization handles 10-digit and +91 formats
assert.strictEqual(normalizePhoneTail('+91 81490-59415'), '8149059415');
assert.strictEqual(normalizePhoneTail('8149059415'), '8149059415');
console.log('  [PASS] 1. Phone tail normalizes +91 and 10-digit formats');

// 2. Classification maps Employee / Admin / Manager / Owner / custom groups accurately
assert.strictEqual(classifyRoleToGroup('Employee'), 'employee');
assert.strictEqual(classifyRoleToGroup('Staff'), 'employee');
assert.strictEqual(classifyRoleToGroup('Admin'), 'admin');
assert.strictEqual(classifyRoleToGroup('Manager'), 'manager');
assert.strictEqual(classifyRoleToGroup('Owner'), 'owner');
assert.strictEqual(classifyRoleToGroup('Payroll', [{ key: 'payroll', roleName: 'Payroll' }]), 'payroll');
console.log('  [PASS] 2. Role/Type classification routes Employee, Admin, Manager, Owner, and custom groups accurately');

// 3. Backend SQL result deduplication: duplicate provisioned_users / org_employees rows collapse to 1
{
  const provisionedRows = [
    {
      user_key: 'phone_8149059415',
      emp_key: 'punc_1017',
      punch: '1017',
      name: 'Nainaz Fd',
      phone: '8149059415',
      role: 'Admin',
      role_key: 'Admin',
      location: 'Hairport Salunke Vihar',
      dept: 'Front Desk',
      desig: 'Front Desk',
      extra_meta: { status: 'active' }
    },
    // Simulated duplicate join or stale row for the same person
    {
      user_key: 'phone_8149059415',
      emp_key: 'punc_1017',
      punch: '1017',
      name: 'Nainaz Fd',
      phone: '8149059415',
      role: 'Admin',
      role_key: 'Admin',
      location: 'Hairport Salunke Vihar',
      dept: 'Front Desk',
      desig: 'Front Desk',
      extra_meta: { status: 'active' }
    },
    {
      user_key: 'ADMIN-9730066215-01',
      emp_key: 'punc_10047',
      punch: '10047',
      name: 'Swati Kalaskar',
      phone: '9730066215',
      role: 'Admin',
      role_key: 'Admin',
      location: 'Hairport Salunke Vihar',
      dept: 'Accounts',
      desig: 'Back Office Ex'
    },
    {
      user_key: 'phone_7767955245',
      emp_key: 'punc_1030',
      punch: '1030',
      name: 'Meilan Sm Sv',
      phone: '7767955245',
      role: 'Manager',
      role_key: 'Manager',
      location: 'Hairport Salunke Vihar',
      dept: 'Front Desk',
      desig: 'Manager'
    }
  ];

  const employeeRows = [
    // Already in provisionedRows with +91 phone format
    { emp_key: 'punc_1017', name: 'Nainaz Fd', phone: '918149059415', punc: '1017', extra_meta: {} },
    // Unprovisioned regular employee -> employee group
    { emp_key: 'punc_10039', name: 'A H POKMILA', phone: '9362271598', punc: '10039', desig: 'Beautician', dept_name: 'Beauty', loc: 'Hairport Salunke Vihar', extra_meta: {} },
    // Unprovisioned employee with Manager type in extra_meta -> manager group
    { emp_key: 'punc_1099', name: 'Unprovisioned Manager', phone: '9888877777', punc: '1099', desig: 'Manager', dept_name: 'Sales', loc: 'Bigwing', extra_meta: { role: 'Manager' } }
  ];

  const { groups, counts } = buildGroupsFromDbRows({ provisionedRows, employeeRows, customGroups: [], canSeeOwner: true });
  assert.strictEqual(groups.admin.length, 2, 'Admin group must deduplicate Nainaz Fd and include Swati Kalaskar');
  assert.strictEqual(groups.manager.length, 2, 'Manager group must include both provisioned and extra_meta Managers');
  assert.strictEqual(groups.employee.length, 1, 'Employee group must exclude already-provisioned Admin/Manager rows and include A H POKMILA');
  assert.strictEqual(counts.total, 5);
  console.log('  [PASS] 3. Backend group builder deduplicates across user_key, emp_key, and +91 phone formats');
}

// 4. Frontend normalization never returns empty `{}` and deduplicates cross-group duplicates
{
  const rawGroupsFromApi = {
    admin: [
      { userKey: 'phone_8149059415', empKey: 'punc_1017', phone: '8149059415', name: 'Nainaz Fd', role: 'Admin' },
      { userKey: 'ADMIN-8149059415', empKey: 'punc_1017', phone: '+91 8149059415', name: 'Nainaz Fd', role: 'Admin' },
      { userKey: 'phone_9730066215', empKey: 'punc_10047', phone: '9730066215', name: 'Swati Kalaskar', role: 'Admin' }
    ],
    manager: [
      { userKey: 'phone_7767955245', empKey: 'punc_1030', phone: '7767955245', name: 'Meilan Sm Sv', role: 'Manager' }
    ],
    employee: [
      // Even if a buggy API left Nainaz inside employee group as well, global dedup removes duplicate
      { userKey: 'emp:punc_1017', empKey: 'punc_1017', phone: '8149059415', name: 'Nainaz Fd', role: 'Employee' },
      { userKey: 'emp:punc_10039', empKey: 'punc_10039', phone: '9362271598', name: 'A H POKMILA', role: 'Employee' },
      { userKey: 'emp:punc_10042', empKey: 'punc_10042', phone: '9823549744', name: 'AMBIKA GUAMATE', role: 'Employee' }
    ]
  };

  const normalized = buildNormalizedGroupsMap(rawGroupsFromApi);
  assert.strictEqual(normalized.admin.length, 2);
  assert.strictEqual(normalized.manager.length, 1);
  assert.strictEqual(normalized.employee.length, 2);
  assert.deepStrictEqual(normalized.admin.map(u => u.name), ['Nainaz Fd', 'Swati Kalaskar']);
  console.log('  [PASS] 4. Frontend buildNormalizedGroupsMap preserves all groups and eliminates cross-group duplicates');
}

// 5. Instant placeholder builder merges provisionedUsers and allRosterEmployees without duplication
{
  const instant = buildInstantGroupsResponse({
    provisionedUsers: [
      { userKey: 'phone_9730066215', empKey: 'punc_10047', phone: '9730066215', name: 'Swati Kalaskar', role: 'Admin' }
    ],
    allRosterEmployees: [
      { empKey: 'punc_10047', phone: '9730066215', punc: '10047', name: 'Swati Kalaskar', role: 'Admin' },
      { empKey: 'punc_1030', phone: '7767955245', punc: '1030', name: 'Meilan Sm Sv', role: 'Manager' },
      { empKey: 'punc_10039', phone: '9362271598', punc: '10039', name: 'A H POKMILA', role: 'Employee' }
    ]
  });
  assert.strictEqual(instant.counts.admin, 1);
  assert.strictEqual(instant.counts.manager, 1);
  assert.strictEqual(instant.counts.employee, 1);
  assert.strictEqual(instant.counts.total, 3);
  console.log('  [PASS] 5. Instant placeholder builder merges roster + provisionedUsers cleanly');
}

// 6. Verify UserGroupTab.jsx calls buildNormalizedGroupsMap and does not reset groups to `{}`
{
  const src = fs.readFileSync(new URL('../frontend/src/components/admin/UserGroupTab.jsx', import.meta.url), 'utf8');
  assert(!src.includes('const normalizedGroups = {};'), 'UserGroupTab.jsx must not overwrite groups with an empty object');
  assert(src.includes('buildNormalizedGroupsMap(userGroupsRes.groups'), 'UserGroupTab.jsx must normalize userGroupsRes.groups');
  console.log('  [PASS] 6. UserGroupTab.jsx source regression guard passed');
}

console.log('\nALL USER GROUP CLASSIFICATION & DEDUPLICATION TESTS PASSED');
