/**
 * Employee Master Management API Endpoint
 *
 * Implements Direct PostgreSQL Persistence for Employee Management
 *
 * Endpoints:
 * - GET    /api/employees  - List employees from PostgreSQL org_employees & provisioned_users
 * - POST   /api/employees  - Create new employee, check uniqueness, provision user, write to PostgreSQL
 * - PUT    /api/employees  - Update employee master data, designation, branch, shift, salary, or status
 * - DELETE /api/employees  - Remove employee from database registry with audit logging
 *
 * Security & Governance:
 * - RFC 7519 JWT Bearer authentication on every endpoint.
 * - RBAC capability enforcement: 'masterBio_addEmployee' for creation, 'masterBio_editStaff' for edits/deletions.
 * - Multi-tenant organization isolation (enforceOrgAccess).
 * - Duplicate punch code & phone number validation with HTTP 409 Conflict.
 * - Cryptographic scrypt password hashing for provisioned user accounts.
 * - Complete audit logging in PostgreSQL audit_logs table.
 */

const { sendJson, parseRequestBody } = require('./_lib/supabase');
const { query: pgQuery, queryOne: pgQueryOne } = require('./_lib/db');
const {
  authenticateToken,
  checkPermission,
  enforceOrgAccess,
  hasPermission,
  SOVEREIGN_ROLES
} = require('./_lib/auth');
const { hashPassword } = require('./_lib/security');

/**
 * GET /api/employees
 */
async function handleListEmployees(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) {
    return;
  }

  const { searchParams } = new URL(req.url, 'http://localhost');
  const orgKey = (searchParams.get('orgKey') || authUser.orgKey || 'yashhonda').toLowerCase().trim();

  if (!enforceOrgAccess(req, res, orgKey)) {
    return;
  }

  try {
    const empRows = await pgQuery(
      `SELECT org_key, emp_key, sl, punc, name, dept_id, dept_name, badge_color,
              desig, loc, phone, email, doj, dob, dob_month, shift, source,
              eme_person, eme_contact, salary, new_joiner, master_overrides,
              extra_meta, created_at, updated_at
       FROM org_employees
       WHERE org_key = $1
       ORDER BY sl ASC, created_at ASC`,
      [orgKey]
    );

    const userRows = await pgQuery(
      `SELECT user_key, org_key, emp_key, name, phone, punch, role, role_key,
              location, dept, desig, doj, salary, must_change_password, created_at, updated_at
       FROM provisioned_users
       WHERE org_key = $1`,
      [orgKey]
    );

    return sendJson(res, 200, {
      ok: true,
      orgKey,
      count: empRows.length,
      employees: empRows,
      users: userRows
    });
  } catch (err) {
    console.error('[employees] List failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Database query failed: ' + err.message });
  }
}

/**
 * POST /api/employees
 */
