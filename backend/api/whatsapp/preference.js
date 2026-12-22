const { sendJson, parseRequestBody } = require('../_lib/http');
const { getDatabaseMode, queryOne } = require('../_lib/db');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES, hasPermission, loadOrgRbacConfig } = require('../_lib/auth');
const { resolveAuthoritativeEmployee } = require('../_lib/employee-status');
const { isDemoUser } = require('../_lib/demo-sandbox');
const {
  authorizeWhatsAppRequest,
  getBridgeConfig,
  normalizePhoneDigits,
  getEmployeeWhatsAppPreference,
  setEmployeeWhatsAppPreference,
  listOrgWhatsAppSubscribers
} = require('../_lib/whatsapp-bridge');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  try {
    if (req.method === 'GET') {
      const url = new URL(req.url || '/', 'http://localhost');
      const scope = String(url.searchParams.get('scope') || 'own').trim().toLowerCase();

      if (scope === 'org') {
        const auth = await authorizeWhatsAppRequest(req, res, {
          requireEdit: false,
          requestedOrgKey: url.searchParams.get('orgKey')
        });
        if (!auth) return;

        const subscribers = await listOrgWhatsAppSubscribers(auth.orgKey);
        const activeCount = subscribers.filter((s) => s.enabled).length;
        const optedOutCount = subscribers.filter((s) => s.optedOut).length;
        const missingPhoneCount = subscribers.filter((s) => !s.hasPhone).length;

        return sendJson(res, 200, {
          ok: true,
          scope: 'org',
          orgKey: auth.orgKey,
          subscribers,
          activeCount,
          optedOutCount,
          missingPhoneCount
        });
      }

      const authUser = await authenticateToken(req, res);
      if (!authUser) return;

      const orgKey = String(url.searchParams.get('orgKey') || authUser.orgKey || 'yashhonda').trim().toLowerCase();
      if (!enforceOrgAccess(req, res, orgKey)) return;

      if (isDemoUser(authUser)) {
        return sendJson(res, 200, {
          ok: true,
          demoSandbox: true,
          scope: 'own',
          orgKey,
          empKey: authUser.empKey || 'demo_9999',
          bridgeConfigured: false,
          enabled: false,
          optedOut: false
        });
      }

      const resolved = await resolveAuthoritativeEmployee(orgKey, authUser, { getDatabaseMode, queryOne });
      const pref = await getEmployeeWhatsAppPreference({
        orgKey,
        userKey: authUser.userKey,
        empKey: resolved.empKey || '',
        phone: resolved.phone || authUser.phone || ''
      });

      return sendJson(res, 200, {
        ok: true,
        scope: 'own',
        orgKey,
        empKey: resolved.empKey || '',
        bridgeConfigured: getBridgeConfig().configured,
        ...pref
      });
    }

    if (req.method === 'PUT' || req.method === 'POST') {
      const authUser = await authenticateToken(req, res);
      if (!authUser) return;

      const body = await parseRequestBody(req).catch(() => ({}));
      const orgKey = String((body && body.orgKey) || authUser.orgKey || 'yashhonda').trim().toLowerCase();
      if (!enforceOrgAccess(req, res, orgKey)) return;

      const roleLower = String(authUser.role || '').trim().toLowerCase();
      let canManagePreferences = SOVEREIGN_ROLES.has(roleLower);
      if (!canManagePreferences && getDatabaseMode() === 'postgres') {
        const orgRbac = await loadOrgRbacConfig(orgKey).catch(() => null);
        if (hasPermission(authUser.role, 'whatsapp_editConfig', orgRbac)) {
          canManagePreferences = true;
        }
      }
      if (!canManagePreferences) {
        return sendJson(res, 403, {
          ok: false,
          error: 'Forbidden: WhatsApp attendance notifications are enabled by default and managed by Administrator.'
        });
      }

      if (typeof body?.enabled !== 'boolean') {
        return sendJson(res, 400, { ok: false, error: 'Boolean "enabled" field is required.' });
      }

      const resolved = (body.empKey || body.userKey || body.phone)
        ? { empKey: String(body.empKey || '').trim(), userKey: String(body.userKey || '').trim(), phone: String(body.phone || '').trim() }
        : await resolveAuthoritativeEmployee(orgKey, authUser, { getDatabaseMode, queryOne });
      const effectivePhone = resolved.phone || (!body.empKey && !body.userKey ? authUser.phone : '') || '';
      if (body.enabled && !normalizePhoneDigits(effectivePhone)) {
        return sendJson(res, 400, {
          ok: false,
          error: 'No valid mobile number is linked to this profile. Please update the number in Employee Master.'
        });
      }

      const pref = await setEmployeeWhatsAppPreference({
        orgKey,
        userKey: resolved.userKey || authUser.userKey,
        empKey: resolved.empKey || '',
        phone: effectivePhone,
        enabled: body.enabled
      });

      return sendJson(res, 200, {
        ok: true,
        orgKey,
        empKey: resolved.empKey || '',
        ...pref,
        message: pref.enabled
          ? 'WhatsApp attendance alerts enabled.'
          : 'WhatsApp attendance alerts disabled.'
      });
    }

    res.setHeader('Allow', 'GET, PUT, POST, OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  } catch (err) {
    console.error('[api/whatsapp/preference] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: 'Failed to update WhatsApp notification preference.' });
  }
};
