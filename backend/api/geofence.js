/**
 * Geofenced Login & Logout API Endpoint
 *
 * Persists geofence locations & allow-listed users inside
 * organizations.company_profile.geofence_config (same pattern as /api/rules)
 * and writes accepted remote punches into raw_biometric_punches with source/tag 'GEO'
 * so Day Wise, Muster, Punches, and Employee Portal update automatically.
 *
 * Endpoints:
 * - GET  /api/geofence        (Admin/Manager) -> Full config (locations + allowedUsers)
 * - PUT  /api/geofence        (Admin/Owner)   -> Save locations & allowedUsers (Owner excluded from allow-list)
 * - GET  /api/geofence/me     (Any auth user) -> Current user's allowed locations & remote punch status
 * - POST /api/geofence/punch  (Allowed user)  -> Validate GPS radius via Haversine, insert GEO punch, reconcile
 */

const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, getDatabaseMode } = require('./_lib/db');
const { authenticateToken, enforceOrgAccess, POWER_ROLES, SOVEREIGN_ROLES, hasPermission } = require('./_lib/auth');
const { executeReconciliation } = require('./_lib/reconciliation-service');
const { broadcastToOrg } = require('./_lib/ws-server');
const { isDemoUser } = require('./_lib/demo-sandbox');

const DEFAULT_CONFIG = {
  locations: [],
  allowedUsers: []
};

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function phoneTail10(val) {
  const d = String(val || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : d;
}

async function getGeofenceConfig(orgKey) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  if (getDatabaseMode() !== 'postgres') return { ...DEFAULT_CONFIG };
  try {
    const row = await pgQueryOne(
      'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
      [normalizedOrg]
    );
    const cfg = row?.company_profile?.geofence_config;
    if (cfg && typeof cfg === 'object') {
      return {
        locations: Array.isArray(cfg.locations) ? cfg.locations : [],
        allowedUsers: Array.isArray(cfg.allowedUsers) ? cfg.allowedUsers : []
      };
    }
  } catch (err) {
    console.error('[geofence] Failed to load config:', err.message);
  }
  return { ...DEFAULT_CONFIG };
}

async function saveGeofenceConfig(orgKey, nextConfig) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const payload = {
    locations: Array.isArray(nextConfig.locations) ? nextConfig.locations : [],
    allowedUsers: Array.isArray(nextConfig.allowedUsers) ? nextConfig.allowedUsers : [],
    updatedAt: new Date().toISOString()
  };

  await pgQuery(
    `UPDATE organizations
     SET company_profile = jsonb_set(COALESCE(company_profile, '{}'::jsonb), '{geofence_config}', $2::jsonb, true),
         updated_at = NOW()
     WHERE org_key = $1`,
    [normalizedOrg, JSON.stringify(payload)]
  );
  return payload;
}

function sanitizeLocations(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (let i = 0; i < rawList.length; i++) {
    const loc = rawList[i] || {};
    const name = String(loc.name || '').trim();
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    const radiusMeters = Math.max(10, Math.min(50000, Math.round(Number(loc.radiusMeters || 150))));
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
    let id = String(loc.id || '').trim() || `geo_loc_${Date.now()}_${i}`;
    if (seen.has(id)) id = `${id}_${i}`;
    seen.add(id);
    out.push({
      id,
      name,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      radiusMeters,
      active: loc.active !== false
    });
  }
  return out;
}

function sanitizeAllowedUsers(rawList, validLocationIds) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (const u of rawList) {
    if (!u || typeof u !== 'object') continue;
    const roleLower = String(u.role || 'Employee').trim().toLowerCase();
    // Explicitly exclude Owner accounts per requirement
    if (roleLower === 'owner' || roleLower === 'ceo' || roleLower === 'super_admin') continue;
    const empKey = String(u.empKey || '').trim();
    const punch = String(u.punch || '').trim();
    const phone = phoneTail10(u.phone);
    const dedupKey = empKey || punch || phone;
    if (!dedupKey || seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const locationIds = Array.isArray(u.locationIds)
      ? u.locationIds.map(String).filter(id => validLocationIds.has(id))
      : [];
    out.push({
      empKey,
      name: String(u.name || '').trim() || 'Employee',
      punch,
      phone,
      role: String(u.role || 'Employee').trim(),
      branch: String(u.branch || '').trim(),
      locationIds,
      active: u.active !== false,
      lastRemotePunch: u.lastRemotePunch || null
    });
  }
  return out;
}

