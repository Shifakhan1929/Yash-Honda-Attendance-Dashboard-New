/**
 * Employee Notification History API Handler
 *
 * Route: /api/employee/notifications
 * - GET:  Return chronological notification history (Push, WhatsApp, Announcements) + unread count
 *         for the authenticated employee (or specified ?empKey= when invoked by Admin/Owner preview).
 * - POST: { action: 'mark_read' } updates last_seen_at for the employee's own inbox.
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES } = require('../_lib/auth');
const {
  resolveTargetEmployeeForHistory,
  listEmployeeNotifications,
  markEmployeeNotificationsRead
} = require('../_lib/employee-notifications');
const {
  isDemoUser,
  buildDemoNotificationsPayload,
  DEMO_EMP_KEY
} = require('../_lib/demo-sandbox');

function isAdminOrOwner(authUser) {
  const roleLower = String((authUser && authUser.role) || '').trim().toLowerCase();
  return SOVEREIGN_ROLES.has(roleLower);
}

function matchesOwnIdentity(authUser, requestedEmpKey) {
  const req = String(requestedEmpKey || '').trim().toLowerCase();
  if (!req) return true;
  const ownEmp = String(authUser?.empKey || '').trim().toLowerCase();
  const ownPunch = String(authUser?.punch || '').trim().toLowerCase();
  return (ownEmp && req === ownEmp) || (ownPunch && (req === ownPunch || req === `punc_${ownPunch}`));
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  if (req.method === 'GET') {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const orgKey = String(url.searchParams.get('orgKey') || authUser.orgKey || 'yashhonda').trim().toLowerCase();
      if (!enforceOrgAccess(req, res, orgKey)) return;

      if (isDemoUser(authUser)) {
        return sendJson(res, 200, buildDemoNotificationsPayload(orgKey));
      }

      const requestedEmpKey = url.searchParams.get('empKey') ? String(url.searchParams.get('empKey')).trim() : '';
      const limit = Number(url.searchParams.get('limit')) || 50;

      if (requestedEmpKey && !isAdminOrOwner(authUser) && !matchesOwnIdentity(authUser, requestedEmpKey)) {
        return sendJson(res, 403, {
          ok: false,
          error: 'Forbidden: Employees can only view their own notification history.'
        });
      }

      const effectiveReqEmp = isAdminOrOwner(authUser) && requestedEmpKey ? requestedEmpKey : null;
      const target = await resolveTargetEmployeeForHistory({
        orgKey,
        authUser,
        requestedEmpKey: effectiveReqEmp
      });

      const history = await listEmployeeNotifications({
        orgKey,
        empKey: target.empKey,
        userKey: target.userKey,
        phone: target.phone,
        dept: target.dept,
        loc: target.loc,
        role: target.role,
        limit
      });

      return sendJson(res, 200, {
        ok: true,
        orgKey,
        empKey: target.empKey,
        ...history
      });
    } catch (err) {
      console.error('[api/employee/notifications GET] Error:', err);
      return sendJson(res, 500, { ok: false, error: 'Failed to load notification history.' });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await parseRequestBody(req).catch(() => ({}));
      const orgKey = String((body && body.orgKey) || authUser.orgKey || 'yashhonda').trim().toLowerCase();
      if (!enforceOrgAccess(req, res, orgKey)) return;

      const action = String((body && body.action) || 'mark_read').trim().toLowerCase();
      if (action !== 'mark_read') {
        return sendJson(res, 400, { ok: false, error: 'Unsupported notification action.' });
      }

      if (isDemoUser(authUser)) {
        return sendJson(res, 200, {
          ok: true,
          demoSandbox: true,
          orgKey,
          empKey: DEMO_EMP_KEY,
          lastSeenAt: new Date().toISOString()
        });
      }

      const requestedEmpKey = body && body.empKey ? String(body.empKey).trim() : '';
      if (requestedEmpKey && !isAdminOrOwner(authUser) && !matchesOwnIdentity(authUser, requestedEmpKey)) {
        return sendJson(res, 403, {
          ok: false,
          error: 'Forbidden: Employees can only mark their own notifications as read.'
        });
      }

      // If an Admin/Owner is previewing a different employee's portal, avoid mutating that employee's unread state
      if (requestedEmpKey && isAdminOrOwner(authUser) && !matchesOwnIdentity(authUser, requestedEmpKey)) {
        return sendJson(res, 200, { ok: true, previewOnly: true });
      }

      const target = await resolveTargetEmployeeForHistory({ orgKey, authUser });
      const resRead = await markEmployeeNotificationsRead({
        orgKey,
        empKey: target.empKey,
        userKey: target.userKey || authUser.userKey
      });

      return sendJson(res, 200, {
        ok: true,
        orgKey,
        empKey: target.empKey,
        lastSeenAt: resRead.lastSeenAt
      });
    } catch (err) {
      console.error('[api/employee/notifications POST] Error:', err);
      return sendJson(res, 500, { ok: false, error: 'Failed to update notification read status.' });
    }
  }

  res.setHeader('Allow', 'GET, POST, OPTIONS');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
};
