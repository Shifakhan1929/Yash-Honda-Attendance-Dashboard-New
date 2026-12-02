/**
 * Dedicated Platform Super Admin API (/api/super-admin)
 *
 * Strictly restricted to authenticated SUPER_ADMIN accounts.
 * Regular Admin, CEO, HR, and Employee roles are rejected with HTTP 403.
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, transaction: pgTransaction, getDatabaseMode } = require('../_lib/db');
const { authenticateToken, isSuperAdmin } = require('../_lib/auth');
const { generateTotpSecret } = require('../_lib/security');

module.exports = async function handler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  if (!isSuperAdmin(authUser)) {
    return sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: Platform Super Admin privileges are required.'
    });
  }

  if (getDatabaseMode() === 'mock') {
    return sendJson(res, 200, { ok: true, mock: true, organizations: [], admins: [], auditLogs: [] });
  }

  if (req.method === 'GET') {
    try {
      const [orgsRes, adminsRes, logsRes, meRes] = await Promise.all([
        pgQuery('SELECT org_key, label, locations, updated_at FROM organizations ORDER BY org_key ASC'),
        pgQuery(
          `SELECT user_key, org_key, name, phone, role, role_key, location, dept, desig, updated_at
           FROM provisioned_users
           WHERE LOWER(COALESCE(role_key, role, '')) IN ('admin', 'ceo', 'owner')
             AND COALESCE(is_platform_super_admin, FALSE) = FALSE
           ORDER BY org_key ASC, name ASC`
        ),
        pgQuery(
          `SELECT id, org_key, action, actor, target_key, details, created_at
           FROM audit_logs
           ORDER BY created_at DESC
           LIMIT 50`
        ),
        pgQueryOne(
          'SELECT user_key, name, phone, COALESCE(mfa_enabled, FALSE) AS mfa_enabled FROM provisioned_users WHERE user_key = $1 LIMIT 1',
          [authUser.userKey]
        )
      ]);

      return sendJson(res, 200, {
        ok: true,
        profile: meRes || { user_key: authUser.userKey, name: authUser.name, phone: authUser.phone, mfa_enabled: false },
        organizations: orgsRes.rows || [],
        admins: adminsRes.rows || [],
        auditLogs: logsRes.rows || []
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to load Super Admin overview: ' + err.message });
    }
  }

  if (req.method === 'POST') {
    let body;
    try {
      body = await parseRequestBody(req);
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
    }

    const action = String(body.action || '').trim();
    const actor = String(authUser.name || 'Super Admin').slice(0, 150);

    if (action === 'toggle_mfa') {
      const enable = Boolean(body.enable);
      if (enable) {
        const secret = generateTotpSecret();
        await pgQuery(
          'UPDATE provisioned_users SET mfa_enabled = TRUE, mfa_secret = $1, updated_at = NOW() WHERE user_key = $2',
          [secret, authUser.userKey]
        );
        await pgQuery(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
           VALUES ('yashhonda', 'SUPER_ADMIN_MFA_ENABLED', $1, $2, '{"mfaEnabled":true}'::jsonb, NOW())`,
          [actor, authUser.userKey]
        ).catch(() => {});
        return sendJson(res, 200, {
          ok: true,
          mfaEnabled: true,
          mfaSecret: secret,
          message: 'TOTP MFA enabled. Save the secret in your authenticator app.'
        });
      } else {
        await pgQuery(
          'UPDATE provisioned_users SET mfa_enabled = FALSE, mfa_secret = NULL, updated_at = NOW() WHERE user_key = $1',
          [authUser.userKey]
        );
        await pgQuery(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
           VALUES ('yashhonda', 'SUPER_ADMIN_MFA_DISABLED', $1, $2, '{"mfaEnabled":false}'::jsonb, NOW())`,
          [actor, authUser.userKey]
        ).catch(() => {});
        return sendJson(res, 200, { ok: true, mfaEnabled: false, message: 'MFA disabled.' });
      }
    }

    if (action === 'factory_reset') {
      const confirmText = String(body.confirmText || '').trim();
      if (confirmText !== 'RESET ALL DATA') {
        return sendJson(res, 400, {
          ok: false,
          error: 'Confirmation phrase "RESET ALL DATA" is required.'
        });
      }

      try {
        await pgTransaction(async (tx) => {
          const tablesToClear = [
            'employee_shift_schedules',
            'employee_shifts',
            'org_regularization_requests',
            'org_leave_requests',
            'attendance_monthly',
            'raw_biometric_punches',
            'dat_import_batches',
            'ingest_batches',
            'period_locks',
            'device_status_notes',
            'biometric_devices',
            'org_holidays',
            'org_exception_days',
            'org_employees',
            'audit_logs'
          ];

          for (const tbl of tablesToClear) {
            await tx.query(`DELETE FROM ${tbl}`).catch(() => {});
          }

          await tx.query('DELETE FROM org_shifts').catch(() => {});
          await tx.query(
            `DELETE FROM provisioned_users
             WHERE COALESCE(is_platform_super_admin, FALSE) = FALSE
               AND LOWER(COALESCE(role_key, role, '')) NOT IN ('super_admin', 'owner')`
          );
          await tx.query(
            `UPDATE organizations
             SET company_profile = '{}'::jsonb,
                 locations = '["Bigwing"]'::jsonb,
                 updated_at = NOW()`
          );
          await tx.query(
            `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
             VALUES ('yashhonda', 'FACTORY_RESET', $1, 'ALL_SYSTEM_DATA', $2::jsonb, NOW())`,
            [actor, JSON.stringify({ resetBy: authUser.userKey, resetAt: new Date().toISOString() })]
          );
        });

        return sendJson(res, 200, {
          ok: true,
          message: 'Factory reset complete. All operational data erased and settings restored to default.'
        });
      } catch (err) {
        return sendJson(res, 500, {
          ok: false,
          error: 'Factory reset failed: ' + err.message
        });
      }
    }

    return sendJson(res, 400, { ok: false, error: 'Unsupported Super Admin action.' });
  }

  res.setHeader('Allow', 'GET, POST');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
};
