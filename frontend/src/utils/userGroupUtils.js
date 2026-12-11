// Pure helpers for normalizing and classifying Users into User Groups
// (Owner, Admin, Manager, Custom Groups, and Employee) with global deduplication.

export const CORE_GROUP_KEYS = ['owner', 'admin', 'manager', 'employee'];
const GROUP_PRECEDENCE = { owner: 0, admin: 1, manager: 2 };

/** Return canonical 10-digit tail for comparing phone numbers across formats (+91 vs 10-digit). */
export function normalizePhoneTail(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/** Map a user's role/type string onto one canonical group key. */
export function classifyRoleToGroup(role, customGroups = []) {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'owner' || r === 'ceo' || r === 'super_admin') return 'owner';
  if (r === 'admin') return 'admin';
  if (r === 'manager') return 'manager';
  const custom = (customGroups || []).find(
    g => g && (String(g.key || '').toLowerCase() === r || String(g.roleName || '').trim().toLowerCase() === r)
  );
  if (custom && custom.key) return custom.key;
  return 'employee';
}

/** Deduplicate and alphabetically sort users belonging to a single group. */
export function normalizeGroupUsersList(list, grpKey) {
  const seenKeys = new Set();
  const clean = [];
  (Array.isArray(list) ? list : []).forEach((u, idx) => {
    if (!u || typeof u !== 'object') return;
    const phone10 = normalizePhoneTail(u.phone);
    const empKeyClean = String(u.empKey || u.emp_key || '').trim();
    const rawUserKey = String(u.userKey || u.user_key || '').trim();
    const fallbackKey = rawUserKey || (empKeyClean ? `emp:${empKeyClean}` : '') || (phone10 ? `phone:${phone10}` : `row:${grpKey}:${idx}`);

    const identifiers = [
      fallbackKey ? `u:${fallbackKey.toLowerCase()}` : '',
      empKeyClean ? `e:${empKeyClean.toLowerCase()}` : '',
      phone10 ? `p:${phone10}` : ''
    ].filter(Boolean);

    if (identifiers.some(id => seenKeys.has(id))) return;
    identifiers.forEach(id => seenKeys.add(id));

    clean.push({
      ...u,
      userKey: fallbackKey,
      empKey: empKeyClean,
      phone: String(u.phone || '').trim(),
      punch: String(u.punch || u.punc || '').trim(),
      group: grpKey
    });
  });
  clean.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  return clean;
}

/**
 * Re-classify every user into their authoritative group by role/type and
 * deduplicate globally across all groups so a person appears at most once.
 */
export function buildNormalizedGroupsMap(rawGroups, customGroups = []) {
  const buckets = { owner: [], admin: [], manager: [], employee: [] };
  (customGroups || []).forEach((cg) => {
    if (cg && cg.key && !buckets[cg.key]) buckets[cg.key] = [];
  });

  const entries = [];
  Object.entries(rawGroups || {}).forEach(([bucketKey, arr]) => {
    (Array.isArray(arr) ? arr : []).forEach((u) => {
      if (!u || typeof u !== 'object') return;
      const explicitRole = u.roleKey || u.role_key || u.role || u.type;
      const targetGroup = explicitRole
        ? classifyRoleToGroup(explicitRole, customGroups)
        : (buckets[bucketKey] ? bucketKey : 'employee');
      entries.push({ targetGroup, user: { ...u, group: targetGroup } });
    });
  });

  entries.sort((a, b) => {
    const pa = GROUP_PRECEDENCE[a.targetGroup] ?? (a.targetGroup === 'employee' ? 10 : 5);
    const pb = GROUP_PRECEDENCE[b.targetGroup] ?? (b.targetGroup === 'employee' ? 10 : 5);
    if (pa !== pb) return pa - pb;
    return String(a.user.name || '').localeCompare(String(b.user.name || ''));
  });

  const seenGlobal = new Set();
  entries.forEach(({ targetGroup, user }, idx) => {
    const phone10 = normalizePhoneTail(user.phone);
    const empKeyClean = String(user.empKey || user.emp_key || '').trim();
    const rawUserKey = String(user.userKey || user.user_key || '').trim();
    const fallbackKey = rawUserKey || (empKeyClean ? `emp:${empKeyClean}` : '') || (phone10 ? `phone:${phone10}` : `row:${targetGroup}:${idx}`);
    const ids = [
      fallbackKey ? `u:${fallbackKey.toLowerCase()}` : '',
      empKeyClean ? `e:${empKeyClean.toLowerCase()}` : '',
      phone10 ? `p:${phone10}` : ''
    ].filter(Boolean);

    if (ids.some(id => seenGlobal.has(id))) return;
    ids.forEach(id => seenGlobal.add(id));

    if (!buckets[targetGroup]) buckets[targetGroup] = [];
    buckets[targetGroup].push({
      ...user,
      userKey: fallbackKey,
      empKey: empKeyClean,
      group: targetGroup
    });
  });

  Object.keys(buckets).forEach((k) => {
    buckets[k] = normalizeGroupUsersList(buckets[k], k);
  });
  return buckets;
}

/** Build an instant placeholder response from local provisionedUsers + allRosterEmployees caches. */
export function buildInstantGroupsResponse({ provisionedUsers = [], allRosterEmployees = [], customGroups = [] } = {}) {
  const grouped = { owner: [], admin: [], manager: [], employee: [] };
  (provisionedUsers || []).forEach((u, idx) => {
    const roleVal = u.roleKey || u.role_key || u.role || 'Employee';
    const phone10 = normalizePhoneTail(u.phone);
    const empKeyClean = String(u.empKey || u.emp_key || '').trim();
    const resolvedKey = String(u.userKey || u.user_key || (empKeyClean ? `emp:${empKeyClean}` : '') || (phone10 ? `phone:${phone10}` : `inst:${idx}`)).trim();
    const grp = classifyRoleToGroup(roleVal, customGroups);
    grouped[grp].push({
      userKey: resolvedKey,
      empKey: empKeyClean,
      name: u.name || 'Staff',
      phone: u.phone || '',
      punch: u.punch || '',
      role: roleVal,
      roleKey: roleVal,
      group: grp,
      location: u.location || u.loc || 'HQ',
      dept: u.dept || '',
      desig: u.desig || ''
    });
  });

  (allRosterEmployees || []).forEach((emp, idx) => {
    const empKeyClean = String(emp.empKey || emp.emp_key || (emp.punc ? `punc_${emp.punc}` : '') || '').trim();
    const roleVal = emp.role || emp.role_key || emp.extraMeta?.role || emp.extra_meta?.role || 'Employee';
    const grp = classifyRoleToGroup(roleVal, customGroups);
    grouped[grp].push({
      userKey: empKeyClean ? `emp:${empKeyClean}` : `roster:${idx}`,
      empKey: empKeyClean,
      name: emp.name || 'Employee',
      phone: emp.phone || '',
      punch: emp.punc || emp.punch || '',
      role: roleVal,
      roleKey: roleVal,
      group: grp,
      location: emp.loc || emp.location || 'HQ',
      dept: emp.deptName || emp.dept_name || emp.dept || '',
      desig: emp.desig || 'Staff'
    });
  });

  const deduped = buildNormalizedGroupsMap(grouped, customGroups);
  const total = Object.values(deduped).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);
  return {
    ok: true,
    groups: deduped,
    customGroups: customGroups || [],
    counts: {
      owner: deduped.owner.length,
      admin: deduped.admin.length,
      manager: deduped.manager.length,
      employee: deduped.employee.length,
      total
    }
  };
}
