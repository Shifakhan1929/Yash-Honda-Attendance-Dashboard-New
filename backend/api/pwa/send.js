const crypto = require('crypto');
const { sendJson, parseRequestBody } = require('../_lib/http');
const { getDatabaseMode, query, queryOne } = require('../_lib/db');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES, hasPermission, loadOrgRbacConfig } = require('../_lib/auth');
const { sendPushToOrgAudience, personalizeMessageForRecipient } = require('../_lib/push-notifications');
const { recordEmployeeNotification } = require('../_lib/employee-notifications');

async function canSendAdminPush(authUser, orgKey) {
  const roleLower = String(authUser.role || '').trim().toLowerCase();
  if (SOVEREIGN_ROLES.has(roleLower)) return true;
  if (getDatabaseMode() === 'postgres') {
    const orgRbac = await loadOrgRbacConfig(orgKey).catch(() => null);
    if (hasPermission(authUser.role, 'setupHub', orgRbac)) return true;
  }
  return false;
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. POST is required.' });
  }

  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  try {
    const body = await parseRequestBody(req).catch(() => ({}));
    const orgKey = (body && body.orgKey) || authUser.orgKey || 'yashhonda';
    if (!enforceOrgAccess(req, res, orgKey)) return;

    const authorized = await canSendAdminPush(authUser, orgKey);
    if (!authorized) {
      return sendJson(res, 403, {
        ok: false,
        error: 'Forbidden: Only authorized Admins or Owners can send Web Push announcements or test notifications.'
      });
    }

    const isTest = Boolean(body && body.isTest);
    const targetType = String((body && body.targetType) || (isTest ? 'self' : 'all')).trim().toLowerCase();
    const allowedTargets = new Set(['self', 'all', 'admins', 'employee', 'role', 'dept', 'location', 'user']);
    if (!allowedTargets.has(targetType)) {
      return sendJson(res, 400, { ok: false, error: 'Invalid targetType specified.' });
    }

    const title = String((body && body.title) || (isTest ? 'Test Notification — Yash Honda Attendance' : '')).trim();
    const messageBody = String((body && body.body) || (isTest ? 'Web Push notifications are configured and working on this device.' : '')).trim();

    if (!title || !messageBody) {
      return sendJson(res, 400, { ok: false, error: 'Notification title and body message are required.' });
    }

    const targetEmpKey = body && body.targetEmpKey ? String(body.targetEmpKey).trim() : null;
    const targetRole = body && body.targetRole ? String(body.targetRole).trim() : null;
    const targetDept = body && body.targetDept ? String(body.targetDept).trim() : null;
    const targetLocation = body && body.targetLocation ? String(body.targetLocation).trim() : null;
    const targetUserKey = targetType === 'self'
      ? authUser.userKey
      : (body && body.targetUserKey ? String(body.targetUserKey).trim() : null);

    if (targetType === 'user' && !targetUserKey) {
      return sendJson(res, 400, { ok: false, error: 'targetUserKey is required when targeting a specific user.' });
    }
    if (targetType === 'employee' && !targetEmpKey) {
      return sendJson(res, 400, { ok: false, error: 'targetEmpKey is required when targeting an employee.' });
    }
    if (targetType === 'role' && !targetRole) {
      return sendJson(res, 400, { ok: false, error: 'targetRole is required when targeting a role.' });
    }
    if (targetType === 'dept' && !targetDept) {
      return sendJson(res, 400, { ok: false, error: 'targetDept is required when targeting a department.' });
    }
    if (targetType === 'location' && !targetLocation) {
      return sendJson(res, 400, { ok: false, error: 'targetLocation is required when targeting a location.' });
    }

    const targetUrl = (body && body.url) || '/';
    const requireInteraction = Boolean(body && body.requireInteraction);
    const personalize = Boolean(body && body.personalize);

    const result = await sendPushToOrgAudience({
      orgKey,
      targetType,
      targetEmpKey,
      targetRole,
      targetDept,
      targetLocation,
      targetUserKey,
      respectSkipSundays: !isTest && body.respectSkipSundays !== false,
      personalize: !isTest && personalize,
      payload: {
        title,
        body: messageBody,
        url: targetUrl,
        tag: isTest ? 'yash-honda-admin-test' : `yash-honda-announcement-${Date.now()}`,
        renotify: true,
        requireInteraction,
        data: {
          type: isTest ? 'admin_test' : 'admin_announcement',
          sentBy: authUser.name || authUser.userKey
        }
      }
    });

    const eventKey = `pwa_send:${Date.now()}:${crypto.randomBytes(4).toString('hex')}`;
    const actorName = String(authUser.name || authUser.userKey || 'Admin').slice(0, 100);

    if (targetType === 'employee' || targetType === 'user' || targetType === 'self') {
      let histTitle = title;
      let histBody = messageBody;
      const shouldPersonalizeHistory = !isTest && (personalize || /\{(?:name|greeting)\}|\{\{(?:name|greeting)\}\}/i.test(`${title} ${messageBody}`));
      if (shouldPersonalizeHistory) {
        let recipientName = targetType === 'self' ? (authUser.name || '') : '';
        if (!recipientName && getDatabaseMode() === 'postgres') {
          if (targetType === 'employee' && targetEmpKey) {
            const empRow = await queryOne(
              'SELECT name FROM org_employees WHERE org_key = $1 AND emp_key = $2 LIMIT 1',
              [orgKey.toLowerCase(), targetEmpKey]
            ).catch(() => null);
            if (empRow && empRow.name) recipientName = empRow.name;
          } else if (targetUserKey) {
            const uRow = await queryOne(
              'SELECT name FROM provisioned_users WHERE org_key = $1 AND user_key = $2 LIMIT 1',
              [orgKey.toLowerCase(), targetUserKey]
            ).catch(() => null);
            if (uRow && uRow.name) recipientName = uRow.name;
          }
        }
        const resolved = personalizeMessageForRecipient({
          title: histTitle,
          body: histBody,
          userName: recipientName || 'Team Member',
          autoPrefix: true
        });
        histTitle = resolved.title;
        histBody = resolved.body;
      }

      await recordEmployeeNotification({
        orgKey,
        empKey: targetType === 'employee' ? targetEmpKey : '',
        userKey: targetType === 'user' || targetType === 'self' ? targetUserKey : '',
        channel: 'push',
        category: isTest ? 'test' : 'announcement',
        eventKey,
        title: histTitle.slice(0, 180),
        body: histBody.slice(0, 1000),
        actor: actorName,
        status: result.sent > 0 ? 'Delivered' : (result.attempted === 0 ? 'Logged' : 'Failed'),
        meta: { targetType, url: targetUrl }
      });
    }

    if (getDatabaseMode() === 'postgres') {
      await query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, $2, $3, 'pwa_push', $4::jsonb, NOW())`,
        [
          orgKey,
          isTest ? 'PWA_PUSH_TEST_SENT' : 'PWA_PUSH_ANNOUNCEMENT_SENT',
          actorName,
          JSON.stringify({
            eventKey,
            title: title.slice(0, 120),
            body: messageBody.slice(0, 500),
            targetType,
            targetEmpKey: targetEmpKey || undefined,
            targetRole: targetRole || undefined,
            targetDept: targetDept || undefined,
            targetLocation: targetLocation || undefined,
            targetUserKey: targetUserKey || undefined,
            url: targetUrl,
            requireInteraction,
            attempted: result.attempted,
            sent: result.sent,
            failed: result.failed,
            cleanedUp: result.cleanedUp
          })
        ]
      ).catch(() => {});
    }

    return sendJson(res, 200, {
      ok: result.ok !== false,
      error: result.error || undefined,
      attempted: result.attempted,
      sent: result.sent,
      failed: result.failed,
      cleanedUp: result.cleanedUp,
      message: result.attempted === 0
        ? 'No active PWA push subscriptions matched the selected recipient.'
        : undefined
    });
  } catch (err) {
    console.error('[api/pwa/send POST] Error:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to dispatch Web Push notification.' });
  }
};
