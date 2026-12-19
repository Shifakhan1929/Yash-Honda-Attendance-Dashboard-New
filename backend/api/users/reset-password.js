const { sendJson, parseRequestBody } = require('../_lib/http');
const {
  getDatabaseMode,
  getSanitizedDbInfo,
  transaction: pgTransaction,
  sanitizeError
} = require('../_lib/db');
const {
  hashPassword,
  isTrustworthyPassword,
  encryptAdminViewPassword
} = require('../_lib/security');
const {
  authenticateToken,
  checkPermission,
  enforceOrgAccess,
  SOVEREIGN_ROLES
} = require('../_lib/auth');

const KNOWN_ROLES = new Set(['Owner', 'Admin', 'Manager', 'Employee']);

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

  // 2. Enforce Admin/Owner/Super Admin only
  const requesterRoleLower = String(authUser.role || '').trim().toLowerCase();
  if (!['admin', 'owner', 'ceo', 'super_admin'].includes(requesterRoleLower)) {
    return sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: Only Admin or Owner can change or reset passwords.'
    });
  }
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
  const customNewPassword = body.newPassword !== undefined ? String(body.newPassword).trim() : '';
  const hasCustomPassword = Boolean(customNewPassword);
  if (hasCustomPassword && customNewPassword.length < 4) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Custom password must be at least 4 characters.'
    });
  }
  // Used only by the non-PostgreSQL fallback below; the PostgreSQL branch resolves
  // the display name from the employee/user record instead.
  const targetName = String(body.targetName || body.name || '').trim() || 'Employee';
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
      error: 'Employee ID (targetEmpKey) or registered mobile number is required.'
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

    let resetPhone = '';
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
          const isSelfTarget = (
            (authUser.userKey && existingUser.user_key === authUser.userKey) ||
            (authUser.phone && existingUser.phone === authUser.phone)
          );
          if ((targetRoleLower === 'super_admin' || existingUser.is_platform_super_admin) && requesterRoleLower !== 'super_admin') {
            const err = new Error('Forbidden: Cannot modify or reset Platform Super Admin credentials.');
            err.statusCode = 403;
            throw err;
          }
          if ((targetRoleLower === 'owner' || targetRoleLower === 'ceo') && requesterRoleLower !== 'super_admin' && !(isSelfTarget && (requesterRoleLower === 'owner' || requesterRoleLower === 'ceo'))) {
            const err = new Error('Forbidden: Only Owner or Super Admin may reset Owner credentials.');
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
        resetPhone = registeredPhone;
        if (!registeredPhone || registeredPhone.length < 10) {
          const err = new Error('Employee does not have a valid 10-digit registered mobile number on file.');
          err.statusCode = 400;
          throw err;
        }

        // Securely hash either custom password (if Admin/Owner set one) or registered mobile number (default)
        const passwordPlain = hasCustomPassword ? customNewPassword : registeredPhone;
        const passwordHash = await hashPassword(passwordPlain);
        const passwordValueToStore = hasCustomPassword ? encryptAdminViewPassword(passwordPlain) : '[RESET_REQUIRED]';
        const nextMustChange = !hasCustomPassword;
        const targetOrgKey = (existingUser && existingUser.org_key) || (empRow && empRow.org_key) || orgKey;
        const resolvedName = (existingUser && existingUser.name) || (empRow && empRow.name) || 'Employee';
        const resolvedEmpKey = (existingUser && existingUser.emp_key) || (empRow && empRow.emp_key) || targetEmpKey;
        let targetUserKey = existingUser ? existingUser.user_key : `phone_${registeredPhone}`;
        if (!existingUser) {
          const conflictingKeyOwner = await tx.queryOne(
            `SELECT user_key, emp_key, org_key FROM provisioned_users WHERE user_key = $1 LIMIT 1`,
            [targetUserKey]
          );
          if (conflictingKeyOwner && conflictingKeyOwner.emp_key !== resolvedEmpKey) {
            targetUserKey = resolvedEmpKey
              ? `emp_${resolvedEmpKey}`
              : `phone_${registeredPhone}_${Date.now()}`;
          }
        }

        if (existingUser) {
          await tx.query(
            `UPDATE provisioned_users
             SET password_value = $1,
                 password_hash = $2,
                 must_change_password = $3,
                 token_version = COALESCE(token_version, 1) + 1,
                 updated_at = NOW()
             WHERE user_key = $4`,
            [passwordValueToStore, passwordHash, nextMustChange, existingUser.user_key]
          );
        } else {
          await tx.query(
            `INSERT INTO provisioned_users (
               user_key, org_key, emp_key, name, phone, punch, role, role_key,
               location, dept, desig, doj, salary, password_value, password_hash,
               must_change_password, token_version, created_at, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6, 'Employee', 'Employee',
               $7, $8, $9, $10, $11, $13, $12,
               $14, 1, NOW(), NOW()
             )
             ON CONFLICT (user_key) DO UPDATE SET
               org_key = EXCLUDED.org_key,
               emp_key = EXCLUDED.emp_key,
               name = EXCLUDED.name,
               phone = EXCLUDED.phone,
               password_value = EXCLUDED.password_value,
               password_hash = EXCLUDED.password_hash,
               must_change_password = EXCLUDED.must_change_password,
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
              passwordHash,
              passwordValueToStore,
              nextMustChange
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
            // target_key is the phone the admin acted on, matching the legacy branch;
            // the employee key is kept as a fallback when no phone is on file.
            registeredPhone || resolvedEmpKey || targetUserKey,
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
        mustChangePassword: !hasCustomPassword,
        adminVisiblePassword: hasCustomPassword ? customNewPassword : resetPhone,
        resetTo: resetPhone,
        message: hasCustomPassword
          ? `Custom password updated for ${targetName}.`
          : 'Password reset to registered mobile number (Default).'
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
  // 2. No database configured: offline contract, acknowledge without persisting.
  if (dbMode === 'mock') {
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: false,
      resetTo: targetPhoneInput,
      mustChangePassword: true
    });
  }

  return sendJson(res, 503, {
    ok: false,
    code: 'DB_NOT_CONFIGURED',
    error: 'No database is configured. Set DB_MODE=postgres and DATABASE_URL.'
  });
};
