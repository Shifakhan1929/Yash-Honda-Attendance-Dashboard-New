/**
 * Dedicated Platform Super Admin API (/api/super-admin)
 *
 * Strictly restricted to authenticated SUPER_ADMIN accounts.
 * Regular Admin, CEO, HR, and Employee roles are rejected with HTTP 403.
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, transaction: pgTransaction, getDatabaseMode } = require('../_lib/db');
const { authenticateToken, isSuperAdmin, invalidateOrgRbacCache } = require('../_lib/auth');
const { generateTotpSecret, hashPassword, encryptAdminViewPassword } = require('../_lib/security');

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
        pgQuery("SELECT org_key, label, locations, updated_at FROM organizations WHERE org_key NOT IN ('hairport', 'investment') ORDER BY org_key ASC"),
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

      const ownerRow = (adminsRes.rows || []).find(
        a => ['owner', 'ceo'].includes(String(a.role_key || a.role || '').trim().toLowerCase())
      ) || null;

      return sendJson(res, 200, {
        ok: true,
        profile: meRes || { user_key: authUser.userKey, name: authUser.name, phone: authUser.phone, mfa_enabled: false },
        owner: ownerRow,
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

    if (action === 'create_organization') {
      const label = String(body.label || body.name || '').trim();
      const rawKey = String(body.orgKey || label)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 40);

      if (!label || label.length < 2) {
        return sendJson(res, 400, { ok: false, error: 'Organization name must be at least 2 characters.' });
      }
      if (!rawKey) {
        return sendJson(res, 400, { ok: false, error: 'Valid organization key is required.' });
      }

      try {
        const existingOrg = await pgQueryOne('SELECT org_key FROM organizations WHERE org_key = $1 LIMIT 1', [rawKey]);
        if (existingOrg) {
          return sendJson(res, 409, { ok: false, error: `Organization "${rawKey}" already exists.` });
        }
        await pgQuery(
          `INSERT INTO organizations (org_key, label, locations, company_profile, updated_at)
           VALUES ($1, $2, '[]'::jsonb, '{}'::jsonb, NOW())`,
          [rawKey, label]
        );
        await pgQuery(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
           VALUES ('yashhonda', 'ORG_CREATED', $1, $2, $3::jsonb, NOW())`,
          [actor, rawKey, JSON.stringify({ label })]
        ).catch(() => {});

        return sendJson(res, 200, {
          ok: true,
          message: `Organization "${label}" added successfully.`,
          organization: { org_key: rawKey, label, locations: [] }
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: 'Failed to create organization: ' + err.message });
      }
    }

    if (action === 'edit_owner') {
      const ownerName = String(body.name || '').trim();
      const ownerPhone = String(body.phone || '').replace(/\D/g, '').slice(-10);
      const ownerPassword = body.password ? String(body.password).trim() : '';
      const targetUserKey = String(body.userKey || '').trim();

      if (!ownerName) {
        return sendJson(res, 400, { ok: false, error: 'Owner name is required.' });
      }
      if (!ownerPhone || ownerPhone.length < 10) {
        return sendJson(res, 400, { ok: false, error: 'A valid 10-digit mobile number is required for the Owner.' });
      }

      try {
        const existingOwner = targetUserKey
          ? await pgQueryOne('SELECT user_key, emp_key, org_key, phone FROM provisioned_users WHERE user_key = $1 LIMIT 1', [targetUserKey])
          : await pgQueryOne(
              `SELECT user_key, emp_key, org_key, phone FROM provisioned_users
               WHERE LOWER(COALESCE(role_key, role, '')) IN ('owner', 'ceo')
                 AND COALESCE(is_platform_super_admin, FALSE) = FALSE
               ORDER BY created_at ASC LIMIT 1`
            );

        if (!existingOwner) {
          return sendJson(res, 404, { ok: false, error: 'Owner account not found.' });
        }

        const dupPhone = await pgQueryOne(
          'SELECT user_key, name FROM provisioned_users WHERE phone = $1 AND user_key <> $2 LIMIT 1',
          [ownerPhone, existingOwner.user_key]
        );
        if (dupPhone) {
          return sendJson(res, 409, { ok: false, error: `Mobile number "${ownerPhone}" is already assigned to "${dupPhone.name}".` });
        }

        await pgQuery(
          `INSERT INTO roles (role_key, label, title, is_super_admin, is_immutable)
           VALUES ('Owner', 'Owner', 'Dealership Owner', FALSE, TRUE)
           ON CONFLICT (role_key) DO NOTHING`
        ).catch(() => {});

        if (ownerPassword) {
          const passwordHash = await hashPassword(ownerPassword);
          const encPass = encryptAdminViewPassword(ownerPassword);
          await pgQuery(
            `UPDATE provisioned_users
             SET name = $1, phone = $2, role = 'Owner', role_key = 'Owner',
                 password_hash = $3, password_value = $4, must_change_password = FALSE,
                 token_version = COALESCE(token_version, 1) + 1, updated_at = NOW()
             WHERE user_key = $5`,
            [ownerName, ownerPhone, passwordHash, encPass, existingOwner.user_key]
          );
        } else {
          await pgQuery(
            `UPDATE provisioned_users
             SET name = $1, phone = $2, role = 'Owner', role_key = 'Owner', updated_at = NOW()
             WHERE user_key = $3`,
            [ownerName, ownerPhone, existingOwner.user_key]
          );
        }

        if (existingOwner.emp_key) {
          await pgQuery(
            `UPDATE org_employees SET name = $1, phone = $2, updated_at = NOW() WHERE org_key = $3 AND emp_key = $4`,
            [ownerName, ownerPhone, existingOwner.org_key || 'yashhonda', existingOwner.emp_key]
          ).catch(() => {});
        }

        await pgQuery(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
           VALUES ('yashhonda', 'OWNER_PROFILE_UPDATED', $1, $2, $3::jsonb, NOW())`,
          [actor, existingOwner.user_key, JSON.stringify({ name: ownerName, phone: ownerPhone, passwordUpdated: Boolean(ownerPassword) })]
        ).catch(() => {});

        return sendJson(res, 200, {
          ok: true,
          message: `Owner profile updated to "${ownerName}" (${ownerPhone}).`
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: 'Failed to update Owner profile: ' + err.message });
      }
    }

    if (action === 'delete_settings') {
      try {
        const orgsRes = await pgQuery('SELECT org_key, company_profile FROM organizations');
        for (const orgRow of (orgsRes.rows || [])) {
          const prof = (orgRow.company_profile && typeof orgRow.company_profile === 'object')
            ? { ...orgRow.company_profile }
            : {};
          delete prof.attendance_rules;
          delete prof.rbac_matrix;
          delete prof.manager_scopes;
          delete prof.custom_groups;
          await pgQuery(
            `UPDATE organizations SET company_profile = $1::jsonb, updated_at = NOW() WHERE org_key = $2`,
            [JSON.stringify(prof), orgRow.org_key]
          );
          invalidateOrgRbacCache(orgRow.org_key);
        }

        await pgQuery(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
           VALUES ('yashhonda', 'DASHBOARD_SETTINGS_RESET', $1, 'SETTINGS_ONLY', $2::jsonb, NOW())`,
          [actor, JSON.stringify({ resetBy: authUser.userKey, resetAt: new Date().toISOString() })]
        ).catch(() => {});

        return sendJson(res, 200, {
          ok: true,
          message: 'Dashboard settings reset to defaults without deleting database operational records.'
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: 'Failed to delete settings: ' + err.message });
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
            'adms_command_queue',
            'adms_staging_users',
            'adms_sync_sessions',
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
                 locations = '[]'::jsonb,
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
