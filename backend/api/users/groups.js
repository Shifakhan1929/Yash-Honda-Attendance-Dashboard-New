/**
 * User Group Management API (/api/users/groups)
 *
 * Organizes provisioned system users into three groups:
 *  - admin    (Admin, CEO, Owner)
 *  - hr       (HR)
 *  - employee (Employee and all other non-Admin/non-HR roles)
 *
 * Security:
 *  - Only Sovereign Admins (Admin, CEO, Owner) may list/modify user groups.
 *  - Prevents removing or demoting the last active administrator.
 *  - Writes audit_logs for every group/role change.
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, transaction: pgTransaction, getDatabaseMode } = require('../_lib/db');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES, invalidateOrgRbacCache } = require('../_lib/auth');
const { hashPassword } = require('../_lib/security');

const OWNER_ROLES = new Set(['owner', 'ceo']);
const ADMIN_ROLES = new Set(['admin']);
const CORE_GROUP_KEYS = new Set(['owner', 'admin', 'manager', 'employee']);

function slugifyGroupKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function getSmartPermissionsForRole(roleName = '') {
  const lower = String(roleName || '').trim().toLowerCase();
  const base = {
    companyProfile: true, companyProfile_facilities: true, companyProfile_contacts: true,
    employeePortal: true, employeePortal_attendance: true, employeePortal_payslips: true, employeePortal_password: true
  };

  if (/(director|head|vp|chief|exec|ceo|owner|co-?admin)/.test(lower)) {
    return {
      ...base,
      dayWise: true, dayWise_master: true, dayWise_facilities: true, dayWise_mom: true, dayWise_topMovers: true, dayWise_scrubber: true,
      ceoView: true, ceoView_macro: true, ceoView_scrubber: true, ceoView_drilldown: true, ceoView_alerts: true,
      muster: true, muster_grid: true, muster_overrides: true, muster_deptMatrix: true, muster_reconcile: true,
      setupMaster: true, setupMaster_view: true, setupMaster_manage: true, setupMaster_shifts: true,
      setupRules: true, setupRules_timings: true,
      payrollExport: true, payrollExport_export: true,
      approvals: true, approvals_requests: true, approvals_actions: true
    };
  }
  if (/(finance|account|payroll|billing|cashier|audit|ca\b)/.test(lower)) {
    return {
      ...base,
      dayWise: true, dayWise_master: true, dayWise_mom: true,
      muster: true, muster_grid: true, muster_deptMatrix: true,
      setupMaster: true, setupMaster_view: true,
      payrollExport: true, payrollExport_calc: true, payrollExport_payslips: true, payrollExport_export: true
    };
  }
  if (/(hr|human|people|recruit|office|clerk|backoffice|ops|operation)/.test(lower)) {
    return {
      ...base,
      dayWise: true, dayWise_master: true, dayWise_facilities: true, dayWise_mom: true, dayWise_topMovers: true, dayWise_scrubber: true,
      muster: true, muster_grid: true, muster_overrides: true, muster_deptMatrix: true, muster_reconcile: true,
      setupMaster: true, setupMaster_view: true, setupMaster_manage: true, setupMaster_shifts: true,
      setupRules: true, setupRules_timings: true,
      approvals: true, approvals_requests: true, approvals_actions: true
    };
  }
  if (/(manager|supervisor|lead|coord|incharge|foreman|advisor|team)/.test(lower)) {
    return {
      ...base,
      dayWise: true, dayWise_facilities: true, dayWise_scrubber: true,
      muster: true, muster_grid: true, muster_deptMatrix: true,
      setupMaster: true, setupMaster_view: true,
      approvals: true, approvals_requests: true, approvals_actions: true
    };
  }
  return {
    ...base,
    dayWise: true, dayWise_facilities: true,
    muster: true, muster_grid: true
  };
}

function normalizePhone10(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function classifyGroup(role, customGroups = []) {
  const r = String(role || '').trim().toLowerCase();
  if (OWNER_ROLES.has(r)) return 'owner';
  if (ADMIN_ROLES.has(r)) return 'admin';
  if (r === 'manager') return 'manager';
  const custom = (customGroups || []).find(
    g => g.key === r || String(g.roleName || '').trim().toLowerCase() === r
  );
  if (custom) return custom.key;
  return 'employee';
}

function groupToCanonicalRole(group, customGroups = []) {
  const gLower = String(group || '').trim().toLowerCase();
  switch (gLower) {
    case 'owner': return 'Owner';
    case 'admin': return 'Admin';
    case 'manager': return 'Manager';
    case 'employee': return 'Employee';
    default: {
      const custom = (customGroups || []).find(c => c.key === gLower || String(c.roleName || '').toLowerCase() === gLower);
      return custom ? custom.roleName : null;
    }
  }
}

/** Build deduplicated, sorted User Group buckets from provisioned_users + org_employees rows. */
function buildGroupsFromDbRows({ provisionedRows = [], employeeRows = [], customGroups = [], canSeeOwner = false }) {
  const groups = { owner: [], admin: [], manager: [], employee: [] };
  for (const cg of customGroups || []) {
    if (cg && cg.key && !groups[cg.key]) {
      groups[cg.key] = [];
    }
  }

  const seenUserKeys = new Set();
  const seenEmpKeys = new Set();
  const seenPhones10 = new Set();

  for (const row of (provisionedRows || [])) {
    const uKey = String(row.user_key || '').trim();
    const eKey = String(row.emp_key || '').trim();
    const phone10 = normalizePhone10(row.phone);

    if (uKey && seenUserKeys.has(uKey.toLowerCase())) continue;
    if (eKey && seenEmpKeys.has(eKey.toLowerCase())) continue;
    if (phone10 && seenPhones10.has(phone10)) continue;

    if (uKey) seenUserKeys.add(uKey.toLowerCase());
    if (eKey) seenEmpKeys.add(eKey.toLowerCase());
    if (phone10) seenPhones10.add(phone10);

    const effectiveRole = row.role_key || row.role || 'Employee';
    const grp = classifyGroup(effectiveRole, customGroups);
    if (grp === 'owner' && !canSeeOwner) {
      continue;
    }
    if (!groups[grp]) groups[grp] = [];
    const meta = row.extra_meta || {};
    const isInactive = Boolean(meta.terminated) || String(meta.status || '').toLowerCase() === 'inactive';

    groups[grp].push({
      userKey: row.user_key,
      empKey: row.emp_key || '',
      punch: row.punch || '',
      name: row.name || 'User',
      phone: row.phone || '',
      email: row.email || '',
      desig: row.desig || 'Staff',
      dept: row.dept || 'General',
      location: row.location || 'HQ',
      role: effectiveRole,
      roleKey: effectiveRole,
      group: grp,
      status: isInactive ? 'inactive' : 'active',
      updatedAt: row.updated_at
    });
  }

  for (const emp of (employeeRows || [])) {
    const eKey = String(emp.emp_key || '').trim();
    const ePhone10 = normalizePhone10(emp.phone);
    if (eKey && seenEmpKeys.has(eKey.toLowerCase())) continue;
    if (ePhone10 && seenPhones10.has(ePhone10)) continue;
    if (eKey) seenEmpKeys.add(eKey.toLowerCase());
    if (ePhone10) seenPhones10.add(ePhone10);

    const meta = emp.extra_meta || {};
    const fallbackRole = String(meta.role || meta.roleKey || meta.type || 'Employee').trim() || 'Employee';
    const fallbackGrp = classifyGroup(fallbackRole, customGroups);
    if (fallbackGrp === 'owner' && !canSeeOwner) {
      continue;
    }
    if (!groups[fallbackGrp]) groups[fallbackGrp] = [];

    const isInactive = Boolean(meta.terminated) || String(meta.status || '').toLowerCase() === 'inactive';
    groups[fallbackGrp].push({
      userKey: `emp:${eKey}`,
      empKey: eKey,
      punch: emp.punc || '',
      name: emp.name || 'Employee',
      phone: emp.phone || '',
      email: emp.email || '',
      desig: emp.desig || 'Staff',
      dept: emp.dept_name || 'General',
      location: emp.loc || 'HQ',
      role: fallbackRole,
      roleKey: fallbackRole,
      group: fallbackGrp,
      status: isInactive ? 'inactive' : 'active',
      updatedAt: emp.updated_at
    });
  }

  const counts = { total: 0 };
  for (const k of Object.keys(groups)) {
    groups[k].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    counts[k] = groups[k].length;
    counts.total += groups[k].length;
  }

  return { groups, counts };
}

