/**
 * Organization Departments & Designations Management API (/api/departments)
 *
 * Persists defined_departments and defined_designations inside organizations.company_profile (JSONB),
 * bootstrapped from existing org_employees if not yet defined.
 *
 * - GET    /api/departments - List defined departments & designations with live employee counts
 * - POST   /api/departments - Add a new department or designation (Admin / Owner / Super Admin)
 * - PUT    /api/departments - Rename a department or designation atomically across org_employees & users
 * - DELETE /api/departments - Safe-delete (Owner / Super Admin only; blocks if employees are assigned)
 */

const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, transaction: pgTransaction } = require('./_lib/db');
const {
  authenticateToken,
  enforceOrgAccess,
  SOVEREIGN_ROLES,
  isOwnerOrSuperAdmin,
  requireOwnerForDelete
} = require('./_lib/auth');
const { isDemoUser } = require('./_lib/demo-sandbox');

const DEFAULT_DEPARTMENTS = [
  'Service Workshop',
  'Sales',
  'Spares',
  'Accounts',
  'HR & Admin',
  'Insurance',
  'Accessories',
  'CRM / Telecalling'
];

const DEFAULT_DESIGNATIONS = [
  'Service Advisor',
  'Technician',
  'Mechanic',
  'Sales Executive',
  'Team Leader',
  'Spares Executive',
  'Accountant',
  'Telecaller',
  'Manager',
  'Cashier',
  'Supervisor',
  'Helper',
  'Staff'
];

function dedupeList(items) {
  const seen = new Map();
  for (const item of items || []) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) seen.set(key, clean);
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

async function getOrgProfileAndCounts(clientOrQuery, orgKey) {
  const orgRow = await clientOrQuery(
    'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
    [orgKey]
  );
  const orgList = Array.isArray(orgRow) ? orgRow : (orgRow?.rows || []);
  const profile = (orgList[0]?.company_profile && typeof orgList[0].company_profile === 'object')
    ? orgList[0].company_profile
    : {};

  const empRows = await clientOrQuery(
    `SELECT dept_name, desig FROM org_employees WHERE org_key = $1`,
    [orgKey]
  );
  const emps = Array.isArray(empRows) ? empRows : (empRows?.rows || []);

  const deptCounts = new Map();
  const desigCounts = new Map();
  const empDepts = [];
  const empDesigs = [];

  for (const e of emps) {
    const d = String(e.dept_name || '').trim();
    if (d) {
      empDepts.push(d);
      const dk = d.toLowerCase();
      deptCounts.set(dk, (deptCounts.get(dk) || 0) + 1);
    }
    const g = String(e.desig || '').trim();
    if (g) {
      empDesigs.push(g);
      const gk = g.toLowerCase();
      desigCounts.set(gk, (desigCounts.get(gk) || 0) + 1);
    }
  }

  const definedDepartments = Array.isArray(profile.defined_departments)
    ? dedupeList(profile.defined_departments)
    : dedupeList(empDepts);

  const definedDesignations = Array.isArray(profile.defined_designations)
    ? dedupeList(profile.defined_designations)
    : dedupeList(empDesigs);

  return {
    profile,
    definedDepartments,
    definedDesignations,
    deptCounts,
    desigCounts
  };
}