async function handleCreateEmployee(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) {
    return;
  }

  // Capability check
  if (!checkPermission(req, res, 'masterBio_addEmployee')) {
    return;
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload' });
  }

  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) {
    return;
  }

  const name = String(body.name || '').trim();
  const rawPhone = String(body.phone || '').trim();
  const cleanPhone = rawPhone.replace(/\D/g, '');
  const punch = String(body.punch || body.punc || '').trim();
  const loc = String(body.loc || body.location || 'Bigwing').trim();
  const deptName = String(body.deptName || body.dept || 'WORKSHOP').trim().toUpperCase();
  const deptId = String(body.deptId || `dept-${deptName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
  const desig = String(body.desig || 'Staff').trim();
  const shift = String(body.shift || '09:30 - 18:30').trim();
  const salary = Number(body.salary || 24000) || 24000;
  const doj = String(body.doj || new Date().toISOString().slice(0, 10)).trim();
  const role = String(body.role || 'Employee').trim();
  const provisionImmediately = body.provisionImmediately !== undefined ? Boolean(body.provisionImmediately) : true;

  if (!name) {
    return sendJson(res, 400, { ok: false, error: 'Employee full name is required.' });
  }
  if (!cleanPhone || cleanPhone.length < 10) {
    return sendJson(res, 400, { ok: false, error: 'A valid 10-digit mobile number is required.' });
  }

  try {
    // 1. Check duplicate punch ID
    if (punch) {
      const dupPunch = await pgQueryOne(
        `SELECT emp_key, name FROM org_employees WHERE org_key = $1 AND punc = $2 LIMIT 1`,
        [orgKey, punch]
      );
      if (dupPunch) {
        return sendJson(res, 409, {
          ok: false,
          error: `Punch ID / Code "${punch}" is already assigned to employee "${dupPunch.name}".`
        });
      }
    }

    // 2. Check duplicate mobile number in provisioned_users
    const dupPhone = await pgQueryOne(
      `SELECT user_key, name FROM provisioned_users WHERE phone = $1 LIMIT 1`,
      [cleanPhone]
    );
    if (dupPhone) {
      return sendJson(res, 409, {
        ok: false,
        error: `Mobile number "${cleanPhone}" is already registered to user "${dupPhone.name}".`
      });
    }

    // 3. Compute serial number & emp_key
    const maxSlRow = await pgQueryOne(
      `SELECT COALESCE(MAX(sl), 0) + 1 AS next_sl FROM org_employees WHERE org_key = $1`,
      [orgKey]
    );
    const sl = parseInt(maxSlRow?.next_sl || '1', 10);
    const empKey = punch ? `punc_${punch}` : `emp_${Date.now()}`;

    // 4. Insert into org_employees
    const insertEmpSql = `
      INSERT INTO org_employees (
        org_key, emp_key, sl, punc, name, dept_id, dept_name, badge_color,
        desig, loc, phone, doj, shift, salary, new_joiner,
        master_overrides, extra_meta, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, 'bg-indigo-600',
        $8, $9, $10, $11, $12, $13, TRUE,
        '{}'::jsonb, '{}'::jsonb, NOW(), NOW()
      ) RETURNING *;
    `;
    const createdEmp = await pgQueryOne(insertEmpSql, [
      orgKey,
      empKey,
      sl,
      punch,
      name,
      deptId,
      deptName,
      desig,
      loc,
      cleanPhone,
      doj,
      shift,
      salary
    ]);

    // 5. Optionally provision user account
    let createdUser = null;
    if (provisionImmediately) {
      const userKey = `phone_${cleanPhone}`;
      let passwordHash = null;
      try {
        passwordHash = await hashPassword(cleanPhone);
      } catch (e) {
        console.warn('[employees] Failed to hash default password:', e);
      }

      const insertUserSql = `
        INSERT INTO provisioned_users (
          user_key, org_key, emp_key, name, phone, punch, role, role_key,
          location, dept, desig, doj, salary, password_value, password_hash,
          must_change_password, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $7,
          $8, $9, $10, $11, $12, '[MIGRATED]', $13,
          TRUE, NOW(), NOW()
        )
        ON CONFLICT (user_key) DO UPDATE SET
          org_key = EXCLUDED.org_key,
          emp_key = EXCLUDED.emp_key,
          name = EXCLUDED.name,
          punch = EXCLUDED.punch,
          role = EXCLUDED.role,
          role_key = EXCLUDED.role_key,
          location = EXCLUDED.location,
          dept = EXCLUDED.dept,
          desig = EXCLUDED.desig,
          doj = EXCLUDED.doj,
          salary = EXCLUDED.salary,
          password_hash = COALESCE(EXCLUDED.password_hash, provisioned_users.password_hash),
          updated_at = NOW()
        RETURNING user_key, org_key, emp_key, name, phone, punch, role, location, dept, desig, doj, salary;
      `;
      createdUser = await pgQueryOne(insertUserSql, [
        userKey,
        orgKey,
        empKey,
        name,
        cleanPhone,
        punch,
        role,
        loc,
        deptName,
        desig,
        doj,
        salary,
        passwordHash
      ]);
    }

    // 6. Audit Logging
    const actor = authUser.name || authUser.phone || authUser.role || 'Admin';
    await pgQuery(
      `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
       VALUES ($1, 'EMPLOYEE_CREATED', $2, $3, $4::jsonb, NOW())`,
      [
        orgKey,
        actor,
        empKey,
        JSON.stringify({
          name,
          punch,
          phone: cleanPhone,
          role,
          deptName,
          desig,
          loc,
          salary,
          provisionImmediately
        })
      ]
    );

    return sendJson(res, 201, {
      ok: true,
      employee: createdEmp,
      user: createdUser
    });
  } catch (err) {
    console.error('[employees] Create failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to create employee: ' + err.message });
  }
}

/**
 * PUT /api/employees
 */
async function handleUpdateEmployee(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) {
    return;
  }

  // Capability check
  if (!checkPermission(req, res, 'masterBio_editStaff')) {
    return;
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload' });
  }

  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) {
    return;
  }

  const empKey = String(body.empKey || body.id || '').trim();
  if (!empKey) {
    return sendJson(res, 400, { ok: false, error: 'Employee key (empKey) is required.' });
  }

  try {
    // 1. Locate existing employee
    const existing = await pgQueryOne(
      `SELECT * FROM org_employees WHERE org_key = $1 AND (emp_key = $2 OR punc = $2) LIMIT 1`,
      [orgKey, empKey]
    );
    if (!existing) {
      return sendJson(res, 404, { ok: false, error: `Employee "${empKey}" not found in organization "${orgKey}".` });
    }

    const targetEmpKey = existing.emp_key;
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    const phone = body.phone !== undefined ? String(body.phone).replace(/\D/g, '') : existing.phone;
    const desig = body.desig !== undefined ? String(body.desig).trim() : existing.desig;
    const loc = body.loc !== undefined ? String(body.loc).trim() : existing.loc;
    const deptName = body.deptName !== undefined ? String(body.deptName).trim() : existing.dept_name;
    const deptId = body.deptId !== undefined ? String(body.deptId).trim() : existing.dept_id;
    const shift = body.shift !== undefined ? String(body.shift).trim() : existing.shift;
    const salary = body.salary !== undefined ? Number(body.salary) : existing.salary;
    const doj = body.doj !== undefined ? String(body.doj).trim() : existing.doj;
    const emePerson = body.emePerson !== undefined ? String(body.emePerson).trim() : existing.eme_person;
    const emeContact = body.emeContact !== undefined ? String(body.emeContact).trim() : existing.eme_contact;
    const status = body.status !== undefined ? String(body.status).toLowerCase().trim() : (existing.extra_meta?.status || 'active');
    const masterOverrides = body.masterOverrides !== undefined ? body.masterOverrides : existing.master_overrides;
    const extraMeta = {
      ...(existing.extra_meta || {}),
      ...(body.extraMeta || {}),
      status
    };

    // Check duplicate phone if phone changed
    if (phone && phone !== existing.phone) {
      const dupPhone = await pgQueryOne(
        `SELECT user_key, name FROM provisioned_users WHERE phone = $1 AND emp_key != $2 LIMIT 1`,
        [phone, targetEmpKey]
      );
      if (dupPhone) {
        return sendJson(res, 409, {
          ok: false,
          error: `Mobile number "${phone}" is already assigned to "${dupPhone.name}".`
        });
      }
    }

    // 2. Update org_employees
    const updateEmpSql = `
      UPDATE org_employees
      SET name = $1,
          phone = $2,
          desig = $3,
          loc = $4,
          dept_name = $5,
          dept_id = $6,
          shift = $7,
          salary = $8,
          doj = $9,
          eme_person = $10,
          eme_contact = $11,
          master_overrides = $12::jsonb,
          extra_meta = $13::jsonb,
          updated_at = NOW()
      WHERE org_key = $14 AND emp_key = $15
      RETURNING *;
    `;
    const updatedEmp = await pgQueryOne(updateEmpSql, [
      name,
      phone,
      desig,
      loc,
      deptName,
      deptId,
      shift,
      salary,
      doj,
      emePerson,
      emeContact,
      JSON.stringify(masterOverrides || {}),
      JSON.stringify(extraMeta || {}),
      orgKey,
      targetEmpKey
    ]);

    // 3. Update provisioned_users if linked
    await pgQuery(
      `UPDATE provisioned_users
       SET name = $1,
           phone = $2,
           location = $3,
           dept = $4,
           desig = $5,
           doj = $6,
           salary = $7,
           role = COALESCE($8, role),
           role_key = COALESCE($8, role_key),
           updated_at = NOW()
       WHERE org_key = $9 AND (emp_key = $10 OR phone = $11)`,
      [
        name,
        phone,
        loc,
        deptName,
        desig,
        doj,
        salary,
        body.role || null,
        orgKey,
        targetEmpKey,
        existing.phone
      ]
    );

    // 4. Audit Log
    const actor = authUser.name || authUser.phone || authUser.role || 'Admin';
    await pgQuery(
      `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
       VALUES ($1, 'EMPLOYEE_UPDATED', $2, $3, $4::jsonb, NOW())`,
      [
        orgKey,
        actor,
        targetEmpKey,
        JSON.stringify({
          name,
          phone,
          desig,
          loc,
          deptName,
          shift,
          salary,
          doj
        })
      ]
    );

    return sendJson(res, 200, {
      ok: true,
      employee: updatedEmp
    });
  } catch (err) {
    console.error('[employees] Update failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to update employee: ' + err.message });
  }
}

/**
 * DELETE /api/employees
 */
async function handleDeleteEmployee(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) {
    return;
  }

  // Capability check
  if (!checkPermission(req, res, 'masterBio_editStaff')) {
    return;
  }

  const { searchParams } = new URL(req.url, 'http://localhost');
  const orgKey = (searchParams.get('orgKey') || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) {
    return;
  }

  const empKey = searchParams.get('empKey') || searchParams.get('id');
  if (!empKey) {
    return sendJson(res, 400, { ok: false, error: 'empKey parameter is required.' });
  }

  try {
    const existing = await pgQueryOne(
      `SELECT * FROM org_employees WHERE org_key = $1 AND (emp_key = $2 OR punc = $2) LIMIT 1`,
      [orgKey, empKey]
    );
    if (!existing) {
      return sendJson(res, 404, { ok: false, error: `Employee "${empKey}" not found in organization "${orgKey}".` });
    }

    const targetEmpKey = existing.emp_key;

    // Delete from org_employees
    await pgQuery(
      `DELETE FROM org_employees WHERE org_key = $1 AND emp_key = $2`,
      [orgKey, targetEmpKey]
    );

    // Delete or deactivate from provisioned_users
    await pgQuery(
      `DELETE FROM provisioned_users WHERE org_key = $1 AND (emp_key = $2 OR phone = $3)`,
      [orgKey, targetEmpKey, existing.phone]
    );

    // Audit Log
    const actor = authUser.name || authUser.phone || authUser.role || 'Admin';
    await pgQuery(
      `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
       VALUES ($1, 'EMPLOYEE_DELETED', $2, $3, $4::jsonb, NOW())`,
      [
        orgKey,
        actor,
        targetEmpKey,
        JSON.stringify({
          name: existing.name,
          punch: existing.punc,
          phone: existing.phone,
          desig: existing.desig,
          loc: existing.loc
        })
      ]
    );

    return sendJson(res, 200, {
      ok: true,
      deleted: true,
      empKey: targetEmpKey,
      message: `Employee "${existing.name}" removed from database registry.`
    });
  } catch (err) {
    console.error('[employees] Delete failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to delete employee: ' + err.message });
  }
}

/**
 * Main API Dispatcher for /api/employees
 */
module.exports = async function handler(req, res) {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  switch (req.method) {
    case 'GET':
      return handleListEmployees(req, res);
    case 'POST':
      return handleCreateEmployee(req, res);
    case 'PUT':
      return handleUpdateEmployee(req, res);
    case 'DELETE':
      return handleDeleteEmployee(req, res);
    default:
      res.setHeader('Allow', 'GET, POST, PUT, DELETE, OPTIONS');
      return sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed.` });
  }
};
