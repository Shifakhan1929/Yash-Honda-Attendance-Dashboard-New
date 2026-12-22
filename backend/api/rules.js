/**
 * Attendance Rules Configuration API Endpoint
 *
 * Implements:
 * - GET /api/rules  - Retrieve authoritative attendance rules for organization
 * - PUT /api/rules  - Update organization attendance rules (requires rules_edit / Admin / CEO / HR)
 */

const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, getDatabaseMode } = require('./_lib/db');
const { authenticateToken, checkPermission, enforceOrgAccess, hasPermission, POWER_ROLES, SOVEREIGN_ROLES } = require('./_lib/auth');
const { getOrgAttendanceRules, saveOrgAttendanceRules } = require('./_lib/rules');
const { reconcileEmployeeAttendanceHistory } = require('./_lib/reconciliation-service');
const { broadcastToOrg } = require('./_lib/ws-server');
const { isDemoUser, DEMO_RULES } = require('./_lib/demo-sandbox');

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
  // Any authenticated user in the organization (including employees on ESS/mobile)
  // must be able to read their org's attendance rules so grace thresholds and
  // status labels stay in sync with the backend and Admin Muster view.
  // Modifying rules (PUT) remains restricted to authorized roles below.
  if (req.method === 'GET') {
    if (isDemoUser(authUser)) {
      return sendJson(res, 200, {
        ok: true,
        demoSandbox: true,
        orgKey,
        rules: DEMO_RULES
      });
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

    if (updatedRulesPayload.singlePunchPastDayPolicy !== undefined) {
      const sppd = String(updatedRulesPayload.singlePunchPastDayPolicy).trim().toUpperCase();
      if (!['P', 'HD', 'A', 'MP'].includes(sppd)) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Invalid singlePunchPastDayPolicy. Must be one of: MP, P, HD, A.'
        });
      }
      updatedRulesPayload.singlePunchPastDayPolicy = sppd;
    }

    if (updatedRulesPayload.duplicatePunchMinutes !== undefined) {
      const dpm = Number(updatedRulesPayload.duplicatePunchMinutes);
      if (!Number.isFinite(dpm) || dpm < 1 || dpm > 60) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Invalid duplicatePunchMinutes. Must be between 1 and 60 minutes.'
        });
      }
      updatedRulesPayload.duplicatePunchMinutes = Math.round(dpm);
    }

    const actor = String(authUser.name || authUser.phone || 'Admin').slice(0, 100);
    const savedRules = await saveOrgAttendanceRules(orgKey, updatedRulesPayload, actor);

    // Recalculate attendance records for all org employees so updated rules reflect immediately
    let recalcSummary = null;
    if (getDatabaseMode() === 'postgres') {
      try {
        const empRes = await pgQuery('SELECT emp_key FROM org_employees WHERE org_key = $1', [orgKey]);
        const empKeys = (empRes.rows || []).map(r => r.emp_key).filter(Boolean);
        if (empKeys.length > 0) {
          recalcSummary = await reconcileEmployeeAttendanceHistory({
            orgKey,
            empKeys,
            effectiveFromToday: false,
            actor
          });
        }
      } catch (recalcErr) {
        console.warn('[rules] Non-fatal attendance recalculation warning:', recalcErr.message);
      }
    }

    broadcastToOrg(orgKey, { type: 'RULES_UPDATED', resource: 'rules', actor });
    broadcastToOrg(orgKey, { type: 'ROSTER_UPDATED', reason: 'rules_updated', actor });

    return sendJson(res, 200, {
      ok: true,
      message: 'Attendance rules updated and applied to attendance records.',
      orgKey,
      rules: savedRules,
      recalculated: recalcSummary ? { employeesUpdated: recalcSummary.employeesUpdated || 0, reconciledPunches: recalcSummary.reconciledPunches || 0 } : null
    });
  }

  res.setHeader('Allow', 'GET, PUT');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed. GET and PUT are supported.' });
};
