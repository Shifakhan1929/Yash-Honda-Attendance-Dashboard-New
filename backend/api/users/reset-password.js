const {
  getSupabaseConfig,
  sendJson,
  parseRequestBody,
  sbSelect,
  sbUpsert,
  sbInsert
} = require('../_lib/supabase');
const {
  getDatabaseMode,
  getSanitizedDbInfo,
  transaction: pgTransaction,
  sanitizeError
} = require('../_lib/db');
const {
  hashPassword,
  isTrustworthyPassword
} = require('../_lib/security');
const {
  authenticateToken,
  checkPermission,
  enforceOrgAccess,
  SOVEREIGN_ROLES
} = require('../_lib/auth');

const KNOWN_ROLES = new Set(['Admin', 'CEO', 'HR', 'Finance', 'Auditor', 'Manager', 'Employee']);

function resolveRoleKey(rawRole) {
  if (!rawRole) return null;
  const lower = String(rawRole).trim().toLowerCase();
  for (const r of KNOWN_ROLES) {
    if (r.toLowerCase() === lower) return r;
  }
  return null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. POST is required.' });
  }

  // 1. Authenticate Token (RFC 7519 Bearer token)
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  // 2. Enforce RBAC Permission: accessMgt_resetPassword (Admin, CEO, HR)
  // Server-side authorization derived strictly from verified database state, ignoring body claims.
  if (!checkPermission(req, res, 'accessMgt_resetPassword')) {
    return;
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message });
  }

  const targetPhoneInput = String(body.targetPhone || '').replace(/\D/g, '').trim();
  const targetEmpKey = String(body.targetEmpKey || body.empKey || '').trim();
  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').trim().toLowerCase();
  const actor = String(authUser.name || authUser.phone || 'Admin').trim();
  const requesterRole = authUser.role;

  // 3. Enforce Organization-Level Access
  if (!enforceOrgAccess(req, res, orgKey)) {
    return;
  }

  if (!targetEmpKey && !targetPhoneInput) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Employee ID (targetEmpKey) or registered mobile number (targetPhone) is required.'
    });
  }

  const dbMode = getDatabaseMode();

  // 1. Native PostgreSQL Dual-Mode Engine
  if (dbMode === 'postgres') {
    const dbInfo = getSanitizedDbInfo();
    if (!dbInfo.configured) {
      return sendJson(res, 200, {
        ok: true,
        dbConfigured: false,
        mustChangePassword: true,
        message: 'Password reset simulated in unconfigured DB mode.'
      });
    }

    try {
      await pgTransaction(async (tx) => {
        // Look up authoritative employee & provisioned user records in DB
        const empRow = targetEmpKey
          ? await tx.queryOne(
              'SELECT * FROM org_employees WHERE org_key = $1 AND emp_key = $2 LIMIT 1',
              [orgKey, targetEmpKey]
            )
          : await tx.queryOne(
              `SELECT * FROM org_employees WHERE org_key = $1 AND regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $2 LIMIT 1`,
              [orgKey, targetPhoneInput]
            );

        const existingUser = empRow
          ? await tx.queryOne(
              `SELECT * FROM provisioned_users
               WHERE org_key = $1 AND (emp_key = $2 OR ($3 <> '' AND regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $3))
               LIMIT 1`,
              [orgKey, empRow.emp_key, String(empRow.phone || '').replace(/\D/g, '')]
            )
          : await tx.queryOne(
              `SELECT * FROM provisioned_users
               WHERE org_key = $1 AND (
                 ($2 <> '' AND emp_key = $2) OR
                 ($3 <> '' AND regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $3)
               )
               LIMIT 1`,
              [orgKey, targetEmpKey, targetPhoneInput]
            );

        if (!empRow && !existingUser) {
          const err = new Error('Employee not found in database. Cannot reset password for an invalid or nonexistent employee.');
          err.statusCode = 404;
          throw err;
        }

        const requesterRoleLower = String(authUser.role || '').trim().toLowerCase();
        const isRequesterSovereign = SOVEREIGN_ROLES.has(requesterRoleLower);

        if (existingUser) {
          const targetRoleLower = String(existingUser.role_key || existingUser.role || '').trim().toLowerCase();
          if ((targetRoleLower === 'super_admin' || existingUser.is_platform_super_admin) && requesterRoleLower !== 'super_admin') {
            const err = new Error('Forbidden: Cannot modify or reset Platform Super Admin credentials.');
            err.statusCode = 403;
            throw err;
          }
          if (SOVEREIGN_ROLES.has(targetRoleLower) && !isRequesterSovereign) {
            const err = new Error('Forbidden: Insufficient privileges. Only Sovereign Admin/CEO accounts may reset administrative credentials.');
            err.statusCode = 403;
            throw err;
          }

          const targetOrg = String(existingUser.org_key || '').trim().toLowerCase();
          if (!isRequesterSovereign && targetOrg && targetOrg !== String(authUser.orgKey || '').trim().toLowerCase()) {
            const err = new Error(`Forbidden: Cross-organization access denied. Target user belongs to organization: ${existingUser.org_key}.`);
            err.statusCode = 403;
            throw err;
          }
        }

        // Always use the employee's current registered mobile number from the database
        const registeredPhone = String((existingUser && existingUser.phone) || (empRow && empRow.phone) || '').replace(/\D/g, '');
        if (!registeredPhone || registeredPhone.length < 10) {
          const err = new Error('Employee does not have a valid 10-digit registered mobile number on file.');
          err.statusCode = 400;
          throw err;
        }

        // Securely hash the temporary password (registered mobile number) using scrypt
        const passwordHash = await hashPassword(registeredPhone);
        const targetOrgKey = (existingUser && existingUser.org_key) || (empRow && empRow.org_key) || orgKey;
        const resolvedName = (existingUser && existingUser.name) || (empRow && empRow.name) || 'Employee';
        const resolvedEmpKey = (existingUser && existingUser.emp_key) || (empRow && empRow.emp_key) || targetEmpKey;
        const targetUserKey = existingUser ? existingUser.user_key : `phone_${registeredPhone}`;

        if (existingUser) {
          await tx.query(
            `UPDATE provisioned_users
             SET password_value = '[RESET_REQUIRED]',
                 password_hash = $1,
                 must_change_password = TRUE,
                 token_version = COALESCE(token_version, 1) + 1,
                 updated_at = NOW()
             WHERE user_key = $2`,
            [passwordHash, existingUser.user_key]
          );
        } else {
          await tx.query(
            `INSERT INTO provisioned_users (
               user_key, org_key, emp_key, name, phone, punch, role, role_key,
               location, dept, desig, doj, salary, password_value, password_hash,
               must_change_password, token_version, created_at, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6, 'Employee', 'Employee',
               $7, $8, $9, $10, $11, '[RESET_REQUIRED]', $12,
               TRUE, 1, NOW(), NOW()
             )
             ON CONFLICT (user_key) DO UPDATE SET
               password_value = '[RESET_REQUIRED]',
               password_hash = EXCLUDED.password_hash,
               must_change_password = TRUE,
               token_version = COALESCE(provisioned_users.token_version, 1) + 1,
               updated_at = NOW()`,
            [
              targetUserKey,
              targetOrgKey,
              resolvedEmpKey,
              resolvedName,
              registeredPhone,
              String(empRow.punc || '').trim(),
              String(empRow.loc || 'Bigwing').trim(),
              String(empRow.dept_name || 'General').trim(),
              String(empRow.desig || 'Staff').trim(),
              String(empRow.doj || '').trim(),
              Number(empRow.salary || 0) || 0,
              passwordHash
            ]
          );
        }

        // Audit log without exposing any password
        await tx.query(
          `INSERT INTO audit_logs (
             org_key, action, actor, target_key, details, created_at
           ) VALUES (
             $1, 'admin_reset_password', $2, $3, $4::jsonb, NOW()
           )`,
          [
            targetOrgKey,
            actor,
            resolvedEmpKey || targetUserKey,
            JSON.stringify({
              adminId: authUser.userKey,
              adminName: actor,
              employeeId: resolvedEmpKey,
              targetName: resolvedName,
              requesterRole,
              resetAt: new Date().toISOString()
            })
          ]
        );
      });

      return sendJson(res, 200, {
        ok: true,
        dbConfigured: true,
        mustChangePassword: true,
        message: 'Password has been reset to the employee\'s registered mobile number. Password change is required on next login.'
      });
    } catch (err) {
      const sanitized = sanitizeError(err);
      if (err.statusCode || sanitized.statusCode) {
        return sendJson(res, err.statusCode || sanitized.statusCode, {
          ok: false,
          error: err.message || sanitized.message
        });
      }
      return sendJson(res, 500, {
        ok: false,
        dbConfigured: true,
        error: sanitized.message
      });
    }
  }

  // 2. Legacy Supabase & Mock Fallback (Preserved verbatim when PostgreSQL mode is inactive)
  const cfg = getSupabaseConfig();
  if (!cfg.configured || dbMode === 'mock') {
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: false,
      resetTo: targetPhone,
      mustChangePassword: true
    });
  }

  try {
    const existing = await sbSelect(
      'provisioned_users',
      `phone=eq.${encodeURIComponent(targetPhone)}&select=*&limit=1`
    );
    const existingRow = (existing && existing[0]) || null;
    const userKey = (existingRow && existingRow.user_key) || `phone_${targetPhone}`;

    await sbUpsert('provisioned_users', [{
      user_key: userKey,
      org_key: (existingRow && existingRow.org_key) || orgKey,
      emp_key: (existingRow && existingRow.emp_key) || targetEmpKey,
      name: (existingRow && existingRow.name) || targetName,
      phone: targetPhone,
      punch: (existingRow && existingRow.punch) || String(body.targetPunch || ''),
      role: (existingRow && existingRow.role) || String(body.targetRole || 'Employee'),
      location: (existingRow && existingRow.location) || String(body.targetLocation || 'HQ'),
      dept: (existingRow && existingRow.dept) || String(body.targetDept || 'General'),
      desig: (existingRow && existingRow.desig) || String(body.targetDesig || 'Staff'),
      doj: (existingRow && existingRow.doj) || '',
      salary: Number((existingRow && existingRow.salary) || 0) || 0,
      password_value: targetPhone,
      must_change_password: true,
      updated_at: new Date().toISOString()
    }], 'user_key');

    await sbInsert('audit_logs', [{
      org_key: orgKey,
      action: 'admin_reset_password',
      actor,
      target_key: targetPhone,
      details: {
        targetName,
        targetEmpKey,
        requesterRole
      }
    }]);

    return sendJson(res, 200, {
      ok: true,
      dbConfigured: true,
      resetTo: targetPhone,
      mustChangePassword: true
    });
  } catch (err) {
    return sendJson(res, 500, {
      ok: false,
      dbConfigured: true,
      error: err.message
    });
  }
};