function findAllowedEntry(allowedUsers, authUser, empRow) {
  const userEmpKey = String(empRow?.emp_key || authUser?.empKey || '').trim();
  const userPunch = String(empRow?.punc || authUser?.punch || '').trim();
  const userPhone = phoneTail10(empRow?.phone || authUser?.phone);

  return (allowedUsers || []).find((entry) => {
    if (!entry || entry.active === false) return false;
    if (userEmpKey && entry.empKey && entry.empKey === userEmpKey) return true;
    if (userPunch && entry.punch && String(entry.punch) === userPunch) return true;
    if (userPhone.length === 10 && entry.phone && phoneTail10(entry.phone) === userPhone) return true;
    return false;
  }) || null;
}

async function resolveCurrentEmployee(orgKey, authUser) {
  const userEmpKey = String(authUser?.empKey || '').trim();
  const userPhone = phoneTail10(authUser?.phone);
  const userPunch = String(authUser?.punch || '').trim();
  if (userEmpKey) {
    const r = await pgQueryOne(
      'SELECT emp_key, punc, name, phone, loc, dept_name, desig, extra_meta FROM org_employees WHERE org_key = $1 AND emp_key = $2 LIMIT 1',
      [orgKey, userEmpKey]
    );
    if (r) return r;
  }
  if (userPunch) {
    const r = await pgQueryOne(
      'SELECT emp_key, punc, name, phone, loc, dept_name, desig, extra_meta FROM org_employees WHERE org_key = $1 AND punc = $2 LIMIT 1',
      [orgKey, userPunch]
    );
    if (r) return r;
  }
  if (userPhone.length === 10) {
    const r = await pgQueryOne(
      `SELECT emp_key, punc, name, phone, loc, dept_name, desig, extra_meta
       FROM org_employees
       WHERE org_key = $1
         AND length(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) >= 10
         AND right(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2
       LIMIT 1`,
      [orgKey, userPhone]
    );
    if (r) return r;
  }
  return null;
}

function getIstDateParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  const [y, m, d] = fmt.format(date).split('-').map(Number);
  return { year: y, monthIdx: m - 1, day: d };
}

