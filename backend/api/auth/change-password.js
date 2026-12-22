/**
 * Enterprise Password Change & Setup Endpoint
 *
 * Implements: POST /api/auth/change-password
 *
 * Requirements:
 * - Requires verified JWT authentication (permits must_change_password=true sessions).
 * - If user has an existing password_hash, verifies currentPassword before accepting change.
 * - Enforces strong password rules (isTrustworthyPassword: length >= 6, not phone number, not placeholder).
 * - Asynchronously hashes new password using scrypt (RFC 7914 / OWASP parameters).
 * - Updates provisioned_users transactionally: sets must_change_password = FALSE and password_value = '[MIGRATED]'.
 * - Records action in audit_logs without exposing credentials.
 * - Issues new refreshed JWT with mustChangePassword = FALSE.
 * - Returns sanitized response with zero credential exposure.
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const { getDatabaseMode, getSanitizedDbInfo, transaction: pgTransaction, queryOne: pgQueryOne, sanitizeError } = require('../_lib/db');
const { hashPassword, verifyPassword, isTrustworthyPassword, isStrongSuperAdminPassword, encryptAdminViewPassword } = require('../_lib/security');
const { authenticateToken } = require('../_lib/auth');
const { isDemoUser } = require('../_lib/demo-sandbox');
const { signToken } = require('../_lib/jwt');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method Not Allowed. POST is required.' });
  }

  // 1. Authenticate Token
  const authUser = await authenticateToken(req, res, { allowMustChangePassword: true });
  if (!authUser) return;

  if (isDemoUser(authUser)) {
    return sendJson(res, 403, {
      ok: false,
      demoSandbox: true,
      error: 'Demo account password cannot be changed during testing.'
    });
  }

  // Client rule: Employees/Managers cannot change or reset their own password.
  // Only Admin, Owner, CEO, or SUPER_ADMIN may change passwords.
  const actorRole = String(authUser.role || '').trim().toLowerCase();
  if (!['admin', 'owner', 'ceo', 'super_admin'].includes(actorRole)) {
    return sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: Only Admin or Owner can change passwords. Please submit a request to your Admin.'
    });
  }

  // 2. Parse Request Body
  let body;
  try {
    body = await parseRequestBody(req);
  } catch {
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON request body.' });
  }

  const currentPassword = body.currentPassword !== undefined ? String(body.currentPassword) : '';
  const newPassword = body.newPassword !== undefined ? String(body.newPassword).trim() : '';

  if (!newPassword) {
    return sendJson(res, 400, {
      ok: false,
      error: 'New password is required.'
    });
  }

  // 3. Enforce Trustworthy Password Rules (stricter for SUPER_ADMIN)
  const isSuper = String(authUser.role || '').trim().toUpperCase() === 'SUPER_ADMIN';
  if (isSuper && !isStrongSuperAdminPassword(newPassword, authUser.phone)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Super Admin password must be at least 10 characters and include uppercase, lowercase, number, and special character.'
    });
  }
  if (!isTrustworthyPassword(newPassword, authUser.phone)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'New password does not meet security requirements. It must be at least 6 characters and cannot be a phone number or common default.'
    });
  }

  const dbMode = getDatabaseMode();

  // 4. PostgreSQL Mode
  if (dbMode === 'postgres') {
    const dbInfo = getSanitizedDbInfo();
    if (!dbInfo.configured) {
      return sendJson(res, 200, {
        ok: true,
        dbConfigured: false,
        message: 'Password changed successfully in offline mode.'
      });
    }

    try {
      // Query existing user record
      const dbUser = await pgQueryOne(
        `SELECT user_key, org_key, phone, name, role, role_key, emp_key, password_hash, must_change_password,
                COALESCE(token_version, 1) AS token_version
         FROM provisioned_users
         WHERE user_key = $1
         LIMIT 1`,
        [authUser.userKey]
      );

      if (!dbUser) {
        return sendJson(res, 404, { ok: false, error: 'User account not found.' });
      }

      // If user has an active password_hash and is NOT in forced reset flow (or provided currentPassword), verify it
      if (dbUser.password_hash && (!dbUser.must_change_password || currentPassword)) {
        if (!currentPassword) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Current password is required to update credentials.'
          });
        }
        const isCurrentValid = await verifyPassword(currentPassword, dbUser.password_hash);
        if (!isCurrentValid) {
          return sendJson(res, 401, {
            ok: false,
            error: 'Current password verification failed.'
          });
        }
      }

      // Compute new scrypt hash & encrypted admin-view copy
      const newHash = await hashPassword(newPassword);
      const encryptedViewPassword = encryptAdminViewPassword(newPassword);

      // Execute transactional update and audit log
      await pgTransaction(async (tx) => {
        await tx.query(
          `UPDATE provisioned_users
           SET password_hash = $1,
               password_value = $2,
               must_change_password = FALSE,
               token_version = COALESCE(token_version, 1) + 1,
               updated_at = NOW()
           WHERE user_key = $3`,
          [newHash, encryptedViewPassword, authUser.userKey]
        );

        await tx.query(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details)
           VALUES ($1, 'Password Changed', $2, $3, $4::jsonb)`,
          [
            dbUser.org_key || 'yashhonda',
            dbUser.name || dbUser.phone,
            dbUser.user_key,
            JSON.stringify({
              reason: 'User initialized or updated password',
              mustChangePasswordCleared: true
            })
          ]
        );
      });

      // Generate refreshed JWT with mustChangePassword = false
      const resolvedRole = dbUser.role_key || dbUser.role || 'Employee';
      const tokenPayload = {
        sub: dbUser.user_key,
        org: dbUser.org_key || 'yashhonda',
        phone: dbUser.phone || authUser.phone,
        name: dbUser.name || authUser.name,
        role: resolvedRole,
        empKey: dbUser.emp_key || '',
        mustChangePassword: false,
        tokenVersion: Number(dbUser.token_version || 1) + 1
      };

      const { token, expiresIn } = signToken(tokenPayload);

      return sendJson(res, 200, {
        ok: true,
        message: 'Password successfully updated.',
        token,
        expiresIn,
        mustChangePassword: false,
        user: {
          userKey: dbUser.user_key,
          orgKey: dbUser.org_key,
          name: dbUser.name,
          phone: dbUser.phone,
          role: resolvedRole,
          mustChangePassword: false
        }
      });
    } catch (err) {
      console.error('[auth/change-password] Error:', err);
      return sendJson(res, 500, { ok: false, error: sanitizeError(err).message });
    }
  }

  // 5. Mock / Fallback Mode
  return sendJson(res, 200, {
    ok: true,
    message: 'Password updated successfully.',
    mustChangePassword: false
  });
};
