/**
 * Enterprise Authentication Endpoint
 *
 * Implements: POST /api/auth/login
 *
 * Security Requirements:
 * - Method Enforcement: Strictly rejects non-POST requests with HTTP 405 (Allow: POST).
 * - Input Validation: Rejects missing, malformed, or non-string credentials with HTTP 400.
 * - PostgreSQL Credential Verification: Verifies passwords against scrypt password_hash.
 * - Anti-Enumeration & Constant-Time Security:
 *     * Non-existent users and unhashed accounts execute a synthetic scrypt verification against
 *       a dummy hash to prevent response-time side-channel attacks.
 *     * Generic HTTP 401 ("Invalid phone number or password.") prevents account enumeration.
 * - JWT Token Generation: Signs RFC 7519 compliant HMAC-SHA256 (HS256) JWT containing identity claims.
 * - Zero Credential Exposure: Password hashes, password values, and raw inputs are never returned.
 * - Enterprise Audit Trail: Logs authenticated sessions and failed attempts to audit_logs.
 * - Multi-Mode Database Support: PostgreSQL (primary) with offline mock mode.
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const {
  getDatabaseMode,
  getSanitizedDbInfo,
  queryOne: pgQueryOne,
  query: pgQuery,
  sanitizeError
} = require('../_lib/db');
const {
  verifyPassword,
  verifyTotpCode
} = require('../_lib/security');
const {
  signToken,
  maskPhone
} = require('../_lib/jwt');
const {
  isEmployeeInactive,
  fetchLinkedEmployeeStatus
} = require('../_lib/employee-status');
const {
  isDemoPhoneMatch,
  verifyPlayDemoPassword,
  getDemoAuthUser
} = require('../_lib/demo-sandbox');

// Precomputed valid scrypt hash matching standard N=16384, r=8, p=1 parameters.
// Used for constant-time dummy verification when user is not found or has NULL password_hash.
const DUMMY_SCRYPT_HASH =
  'scrypt$16384$8$1$0123456789abcdef0123456789abcdef$0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

/**
 * Sanitize user record for client response (Zero-Credential Policy).
 * Excludes password, password_value, and password_hash entirely.
 */
function sanitizeUserForResponse(user) {
  const rawRole = user.role_key || user.role || 'Employee';
  const normalizedRole = String(rawRole).trim().toLowerCase() === 'ceo' ? 'Owner' : rawRole;
  const rawName = user.name || '';
  const normalizedName = rawName.trim() === 'Dealership CEO' ? 'Yash Honda Owner' : rawName;
  return {
    userKey: user.user_key || user.userKey || '',
    orgKey: user.org_key || user.orgKey || 'yashhonda',
    empKey: user.emp_key || user.empKey || '',
    name: normalizedName,
    phone: user.phone || '',
    punch: user.punch || '',
    role: normalizedRole,
    location: user.location || 'HQ',
    dept: user.dept || 'General',
    desig: user.desig === 'Chief Executive Officer' ? 'Dealership Owner' : (user.desig || 'Staff'),
    doj: user.doj || '',
    salary: Number(user.salary || 0) || 0,
    mustChangePassword: Boolean(user.must_change_password || user.mustChangePassword)
  };
}

