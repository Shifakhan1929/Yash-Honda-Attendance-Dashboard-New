/**
 * RBAC Matrix & Manager Scope API Endpoint
 *
 * GET /api/rbac?orgKey=... - Fetch org-scoped RBAC matrix & manager scopes
 * PUT /api/rbac            - Persist org-scoped RBAC matrix & manager scopes to PostgreSQL
 */

const { sendJson, parseRequestBody } = require('./_lib/http');
const { queryOne: pgQueryOne, query: pgQuery, getDatabaseMode } = require('./_lib/db');
const {
  authenticateToken,
  enforceOrgAccess,
  checkPermission,
  SOVEREIGN_ROLES,
  getDefaultRbacObject,
  loadOrgRbacConfig,
  invalidateOrgRbacCache
} = require('./_lib/auth');
const { isDemoUser } = require('./_lib/demo-sandbox');

function sanitizeRbacMatrix(rawMatrix, currentMatrix = null, canToggleAdminDelete = false) {
  const defaults = getDefaultRbacObject();
  const existingAdminDelete = Boolean(currentMatrix?.Admin?.admin_canDelete);
  const requestedAdminDelete = rawMatrix?.Admin && typeof rawMatrix.Admin === 'object'
    ? Boolean(rawMatrix.Admin.admin_canDelete)
    : existingAdminDelete;

  const cleaned = {
    Owner: { all: true },
    Admin: {
      all: true,
      admin_canDelete: canToggleAdminDelete ? requestedAdminDelete : existingAdminDelete
    },
    Manager: { ...(defaults.Manager || {}) },
    Employee: { ...(defaults.Employee || {}) }
  };

  if (rawMatrix && typeof rawMatrix === 'object') {
    for (const [roleKey, perms] of Object.entries(rawMatrix)) {
      if (['Admin', 'Owner', 'Employee', 'CEO', 'HR', 'Finance', 'Auditor', 'SUPER_ADMIN'].includes(roleKey)) continue;
      if (!perms || typeof perms !== 'object') continue;
      const roleObj = {};
      for (const [permKey, val] of Object.entries(perms)) {
        roleObj[permKey] = Boolean(val);
      }
      cleaned[roleKey] = roleObj;
    }
  }

  return cleaned;
}

module.exports = async function handler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  if (req.method === 'GET') {
    try {
      const targetOrg = (req.query && req.query.orgKey) ? req.query.orgKey : authUser.orgKey;
      const orgKey = enforceOrgAccess(req, res, targetOrg);
      if (!orgKey) return;

      if (isDemoUser(authUser)) {
        return sendJson(res, 200, {
          ok: true,
          demoSandbox: true,
          orgKey,
          rbacMatrix: getDefaultRbacObject(),
          managerScopes: {}
        });
      }

      const config = await loadOrgRbacConfig(orgKey);
      return sendJson(res, 200, {
        ok: true,
        orgKey,
        rbacMatrix: config.matrix,
        managerScopes: config.managerScopes || {}
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to load RBAC configuration: ' + err.message });
    }
  }

  if (req.method === 'PUT') {
    try {
      const body = await parseRequestBody(req);
      const targetOrg = body.orgKey || (req.query && req.query.orgKey) || authUser.orgKey;
      const orgKey = enforceOrgAccess(req, res, targetOrg);
      if (!orgKey) return;

      if (isDemoUser(authUser)) {
        return sendJson(res, 200, {
          ok: true,
          demoSandbox: true,
          orgKey,
          rbacMatrix: getDefaultRbacObject(),
          managerScopes: {}
        });
      }

      const roleLower = String(authUser.role || '').toLowerCase();
      if (!SOVEREIGN_ROLES.has(roleLower)) {
        if (!checkPermission(req, res, 'accessMgt_editRbac')) return;
      }

      const current = await loadOrgRbacConfig(orgKey);
      const canToggleAdminDelete = ['super_admin', 'owner', 'ceo'].includes(roleLower);
      const nextMatrix = body.rbacMatrix
        ? sanitizeRbacMatrix(body.rbacMatrix, current.matrix, canToggleAdminDelete)
        : current.matrix;
      const nextScopes = (body.managerScopes && typeof body.managerScopes === 'object')
        ? body.managerScopes
        : (current.managerScopes || {});

      if (getDatabaseMode() === 'postgres') {
        const orgRow = await pgQueryOne(
          'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
          [orgKey]
        );
        const existingProfile = (orgRow && orgRow.company_profile && typeof orgRow.company_profile === 'object')
          ? orgRow.company_profile
          : {};

        const updatedProfile = {
          ...existingProfile,
          rbac_matrix: nextMatrix,
          manager_scopes: nextScopes
        };

        await pgQuery(
          `UPDATE organizations
           SET company_profile = $1::jsonb,
               updated_at = CURRENT_TIMESTAMP
           WHERE org_key = $2`,
          [JSON.stringify(updatedProfile), orgKey]
        );

        await pgQuery(
          `INSERT INTO audit_logs (
             org_key, actor_user_key, actor_role, action_type, target_entity, details_json
           )
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            orgKey,
            authUser.userKey || 'ADMIN',
            authUser.role || 'Admin',
            'RBAC_MATRIX_UPDATED',
            orgKey,
            JSON.stringify({
              updatedBy: authUser.name || authUser.userKey,
              updatedAt: new Date().toISOString()
            })
          ]
        );
      }

      invalidateOrgRbacCache(orgKey);

      return sendJson(res, 200, {
        ok: true,
        orgKey,
        rbacMatrix: nextMatrix,
        managerScopes: nextScopes,
        message: 'Role-Based Access Control matrix saved to PostgreSQL.'
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to save RBAC configuration: ' + err.message });
    }
  }

  res.setHeader('Allow', 'GET, PUT');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
};
