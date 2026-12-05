/**
 * Attendance Rules Configuration API Endpoint
 *
 * Implements:
 * - GET /api/rules  - Retrieve authoritative attendance rules for organization
 * - PUT /api/rules  - Update organization attendance rules (requires rules_edit / Admin / CEO / HR)
 */

const { sendJson, parseRequestBody } = require('./_lib/http');
const { getDatabaseMode } = require('./_lib/db');
const { authenticateToken, checkPermission, enforceOrgAccess, hasPermission, POWER_ROLES, SOVEREIGN_ROLES } = require('./_lib/auth');
const { getOrgAttendanceRules, saveOrgAttendanceRules } = require('./_lib/rules');
const { broadcastToOrg } = require('./_lib/ws-server');

module.exports = async function handler(req, res) {
  // 1. Authenticate Token
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const userRoleLower = authUser.role.toLowerCase();

  // Resolve target organization
  let orgKey = authUser.orgKey || 'yashhonda';
  const queryOrg = req.query && req.query.orgKey ? String(req.query.orgKey).trim().toLowerCase() : null;

  if (queryOrg) {
    if (SOVEREIGN_ROLES.has(userRoleLower)) {
      orgKey = queryOrg;
    } else {
      if (!enforceOrgAccess(req, res, queryOrg)) return;
    }
  }

  // 2. Handle GET /api/rules
  if (req.method === 'GET') {
    if (!checkPermission(req, res, 'rules_view') && !checkPermission(req, res, 'rulesConfig')) {
      return;
    }

    const rules = await getOrgAttendanceRules(orgKey);
    return sendJson(res, 200, {
      ok: true,
      orgKey,
      rules
    });
  }

  // 3. Handle PUT /api/rules
  if (req.method === 'PUT') {
    // Only authorized roles (Admin, CEO, HR or roles with rules_edit) may update rules
    if (!POWER_ROLES.has(userRoleLower) && !hasPermission(authUser.role, 'rules_edit')) {
      return sendJson(res, 403, {
        ok: false,
        error: 'Forbidden: Insufficient permissions to modify organization attendance rules.'
      });
    }

    const body = await parseRequestBody(req).catch(() => ({}));
    if (body.orgKey && SOVEREIGN_ROLES.has(userRoleLower)) {
      orgKey = String(body.orgKey).trim().toLowerCase();
    }

    const updatedRulesPayload = body.rules || body;
    if (typeof updatedRulesPayload !== 'object' || Array.isArray(updatedRulesPayload)) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Invalid payload: rules must be an object of key-value pairs.'
      });
    }

    if (updatedRulesPayload.singlePunchPolicy !== undefined) {
      const spp = String(updatedRulesPayload.singlePunchPolicy).trim().toUpperCase();
      if (!['P', 'HD', 'A', 'MP'].includes(spp)) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Invalid singlePunchPolicy. Must be one of: MP, P, HD, A.'
        });
      }
      updatedRulesPayload.singlePunchPolicy = spp;
    }

    const actor = String(authUser.name || authUser.phone || 'Admin').slice(0, 100);
    const savedRules = await saveOrgAttendanceRules(orgKey, updatedRulesPayload, actor);

    broadcastToOrg(orgKey, { type: 'RULES_UPDATED', resource: 'rules', actor });

    return sendJson(res, 200, {
      ok: true,
      message: 'Attendance rules updated successfully.',
      orgKey,
      rules: savedRules
    });
  }

  res.setHeader('Allow', 'GET, PUT');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed. GET and PUT are supported.' });
};