module.exports = async function handler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const { searchParams } = new URL(req.url, 'http://localhost');
  const queryOrg = searchParams.get('orgKey');

  if (req.method === 'GET') {
    const orgKey = String(queryOrg || authUser.orgKey || 'yashhonda').toLowerCase().trim();
    if (!enforceOrgAccess(req, res, orgKey)) return;

    if (isDemoUser(authUser)) {
      return sendJson(res, 200, {
        ok: true,
        demoSandbox: true,
        orgKey,
        departments: [{ name: 'Sales & Demo', employeeCount: 1 }],
        designations: [{ name: 'Senior Executive (Demo)', employeeCount: 1 }]
      });
    }

    try {
      const { definedDepartments, definedDesignations, deptCounts, desigCounts } = await getOrgProfileAndCounts(pgQuery, orgKey);
      return sendJson(res, 200, {
        ok: true,
        orgKey,
        departments: definedDepartments.map(name => ({
          name,
          employeeCount: deptCounts.get(name.toLowerCase()) || 0
        })),
        designations: definedDesignations.map(name => ({
          name,
          employeeCount: desigCounts.get(name.toLowerCase()) || 0
        }))
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  const actorRole = String(authUser.role || '').trim().toLowerCase();
  const isAdminOrOwner = SOVEREIGN_ROLES.has(actorRole) || actorRole === 'owner';

  if (req.method === 'POST') {
    if (!isAdminOrOwner) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden: Only Admin or Owner can add departments or designations.' });
    }
    let body;
    try {
      body = await parseRequestBody(req);
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
    }

    const orgKey = String(body.orgKey || queryOrg || authUser.orgKey || 'yashhonda').toLowerCase().trim();
    if (!enforceOrgAccess(req, res, orgKey)) return;

    const type = String(body.type || '').trim().toLowerCase();
    const name = String(body.name || '').trim().replace(/\s+/g, ' ');
    if (type !== 'department' && type !== 'designation') {
      return sendJson(res, 400, { ok: false, error: 'Type must be "department" or "designation".' });
    }
    if (name.length < 2 || name.length > 80) {
      return sendJson(res, 400, { ok: false, error: 'Name must be between 2 and 80 characters.' });
    }

    try {
      const result = await pgTransaction(async (tx) => {
        const { profile, definedDepartments, definedDesignations } = await getOrgProfileAndCounts(tx.query.bind(tx), orgKey);
        const list = type === 'department' ? definedDepartments : definedDesignations;
        if (list.some(item => item.toLowerCase() === name.toLowerCase())) {
          return { conflict: `${type === 'department' ? 'Department' : 'Designation'} "${name}" already exists.` };
        }
        const nextList = dedupeList([...list, name]);
        const updatedProfile = {
          ...profile,
          defined_departments: type === 'department' ? nextList : definedDepartments,
          defined_designations: type === 'designation' ? nextList : definedDesignations
        };
        await tx.query(
          'UPDATE organizations SET company_profile = $1::jsonb, updated_at = NOW() WHERE org_key = $2',
          [JSON.stringify(updatedProfile), orgKey]
        );
        return { ok: true, name, type };
      });

      if (result.conflict) {
        return sendJson(res, 409, { ok: false, error: result.conflict });
      }
      return sendJson(res, 201, { ok: true, ...result });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method === 'PUT') {
    if (!isAdminOrOwner) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden: Only Admin or Owner can edit departments or designations.' });
    }
    let body;
    try {
      body = await parseRequestBody(req);
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
    }

    const orgKey = String(body.orgKey || queryOrg || authUser.orgKey || 'yashhonda').toLowerCase().trim();
    if (!enforceOrgAccess(req, res, orgKey)) return;

    const type = String(body.type || '').trim().toLowerCase();
    const oldName = String(body.oldName || '').trim();
    const newName = String(body.newName || '').trim().replace(/\s+/g, ' ');
    if (type !== 'department' && type !== 'designation') {
      return sendJson(res, 400, { ok: false, error: 'Type must be "department" or "designation".' });
    }
    if (!oldName || newName.length < 2 || newName.length > 80) {
      return sendJson(res, 400, { ok: false, error: 'Valid oldName and newName (2–80 chars) are required.' });
    }

    try {
      const result = await pgTransaction(async (tx) => {
        const { profile, definedDepartments, definedDesignations } = await getOrgProfileAndCounts(tx.query.bind(tx), orgKey);
        const list = type === 'department' ? definedDepartments : definedDesignations;
        if (oldName.toLowerCase() !== newName.toLowerCase() && list.some(i => i.toLowerCase() === newName.toLowerCase())) {
          return { conflict: `"${newName}" already exists.` };
        }
        const nextList = dedupeList(list.map(i => (i.toLowerCase() === oldName.toLowerCase() ? newName : i)));
        const updatedProfile = {
          ...profile,
          defined_departments: type === 'department' ? nextList : definedDepartments,
          defined_designations: type === 'designation' ? nextList : definedDesignations
        };
        await tx.query(
          'UPDATE organizations SET company_profile = $1::jsonb, updated_at = NOW() WHERE org_key = $2',
          [JSON.stringify(updatedProfile), orgKey]
        );

        if (type === 'department') {
          await tx.query(
            `UPDATE org_employees SET dept_name = $1, updated_at = NOW() WHERE org_key = $2 AND LOWER(TRIM(dept_name)) = LOWER(TRIM($3))`,
            [newName, orgKey, oldName]
          );
          await tx.query(
            `UPDATE provisioned_users SET dept = $1, updated_at = NOW() WHERE org_key = $2 AND LOWER(TRIM(dept)) = LOWER(TRIM($3))`,
            [newName, orgKey, oldName]
          );
        } else {
          await tx.query(
            `UPDATE org_employees SET desig = $1, updated_at = NOW() WHERE org_key = $2 AND LOWER(TRIM(desig)) = LOWER(TRIM($3))`,
            [newName, orgKey, oldName]
          );
          await tx.query(
            `UPDATE provisioned_users SET desig = $1, updated_at = NOW() WHERE org_key = $2 AND LOWER(TRIM(desig)) = LOWER(TRIM($3))`,
            [newName, orgKey, oldName]
          );
        }

        return { ok: true, oldName, newName, type };
      });

      if (result.conflict) {
        return sendJson(res, 409, { ok: false, error: result.conflict });
      }
      return sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method === 'DELETE') {
    if (!requireOwnerForDelete(req, res, 'departments or designations')) {
      return;
    }

    const orgKey = String(queryOrg || authUser.orgKey || 'yashhonda').toLowerCase().trim();
    if (!enforceOrgAccess(req, res, orgKey)) return;

    const type = String(searchParams.get('type') || '').trim().toLowerCase();
    const name = String(searchParams.get('name') || '').trim();
    if ((type !== 'department' && type !== 'designation') || !name) {
      return sendJson(res, 400, { ok: false, error: 'Valid type and name are required.' });
    }

    try {
      const result = await pgTransaction(async (tx) => {
        const { profile, definedDepartments, definedDesignations, deptCounts, desigCounts } = await getOrgProfileAndCounts(tx.query.bind(tx), orgKey);
        const count = type === 'department'
          ? (deptCounts.get(name.toLowerCase()) || 0)
          : (desigCounts.get(name.toLowerCase()) || 0);
        if (count > 0) {
          if (!isOwnerOrSuperAdmin(authUser)) {
            return { conflict: `Cannot delete "${name}" because ${count} employee(s) are currently assigned to it.` };
          }
          if (type === 'department') {
            await tx.query(
              `UPDATE org_employees SET dept_name = 'Unassigned', updated_at = NOW()
               WHERE org_key = $1 AND LOWER(TRIM(COALESCE(dept_name, ''))) = LOWER(TRIM($2))`,
              [orgKey, name]
            );
            await tx.query(
              `UPDATE provisioned_users SET dept = 'Unassigned', updated_at = NOW()
               WHERE org_key = $1 AND LOWER(TRIM(COALESCE(dept, ''))) = LOWER(TRIM($2))`,
              [orgKey, name]
            );
          } else {
            await tx.query(
              `UPDATE org_employees SET desig = '', updated_at = NOW()
               WHERE org_key = $1 AND LOWER(TRIM(COALESCE(desig, ''))) = LOWER(TRIM($2))`,
              [orgKey, name]
            );
            await tx.query(
              `UPDATE provisioned_users SET desig = '', updated_at = NOW()
               WHERE org_key = $1 AND LOWER(TRIM(COALESCE(desig, ''))) = LOWER(TRIM($2))`,
              [orgKey, name]
            );
          }
        }
        const list = type === 'department' ? definedDepartments : definedDesignations;
        const nextList = list.filter(i => i.toLowerCase() !== name.toLowerCase());
        const updatedProfile = {
          ...profile,
          defined_departments: type === 'department' ? nextList : definedDepartments,
          defined_designations: type === 'designation' ? nextList : definedDesignations
        };
        await tx.query(
          'UPDATE organizations SET company_profile = $1::jsonb, updated_at = NOW() WHERE org_key = $2',
          [JSON.stringify(updatedProfile), orgKey]
        );
        return { ok: true, deleted: name, type };
      });

      if (result.conflict) {
        return sendJson(res, 409, { ok: false, error: result.conflict });
      }
      return sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  res.setHeader('Allow', 'GET, POST, PUT, DELETE');
  return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
};
