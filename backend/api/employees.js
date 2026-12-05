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

const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, transaction: pgTransaction } = require('./_lib/db');
const {
  authenticateToken,
  checkPermission,
  enforceOrgAccess,
  hasPermission,
  SOVEREIGN_ROLES,
  requireOwnerForDelete
} = require('./_lib/auth');
const { hashPassword, encryptAdminViewPassword, decryptAdminViewPassword } = require('./_lib/security');
const { validateShiftAssignments, syncEmployeeShifts } = require('./_lib/shift-resolver');
const { reconcileEmployeeAttendanceHistory } = require('./_lib/reconciliation-service');
const { broadcastToOrg } = require('./_lib/ws-server');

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
    const [empRows, userRows, empShiftRows] = await Promise.all([
      pgQuery(
        `SELECT org_key, emp_key, sl, punc, name, dept_id, dept_name, badge_color,
                desig, loc, phone, email, doj, dob, dob_month, shift, source,
                is_dynamic_shift, assigned_shift_id,
                eme_person, eme_contact, salary, new_joiner, master_overrides,
                extra_meta, created_at, updated_at
         FROM org_employees
         WHERE org_key = $1
         ORDER BY sl ASC, created_at ASC`,
        [orgKey]
      ),
      pgQuery(
        `SELECT user_key, org_key, emp_key, name, phone, punch, role, role_key,
                location, dept, desig, doj, salary, password_value, must_change_password, created_at, updated_at
         FROM provisioned_users
         WHERE org_key = $1
           AND COALESCE(is_platform_super_admin, FALSE) = FALSE
           AND LOWER(COALESCE(role_key, role, '')) <> 'super_admin'`,
        [orgKey]
      ),
      pgQuery(
        `SELECT emp_key, shift_id, slot_order, is_primary, applicable_days
         FROM employee_shifts
         WHERE org_key = $1
         ORDER BY slot_order ASC`,
        [orgKey]
      ).catch(() => ({ rows: [] }))
    ]);

    const empList = Array.isArray(empRows) ? empRows : (empRows?.rows || []);
    const rawUserList = Array.isArray(userRows) ? userRows : (userRows?.rows || []);
    const esList = Array.isArray(empShiftRows) ? empShiftRows : (empShiftRows?.rows || []);
    const requesterRoleLower = String(authUser.role || '').trim().toLowerCase();
    const canSeeOwner = ['owner', 'ceo', 'super_admin'].includes(requesterRoleLower);
    const canSeePasswords = ['admin', 'owner', 'ceo', 'super_admin'].includes(requesterRoleLower);
    const userList = rawUserList
      .filter((u) => {
        const ur = String(u.role_key || u.role || '').trim().toLowerCase();
        if (ur === 'super_admin') return false;
        if (!canSeeOwner && (ur === 'owner' || ur === 'ceo')) return false;
        return true;
      })
      .map(({ password_value, ...rest }) => {
        if (!canSeePasswords) return rest;
        const visible = rest.must_change_password
          ? (rest.phone || null)
          : (decryptAdminViewPassword(password_value) || null);
        return {
          ...rest,
          adminVisiblePassword: visible
        };
      });

    const esMap = new Map();
    for (const r of esList) {
      if (!esMap.has(r.emp_key)) esMap.set(r.emp_key, []);
      esMap.get(r.emp_key).push({
        shiftId: r.shift_id,
        slotOrder: Number(r.slot_order || 1),
        isPrimary: Boolean(r.is_primary),
        applicableDays: Array.isArray(r.applicable_days) ? r.applicable_days : [0, 1, 2, 3, 4, 5, 6]
      });
    }

    const enrichedEmployees = empList.map(e => ({
      ...e,
      assignedShifts: esMap.get(e.emp_key) || [{
        shiftId: e.assigned_shift_id || 'shift_general',
        slotOrder: 1,
        isPrimary: true,
        applicableDays: [0, 1, 2, 3, 4, 5, 6]
      }]
    }));

    return sendJson(res, 200, {
      ok: true,
      orgKey,
      count: enrichedEmployees.length,
      employees: enrichedEmployees,
      users: userList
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
  let shift = String(body.shift || '').trim();
  const salary = Number(body.salary || 24000) || 24000;
  const doj = String(body.doj || new Date().toISOString().slice(0, 10)).trim();
  const email = String(body.email || '').trim();
  const dob = String(body.dob || '').trim();
  const dobMonth = String(body.dobMonth || body.dob_month || '').trim();
  const source = String(body.source || '').trim();
  const emePerson = String(body.emePerson || body.eme_person || '').trim();
  const emeContact = String(body.emeContact || body.eme_contact || '').trim();
  const customPassword = String(body.password || '').trim();
  const rawExtraMeta = (body.extraMeta && typeof body.extraMeta === 'object' && !Array.isArray(body.extraMeta))
    ? body.extraMeta
    : (body.extra_meta && typeof body.extra_meta === 'object' && !Array.isArray(body.extra_meta) ? body.extra_meta : {});
  const isInactiveCreate = String(rawExtraMeta.status || 'active').toLowerCase() === 'inactive' || Boolean(rawExtraMeta.terminated);
  const createExtraMeta = {
    ...rawExtraMeta,
    status: isInactiveCreate ? 'inactive' : 'active',
    terminated: isInactiveCreate,
    terminationType: isInactiveCreate ? (rawExtraMeta.leftDate ? 'specific_date' : 'full_month') : 'active',
    terminationDate: isInactiveCreate ? String(rawExtraMeta.leftDate || rawExtraMeta.terminationDate || '').trim() : '',
    auditNotes: isInactiveCreate ? String(rawExtraMeta.leftReason || rawExtraMeta.auditNotes || '').trim() : String(rawExtraMeta.auditNotes || '').trim()
  };
  const rawRole = String(body.role || 'Employee').trim();
  const ROLE_KEY_MAP = {
    admin: { role: 'Admin', roleKey: 'Admin' },
    owner: { role: 'Owner', roleKey: 'Owner' },
    ceo: { role: 'Owner', roleKey: 'Owner' },
    'ceo / owner': { role: 'Owner', roleKey: 'Owner' },
    manager: { role: 'Manager', roleKey: 'Manager' },
    super_admin: { role: 'SUPER_ADMIN', roleKey: 'SUPER_ADMIN' },
    superadmin: { role: 'SUPER_ADMIN', roleKey: 'SUPER_ADMIN' },
    employee: { role: 'Employee', roleKey: 'Employee' },
    staff: { role: 'Employee', roleKey: 'Employee' }
  };
  const roleInfo = ROLE_KEY_MAP[rawRole.toLowerCase()] || { role: 'Employee', roleKey: 'Employee' };
  const role = roleInfo.role;
  const roleKey = roleInfo.roleKey;
  const actorRoleLower = String(authUser.role || '').trim().toLowerCase();
  if (roleKey === 'SUPER_ADMIN') {
    return sendJson(res, 403, { ok: false, error: 'Cannot create Super Admin accounts.' });
  }
  if (roleKey === 'Owner' && !['super_admin', 'owner', 'ceo'].includes(actorRoleLower)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden: Admin cannot create an Owner account.' });
  }
  const provisionImmediately = body.provisionImmediately !== undefined ? Boolean(body.provisionImmediately) : true;
  const isDynamicShift = body.isDynamicShift !== undefined ? Boolean(body.isDynamicShift) : (body.is_dynamic_shift !== undefined ? Boolean(body.is_dynamic_shift) : false);
  let assignedShiftId = String(body.assignedShiftId || body.assigned_shift_id || '').trim();
  let validatedMultiShifts = null;

  if (Array.isArray(body.assignedShifts) && body.assignedShifts.length > 0) {
    const check = validateShiftAssignments(body.assignedShifts);
    if (!check.ok) {
      return sendJson(res, 400, { ok: false, error: check.error });
    }
    validatedMultiShifts = check.items;
    const primaryItem = validatedMultiShifts.find(it => it.isPrimary) || validatedMultiShifts[0];
    assignedShiftId = primaryItem.shiftId;
  }

  if (!name) {
    return sendJson(res, 400, { ok: false, error: 'Employee full name is required.' });
  }
  if (!cleanPhone || cleanPhone.length < 10) {
    return sendJson(res, 400, { ok: false, error: 'A valid 10-digit mobile number is required.' });
  }

  try {
    // Resolve multi-shift, dynamic shift, or default shift
    if (validatedMultiShifts && validatedMultiShifts.length > 0) {
      const sIds = validatedMultiShifts.map(it => it.shiftId);
      const sRows = await pgQuery(
        'SELECT shift_id, name, start_time, end_time, is_active, config FROM org_shifts WHERE org_key = $1 AND shift_id = ANY($2::text[])',
        [orgKey, sIds]
      );
      const sList = Array.isArray(sRows) ? sRows : (sRows?.rows || []);
      const sMap = new Map(sList.map(r => [r.shift_id, r]));

      // Auto-materialize any dept_special_* shift from rules.departmentShifts if not yet in org_shifts
      if (validatedMultiShifts.some(it => String(it.shiftId).startsWith('dept_special_') && !sMap.has(it.shiftId))) {
        const { getOrgAttendanceRules } = require('./_lib/rules');
        const rules = await getOrgAttendanceRules(orgKey).catch(() => ({}));
        const deptShifts = (rules && rules.departmentShifts && typeof rules.departmentShifts === 'object') ? rules.departmentShifts : {};
        for (const [dName, ds] of Object.entries(deptShifts)) {
          const slug = String(dName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
          const specId = `dept_special_${slug || 'custom'}`;
          if (!sMap.has(specId) && ds?.shiftStartTime && ds?.shiftEndTime) {
            const sTime = String(ds.shiftStartTime).trim().slice(0, 5);
            const eTime = String(ds.shiftEndTime).trim().slice(0, 5);
            const [sh, sm] = sTime.split(':').map(Number);
            const [eh, em] = eTime.split(':').map(Number);
            const spanHrs = (!isNaN(sh) && !isNaN(eh)) ? Math.round(((eh * 60 + em > sh * 60 + sm ? (eh * 60 + em - (sh * 60 + sm)) : (1440 - (sh * 60 + sm) + eh * 60 + em)) / 60) * 100) / 100 : 9;
            const ins = await pgQueryOne(
              `INSERT INTO org_shifts (shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, grace_minutes, early_grace_minutes, is_active, is_default, config, created_at, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, 60, 'inclusive', 5, 5, TRUE, FALSE, $7::jsonb, NOW(), NOW())
               ON CONFLICT (shift_id) DO UPDATE SET start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, is_active = TRUE
               RETURNING shift_id, name, start_time, end_time, is_active, config`,
              [specId, orgKey, `${dName} Special Shift`, sTime, eTime, Number(ds.requiredHours) || spanHrs, JSON.stringify({ isDepartmentSpecial: true, targetDepartment: dName })]
            ).catch(() => null);
            if (ins) sMap.set(specId, ins);
          }
        }
      }
      for (const it of validatedMultiShifts) {
        const sr = sMap.get(it.shiftId);
        if (!sr) return sendJson(res, 400, { ok: false, error: `Assigned shift "${it.shiftId}" not found for organization "${orgKey}".` });
        if (!sr.is_active) return sendJson(res, 400, { ok: false, error: `Cannot assign inactive shift "${sr.name}".` });
        const cfg = sr.config && typeof sr.config === 'object' ? sr.config : {};
        if ((sr.shift_id.startsWith('dept_special_') || cfg.isDepartmentSpecial) && cfg.targetDepartment) {
          if (String(deptName || '').trim().toLowerCase() !== String(cfg.targetDepartment).trim().toLowerCase()) {
            return sendJson(res, 400, { ok: false, error: `Special shift "${sr.name}" can only be assigned to employees in "${cfg.targetDepartment}".` });
          }
        }
      }
      const primarySr = sMap.get(assignedShiftId);
      if (!shift && primarySr) shift = `${primarySr.start_time} - ${primarySr.end_time}`;
    } else if (isDynamicShift && assignedShiftId) {
      const shiftRow = await pgQueryOne(
        'SELECT shift_id, name, start_time, end_time, is_active FROM org_shifts WHERE org_key = $1 AND shift_id = $2 LIMIT 1',
        [orgKey, assignedShiftId]
      );
      if (!shiftRow) {
        return sendJson(res, 400, { ok: false, error: `Assigned shift "${assignedShiftId}" not found for organization "${orgKey}".` });
      }
      if (!shiftRow.is_active) {
        return sendJson(res, 400, { ok: false, error: `Cannot assign inactive shift "${shiftRow.name}".` });
      }
      assignedShiftId = shiftRow.shift_id;
      if (!shift) shift = `${shiftRow.start_time} - ${shiftRow.end_time}`;
    } else {
      const defaultShiftRow = await pgQueryOne(
        'SELECT shift_id, name, start_time, end_time FROM org_shifts WHERE org_key = $1 AND is_default = TRUE LIMIT 1',
        [orgKey]
      );
      if (defaultShiftRow) {
        assignedShiftId = defaultShiftRow.shift_id;
        if (!shift) shift = `${defaultShiftRow.start_time} - ${defaultShiftRow.end_time}`;
      } else {
        assignedShiftId = 'shift_general';
        if (!shift) shift = '09:30 - 18:30';
      }
    }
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
        desig, loc, phone, doj, email, dob, dob_month, source, eme_person, eme_contact,
        shift, salary, new_joiner,
        is_dynamic_shift, assigned_shift_id,
        master_overrides, extra_meta, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, 'bg-indigo-600',
        $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
        $18, $19, TRUE,
        $20, $21,
        '{}'::jsonb, $22::jsonb, NOW(), NOW()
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
      email,
      dob,
      dobMonth,
      source,
      emePerson,
      emeContact,
      shift,
      salary,
      Boolean(validatedMultiShifts ? true : isDynamicShift),
      assignedShiftId,
      JSON.stringify(createExtraMeta)
    ]);

    // 4b. Sync employee_shifts table (supports 1 to 3 shifts)
    const shiftsToSync = validatedMultiShifts || [{ shiftId: assignedShiftId, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }];
    await pgTransaction(async (tx) => {
      await syncEmployeeShifts(tx, { orgKey, empKey, items: shiftsToSync, allowInactiveExisting: false });
    });

    // 5. Optionally provision user account
    let createdUser = null;
    if (provisionImmediately) {
      await pgQueryOne(
        `INSERT INTO roles (role_key, label, title, is_super_admin, is_immutable)
         VALUES ($1, $1, $1, FALSE, FALSE)
         ON CONFLICT (role_key) DO NOTHING`,
        [roleKey]
      ).catch(() => {});
      const canonicalUserKey = `phone_${cleanPhone}`;
      const existingProvisioned = await pgQueryOne(
        `SELECT user_key FROM provisioned_users
         WHERE org_key = $1
           AND (
             user_key = $2
             OR emp_key = $3
             OR regexp_replace(phone, '\\D', '', 'g') = $4
             OR (length($4) = 10 AND regexp_replace(phone, '\\D', '', 'g') = '91' || $4)
           )
         ORDER BY CASE WHEN user_key = $2 THEN 0 ELSE 1 END, updated_at DESC NULLS LAST
         LIMIT 1`,
        [orgKey, canonicalUserKey, empKey, cleanPhone]
      );
      const userKey = existingProvisioned?.user_key || canonicalUserKey;
      await pgQuery(
        `DELETE FROM provisioned_users
         WHERE org_key = $1
           AND user_key <> $2
           AND (
             emp_key = $3
             OR regexp_replace(phone, '\\D', '', 'g') = $4
             OR (length($4) = 10 AND regexp_replace(phone, '\\D', '', 'g') = '91' || $4)
           )`,
        [orgKey, userKey, empKey, cleanPhone]
      ).catch(() => {});
      const passwordToHash = customPassword || cleanPhone;
      const mustChangePassword = !customPassword;
      const passwordValueToStore = customPassword ? encryptAdminViewPassword(customPassword) : '[RESET_REQUIRED]';
      let passwordHash = null;
      try {
        passwordHash = await hashPassword(passwordToHash);
      } catch (e) {
        console.warn('[employees] Failed to hash password:', e);
      }

      const insertUserSql = `
        INSERT INTO provisioned_users (
          user_key, org_key, emp_key, name, phone, punch, role, role_key,
          location, dept, desig, doj, salary, password_value, password_hash,
          must_change_password, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13, $16, $14,
          $15, NOW(), NOW()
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
          password_value = EXCLUDED.password_value,
          password_hash = COALESCE(EXCLUDED.password_hash, provisioned_users.password_hash),
          must_change_password = EXCLUDED.must_change_password,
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
        roleKey,
        loc,
        deptName,
        desig,
        doj,
        salary,
        passwordHash,
        mustChangePassword,
        passwordValueToStore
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

    broadcastToOrg(orgKey, { type: 'EMPLOYEE_UPDATED', resource: 'employee', action: 'created', empKey: createdEmp?.emp_key || '' });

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
    const actorRoleLower = String(authUser.role || '').trim().toLowerCase();
    const linkedUser = await pgQueryOne(
      `SELECT user_key, role, role_key, is_platform_super_admin FROM provisioned_users
       WHERE org_key = $1 AND (emp_key = $2 OR ($3 <> '' AND phone = $3)) LIMIT 1`,
      [orgKey, targetEmpKey, existing.phone || '']
    );
    const linkedRoleLower = String(linkedUser?.role_key || linkedUser?.role || '').trim().toLowerCase();
    if (linkedUser?.is_platform_super_admin || linkedRoleLower === 'super_admin') {
      return sendJson(res, 403, { ok: false, error: 'Forbidden: Super Admin profile cannot be modified here.' });
    }
    if ((linkedRoleLower === 'owner' || linkedRoleLower === 'ceo') && !['super_admin', 'owner', 'ceo'].includes(actorRoleLower)) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden: Admin cannot view or edit the Owner profile.' });
    }

    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    const phone = body.phone !== undefined ? String(body.phone).replace(/\D/g, '') : existing.phone;
    const nextPunch = body.punch !== undefined
      ? String(body.punch).trim()
      : (body.punc !== undefined ? String(body.punc).trim() : existing.punc);
    if (nextPunch && nextPunch !== existing.punc) {
      const dupPunch = await pgQueryOne(
        `SELECT emp_key, name FROM org_employees WHERE org_key = $1 AND punc = $2 AND emp_key <> $3 LIMIT 1`,
        [orgKey, nextPunch, targetEmpKey]
      );
      if (dupPunch) {
        return sendJson(res, 409, {
          ok: false,
          error: `Punch ID "${nextPunch}" is already assigned to "${dupPunch.name}".`
        });
      }
    }
    const newPassword = body.password !== undefined ? String(body.password).trim() : '';
    const desig = body.desig !== undefined ? String(body.desig).trim() : existing.desig;
    const loc = body.loc !== undefined ? String(body.loc).trim() : existing.loc;
    const deptName = (body.deptName !== undefined && String(body.deptName).trim() !== '')
      ? String(body.deptName).trim()
      : existing.dept_name;
    const deptChanged = Boolean(deptName) && deptName.toLowerCase() !== String(existing.dept_name || '').trim().toLowerCase();
    const derivedDeptId = deptName
      ? ('dept-' + deptName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))
      : (existing.dept_id || 'dept-general');
    const deptId = deptChanged
      ? derivedDeptId
      : (body.deptId !== undefined && String(body.deptId).trim() ? String(body.deptId).trim() : derivedDeptId);
    let shift = body.shift !== undefined ? String(body.shift).trim() : existing.shift;
    let isDynamicShift = body.isDynamicShift !== undefined
      ? Boolean(body.isDynamicShift)
      : (body.is_dynamic_shift !== undefined ? Boolean(body.is_dynamic_shift) : Boolean(existing.is_dynamic_shift));
    let assignedShiftId = body.assignedShiftId !== undefined
      ? String(body.assignedShiftId).trim()
      : (body.assigned_shift_id !== undefined ? String(body.assigned_shift_id).trim() : (existing.assigned_shift_id || 'shift_general'));

    let validatedMultiShifts = null;
    if (Array.isArray(body.assignedShifts)) {
      const check = validateShiftAssignments(body.assignedShifts);
      if (!check.ok) {
        return sendJson(res, 400, { ok: false, error: check.error });
      }
      validatedMultiShifts = check.items;
      if (validatedMultiShifts.length > 0) {
        const primaryIt = validatedMultiShifts.find(it => it.isPrimary) || validatedMultiShifts[0];
        assignedShiftId = primaryIt.shiftId;
        isDynamicShift = true;

        // Materialize any dept_special_* shift from rules.departmentShifts if not yet in org_shifts
        if (validatedMultiShifts.some(it => String(it.shiftId).startsWith('dept_special_'))) {
          const { getOrgAttendanceRules } = require('./_lib/rules');
          const rules = await getOrgAttendanceRules(orgKey).catch(() => ({}));
          const deptShifts = (rules && rules.departmentShifts && typeof rules.departmentShifts === 'object') ? rules.departmentShifts : {};
          for (const [dName, ds] of Object.entries(deptShifts)) {
            const slug = String(dName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
            const specId = `dept_special_${slug || 'custom'}`;
            if (validatedMultiShifts.some(it => it.shiftId === specId) && ds?.shiftStartTime && ds?.shiftEndTime) {
              if (String(deptName || '').trim().toLowerCase() !== String(dName).trim().toLowerCase()) {
                return sendJson(res, 400, { ok: false, error: `Special shift "${dName} Special Shift" can only be assigned to employees in "${dName}".` });
              }
              const sTime = String(ds.shiftStartTime).trim().slice(0, 5);
              const eTime = String(ds.shiftEndTime).trim().slice(0, 5);
              const [sh, sm] = sTime.split(':').map(Number);
              const [eh, em] = eTime.split(':').map(Number);
              const spanHrs = (!isNaN(sh) && !isNaN(eh)) ? Math.round(((eh * 60 + em > sh * 60 + sm ? (eh * 60 + em - (sh * 60 + sm)) : (1440 - (sh * 60 + sm) + eh * 60 + em)) / 60) * 100) / 100 : 9;
              await pgQuery(
                `INSERT INTO org_shifts (shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, grace_minutes, early_grace_minutes, is_active, is_default, config, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, 60, 'inclusive', 5, 5, TRUE, FALSE, $7::jsonb, NOW(), NOW())
                 ON CONFLICT (shift_id) DO UPDATE SET start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, required_hours = EXCLUDED.required_hours, is_active = TRUE`,
                [specId, orgKey, `${dName} Special Shift`, sTime, eTime, Number(ds.requiredHours) || spanHrs, JSON.stringify({ isDepartmentSpecial: true, targetDepartment: dName })]
              ).catch(() => {});
            }
          }
        }
      } else {
        isDynamicShift = false;
      }
    }

    // Validate and update shift if changed or dynamic toggled
    if (!validatedMultiShifts && isDynamicShift && assignedShiftId && (assignedShiftId !== existing.assigned_shift_id || !existing.is_dynamic_shift)) {
      const shiftRow = await pgQueryOne(
        'SELECT shift_id, name, start_time, end_time, is_active FROM org_shifts WHERE org_key = $1 AND shift_id = $2 LIMIT 1',
        [orgKey, assignedShiftId]
      );
      if (!shiftRow) {
        return sendJson(res, 400, { ok: false, error: `Assigned shift "${assignedShiftId}" not found for organization "${orgKey}".` });
      }
      if (!shiftRow.is_active) {
        return sendJson(res, 400, { ok: false, error: `Cannot assign inactive shift "${shiftRow.name}".` });
      }
      shift = `${shiftRow.start_time} - ${shiftRow.end_time}`;
    } else if (!isDynamicShift && (body.isDynamicShift === false || body.is_dynamic_shift === false)) {
      // Revert to organization default shift
      const defaultShiftRow = await pgQueryOne(
        'SELECT shift_id, name, start_time, end_time FROM org_shifts WHERE org_key = $1 AND is_default = TRUE LIMIT 1',
        [orgKey]
      );
      if (defaultShiftRow) {
        assignedShiftId = defaultShiftRow.shift_id;
        shift = `${defaultShiftRow.start_time} - ${defaultShiftRow.end_time}`;
      }
    }
    const salary = body.salary !== undefined ? Number(body.salary) : existing.salary;
    const doj = body.doj !== undefined ? String(body.doj).trim() : existing.doj;
    const email = body.email !== undefined ? String(body.email).trim() : (existing.email || '');
    const dob = body.dob !== undefined ? String(body.dob).trim() : (existing.dob || '');
    const dobMonth = body.dobMonth !== undefined
      ? String(body.dobMonth).trim()
      : (body.dob_month !== undefined ? String(body.dob_month).trim() : (existing.dob_month || ''));
    const source = body.source !== undefined ? String(body.source).trim() : (existing.source || '');
    const emePerson = body.emePerson !== undefined ? String(body.emePerson).trim() : existing.eme_person;
    const emeContact = body.emeContact !== undefined ? String(body.emeContact).trim() : existing.eme_contact;

    const terminationType = body.terminationType !== undefined
      ? String(body.terminationType).trim()
      : (existing.extra_meta?.terminationType || (existing.extra_meta?.terminated ? (existing.extra_meta?.terminationDate ? 'specific_date' : 'full_month') : 'active'));
    const terminationDate = terminationType === 'specific_date'
      ? String(body.terminationDate !== undefined ? body.terminationDate : (existing.extra_meta?.terminationDate || '')).trim()
      : '';
    if (terminationType === 'specific_date' && !terminationDate) {
      return sendJson(res, 400, { ok: false, error: 'Termination effective date is required.' });
    }
    const terminated = terminationType === 'full_month' || terminationType === 'specific_date';
    const status = terminated
      ? 'inactive'
      : (body.status !== undefined ? String(body.status).toLowerCase().trim() : (existing.extra_meta?.status || 'active'));
    const auditNotes = body.auditNotes !== undefined
      ? String(body.auditNotes).trim()
      : (existing.extra_meta?.auditNotes || '');

    const masterOverrides = body.masterOverrides !== undefined ? body.masterOverrides : existing.master_overrides;
    const extraMeta = {
      ...(existing.extra_meta || {}),
      ...(body.extraMeta || {}),
      status,
      terminated,
      terminationType,
      terminationDate,
      auditNotes
    };
    delete extraMeta.dept;
    delete extraMeta.deptName;
    delete extraMeta.dept_name;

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
          punc = $3,
          desig = $4,
          loc = $5,
          dept_name = $6,
          dept_id = $7,
          shift = $8,
          salary = $9,
          doj = $10,
          email = $11,
          dob = $12,
          dob_month = $13,
          source = $14,
          eme_person = $15,
          eme_contact = $16,
          is_dynamic_shift = $17,
          assigned_shift_id = $18,
          master_overrides = $19::jsonb,
          extra_meta = $20::jsonb,
          updated_at = NOW()
      WHERE org_key = $21 AND emp_key = $22
      RETURNING *;
    `;
    const updatedEmp = await pgQueryOne(updateEmpSql, [
      name,
      phone,
      nextPunch || existing.punc,
      desig,
      loc,
      deptName,
      deptId,
      shift,
      salary,
      doj,
      email,
      dob,
      dobMonth,
      source,
      emePerson,
      emeContact,
      isDynamicShift,
      assignedShiftId,
      JSON.stringify(masterOverrides || {}),
      JSON.stringify(extraMeta || {}),
      orgKey,
      targetEmpKey
    ]);

    // 2b. Sync multi-shift assignments if provided or single shift changed
    let shiftAssignmentChanged = false;
    if (validatedMultiShifts !== null) {
      await pgTransaction(async (tx) => {
        const syncRes = await syncEmployeeShifts(tx, { orgKey, empKey: targetEmpKey, items: validatedMultiShifts });
        updatedEmp.shift = syncRes.shiftStr;
        updatedEmp.assigned_shift_id = syncRes.primaryShiftId;
      });
      shiftAssignmentChanged = true;
    } else if (assignedShiftId !== existing.assigned_shift_id || isDynamicShift !== Boolean(existing.is_dynamic_shift)) {
      await pgTransaction(async (tx) => {
        await syncEmployeeShifts(tx, {
          orgKey,
          empKey: targetEmpKey,
          items: isDynamicShift ? [{ shiftId: assignedShiftId, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] }] : []
        });
      });
      shiftAssignmentChanged = true;
    }

    // 3. Update provisioned_users if linked (preserve existing login phone if new phone is blank)
    const PUT_ROLE_KEY_MAP = {
      admin: { role: 'Admin', roleKey: 'Admin' },
      owner: { role: 'Owner', roleKey: 'Owner' },
      ceo: { role: 'Owner', roleKey: 'Owner' },
      'ceo / owner': { role: 'Owner', roleKey: 'Owner' },
      manager: { role: 'Manager', roleKey: 'Manager' },
      employee: { role: 'Employee', roleKey: 'Employee' },
      staff: { role: 'Employee', roleKey: 'Employee' }
    };
    // An employee-master edit (shift, salary, phone, notice...) must NEVER change an
    // account's role. It is only applied when the caller explicitly opts in with
    // roleChanged, so a stale/blank role value cannot silently demote an Admin.
    const requestedRoleLower = String(body.role || '').trim().toLowerCase();
    const explicitRoleChange = (body.roleChanged === true || body.role_changed === true) && Boolean(requestedRoleLower);
    const putRoleInfo = explicitRoleChange
      ? (PUT_ROLE_KEY_MAP[requestedRoleLower] || { role: 'Employee', roleKey: 'Employee' })
      : null;
    if (putRoleInfo) {
      if (putRoleInfo.roleKey === 'Owner' && !['super_admin', 'owner', 'ceo'].includes(actorRoleLower)) {
        return sendJson(res, 403, { ok: false, error: 'Forbidden: Admin cannot promote a user to Owner.' });
      }
      // Owner/CEO/Super Admin accounts may only be re-roled from User Groups by Super Admin.
      if (['owner', 'ceo', 'super_admin'].includes(linkedRoleLower) && putRoleInfo.roleKey.toLowerCase() !== linkedRoleLower) {
        return sendJson(res, 403, { ok: false, error: 'Forbidden: Owner accounts can only be changed from User Groups.' });
      }
      // Permanent Admin Lock: once an account is Admin, it cannot be changed to Employee or Manager (only deleted).
      if (linkedRoleLower === 'admin' && putRoleInfo.roleKey.toLowerCase() !== 'admin') {
        return sendJson(res, 403, { ok: false, error: 'Forbidden: Admin accounts cannot be changed to Employee or Manager. Delete the account instead.' });
      }
    }
    const nextPassHash = newPassword ? await hashPassword(newPassword) : null;
    const nextPassEnc = newPassword ? encryptAdminViewPassword(newPassword) : null;
    const effectivePhone = phone || existing.phone || '';
    const updUsersRes = await pgQuery(
      `UPDATE provisioned_users
       SET emp_key = COALESCE(NULLIF(emp_key, ''), $14),
           name = $1,
           phone = COALESCE(NULLIF($2, ''), phone),
           punch = COALESCE(NULLIF($3, ''), punch),
           location = $4,
           dept = $5,
           desig = $6,
           doj = $7,
           salary = $8,
           role = COALESCE($9, role),
           role_key = COALESCE($10, role_key),
           password_hash = COALESCE($11, password_hash),
           password_value = COALESCE($12, password_value),
           must_change_password = CASE WHEN $11 IS NOT NULL THEN FALSE ELSE must_change_password END,
           token_version = CASE WHEN $11 IS NOT NULL OR $9 IS NOT NULL THEN COALESCE(token_version, 1) + 1 ELSE token_version END,
           updated_at = NOW()
       WHERE org_key = $13
         AND (
           emp_key = $14
           OR ($15 <> '' AND (phone = $15 OR regexp_replace(phone, '\\D', '', 'g') = $15))
           OR ($16 <> '' AND (phone = $16 OR regexp_replace(phone, '\\D', '', 'g') = $16))
         )
       RETURNING user_key, role, role_key`,
      [
        name,
        phone || '',
        nextPunch || '',
        loc,
        deptName,
        desig,
        doj,
        salary,
        putRoleInfo ? putRoleInfo.role : null,
        putRoleInfo ? putRoleInfo.roleKey : null,
        nextPassHash,
        nextPassEnc,
        orgKey,
        targetEmpKey,
        existing.phone || '',
        effectivePhone
      ]
    );

    let keptUserKey = updUsersRes.rows?.[0]?.user_key || null;

    // If employee had no provisioned_users row yet (e.g. biometric machine import) and has a valid phone,
    // create/upsert one so role promotion (Employee -> Admin) and login work immediately.
    if ((!updUsersRes.rows || updUsersRes.rows.length === 0) && effectivePhone.length >= 10 && (putRoleInfo || newPassword)) {
      const targetRole = putRoleInfo ? putRoleInfo.role : 'Employee';
      const targetRoleKey = putRoleInfo ? putRoleInfo.roleKey : 'Employee';
      await pgQueryOne(
        `INSERT INTO roles (role_key, label, title, is_super_admin, is_immutable)
         VALUES ($1, $1, $1, FALSE, FALSE)
         ON CONFLICT (role_key) DO NOTHING`,
        [targetRoleKey]
      ).catch(() => {});

      const userKey = `phone_${effectivePhone}`;
      const pwdHash = nextPassHash || await hashPassword(effectivePhone).catch(() => null);
      const pwdVal = nextPassEnc || '[RESET_REQUIRED]';
      const mustChg = !newPassword;
      const upsertRes = await pgQueryOne(
        `INSERT INTO provisioned_users (
           user_key, org_key, emp_key, name, phone, punch, role, role_key,
           location, dept, desig, doj, salary, password_value, password_hash,
           must_change_password, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8,
           $9, $10, $11, $12, $13, $14, $15,
           $16, NOW(), NOW()
         )
         ON CONFLICT (user_key) DO UPDATE SET
           org_key = EXCLUDED.org_key,
           emp_key = EXCLUDED.emp_key,
           name = EXCLUDED.name,
           phone = EXCLUDED.phone,
           punch = COALESCE(NULLIF(EXCLUDED.punch, ''), provisioned_users.punch),
           role = EXCLUDED.role,
           role_key = EXCLUDED.role_key,
           location = EXCLUDED.location,
           dept = EXCLUDED.dept,
           desig = EXCLUDED.desig,
           doj = EXCLUDED.doj,
           salary = EXCLUDED.salary,
           password_value = CASE WHEN $17 THEN EXCLUDED.password_value ELSE provisioned_users.password_value END,
           password_hash = COALESCE(CASE WHEN $17 THEN EXCLUDED.password_hash ELSE NULL END, provisioned_users.password_hash, EXCLUDED.password_hash),
           must_change_password = CASE WHEN $17 THEN FALSE ELSE provisioned_users.must_change_password END,
           updated_at = NOW()
         RETURNING user_key, role, role_key`,
        [
          userKey,
          orgKey,
          targetEmpKey,
          name,
          effectivePhone,
          nextPunch || existing.punc || '',
          targetRole,
          targetRoleKey,
          loc,
          deptName,
          desig,
          doj,
          salary,
          pwdVal,
          pwdHash,
          mustChg,
          Boolean(newPassword)
        ]
      );
      keptUserKey = upsertRes?.user_key || userKey;
    }

    // Deduplicate any stale provisioned_users rows for this employee/phone in this org
    if (keptUserKey) {
      await pgQuery(
        `DELETE FROM provisioned_users
         WHERE org_key = $1
           AND user_key <> $2
           AND (
             emp_key = $3
             OR ($4 <> '' AND (phone = $4 OR regexp_replace(phone, '\\D', '', 'g') = $4))
           )`,
        [orgKey, keptUserKey, targetEmpKey, effectivePhone]
      ).catch(() => {});
    }

    updatedEmp.role = putRoleInfo
      ? putRoleInfo.role
      : (updUsersRes.rows?.[0]?.role_key || updUsersRes.rows?.[0]?.role || linkedUser?.role_key || linkedUser?.role || 'Employee');
    updatedEmp.role_key = updatedEmp.role;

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

    broadcastToOrg(orgKey, { type: 'EMPLOYEE_UPDATED', resource: 'employee', action: 'updated', empKey: updatedEmp?.emp_key || '' });

    // Recalculate today's attendance (from today onward) against the newly assigned
    // shift so past days retain their historical shift timings and LT/EG status.
    if (shiftAssignmentChanged) {
      try {
        await reconcileEmployeeAttendanceHistory({
          orgKey,
          empKeys: [targetEmpKey],
          actor,
          effectiveFromToday: true
        });
      } catch (recErr) {
        console.warn('[employees] Post-update shift re-reconciliation warning:', recErr.message);
      }
    }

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
  if (!requireOwnerForDelete(req, res, 'employees')) return;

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

    broadcastToOrg(orgKey, { type: 'EMPLOYEE_UPDATED', resource: 'employee', action: 'deleted', empKey: targetEmpKey });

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