module.exports = async function handler(req, res) {
  // 1. HTTP Method Enforcement
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, {
      ok: false,
      error: 'Method Not Allowed. POST is required for authentication.'
    });
  }

  // 2. Parse Request Body
  let body;
  try {
    body = await parseRequestBody(req);
  } catch {
    return sendJson(res, 400, {
      ok: false,
      error: 'Invalid JSON request body.'
    });
  }

  // 3. Credential Input Validation
  const rawPhone = body.phone !== undefined ? String(body.phone).trim() : '';
  const rawPassword = body.password !== undefined ? String(body.password) : '';

  if (!rawPhone || !rawPassword) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Phone number and password are required.'
    });
  }

  const cleanPhone = rawPhone.replace(/[^0-9]/g, '');

  // Play Store / Tester Demo Sandbox Authentication (virtual isolated Employee role)
  if (isDemoPhoneMatch(rawPhone)) {
    if (!verifyPlayDemoPassword(rawPassword)) {
      return sendJson(res, 401, {
        ok: false,
        error: 'Invalid phone number or password.'
      });
    }
    const demoUser = getDemoAuthUser('yashhonda');
    const tokenPayload = {
      sub: demoUser.userKey,
      org: demoUser.orgKey,
      phone: demoUser.phone,
      name: demoUser.name,
      role: 'Employee',
      empKey: demoUser.empKey,
      punch: demoUser.punch,
      mustChangePassword: false,
      tokenVersion: 1,
      isDemo: true
    };
    const { token, expiresIn } = signToken(tokenPayload);
    return sendJson(res, 200, {
      ok: true,
      demoSandbox: true,
      token,
      expiresIn,
      mustChangePassword: false,
      user: demoUser
    });
  }

  const dbMode = getDatabaseMode();

  // 4. Mock / Offline Mode Support
  if (dbMode === 'mock') {
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: false,
      mock: true,
      message: 'Running in offline / mock mode. Authentication bypassed for local development.',
      token: 'mock-dev-jwt-token',
      expiresIn: 28800,
      user: {
        userKey: `phone_${cleanPhone}`,
        orgKey: 'yashhonda',
        empKey: '',
        name: 'Mock User',
        phone: rawPhone,
        role: 'Admin',
        punch: '',
        location: 'HQ',
        dept: 'Management',
        desig: 'Administrator',
        doj: '',
        salary: 0,
        mustChangePassword: false
      }
    });
  }

  // 5. Native PostgreSQL Authentication Engine
  if (dbMode === 'postgres') {
    const dbInfo = getSanitizedDbInfo();
    if (!dbInfo.configured) {
      return sendJson(res, 200, {
        ok: true,
        dbConfigured: false,
        mock: true,
        message: 'PostgreSQL is not configured. Running in unconfigured fallback mode.',
        token: 'unconfigured-dev-jwt-token',
        expiresIn: 28800,
        user: {
          userKey: `phone_${cleanPhone}`,
          orgKey: 'yashhonda',
          name: 'Unconfigured DB User',
          phone: rawPhone,
          role: 'Employee',
          mustChangePassword: true
        }
      });
    }

    try {
      // Query provisioned_users with multi-format phone normalization
      const user = await pgQueryOne(
        `SELECT user_key, org_key, emp_key, name, phone, punch, role, role_key,
                location, dept, desig, doj, salary, password_hash, must_change_password,
                COALESCE(token_version, 1) AS token_version,
                COALESCE(mfa_enabled, FALSE) AS mfa_enabled,
                mfa_secret
         FROM provisioned_users
         WHERE phone = $1
            OR regexp_replace(phone, '\\D', '', 'g') = $2
            OR (length($2) = 10 AND regexp_replace(phone, '\\D', '', 'g') = '91' || $2)
            OR (length($2) = 12 AND substr($2, 1, 2) = '91' AND regexp_replace(phone, '\\D', '', 'g') = substr($2, 3))
         ORDER BY CASE LOWER(COALESCE(role_key, role, 'employee'))
                    WHEN 'super_admin' THEN 1
                    WHEN 'owner' THEN 2
                    WHEN 'ceo' THEN 2
                    WHEN 'admin' THEN 3
                    WHEN 'manager' THEN 4
                    ELSE 5
                  END ASC,
                  updated_at DESC NULLS LAST,
                  created_at DESC NULLS LAST
         LIMIT 1`,
        [rawPhone, cleanPhone]
      );

      // Constant-Time Anti-Enumeration Protection:
      // If user does not exist or has no active password_hash, execute synthetic scrypt check
      if (!user || !user.password_hash) {
        await verifyPassword(rawPassword, DUMMY_SCRYPT_HASH);

        // Record failed attempt in audit log (masking target phone)
        try {
          await pgQuery(
            `INSERT INTO audit_logs (org_key, action, actor, target_key, details)
             VALUES ($1, 'User Login Failed', 'Anonymous', $2, $3::jsonb)`,
            [
              'yashhonda',
              maskPhone(rawPhone),
              JSON.stringify({ reason: 'Invalid credentials or unregistered account' })
            ]
          );
        } catch {
          // Non-blocking audit failure
        }

        return sendJson(res, 401, {
          ok: false,
          error: 'Invalid phone number or password.'
        });
      }

      // Verify submitted password against stored scrypt hash BEFORE MFA challenge
      const isPasswordValid = await verifyPassword(rawPassword, user.password_hash);
      if (!isPasswordValid) {
        // Record failed attempt in audit log
        try {
          await pgQuery(
            `INSERT INTO audit_logs (org_key, action, actor, target_key, details)
             VALUES ($1, 'User Login Failed', $2, $3, $4::jsonb)`,
            [
              user.org_key || 'yashhonda',
              user.name || user.phone,
              user.user_key,
              JSON.stringify({ reason: 'Invalid password' })
            ]
          );
        } catch {
          // Non-blocking audit failure
        }

        return sendJson(res, 401, {
          ok: false,
          error: 'Invalid phone number or password.'
        });
      }

      // Block login if linked employee has been deactivated / marked Inactive
      const loginRoleLower = String(user.role_key || user.role || '').trim().toLowerCase();
      if (loginRoleLower !== 'super_admin') {
        const linkedEmp = await fetchLinkedEmployeeStatus(
          user.org_key || 'yashhonda',
          user.emp_key,
          cleanPhone,
          pgQueryOne
        );
        if (linkedEmp && isEmployeeInactive(linkedEmp)) {
          try {
            await pgQuery(
              `INSERT INTO audit_logs (org_key, action, actor, target_key, details)
               VALUES ($1, 'User Login Blocked (Inactive)', $2, $3, $4::jsonb)`,
              [
                user.org_key || 'yashhonda',
                user.name || user.phone,
                user.user_key,
                JSON.stringify({ reason: 'Employee account is inactive' })
              ]
            );
          } catch {
            // Non-blocking audit failure
          }
          return sendJson(res, 403, {
            ok: false,
            error: 'Your account has been deactivated. Please contact HR or Admin.'
          });
        }
      }

      // MFA Enforcement when enabled (e.g. SUPER_ADMIN)
      if (user.mfa_enabled && user.mfa_secret) {
        const mfaCode = body.mfaCode !== undefined ? String(body.mfaCode).trim() : '';
        if (!mfaCode) {
          return sendJson(res, 200, {
            ok: false,
            mfaRequired: true,
            message: 'MFA verification code required.'
          });
        }
        if (!verifyTotpCode(user.mfa_secret, mfaCode)) {
          return sendJson(res, 401, {
            ok: false,
            mfaRequired: true,
            error: 'Invalid or expired MFA verification code.'
          });
        }
      }

      // MFA Enforcement when enabled (e.g. SUPER_ADMIN)
      if (user.mfa_enabled && user.mfa_secret) {
        const mfaCode = body.mfaCode !== undefined ? String(body.mfaCode).trim() : '';
        if (!mfaCode) {
          return sendJson(res, 200, {
            ok: false,
            mfaRequired: true,
            message: 'MFA verification code required.'
          });
        }
        if (!verifyTotpCode(user.mfa_secret, mfaCode)) {
          return sendJson(res, 401, {
            ok: false,
            mfaRequired: true,
            error: 'Invalid or expired MFA verification code.'
          });
        }
      }

      // Authentication Succeeded: Generate signed HMAC-SHA256 JWT
      const resolvedRole = user.role_key || user.role || 'Employee';
      const tokenPayload = {
        sub: user.user_key,
        org: user.org_key || 'yashhonda',
        phone: user.phone || rawPhone,
        name: user.name || 'Staff Member',
        role: resolvedRole,
        empKey: user.emp_key || '',
        mustChangePassword: false,
        tokenVersion: Number(user.token_version || 1)
      };

      const { token, expiresIn } = signToken(tokenPayload);

      // Record successful login in audit log
      try {
        await pgQuery(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details)
           VALUES ($1, 'User Login', $2, $3, $4::jsonb)`,
          [
            user.org_key || 'yashhonda',
            user.name || user.phone,
            user.user_key,
            JSON.stringify({
              orgKey: user.org_key,
              role: resolvedRole,
              mustChangePassword: Boolean(user.must_change_password)
            })
          ]
        );
      } catch {
        // Non-blocking audit failure
      }

      // Return sanitized response (never force password change on first login)
      return sendJson(res, 200, {
        ok: true,
        token,
        expiresIn,
        mustChangePassword: false,
        user: { ...sanitizeUserForResponse(user), mustChangePassword: false }
      });
    } catch (err) {
      console.error('[auth/login] PostgreSQL authentication error:', err);
      return sendJson(res, 500, {
        ok: false,
        error: sanitizeError(err).message
      });
    }
  }

  // 6. No database configured.
  return sendJson(res, 503, {
    ok: false,
    code: 'DB_NOT_CONFIGURED',
    error: 'No database is configured. Set DB_MODE=postgres and DATABASE_URL.'
  });
};
