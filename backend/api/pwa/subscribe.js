const { sendJson, parseRequestBody } = require('../_lib/http');
const { getDatabaseMode, queryOne } = require('../_lib/db');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES, hasPermission, loadOrgRbacConfig } = require('../_lib/auth');
const {
  getVapidConfig,
  upsertPushSubscription,
  deletePushSubscription,
  listOrgSubscriptions
} = require('../_lib/push-notifications');

async function isAuthorizedAdmin(authUser, orgKey) {
  const roleLower = String(authUser.role || '').trim().toLowerCase();
  if (SOVEREIGN_ROLES.has(roleLower)) return true;
  if (getDatabaseMode() === 'postgres') {
    const orgRbac = await loadOrgRbacConfig(orgKey).catch(() => null);
    if (hasPermission(authUser.role, 'setupHub', orgRbac)) return true;
  }
  return false;
}

/**
 * Resolves the authoritative org_employees record for an authenticated user.
 * Prioritizes biometric punch ID -> 10-digit phone -> emp_key so stale provisioned_users.emp_key
 * values never bind a push subscription to the wrong employee.
 */
async function resolveAuthoritativeEmployee(orgKey, authUser) {
  let empKey = authUser.empKey ? String(authUser.empKey).trim() : '';
  let punch = authUser.punch ? String(authUser.punch).trim() : '';
  let phone = authUser.phone ? String(authUser.phone).trim() : '';
  let name = authUser.name ? String(authUser.name).trim() : '';
  let dept = '';
  let loc = '';

  if (getDatabaseMode() !== 'postgres') {
    return { empKey: empKey || null, dept, loc, phone, name };
  }

  if (authUser.userKey) {
    const uRow = await queryOne(
      'SELECT emp_key, punch, phone, name, dept, location FROM provisioned_users WHERE org_key = $1 AND user_key = $2 LIMIT 1',
      [orgKey, authUser.userKey]
    ).catch(() => null);
    if (uRow) {
      if (uRow.punch) punch = String(uRow.punch).trim();
      if (uRow.phone) phone = String(uRow.phone).trim();
      if (uRow.name) name = String(uRow.name).trim();
      if (!dept && uRow.dept) dept = String(uRow.dept).trim();
      if (!loc && uRow.location) loc = String(uRow.location).trim();
      if (!empKey && uRow.emp_key) empKey = String(uRow.emp_key).trim();
    }
  }

  let empRow = null;
  if (punch) {
    empRow = await queryOne(
      `SELECT emp_key, dept_name, loc, phone, name
       FROM org_employees
       WHERE org_key = $1 AND TRIM(COALESCE(punc, '')) = TRIM($2)
       LIMIT 1`,
      [orgKey, punch]
    ).catch(() => null);
  }

  const digits = phone.replace(/\D/g, '');
  const phone10 = digits.length >= 10 ? digits.slice(-10) : '';
  if (!empRow && phone10.length === 10) {
    empRow = await queryOne(
      `SELECT emp_key, dept_name, loc, phone, name
       FROM org_employees
       WHERE org_key = $1 AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2
       LIMIT 1`,
      [orgKey, phone10]
    ).catch(() => null);
  }

  if (!empRow && empKey) {
    empRow = await queryOne(
      `SELECT emp_key, dept_name, loc, phone, name
       FROM org_employees
       WHERE org_key = $1 AND emp_key = $2
       LIMIT 1`,
      [orgKey, empKey]
    ).catch(() => null);
  }

  if (empRow) {
    empKey = empRow.emp_key || empKey;
    dept = empRow.dept_name || dept;
    loc = empRow.loc || loc;
    phone = empRow.phone || phone;
    name = empRow.name || name;
  }

  return {
    empKey: empKey || null,
    dept,
    loc,
    phone,
    name
  };
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname || '';
  const isVapidRoute = pathname.endsWith('/vapid') || urlObj.searchParams.get('action') === 'vapid';

  if (req.method === 'GET') {
    const requestedOrgKey = urlObj.searchParams.get('orgKey') || authUser.orgKey || 'yashhonda';
    if (!enforceOrgAccess(req, res, requestedOrgKey)) return;

    if (isVapidRoute) {
      const cfg = getVapidConfig();
      return sendJson(res, 200, {
        ok: true,
        configured: cfg.configured,
        publicKey: cfg.publicKey || ''
      });
    }

    try {
      const scope = urlObj.searchParams.get('scope') || 'own';
      const canViewOrg = await isAuthorizedAdmin(authUser, requestedOrgKey);

      if (scope === 'org' && !canViewOrg) {
        return sendJson(res, 403, {
          ok: false,
          error: 'Forbidden: Only authorized Admins/Owners may view organization-wide notification status.'
        });
      }

      const ownOnly = !(scope === 'org' && canViewOrg);
      let resolvedOwnEmpKey = authUser.empKey || null;
      if (ownOnly && getDatabaseMode() === 'postgres') {
        const resolved = await resolveAuthoritativeEmployee(requestedOrgKey, authUser);
        resolvedOwnEmpKey = resolved.empKey;
      }

      const subscriptions = await listOrgSubscriptions({
        orgKey: requestedOrgKey,
        userKey: authUser.userKey,
        empKey: resolvedOwnEmpKey,
        ownOnly
      });

      const cfg = getVapidConfig();
      return sendJson(res, 200, {
        ok: true,
        vapidConfigured: cfg.configured,
        scope: ownOnly ? 'own' : 'org',
        count: subscriptions.length,
        subscriptions
      });
    } catch (err) {
      console.error('[api/pwa/subscribe GET] Error:', err);
      return sendJson(res, 500, { ok: false, error: 'Failed to retrieve push subscriptions.' });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await parseRequestBody(req).catch(() => ({}));
      const requestedOrgKey = (body && body.orgKey) || authUser.orgKey || 'yashhonda';
      if (!enforceOrgAccess(req, res, requestedOrgKey)) return;

      const subscription = (body && body.subscription) || body;
      const skipSundays = Boolean(body && body.skipSundays);

      const resolved = await resolveAuthoritativeEmployee(requestedOrgKey, authUser);
      const empKey = resolved.empKey;
      const dept = (body && body.dept) || resolved.dept || '';
      const loc = (body && body.loc) || resolved.loc || '';
      const userName = resolved.name || authUser.name || 'User';
      const phone = resolved.phone || authUser.phone || null;

      const saved = await upsertPushSubscription({
        orgKey: requestedOrgKey,
        userKey: authUser.userKey,
        empKey,
        userName,
        phone,
        role: authUser.role || 'Employee',
        dept,
        loc,
        userAgent: req.headers['user-agent'] || '',
        subscription,
        skipSundays
      });

      return sendJson(res, 200, {
        ok: true,
        subscription: saved
      });
    } catch (err) {
      const status = err.statusCode || 500;
      if (status >= 500) {
        console.error('[api/pwa/subscribe POST] Error:', err);
      }
      return sendJson(res, status, {
        ok: false,
        error: err.message || 'Failed to save push subscription.'
      });
    }
  }

  if (req.method === 'DELETE') {
    try {
      const body = await parseRequestBody(req).catch(() => ({}));
      const requestedOrgKey = (body && body.orgKey) || urlObj.searchParams.get('orgKey') || authUser.orgKey || 'yashhonda';
      if (!enforceOrgAccess(req, res, requestedOrgKey)) return;

      const endpoint = (body && body.endpoint) || urlObj.searchParams.get('endpoint') || '';
      const subKey = (body && body.subKey) || urlObj.searchParams.get('subKey') || '';
      const isAdmin = await isAuthorizedAdmin(authUser, requestedOrgKey);

      const result = await deletePushSubscription({
        orgKey: requestedOrgKey,
        userKey: authUser.userKey,
        endpoint,
        subKey,
        isAdmin
      });

      return sendJson(res, 200, {
        ok: true,
        deletedCount: result.deletedCount || 0
      });
    } catch (err) {
      console.error('[api/pwa/subscribe DELETE] Error:', err);
      return sendJson(res, 500, { ok: false, error: 'Failed to unsubscribe push device.' });
    }
  }

  res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
  return sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed.` });
};
