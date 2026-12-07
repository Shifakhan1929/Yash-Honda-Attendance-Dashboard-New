/**
 * PWA Notification Centre API Handler
 *
 * Route: /api/pwa/notifications
 * Strict Admin/Owner governance (SOVEREIGN_ROLES only):
 * - GET:  Fetch Notification Centre rules, schedule, and recent push logs.
 * - PUT:  Update criteria toggles, streak threshold, admin alerts, and/or trigger schedule.
 * - POST: Trigger manual 'Send Now' for a specific criterion or fetch fresh logs.
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES } = require('../_lib/auth');
const {
  CRITERIA_KEYS,
  getNotificationSettings,
  saveNotificationSettings,
  listRecentPushLogs,
  evaluateAndDispatchCriterion
} = require('../_lib/notification-centre');

function isAdminOrOwner(authUser) {
  const roleLower = String((authUser && authUser.role) || '').trim().toLowerCase();
  return SOVEREIGN_ROLES.has(roleLower);
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  if (!isAdminOrOwner(authUser)) {
    return sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: Only Admin or Owner accounts can access Notification Centre rules and controls.'
    });
  }

  if (req.method === 'GET') {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const orgKey = (url.searchParams.get('orgKey') || authUser.orgKey || 'yashhonda').trim().toLowerCase();
      if (!enforceOrgAccess(req, res, orgKey)) return;

      const settings = await getNotificationSettings(orgKey);
      const logs = await listRecentPushLogs(orgKey, 20);
      return sendJson(res, 200, { ok: true, orgKey, settings, logs });
    } catch (err) {
      console.error('[api/pwa/notifications GET] Error:', err);
      return sendJson(res, 500, { ok: false, error: 'Failed to load Notification Centre settings.' });
    }
  }

  if (req.method === 'PUT' || req.method === 'PATCH') {
    try {
      const body = await parseRequestBody(req).catch(() => ({}));
      const orgKey = String((body && body.orgKey) || authUser.orgKey || 'yashhonda').trim().toLowerCase();
      if (!enforceOrgAccess(req, res, orgKey)) return;

      const patch = {};
      if (body && body.criteria && typeof body.criteria === 'object') patch.criteria = body.criteria;
      if (body && body.adminAlerts && typeof body.adminAlerts === 'object') patch.adminAlerts = body.adminAlerts;
      if (body && body.schedule && typeof body.schedule === 'object') patch.schedule = body.schedule;

      const actor = String(authUser.name || authUser.userKey || 'Admin').slice(0, 100);
      const settings = await saveNotificationSettings(orgKey, patch, actor);
      const logs = await listRecentPushLogs(orgKey, 20);

      return sendJson(res, 200, {
        ok: true,
        orgKey,
        settings,
        logs,
        message: 'Notification Centre configuration saved.'
      });
    } catch (err) {
      console.error('[api/pwa/notifications PUT] Error:', err);
      return sendJson(res, 500, { ok: false, error: 'Failed to save Notification Centre configuration.' });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await parseRequestBody(req).catch(() => ({}));
      const orgKey = String((body && body.orgKey) || authUser.orgKey || 'yashhonda').trim().toLowerCase();
      if (!enforceOrgAccess(req, res, orgKey)) return;

      const action = String((body && body.action) || 'send_criterion').trim();
      if (action === 'send_criterion') {
        const criterion = String((body && body.criterion) || '').trim();
        if (!CRITERIA_KEYS.includes(criterion)) {
          return sendJson(res, 400, { ok: false, error: 'Valid criterion key is required.' });
        }

        const actor = String(authUser.name || authUser.userKey || 'Admin').slice(0, 100);
        const result = await evaluateAndDispatchCriterion({
          orgKey,
          criterion,
          mode: 'manual',
          actor,
          targetDateIso: body && body.dateIso ? String(body.dateIso).trim() : null
        });
        const logs = await listRecentPushLogs(orgKey, 20);

        return sendJson(res, 200, {
          ...result,
          logs
        });
      }

      return sendJson(res, 400, { ok: false, error: 'Unsupported action for Notification Centre.' });
    } catch (err) {
      console.error('[api/pwa/notifications POST] Error:', err);
      return sendJson(res, 500, { ok: false, error: 'Failed to execute Notification Centre action.' });
    }
  }

  res.setHeader('Allow', 'GET, PUT, PATCH, POST, OPTIONS');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
};