module.exports = async function handler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const urlObj = new URL(req.url, 'http://localhost');
  const pathname = urlObj.pathname.replace(/\/+$/, '');
  const userRoleLower = String(authUser.role || '').trim().toLowerCase();

  let orgKey = String(urlObj.searchParams.get('orgKey') || authUser.orgKey || 'yashhonda').trim().toLowerCase();
  if (!SOVEREIGN_ROLES.has(userRoleLower) && !enforceOrgAccess(req, res, orgKey)) {
    return;
  }

  // 1. GET /api/geofence/me — Check if current logged-in user can use Remote Login / Logout
  if (req.method === 'GET' && pathname.endsWith('/me')) {
    if (isDemoUser(authUser)) {
      return sendJson(res, 200, {
        ok: true,
        demoSandbox: true,
        enabled: false,
        allowedLocations: [],
        todayHasIn: true,
        todayHasOut: true,
        lastRemotePunch: null
      });
    }
    const cfg = await getGeofenceConfig(orgKey);
    const empRow = getDatabaseMode() === 'postgres' ? await resolveCurrentEmployee(orgKey, authUser) : null;
    const entry = findAllowedEntry(cfg.allowedUsers, authUser, empRow);
    if (!entry) {
      return sendJson(res, 200, { ok: true, enabled: false, allowedLocations: [], todayHasIn: false, todayHasOut: false });
    }
    const locMap = new Map(cfg.locations.filter(l => l.active !== false).map(l => [l.id, l]));
    const allowedLocations = (entry.locationIds || []).map(id => locMap.get(id)).filter(Boolean);

    let todayHasIn = false;
    let todayHasOut = false;
    if (getDatabaseMode() === 'postgres' && empRow?.emp_key) {
      const { year, monthIdx, day } = getIstDateParts();
      const monRow = await pgQueryOne(
        'SELECT day_details FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4 LIMIT 1',
        [orgKey, empRow.emp_key, year, monthIdx]
      );
      const det = monRow?.day_details?.[String(day)] || null;
      if (det) {
        todayHasIn = Boolean(det.inTime);
        todayHasOut = Boolean(det.outTime);
      }
    }

    return sendJson(res, 200, {
      ok: true,
      enabled: allowedLocations.length > 0,
      allowedLocations,
      todayHasIn,
      todayHasOut,
      lastRemotePunch: entry.lastRemotePunch || null
    });
  }

  // 2. POST /api/geofence/punch — Validate GPS & record GEO punch
  if (req.method === 'POST' && pathname.endsWith('/punch')) {
    if (isDemoUser(authUser)) {
      return sendJson(res, 403, {
        ok: false,
        demoSandbox: true,
        error: 'Geofenced punching is disabled in Demo Sandbox mode.'
      });
    }
    let body = {};
    try {
      body = await parseRequestBody(req);
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
    }
    if (body.orgKey && SOVEREIGN_ROLES.has(userRoleLower)) {
      orgKey = String(body.orgKey).trim().toLowerCase();
    }

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const accuracy = Number.isFinite(Number(body.accuracy)) ? Math.round(Number(body.accuracy)) : null;
    const action = String(body.action || 'login').trim().toLowerCase() === 'logout' ? 'logout' : 'login';

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return sendJson(res, 400, { ok: false, error: 'Valid GPS coordinates are required for remote login/logout.' });
    }

    const cfg = await getGeofenceConfig(orgKey);
    const empRow = await resolveCurrentEmployee(orgKey, authUser);
    if (!empRow) {
      return sendJson(res, 404, { ok: false, error: 'Employee record not found in database.' });
    }

    const entry = findAllowedEntry(cfg.allowedUsers, authUser, empRow);
    if (!entry) {
      return sendJson(res, 403, { ok: false, error: 'You are not authorized to use geofenced remote login/logout.' });
    }

    const locMap = new Map(cfg.locations.filter(l => l.active !== false).map(l => [l.id, l]));
    const allowedLocations = (entry.locationIds || []).map(id => locMap.get(id)).filter(Boolean);
    if (allowedLocations.length === 0) {
      return sendJson(res, 403, { ok: false, error: 'No active geofence locations are assigned to your account.' });
    }

    // Find nearest allowed location
    let nearest = null;
    for (const loc of allowedLocations) {
      const dist = haversineMeters(lat, lng, loc.lat, loc.lng);
      if (!nearest || dist < nearest.distanceMeters) {
        nearest = { ...loc, distanceMeters: dist };
      }
    }

    const roundedDist = Math.round(nearest.distanceMeters);
    if (nearest.distanceMeters > nearest.radiusMeters) {
      return sendJson(res, 403, {
        ok: false,
        code: 'OUTSIDE_GEOFENCE',
        locationName: nearest.name,
        distanceMeters: roundedDist,
        radiusMeters: nearest.radiusMeters,
        error: `You are outside the permitted range (${roundedDist}m from ${nearest.name}, allowed radius ${nearest.radiusMeters}m). Remote ${action} cannot be completed.`
      });
    }

    const enrollNumber = String(empRow.punc || empRow.emp_key.replace(/^punc_/, '') || '').trim();
    const deviceSn = `GEO:${nearest.name}`.slice(0, 100);
    const statusCode = action === 'logout' ? '1' : '0';
    const punchType = action === 'logout' ? 'check_out' : 'check_in';
    const nowIso = new Date().toISOString();
    const rawPayload = JSON.stringify({
      tag: 'GEO',
      action,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      accuracy,
      distanceMeters: roundedDist,
      radiusMeters: nearest.radiusMeters,
      locationId: nearest.id,
      locationName: nearest.name
    });

    await pgQuery(
      `INSERT INTO raw_biometric_punches (
         org_key, device_sn, enroll_number, punch_time,
         device_status_code, punch_type, verify_mode, work_code,
         source_channel, raw_payload, matched_emp_key, processing_status, created_at
       ) VALUES (
         $1, $2, $3, $4::timestamptz,
         $5, $6, 'geo', 'GEO',
         'geo', $7, $8, 'pending', NOW()
       )`,
      [orgKey, deviceSn, enrollNumber, nowIso, statusCode, punchType, rawPayload, empRow.emp_key]
    );

    // Run standard reconciliation so Day Wise, Muster, Punches, and Employee Portal update immediately
    try {
      await executeReconciliation({ orgKey, actor: `GEO:${nearest.name}` });
    } catch (recErr) {
      console.warn('[geofence] Reconciliation warning:', recErr.message);
    }

    // Stamp GEO tag metadata on today's attendance_monthly.day_details
    const { year, monthIdx, day } = getIstDateParts(new Date(nowIso));
    const dayKey = String(day);
    try {
      await pgQuery(
        `UPDATE attendance_monthly
         SET day_details = jsonb_set(
           COALESCE(day_details, '{}'::jsonb),
           ARRAY[$5]::text[],
           COALESCE(day_details->$5, '{}'::jsonb) || $6::jsonb,
           true
         ),
         updated_at = NOW()
         WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4`,
        [
          orgKey,
          empRow.emp_key,
          year,
          monthIdx,
          dayKey,
          JSON.stringify({
            geoTag: true,
            geoLocation: nearest.name,
            geoDistanceMeters: roundedDist,
            geoLastAction: action,
            punchSource: 'GEO'
          })
        ]
      );
    } catch (tagErr) {
      console.warn('[geofence] Tag update warning:', tagErr.message);
    }

    // Update lastRemotePunch timestamp in geofence_config
    const istTimeLabel = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(nowIso));
    const updatedUsers = cfg.allowedUsers.map((u) =>
      u === entry
        ? {
            ...u,
            lastRemotePunch: {
              at: nowIso,
              timeLabel: istTimeLabel,
              action,
              locationName: nearest.name,
              distanceMeters: roundedDist
            }
          }
        : u
    );
    await saveGeofenceConfig(orgKey, { locations: cfg.locations, allowedUsers: updatedUsers });

    await pgQuery(
      `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
       VALUES ($1, 'GEO_PUNCH', $2, $3, $4::jsonb, NOW())`,
      [orgKey, empRow.name || authUser.phone, empRow.emp_key, rawPayload]
    ).catch(() => {});

    broadcastToOrg(orgKey, { type: 'ROSTER_UPDATED', reason: 'geo_punch', empKey: empRow.emp_key, tag: 'GEO' });

    return sendJson(res, 200, {
      ok: true,
      tag: 'GEO',
      action,
      locationName: nearest.name,
      distanceMeters: roundedDist,
      radiusMeters: nearest.radiusMeters,
      punchTime: nowIso,
      timeLabel: istTimeLabel,
      message: `Remote ${action} recorded at ${nearest.name} (${roundedDist}m away) [GEO].`
    });
  }

  // 3. GET /api/geofence — Admin setup view
  if (req.method === 'GET') {
    if (!POWER_ROLES.has(userRoleLower) && !hasPermission(authUser.role, 'rules_view') && !hasPermission(authUser.role, 'branches')) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden: Insufficient permissions to view geofence setup.' });
    }
    const cfg = await getGeofenceConfig(orgKey);
    return sendJson(res, 200, { ok: true, orgKey, ...cfg });
  }

  // 4. PUT /api/geofence — Save locations & allowedUsers
  if (req.method === 'PUT') {
    if (!POWER_ROLES.has(userRoleLower) && !hasPermission(authUser.role, 'rules_edit')) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden: Insufficient permissions to update geofence setup.' });
    }
    let body = {};
    try {
      body = await parseRequestBody(req);
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
    }
    if (body.orgKey && SOVEREIGN_ROLES.has(userRoleLower)) {
      orgKey = String(body.orgKey).trim().toLowerCase();
    }

    const locations = sanitizeLocations(body.locations);
    const validIds = new Set(locations.map(l => l.id));
    const allowedUsers = sanitizeAllowedUsers(body.allowedUsers, validIds);
    const saved = await saveGeofenceConfig(orgKey, { locations, allowedUsers });

    broadcastToOrg(orgKey, { type: 'GEOFENCE_UPDATED', resource: 'geofence' });

    return sendJson(res, 200, {
      ok: true,
      orgKey,
      message: 'Geofence locations and allowed users saved.',
      ...saved
    });
  }

  res.setHeader('Allow', 'GET, PUT, POST');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
};
