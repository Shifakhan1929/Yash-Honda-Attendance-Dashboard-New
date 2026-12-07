const { sendJson, parseRequestBody } = require('../_lib/http');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES } = require('../_lib/auth');
const { sendPushToOrgAudience } = require('../_lib/push-notifications');
const { broadcastToOrg } = require('../_lib/ws-server');

let currentVersionState = {
  version: process.env.PWA_APP_VERSION || '2.0.0',
  updatedAt: new Date().toISOString(),
  updatedBy: 'system'
};

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      version: currentVersionState.version,
      updatedAt: currentVersionState.updatedAt
    });
  }

  if (req.method === 'POST') {
    const authUser = await authenticateToken(req, res);
    if (!authUser) return;

    const roleLower = String(authUser.role || '').trim().toLowerCase();
    if (!SOVEREIGN_ROLES.has(roleLower)) {
      return sendJson(res, 403, {
        ok: false,
        error: 'Forbidden: Only Admin or Owner may publish a PWA update signal.'
      });
    }

    try {
      const body = await parseRequestBody(req).catch(() => ({}));
      const orgKey = (body && body.orgKey) || authUser.orgKey || 'yashhonda';
      if (!enforceOrgAccess(req, res, orgKey)) return;

      const parts = String(currentVersionState.version).split('.').map((n) => parseInt(n, 10) || 0);
      const nextDefaultVersion = `${parts[0] || 2}.${parts[1] || 0}.${(parts[2] || 0) + 1}`;
      const nextVersion = (body && body.version) ? String(body.version).trim().slice(0, 32) : nextDefaultVersion;

      currentVersionState = {
        version: nextVersion,
        updatedAt: new Date().toISOString(),
        updatedBy: authUser.name || authUser.userKey || 'Admin'
      };

      try {
        broadcastToOrg(orgKey, {
          type: 'APP_VERSION_UPDATED',
          version: currentVersionState.version,
          timestamp: Date.now()
        });
      } catch {}

      let pushResult = null;
      if (body && body.notifyPush) {
        pushResult = await sendPushToOrgAudience({
          orgKey,
          targetType: 'all',
          respectSkipSundays: false,
          payload: {
            title: 'App Update Available',
            body: `Yash Honda Attendance v${currentVersionState.version} is ready. Tap to reload.`,
            url: '/?pwa_refresh=1',
            tag: 'yash-honda-app-update',
            renotify: true,
            data: { type: 'app_update', version: currentVersionState.version }
          }
        }).catch(() => null);
      }

      return sendJson(res, 200, {
        ok: true,
        version: currentVersionState.version,
        updatedAt: currentVersionState.updatedAt,
        pushResult
      });
    } catch (err) {
      console.error('[api/pwa/version POST] Error:', err);
      return sendJson(res, 500, { ok: false, error: 'Failed to update PWA version signal.' });
    }
  }

  res.setHeader('Allow', 'GET, POST, OPTIONS');
  return sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed.` });
};
