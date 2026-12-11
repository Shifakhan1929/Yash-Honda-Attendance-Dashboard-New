import assert from 'node:assert/strict';
import {
  isManagerRole,
  normalizeEmployeeAddress,
  buildManagerOptions,
  resolveSelectedManagerOption,
  buildReportingManagerMeta
} from '../frontend/src/utils/managerOptions.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

test('normalizeEmployeeAddress trims, collapses newlines and excessive spaces', () => {
  assert.equal(normalizeEmployeeAddress('  Flat 402,\nSai Residency\n  Kondhwa   Pune  '), 'Flat 402, Sai Residency, Kondhwa Pune');
  assert.equal(normalizeEmployeeAddress(''), '');
  assert.equal(normalizeEmployeeAddress(null), '');
  assert.equal(normalizeEmployeeAddress('A'.repeat(300)).length, 250);
});

test('buildManagerOptions strictly returns active managers from User Groups', () => {
  const userGroupsRes = {
    ok: true,
    groups: {
      owner: [{ userKey: 'owner_1', name: 'Shool Gupta', role: 'Owner' }],
      admin: [{ userKey: 'admin_1', name: 'Neha Admin', role: 'Admin' }],
      manager: [
        { userKey: 'mgr_2', empKey: 'punc_102', name: 'Zoya Khan', phone: '9876543211', role: 'Manager', location: 'Bigwing' },
        { userKey: 'mgr_1', empKey: 'punc_101', name: 'Amit Verma', phone: '9876543210', role: 'Manager', location: 'Hairport Salunke Vihar' },
        { userKey: 'mgr_inactive', empKey: 'punc_103', name: 'Left Manager', phone: '9876543212', role: 'Manager', status: 'inactive' },
        { userKey: 'mgr_roster_left', empKey: 'punc_104', name: 'Terminated Manager', phone: '9876543213', role: 'Manager' }
      ],
      employee: [{ userKey: 'emp_1', name: 'Ravi Staff', role: 'Employee' }]
    }
  };

  const rosterEmployees = [
    { empKey: 'punc_101', punc: '101', name: 'Amit Verma', phone: '9876543210', status: 'active' },
    { empKey: 'punc_104', punc: '104', name: 'Terminated Manager', phone: '9876543213', terminated: true, status: 'inactive' }
  ];

  // Authoritative User Groups list takes precedence even if provisionedUsers is stale
  const options = buildManagerOptions({
    userGroupsRes,
    provisionedUsers: [{ userKey: 'emp_extra', name: 'Not Manager', role: 'Employee' }],
    rosterEmployees
  });

  assert.deepEqual(options.map(m => m.name), ['Amit Verma', 'Zoya Khan']);
  assert.equal(options[0].userKey, 'mgr_1');
  assert.equal(options[1].location, 'Bigwing');
});

test('buildManagerOptions excludes self when editing a manager and falls back safely when groups API unavailable', () => {
  assert.equal(isManagerRole('Manager'), true);
  assert.equal(isManagerRole(' manager '), true);
  assert.equal(isManagerRole('Employee'), false);

  const provisionedUsers = [
    { userKey: 'u1', empKey: 'punc_201', name: 'Karan Manager', phone: '9000000001', role: 'Manager', location: 'HQ' },
    { userKey: 'u2', empKey: 'punc_202', name: 'Meera Manager', phone: '9000000002', roleKey: 'Manager', location: 'Workshop' },
    { userKey: 'u3', empKey: 'punc_203', name: 'Suresh Tech', phone: '9000000003', role: 'Employee', location: 'Workshop' },
    { userKey: 'u4', empKey: 'punc_204', name: 'Anita Admin', phone: '9000000004', role: 'Admin', location: 'All Branches' }
  ];

  const optionsExcludingSelf = buildManagerOptions({
    userGroupsRes: null,
    provisionedUsers,
    rosterEmployees: [],
    excludeEmployee: { empKey: 'punc_201', punc: '201', phone: '9000000001' }
  });

  assert.deepEqual(optionsExcludingSelf.map(m => m.name), ['Meera Manager']);
});

test('resolveSelectedManagerOption & buildReportingManagerMeta round-trip key, name fallback, and legacy warning', () => {
  const managerOptions = [
    { value: 'mgr_1', userKey: 'mgr_1', empKey: 'punc_101', name: 'Amit Verma', phone: '9876543210' }
  ];

  // Key match
  const byKey = resolveSelectedManagerOption({
    reportingManager: 'Amit Verma',
    reportingManagerKey: 'mgr_1',
    managerOptions
  });
  assert.equal(byKey.selectedValue, 'mgr_1');
  assert.equal(byKey.legacyName, '');

  // Legacy name-only match (no key saved previously)
  const byName = resolveSelectedManagerOption({
    reportingManager: 'amit verma',
    reportingManagerKey: '',
    managerOptions
  });
  assert.equal(byName.selectedValue, 'mgr_1');
  assert.equal(byName.legacyName, '');

  // Saved manager was moved out of Manager Group -> surfaced cleanly as legacy fallback
  const orphaned = resolveSelectedManagerOption({
    reportingManager: 'Ex Manager',
    reportingManagerKey: 'mgr_removed',
    managerOptions
  });
  assert.equal(orphaned.selectedValue, '__legacy__:Ex Manager');
  assert.equal(orphaned.legacyName, 'Ex Manager');

  // Round-trip save meta
  assert.deepEqual(
    buildReportingManagerMeta({ selectedValue: 'mgr_1', managerOptions }),
    { reportingManager: 'Amit Verma', reportingManagerKey: 'mgr_1', reportingManagerPhone: '9876543210' }
  );
  assert.deepEqual(
    buildReportingManagerMeta({ selectedValue: '', managerOptions }),
    { reportingManager: '', reportingManagerKey: '', reportingManagerPhone: '' }
  );
  assert.deepEqual(
    buildReportingManagerMeta({ selectedValue: '__legacy__:Ex Manager', managerOptions }),
    { reportingManager: 'Ex Manager', reportingManagerKey: '', reportingManagerPhone: '' }
  );
});

console.log(`\nAll ${passed} assertions passed.`);
