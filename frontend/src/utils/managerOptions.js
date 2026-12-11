import { isEmployeeInactive } from './dateHelpers.js';

export function isManagerRole(role) {
  return String(role || '').trim().toLowerCase() === 'manager';
}

export function normalizeEmployeeAddress(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map(part => part.replace(/,\s*$/, '').trim())
    .filter(Boolean)
    .join(', ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 250);
}

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function buildRosterLookup(rosterEmployees = []) {
  const byEmpKey = new Map();
  const byPunch = new Map();
  const byPhone = new Map();

  for (const emp of rosterEmployees || []) {
    if (!emp || typeof emp !== 'object') continue;
    const empKey = String(emp.empKey || emp.emp_key || '').trim();
    const punch = String(emp.punc || emp.punch || emp.sl || '').trim();
    const phone = normalizePhone(emp.phone);

    if (empKey) byEmpKey.set(empKey, emp);
    if (punch) byPunch.set(punch, emp);
    if (phone) byPhone.set(phone, emp);
  }

  return { byEmpKey, byPunch, byPhone };
}

function matchesExcludeTarget(candidate, excludeEmployee) {
  if (!excludeEmployee || typeof excludeEmployee !== 'object') return false;

  const candEmpKey = String(candidate.empKey || candidate.emp_key || '').trim();
  const candUserKey = String(candidate.userKey || '').trim();
  const candPunch = String(candidate.punch || candidate.punc || '').trim();
  const candPhone = normalizePhone(candidate.phone);

  const exEmpKey = String(excludeEmployee.empKey || excludeEmployee.emp_key || excludeEmployee.id || '').trim();
  const exUserKey = String(excludeEmployee.userKey || '').trim();
  const exPunch = String(excludeEmployee.punc || excludeEmployee.punch || '').trim();
  const exPhone = normalizePhone(excludeEmployee.phone);

  if (exEmpKey && candEmpKey && exEmpKey === candEmpKey) return true;
  if (exUserKey && candUserKey && exUserKey === candUserKey) return true;
  if (exPunch && candPunch && exPunch === candPunch) return true;
  if (exPhone && candPhone && exPhone === candPhone) return true;
  return false;
}

/**
 * Builds the sorted list of active Managers defined in User Groups.
 * Authoritative source is GET /api/users/groups (`groups.manager`); falls back
 * to `provisionedUsers` strictly filtered to role === 'Manager' while loading
 * or if the current user cannot query /api/users/groups.
 */
export function buildManagerOptions({
  userGroupsRes = null,
  provisionedUsers = [],
  rosterEmployees = [],
  excludeEmployee = null
} = {}) {
  const { byEmpKey, byPunch, byPhone } = buildRosterLookup(rosterEmployees);

  const hasAuthoritativeGroups = Boolean(
    userGroupsRes &&
    userGroupsRes.ok &&
    userGroupsRes.groups &&
    Array.isArray(userGroupsRes.groups.manager)
  );

  const rawList = hasAuthoritativeGroups
    ? userGroupsRes.groups.manager
    : (provisionedUsers || []).filter(u => u && isManagerRole(u.roleKey || u.role));

  const seen = new Set();
  const options = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').trim();
    if (!name) continue;

    if (String(item.status || '').trim().toLowerCase() === 'inactive') continue;

    const empKey = String(item.empKey || item.emp_key || '').trim();
    const userKey = String(item.userKey || '').trim();
    const punch = String(item.punch || item.punc || '').trim();
    const phone = normalizePhone(item.phone);

    const rosterMatch =
      (empKey && byEmpKey.get(empKey)) ||
      (punch && byPunch.get(punch)) ||
      (phone && byPhone.get(phone)) ||
      null;

    if (rosterMatch && isEmployeeInactive(rosterMatch)) continue;

    const resolvedCandidate = {
      userKey,
      empKey: empKey || String(rosterMatch?.empKey || rosterMatch?.emp_key || '').trim(),
      punch: punch || String(rosterMatch?.punc || '').trim(),
      phone: phone || normalizePhone(rosterMatch?.phone)
    };

    if (matchesExcludeTarget(resolvedCandidate, excludeEmployee)) continue;

    const value = resolvedCandidate.userKey || resolvedCandidate.empKey || resolvedCandidate.phone || name;
    const dedupKey = value.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    options.push({
      value,
      userKey: resolvedCandidate.userKey,
      empKey: resolvedCandidate.empKey,
      punch: resolvedCandidate.punch,
      phone: resolvedCandidate.phone,
      name,
      desig: String(item.desig || rosterMatch?.desig || 'Manager').trim(),
      dept: String(item.dept || rosterMatch?.deptName || rosterMatch?.dept || '').trim(),
      location: String(item.location || rosterMatch?.loc || '').trim()
    });
  }

  return options.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Resolves the currently selected option value and whether a previously saved
 * reportingManager is no longer part of the User Groups Manager list.
 */
export function resolveSelectedManagerOption({
  reportingManager = '',
  reportingManagerKey = '',
  managerOptions = []
} = {}) {
  const cleanKey = String(reportingManagerKey || '').trim();
  const cleanName = String(reportingManager || '').trim();
  const cleanNameLower = cleanName.toLowerCase();

  let matchedOption = null;

  if (cleanKey) {
    matchedOption = managerOptions.find(
      m => m.value === cleanKey || m.userKey === cleanKey || m.empKey === cleanKey
    ) || null;
  }

  if (!matchedOption && cleanName) {
    matchedOption = managerOptions.find(
      m =>
        m.value === cleanName ||
        m.userKey === cleanName ||
        m.empKey === cleanName ||
        m.name.toLowerCase() === cleanNameLower
    ) || null;
  }

  const legacyName = (!matchedOption && cleanName) ? cleanName : '';
  const selectedValue = matchedOption
    ? matchedOption.value
    : (legacyName ? `__legacy__:${legacyName}` : '');

  return {
    selectedValue,
    matchedOption,
    legacyName
  };
}

/**
 * Converts the dropdown selection back into the fields stored in extraMeta.
 */
export function buildReportingManagerMeta({
  selectedValue = '',
  managerOptions = [],
  fallbackLegacyName = ''
} = {}) {
  const raw = String(selectedValue || '').trim();
  if (!raw) {
    return {
      reportingManager: '',
      reportingManagerKey: '',
      reportingManagerPhone: ''
    };
  }

  if (raw.startsWith('__legacy__:')) {
    return {
      reportingManager: raw.slice('__legacy__:'.length).trim(),
      reportingManagerKey: '',
      reportingManagerPhone: ''
    };
  }

  const matched = managerOptions.find(
    m => m.value === raw || m.userKey === raw || m.empKey === raw
  );

  if (matched) {
    return {
      reportingManager: matched.name,
      reportingManagerKey: matched.userKey || matched.empKey || matched.value,
      reportingManagerPhone: matched.phone || ''
    };
  }

  return {
    reportingManager: fallbackLegacyName || '',
    reportingManagerKey: '',
    reportingManagerPhone: ''
  };
}