module.exports = async function handler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const requesterRoleLower = String(authUser.role || '').trim().toLowerCase();
  if (!SOVEREIGN_ROLES.has(requesterRoleLower) && requesterRoleLower !== 'owner') {
    return sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: Only authorized Administrators may manage User Groups.'
    });
  }

  if (getDatabaseMode() === 'mock') {
    return sendJson(res, 200, {
      ok: true,
      mock: true,
      groups: { owner: [], admin: [], manager: [], employee: [] },
      counts: { owner: 0, admin: 0, manager: 0, employee: 0, total: 0 },
      customGroups: []
    });
  }

  if (req.method === 'GET') {
    const orgKey = String(req.query.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
    if (!enforceOrgAccess(req, res, orgKey)) return;

    try {
      const orgRow = await pgQueryOne(
        'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
        [orgKey]
      );
      const customGroups = Array.isArray(orgRow?.company_profile?.custom_groups)
        ? orgRow.company_profile.custom_groups
        : [];

      const sql = `
        SELECT
          u.user_key,
          u.org_key,
          u.emp_key,
          u.name,
          u.phone,
          u.punch,
          u.role,
          u.role_key,
          u.location,
          u.dept,
          u.desig,
          u.updated_at,
          e.email,
          e.extra_meta
        FROM provisioned_users u
        LEFT JOIN org_employees e
          ON e.org_key = u.org_key
         AND (e.emp_key = u.emp_key OR (u.phone <> '' AND e.phone = u.phone))
        WHERE u.org_key = $1
          AND LOWER(COALESCE(u.role_key, u.role, '')) <> 'super_admin'
          AND COALESCE(u.is_platform_super_admin, FALSE) = FALSE
        ORDER BY
          CASE LOWER(COALESCE(u.role_key, u.role, 'employee'))
            WHEN 'owner' THEN 0
            WHEN 'ceo' THEN 0
            WHEN 'admin' THEN 1
            WHEN 'manager' THEN 2
            ELSE 3
          END ASC,
          u.updated_at DESC NULLS LAST,
          u.name ASC
      `;
      const result = await pgQuery(sql, [orgKey]);
      const empRowsRes = await pgQuery(
        `SELECT e.emp_key, e.name, e.phone, e.punc, e.email, e.desig, e.dept_name, e.loc, e.extra_meta, e.updated_at
         FROM org_employees e
         WHERE e.org_key = $1
           AND NOT EXISTS (
             SELECT 1 FROM provisioned_users su
             WHERE su.org_key = e.org_key
               AND (LOWER(COALESCE(su.role_key, su.role, '')) = 'super_admin' OR COALESCE(su.is_platform_super_admin, FALSE) = TRUE)
               AND ((su.emp_key <> '' AND su.emp_key = e.emp_key) OR (su.phone <> '' AND su.phone = e.phone))
           )
         ORDER BY e.name ASC`,
        [orgKey]
      );
      const canSeeOwner = requesterRoleLower === 'super_admin' || requesterRoleLower === 'owner' || requesterRoleLower === 'ceo';
      const { groups, counts } = buildGroupsFromDbRows({
        provisionedRows: result.rows || [],
        employeeRows: empRowsRes.rows || [],
        customGroups,
        canSeeOwner
      });

      return sendJson(res, 200, {
        ok: true,
        orgKey,
        groups,
        counts,
        customGroups,
        canSeeOwner: requesterRoleLower === 'super_admin' || requesterRoleLower === 'owner' || requesterRoleLower === 'ceo',
        canEditOwner: requesterRoleLower === 'super_admin'
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to load user groups: ' + err.message });
    }
  }

  if (req.method === 'PUT') {
    let body;
    try {
      body = await parseRequestBody(req);
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
    }

    const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
    if (!enforceOrgAccess(req, res, orgKey)) return;

    const targetUserKey = String(body.userKey || '').trim();
    const actionType = String(body.action || '').trim().toLowerCase();

    if (!targetUserKey) {
      return sendJson(res, 400, { ok: false, error: 'userKey is required.' });
    }

    if (actionType === 'edit_user') {
      const nextName = String(body.name || '').trim();
      const nextPhone = String(body.phone || '').replace(/\D/g, '');
      const nextPassword = body.password !== undefined ? String(body.password) : '';

      if (!nextName || nextName.length < 2) {
        return sendJson(res, 400, { ok: false, error: 'Name must be at least 2 characters.' });
      }
      if (!/^\d{10}$/.test(nextPhone)) {
        return sendJson(res, 400, { ok: false, error: 'Please enter a valid 10-digit mobile number.' });
      }
      if (nextPassword && nextPassword.length < 6) {
        return sendJson(res, 400, { ok: false, error: 'New password must be at least 6 characters.' });
      }

      try {
        return await pgTransaction(async (tx) => {
          const userRes = await tx.query(
            'SELECT * FROM provisioned_users WHERE org_key = $1 AND user_key = $2 LIMIT 1 FOR UPDATE',
            [orgKey, targetUserKey]
          );
          const targetUser = userRes.rows[0];
          if (!targetUser) {
            return sendJson(res, 404, { ok: false, error: 'Target user not found in organization.' });
          }

          const targetRoleLower = String(targetUser.role_key || targetUser.role || '').trim().toLowerCase();
          const isSelfTarget = (
            (authUser.userKey && targetUser.user_key === authUser.userKey) ||
            (authUser.phone && targetUser.phone === authUser.phone)
          );
          if ((targetRoleLower === 'super_admin' || targetUser.is_platform_super_admin) && requesterRoleLower !== 'super_admin') {
            return sendJson(res, 403, { ok: false, error: 'Forbidden: Platform Super Admin cannot be modified.' });
          }
          if ((targetRoleLower === 'owner' || targetRoleLower === 'ceo') && requesterRoleLower !== 'super_admin' && !(isSelfTarget && (requesterRoleLower === 'owner' || requesterRoleLower === 'ceo'))) {
            return sendJson(res, 403, { ok: false, error: 'Forbidden: Only Owner or Super Admin may edit Owner credentials.' });
          }

          const dupPhone = await tx.query(
            'SELECT user_key, name FROM provisioned_users WHERE org_key = $1 AND phone = $2 AND user_key <> $3 LIMIT 1',
            [orgKey, nextPhone, targetUserKey]
          );
          if (dupPhone.rows.length > 0) {
            return sendJson(res, 409, { ok: false, error: `Mobile ${nextPhone} is already used by ${dupPhone.rows[0].name}.` });
          }

          if (nextPassword) {
            const newHash = await hashPassword(nextPassword);
            await tx.query(
              `UPDATE provisioned_users
               SET name = $1, phone = $2, password_value = '[MIGRATED]', password_hash = $3,
                   must_change_password = FALSE, updated_at = NOW()
               WHERE org_key = $4 AND user_key = $5`,
              [nextName, nextPhone, newHash, orgKey, targetUserKey]
            );
          } else {
            await tx.query(
              `UPDATE provisioned_users
               SET name = $1, phone = $2, updated_at = NOW()
               WHERE org_key = $3 AND user_key = $4`,
              [nextName, nextPhone, orgKey, targetUserKey]
            );
          }

          return sendJson(res, 200, {
            ok: true,
            message: `${nextName} updated successfully.`,
            user: { userKey: targetUserKey, name: nextName, phone: nextPhone }
          });
        });
      } catch (err) {
        console.error('[users/groups] Error editing user:', err);
        return sendJson(res, 500, { ok: false, error: err.message || 'Failed to update user details.' });
      }
    }

    const orgRowForPut = await pgQueryOne(
      'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
      [orgKey]
    );
    const customGroups = Array.isArray(orgRowForPut?.company_profile?.custom_groups)
      ? orgRowForPut.company_profile.custom_groups
      : [];
    const targetGroup = String(body.targetGroup || '').trim().toLowerCase();
    const newRole = groupToCanonicalRole(targetGroup, customGroups);

    if (!newRole) {
      return sendJson(res, 400, { ok: false, error: 'Invalid targetGroup.' });
    }

    try {
      return await pgTransaction(async (tx) => {
        const userRes = await tx.query(
          'SELECT * FROM provisioned_users WHERE org_key = $1 AND user_key = $2 LIMIT 1 FOR UPDATE',
          [orgKey, targetUserKey]
        );
        let targetUser = userRes.rows[0];
        if (!targetUser && targetUserKey.startsWith('emp:')) {
          const empKey = targetUserKey.slice(4);
          const empRes = await tx.query(
            'SELECT emp_key, name, phone, punc, dept_name, desig, loc, doj, salary FROM org_employees WHERE org_key = $1 AND emp_key = $2 LIMIT 1',
            [orgKey, empKey]
          );
          const empRow = empRes.rows[0];
          if (empRow) {
            const cleanPhone = String(empRow.phone || '').replace(/\D/g, '');
            const provKey = cleanPhone ? `phone_${cleanPhone}` : `emp_${empKey}`;
            const defaultHash = cleanPhone ? await hashPassword(cleanPhone) : null;
            await tx.query(
              `INSERT INTO roles (role_key, label, title, is_super_admin, is_immutable)
               VALUES ($1, $1, $1, FALSE, FALSE)
               ON CONFLICT (role_key) DO NOTHING`,
              [newRole]
            );
            const insRes = await tx.query(
              `INSERT INTO provisioned_users (
                 user_key, org_key, emp_key, name, phone, punch,
                 role, role_key, location, dept, desig, doj, salary,
                 password_value, password_hash, must_change_password, updated_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, '[MIGRATED]', $14, TRUE, NOW())
               ON CONFLICT (user_key) DO UPDATE SET role = EXCLUDED.role, role_key = EXCLUDED.role_key, updated_at = NOW()
               RETURNING *`,
              [
                provKey, orgKey, empRow.emp_key, empRow.name || 'Employee', cleanPhone, empRow.punc || '',
                newRole, newRole, empRow.loc || 'HQ', empRow.dept_name || 'General', empRow.desig || 'Staff',
                empRow.doj || '', Number(empRow.salary || 0) || 0, defaultHash
              ]
            );
            targetUser = insRes.rows[0];
            return sendJson(res, 200, {
              ok: true,
              message: `Moved ${targetUser.name} to ${targetGroup.toUpperCase()} group.`,
              user: { userKey: targetUser.user_key, name: targetUser.name, role: newRole, group: targetGroup }
            });
          }
        }
        if (!targetUser) {
          return sendJson(res, 404, { ok: false, error: 'Target user not found in organization.' });
        }

        const currentRole = targetUser.role_key || targetUser.role || 'Employee';
        if (String(currentRole).trim().toUpperCase() === 'SUPER_ADMIN' || targetUser.is_platform_super_admin) {
          return sendJson(res, 403, {
            ok: false,
            error: 'Forbidden: Platform Super Admin account cannot be modified or reassigned.'
          });
        }
        const currentGroup = classifyGroup(currentRole, customGroups);

        if (currentGroup === 'owner' || targetGroup === 'owner') {
          return sendJson(res, 403, {
            ok: false,
            error: 'Forbidden: Yash Honda has a single locked Owner account managed only by Super Admin.'
          });
        }

        if (currentGroup === targetGroup) {
          return sendJson(res, 200, {
            ok: true,
            message: `${targetUser.name} is already in the ${targetGroup.toUpperCase()} group.`,
            user: { userKey: targetUser.user_key, role: currentRole, group: currentGroup }
          });
        }

        // Permanent Admin Lock: once an account is Admin, it cannot be moved to Employee or Manager (only deleted).
        if (currentGroup === 'admin' && targetGroup !== 'admin') {
          return sendJson(res, 403, {
            ok: false,
            error: 'Forbidden: Admin accounts cannot be changed to Employee or Manager. Delete the account instead.'
          });
        }

        // Last Active Admin Protection
        if (currentGroup === 'admin' && targetGroup !== 'admin') {
          const otherAdminsRes = await tx.query(
            `SELECT COUNT(*)::int AS cnt
             FROM provisioned_users
             WHERE org_key = $1
               AND user_key <> $2
               AND LOWER(COALESCE(role_key, role, '')) IN ('admin', 'ceo', 'owner')`,
            [orgKey, targetUserKey]
          );
          const remainingAdmins = otherAdminsRes.rows[0]?.cnt || 0;
          if (remainingAdmins < 1) {
            return sendJson(res, 400, {
              ok: false,
              error: 'Cannot remove administrative access: this is the last active administrator account in the organization.'
            });
          }
        }

        await tx.query(
          `INSERT INTO roles (role_key, label, title, is_super_admin, is_immutable)
           VALUES ($1, $1, $1, FALSE, FALSE)
           ON CONFLICT (role_key) DO NOTHING`,
          [newRole]
        );

        await tx.query(
          `UPDATE provisioned_users
           SET role = $1,
               role_key = $1,
               updated_at = NOW()
           WHERE org_key = $2 AND user_key = $3`,
          [newRole, orgKey, targetUserKey]
        );

        const actorName = String(authUser.name || authUser.phone || 'Admin').trim().slice(0, 150);
        await tx.query(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
           VALUES ($1, 'USER_GROUP_CHANGED', $2, $3, $4::jsonb, NOW())`,
          [
            orgKey,
            actorName,
            targetUserKey,
            JSON.stringify({
              adminId: authUser.userKey,
              adminName: actorName,
              targetUserKey,
              targetName: targetUser.name,
              previousGroup: currentGroup,
              previousRole: currentRole,
              newGroup: targetGroup,
              newRole,
              changedAt: new Date().toISOString()
            })
          ]
        );

        return sendJson(res, 200, {
          ok: true,
          message: `Moved ${targetUser.name} from ${currentGroup.toUpperCase()} to ${targetGroup.toUpperCase()} group.`,
          user: {
            userKey: targetUser.user_key,
            name: targetUser.name,
            role: newRole,
            group: targetGroup
          }
        });
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to update user group: ' + err.message });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await parseRequestBody(req);
      const orgKey = String(body.orgKey || req.query?.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
      if (!enforceOrgAccess(req, res, orgKey)) return;

      const actorRole = String(authUser.role_key || authUser.role || '').trim().toLowerCase();
      if (!SOVEREIGN_ROLES.has(actorRole) && actorRole !== 'owner') {
        return sendJson(res, 403, { ok: false, error: 'Only Admin / Owner roles can perform this action.' });
      }

      if (String(body.action || '').trim().toLowerCase() === 'create_group') {
        const rawName = String(body.groupName || body.roleName || '').trim();
        const description = String(body.description || '').trim();
        if (rawName.length < 2 || rawName.length > 40) {
          return sendJson(res, 400, { ok: false, error: 'Group / Role name must be 2–40 characters.' });
        }
        const key = slugifyGroupKey(rawName);
        if (!key || CORE_GROUP_KEYS.has(key)) {
          return sendJson(res, 400, { ok: false, error: `"${rawName}" is a built-in role. Choose a different group name.` });
        }

        const roleName = rawName.replace(/\s+/g, ' ');
        const smartPerms = getSmartPermissionsForRole(roleName);

        return await pgTransaction(async (client) => {
          const orgRow = await client.query(
            'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
            [orgKey]
          );
          const existingProfile = (orgRow.rows[0] && orgRow.rows[0].company_profile && typeof orgRow.rows[0].company_profile === 'object')
            ? orgRow.rows[0].company_profile
            : {};
          const existingCustom = Array.isArray(existingProfile.custom_groups) ? existingProfile.custom_groups : [];
          if (existingCustom.some(g => g.key === key || String(g.roleName || '').toLowerCase() === roleName.toLowerCase())) {
            return sendJson(res, 409, { ok: false, error: `Group "${roleName}" already exists.` });
          }

          const newGroup = {
            key,
            label: roleName,
            roleName,
            description: description || `Custom ${roleName} group`,
            createdAt: new Date().toISOString()
          };
          const existingMatrix = (existingProfile.rbac_matrix && typeof existingProfile.rbac_matrix === 'object')
            ? existingProfile.rbac_matrix
            : {};
          const updatedMatrix = {
            ...existingMatrix,
            [roleName]: smartPerms
          };
          const updatedProfile = {
            ...existingProfile,
            custom_groups: [...existingCustom, newGroup],
            rbac_matrix: updatedMatrix
          };

          await client.query(
            `INSERT INTO roles (role_key, label, title, is_super_admin, is_immutable)
             VALUES ($1, $1, $2, FALSE, FALSE)
             ON CONFLICT (role_key) DO NOTHING`,
            [roleName, description || `Custom ${roleName} group`]
          );

          await client.query(
            `UPDATE organizations
             SET company_profile = $1::jsonb,
                 updated_at = CURRENT_TIMESTAMP
             WHERE org_key = $2`,
            [JSON.stringify(updatedProfile), orgKey]
          );

          if (typeof invalidateOrgRbacCache === 'function') {
            invalidateOrgRbacCache(orgKey);
          }

          return sendJson(res, 201, {
            ok: true,
            message: `Created "${roleName}" group and smartly assigned initial Access permissions.`,
            group: newGroup,
            rbacMatrix: updatedMatrix
          });
        });
      }

      const name = String(body.name || '').trim();
      if (!name || name.length < 2) {
        return sendJson(res, 400, { ok: false, error: 'Admin name must be at least 2 characters.' });
      }

      const phone = String(body.phone || '').replace(/\D/g, '');
      if (!/^\d{10}$/.test(phone)) {
        return sendJson(res, 400, { ok: false, error: 'Please enter a valid 10-digit mobile number.' });
      }

      const password = String(body.password || '');
      if (password.length < 6) {
        return sendJson(res, 400, { ok: false, error: 'Password must be at least 6 characters.' });
      }

      const requestedRoleRaw = String(body.role || 'Admin').trim();
      const requestedRoleLower = requestedRoleRaw.toLowerCase();
      if (['owner', 'ceo', 'super_admin', 'superadmin'].includes(requestedRoleLower)) {
        return sendJson(res, 403, { ok: false, error: 'Cannot create another Owner or Super Admin account.' });
      }
      const roleToAssign = requestedRoleLower === 'manager'
        ? 'Manager'
        : requestedRoleLower === 'employee'
          ? 'Employee'
          : requestedRoleLower === 'admin'
            ? 'Admin'
            : requestedRoleRaw;

      const location = String(body.location || body.branch || 'All Branches').trim() || 'All Branches';
      const dept = String(body.dept || body.department || 'Management').trim() || 'Management';
      const desig = String(body.desig || body.designation || (roleToAssign === 'Admin' ? 'Administrator' : roleToAssign)).trim() || roleToAssign;
      const mustChangePassword = Boolean(body.mustChangePassword);

      const passwordHash = await hashPassword(password);
      const userKey = `${roleToAssign.toUpperCase().replace(/[^A-Z0-9]+/g, '')}-${phone}-${Date.now().toString().slice(-4)}`;

      return await pgTransaction(async (client) => {
        const existing = await client.query(
          `SELECT user_key, name, role, role_key FROM provisioned_users WHERE org_key = $1 AND phone = $2 LIMIT 1`,
          [orgKey, phone]
        );

        if (existing.rows.length > 0) {
          return sendJson(res, 409, {
            ok: false,
            error: `A user with mobile ${phone} already exists (${existing.rows[0].name}).`
          });
        }

        await client.query(
          `INSERT INTO roles (role_key, label, title, is_super_admin, is_immutable)
           VALUES ($1, $1, $1, FALSE, FALSE)
           ON CONFLICT (role_key) DO NOTHING`,
          [roleToAssign]
        );

        await client.query(
          `INSERT INTO provisioned_users (
             user_key, org_key, emp_key, name, phone, punch,
             role, role_key, location, dept, desig, doj, salary,
             password_value, password_hash, must_change_password, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, '[MIGRATED]', $14, $15, CURRENT_TIMESTAMP)`,
          [
            userKey,
            orgKey,
            null,
            name,
            phone,
            null,
            roleToAssign,
            roleToAssign,
            location,
            dept,
            desig,
            new Date().toISOString().slice(0, 10),
            0,
            passwordHash,
            mustChangePassword
          ]
        );

        const actorName = String(authUser.name || authUser.phone || 'Admin').trim().slice(0, 150);
        await client.query(
          `INSERT INTO audit_logs (
             org_key, action, actor, target_key, details, created_at
           )
           VALUES ($1, 'ADMIN_USER_CREATED', $2, $3, $4::jsonb, NOW())`,
          [
            orgKey,
            actorName,
            userKey,
            JSON.stringify({
              adminId: authUser.userKey,
              adminName: actorName,
              targetUserKey: userKey,
              targetName: name,
              phone,
              role: roleToAssign,
              roleKey: roleToAssign,
              location,
              dept,
              desig,
              createdAt: new Date().toISOString()
            })
          ]
        );

        return sendJson(res, 201, {
          ok: true,
          message: `Created ${roleToAssign} account for ${name}.`,
          user: {
            userKey,
            name,
            phone,
            role: roleToAssign,
            roleKey: roleToAssign,
            group: classifyGroup(roleToAssign),
            location,
            dept,
            desig
          }
        });
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to create admin user: ' + err.message });
    }
  }

  res.setHeader('Allow', 'GET, POST, PUT');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
};

module.exports._buildGroupsFromDbRows = buildGroupsFromDbRows;
module.exports._classifyGroup = classifyGroup;
module.exports._normalizePhone10 = normalizePhone10;
