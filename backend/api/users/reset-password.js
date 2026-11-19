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

  const targetPhone = String(body.targetPhone || '').trim();
  const targetName = String(body.targetName || 'Employee').trim();
  const targetEmpKey = String(body.targetEmpKey || '').trim();
  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').trim();
  const actor = String(body.actor || authUser.name || 'Admin').trim();
  const requesterRole = authUser.role;

  // 3. Enforce Organization-Level Access
  if (!enforceOrgAccess(req, res, orgKey)) {
    return;
  }

  if (!targetPhone) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Employee mobile number is required before resetting password to phone number.'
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
        resetTo: targetPhone,
        mustChangePassword: true
      });
    }

    try {
      const explicitPass = body.temporaryPassword || body.newPassword;
      let passwordHash = null;
      let passwordValueMarker = '[RESET_REQUIRED]';

      if (explicitPass && isTrustworthyPassword(explicitPass, targetPhone)) {
        passwordHash = await hashPassword(explicitPass);
        passwordValueMarker = '[MIGRATED]';
      }

      await pgTransaction(async (tx) => {
        // Query target user by phone
        const existingRow = await tx.queryOne(
          'SELECT * FROM provisioned_users WHERE phone = $1 LIMIT 1',
          [targetPhone]
        );

        const requesterRoleLower = String(authUser.role || '').trim().toLowerCase();
        const isRequesterSovereign = SOVEREIGN_ROLES.has(requesterRoleLower);

        // Security Check 1: Protect Sovereign Accounts (Admin, CEO) from unauthorized credential rotation
        if (existingRow) {
          const targetRoleLower = String(existingRow.role_key || existingRow.role || '').trim().toLowerCase();
          if (SOVEREIGN_ROLES.has(targetRoleLower) && !isRequesterSovereign) {
            const err = new Error('Forbidden: Insufficient privileges. Only Sovereign Admin/CEO accounts may reset administrative credentials.');
            err.statusCode = 403;
            throw err;
          }

          // Security Check 2: Enforce Organization Scoping on Target Account
          const targetOrg = String(existingRow.org_key || '').trim().toLowerCase();
          if (!isRequesterSovereign && targetOrg && targetOrg !== String(authUser.orgKey || '').trim().toLowerCase()) {
            const err = new Error(`Forbidden: Cross-organization access denied. Target user belongs to organization: ${existingRow.org_key}.`);
            err.statusCode = 403;
            throw err;
          }
        } else {
          // Security Check 3: Prevent Non-Sovereign Users from provisioning Administrative Accounts
          const rawRole = String(body.targetRole || 'Employee').trim();
          if (SOVEREIGN_ROLES.has(rawRole.toLowerCase()) && !isRequesterSovereign) {
            const err = new Error('Forbidden: Insufficient privileges to provision administrative accounts.');
            err.statusCode = 403;
            throw err;
          }
        }

        const targetOrgKey = (existingRow && existingRow.org_key) || orgKey;
        const resolvedName = (existingRow && existingRow.name) || targetName;
        const resolvedEmpKey = (existingRow && existingRow.emp_key) || targetEmpKey;

        if (existingRow) {
          // Update existing user: never store plaintext in password_value; require secure password setup
          await tx.query(
            `UPDATE provisioned_users
             SET password_value = $1,
                 password_hash = $2,
                 must_change_password = TRUE,
                 updated_at = NOW()
             WHERE user_key = $3`,
            [passwordValueMarker, passwordHash, existingRow.user_key]
          );
        } else {
          // Unknown user: provision new user row marked for secure password setup
          const userKey = `phone_${targetPhone}`;
          const rawRole = String(body.targetRole || 'Employee').trim();
          const roleKey = resolveRoleKey(rawRole);

          await tx.query(
            `INSERT INTO provisioned_users (
               user_key, org_key, emp_key, name, phone, punch, role, role_key,
               location, dept, desig, doj, salary, password_value, password_hash,
               must_change_password, created_at, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6, $7, $8,
               $9, $10, $11, $12, $13, $14, $15,
               TRUE, NOW(), NOW()
             )
             ON CONFLICT (user_key) DO UPDATE SET
               password_value = EXCLUDED.password_value,
               password_hash = EXCLUDED.password_hash,
               must_change_password = TRUE,
               updated_at = NOW()`,
            [
              userKey,
              targetOrgKey,
              resolvedEmpKey,
              resolvedName,
              targetPhone,
              String(body.targetPunch || '').trim(),
              rawRole || 'Employee',
              roleKey,
              String(body.targetLocation || 'HQ').trim(),
              String(body.targetDept || 'General').trim(),
              String(body.targetDesig || 'Staff').trim(),
              String(body.targetDoj || '').trim(),
              Number(body.targetSalary || 0) || 0,
              passwordValueMarker,
              passwordHash
            ]
          );
        }

        // Record password reset in audit_logs inside the same ACID transaction
        await tx.query(
          `INSERT INTO audit_logs (
             org_key, action, actor, target_key, details, created_at
           ) VALUES (
             $1, 'admin_reset_password', $2, $3, $4::jsonb, NOW()
           )`,
          [
            targetOrgKey,
            actor,
            targetPhone,
            JSON.stringify({
              targetName: resolvedName,
              targetEmpKey: resolvedEmpKey,
              requesterRole
            })
          ]
        );
      });

      return sendJson(res, 200, {
        ok: true,
        dbConfigured: true,
        resetTo: targetPhone,
        mustChangePassword: true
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
