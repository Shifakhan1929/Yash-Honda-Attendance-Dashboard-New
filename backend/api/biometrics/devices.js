/**
 * Biometric Device Registry & Management API Endpoint
 *
 * Implements Phase 5.2: Biometric Device Management & Terminal Registry
 *
 * Endpoints:
 * - GET  /api/biometrics/devices           - List registered devices for authorized organization
 * - POST /api/biometrics/devices           - Register a new physical or simulated biometric terminal
 * - PUT  /api/biometrics/devices           - Update device details, configuration, or operational status
 * - POST /api/biometrics/devices/heartbeat - Record terminal heartbeat & status telemetry
 *
 * Security & Governance:
 * - RFC 7519 JWT Bearer authentication on every endpoint.
 * - 'masterBiometric' RBAC capability enforcement (Employee role rejected with HTTP 403).
 * - Registration and modification restricted to authorized roles (Admin, CEO, HR).
 * - Multi-tenant organization isolation (scoped roles cannot view or register cross-org devices).
 * - Strict device ownership immutability (org_key hijacking prohibited).
 * - Zero Credential Leakage: Strips passwords, secret keys, tokens, and commKeys from config.
 * - Hardware serial number uniqueness with HTTP 409 Conflict on collision.
 * - Synchronization telemetry: last_sync_at is updated ONLY on confirmed sync, never on heartbeat alone.
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const {
  getDatabaseMode,
  query: pgQuery,
  queryOne: pgQueryOne
} = require('../_lib/db');
const {
  authenticateToken,
  checkPermission,
  enforceOrgAccess,
  hasPermission,
  POWER_ROLES,
  SOVEREIGN_ROLES,
  requireOwnerForDelete
} = require('../_lib/auth');

const ALLOWED_DEVICE_TYPES = new Set(['essl', 'biomax', 'generic_adms', 'simulator']);
const ALLOWED_STATUSES = new Set(['active', 'inactive', 'maintenance', 'offline']);
const DEVICE_LIST_CACHE_TTL_MS = 10000;
const deviceListCache = new Map();

function invalidateDeviceCache(orgKey) {
  if (!orgKey) {
    deviceListCache.clear();
    return;
  }
  const prefix = `${String(orgKey).toLowerCase()}|`;
  for (const key of deviceListCache.keys()) {
    if (key.startsWith(prefix)) {
      deviceListCache.delete(key);
    }
  }
}

/**
 * Sanitize biometric device database row for client response.
 * Strips sensitive keys (passwords, commKeys, tokens, secrets) from config.
 *
 * @param {Object} row
 * @returns {Object|null}
 */
function sanitizeDevice(row) {
  if (!row) return null;

  const safeConfig = {};
  if (row.config && typeof row.config === 'object' && !Array.isArray(row.config)) {
    for (const [key, value] of Object.entries(row.config)) {
      if (/password|secret|key|token|commkey/i.test(key)) {
        continue; // omit secret credential
      }
      safeConfig[key] = value;
    }
  }

  return {
    deviceId: row.device_id,
    orgKey: row.org_key,
    deviceName: row.device_name,
    deviceType: row.device_type,
    serialNumber: row.serial_number || null,
    ipAddress: row.ip_address || null,
    locationName: row.location_name || 'HQ',
    isSimulated: Boolean(row.is_simulated),
    status: row.status,
    lastHeartbeatAt: row.last_heartbeat_at || null,
    lastSyncAt: row.last_sync_at || null,
    config: safeConfig,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/**
 * Handle GET /api/biometrics/devices
 * Lists devices registered under the authorized organization.
 */
async function handleListDevices(req, res, authUser) {
  if (!checkPermission(req, res, 'masterBiometric')) return;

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

  // Filter parameters
  const statusFilter = req.query && req.query.status ? String(req.query.status).trim().toLowerCase() : null;
  const typeFilter = req.query && req.query.deviceType ? String(req.query.deviceType).trim().toLowerCase() : null;
  const locationFilter = req.query && req.query.location ? String(req.query.location).trim() : null;

  const cacheKey = `${String(orgKey).toLowerCase()}|${statusFilter || ''}|${typeFilter || ''}|${(locationFilter || '').toLowerCase()}`;
  const cached = deviceListCache.get(cacheKey);
  if (cached && (Date.now() - cached.ts) < DEVICE_LIST_CACHE_TTL_MS) {
    return sendJson(res, 200, cached.payload);
  }

  let sql = 'SELECT device_id, org_key, device_name, device_type, serial_number, ip_address, location_name, is_simulated, status, last_heartbeat_at, last_sync_at, config, created_at, updated_at FROM biometric_devices WHERE org_key = $1';
  const params = [orgKey];
  let idx = 2;

  if (statusFilter) {
    sql += ` AND LOWER(status) = $${idx++}`;
    params.push(statusFilter);
  }
  if (typeFilter) {
    sql += ` AND LOWER(device_type) = $${idx++}`;
    params.push(typeFilter);
  }
  if (locationFilter) {
    sql += ` AND LOWER(location_name) = $${idx++}`;
    params.push(locationFilter.toLowerCase());
  }

  sql += ' ORDER BY created_at DESC';

  const result = await pgQuery(sql, params);
  const devices = (result.rows || []).map(sanitizeDevice);
  const payload = {
    ok: true,
    orgKey,
    count: devices.length,
    devices
  };

  if (deviceListCache.size > 100) {
    deviceListCache.clear();
  }
  deviceListCache.set(cacheKey, { ts: Date.now(), payload });

  return sendJson(res, 200, payload);
}

/**
 * Handle POST /api/biometrics/devices
 * Registers a new biometric terminal.
 */
async function handleRegisterDevice(req, res, authUser) {
  if (!checkPermission(req, res, 'masterBiometric')) return;

  const userRoleLower = authUser.role.toLowerCase();

  // Registration requires administrative or HR operational authority
  if (!POWER_ROLES.has(userRoleLower) && !hasPermission(authUser.role, 'masterBio_addEmployee')) {
    return sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: Insufficient permissions to register biometric devices.'
    });
  }

  const body = await parseRequestBody(req).catch(() => ({}));

  // Resolve target organization
  let orgKey = authUser.orgKey || 'yashhonda';
  if (body.orgKey && typeof body.orgKey === 'string') {
    const requestedOrg = body.orgKey.trim().toLowerCase();
    if (SOVEREIGN_ROLES.has(userRoleLower)) {
      orgKey = requestedOrg;
    } else {
      if (!enforceOrgAccess(req, res, requestedOrg)) return;
    }
  }

  // Validate deviceId
  const rawDeviceId = body.deviceId || body.id;
  if (!rawDeviceId || typeof rawDeviceId !== 'string') {
    return sendJson(res, 400, {
      ok: false,
      error: 'Missing required field "deviceId".'
    });
  }
  const deviceId = rawDeviceId.trim();
  if (!/^[a-zA-Z0-9_-]{3,100}$/.test(deviceId)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Invalid "deviceId": Must be 3-100 characters consisting of letters, numbers, hyphens, and underscores.'
    });
  }

  // Validate deviceName
  const rawDeviceName = body.deviceName || body.name;
  if (!rawDeviceName || typeof rawDeviceName !== 'string' || rawDeviceName.trim().length === 0) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Missing required field "deviceName".'
    });
  }
  const deviceName = rawDeviceName.trim().slice(0, 150);

  // Validate deviceType
  const rawDeviceType = body.deviceType || body.type;
  if (!rawDeviceType || typeof rawDeviceType !== 'string') {
    return sendJson(res, 400, {
      ok: false,
      error: `Missing required field "deviceType". Allowed types: ${Array.from(ALLOWED_DEVICE_TYPES).join(', ')}.`
    });
  }
  const deviceType = rawDeviceType.trim().toLowerCase();
  if (!ALLOWED_DEVICE_TYPES.has(deviceType)) {
    return sendJson(res, 400, {
      ok: false,
      error: `Invalid "deviceType": "${rawDeviceType}". Allowed types: ${Array.from(ALLOWED_DEVICE_TYPES).join(', ')}.`
    });
  }

  // Validate serialNumber
  const rawSerialNumber = body.serialNumber || body.serial_number || body.sn;
  if (!rawSerialNumber || typeof rawSerialNumber !== 'string' || rawSerialNumber.trim().length === 0) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Missing required field "serialNumber".'
    });
  }
  const serialNumber = rawSerialNumber.trim();
  if (!/^[\w.-]{3,100}$/.test(serialNumber)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Invalid "serialNumber": Must be 3-100 characters consisting of letters, numbers, dots, hyphens, or underscores.'
    });
  }

  // Validate status
  let status = 'active';
  if (body.status !== undefined && body.status !== null) {
    if (typeof body.status !== 'string') {
      return sendJson(res, 400, { ok: false, error: 'Field "status" must be a string.' });
    }
    const normalizedStatus = body.status.trim().toLowerCase();
    if (!ALLOWED_STATUSES.has(normalizedStatus)) {
      return sendJson(res, 400, {
        ok: false,
        error: `Invalid "status": "${body.status}". Allowed statuses: ${Array.from(ALLOWED_STATUSES).join(', ')}.`
      });
    }
    status = normalizedStatus;
  }

  // Optional attributes
  const ipAddress = body.ipAddress ? String(body.ipAddress).trim().slice(0, 45) : null;
  const locationName = body.locationName ? String(body.locationName).trim().slice(0, 100) : 'HQ';
  const isSimulated = Boolean(body.isSimulated);
  const config = (body.config && typeof body.config === 'object' && !Array.isArray(body.config)) ? body.config : {};

  // Check unique constraints (device_id and serial_number)
  const existingId = await pgQueryOne(
    'SELECT device_id FROM biometric_devices WHERE device_id = $1 LIMIT 1',
    [deviceId]
  );
  if (existingId) {
    return sendJson(res, 409, {
      ok: false,
      error: `Conflict: Device with ID "${deviceId}" already exists.`
    });
  }

  const existingSn = await pgQueryOne(
    'SELECT device_id, org_key, serial_number FROM biometric_devices WHERE serial_number = $1 LIMIT 1',
    [serialNumber]
  );
  if (existingSn) {
    return sendJson(res, 409, {
      ok: false,
      error: `Conflict: Device with serial number "${serialNumber}" is already registered (Device ID: ${existingSn.device_id}, Org: ${existingSn.org_key}).`
    });
  }

  try {
    const insertRes = await pgQuery(
      `INSERT INTO biometric_devices (
         device_id, org_key, device_name, device_type, serial_number,
         ip_address, location_name, is_simulated, status, config,
         created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9, $10::jsonb,
         NOW(), NOW()
       ) RETURNING *`,
      [
        deviceId, orgKey, deviceName, deviceType, serialNumber,
        ipAddress, locationName, isSimulated, status, JSON.stringify(config)
      ]
    );

    const created = insertRes.rows[0];

    // Enterprise audit trail
    const actor = String(authUser.name || authUser.phone || 'Admin').slice(0, 100);
    await pgQuery(
      `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
       VALUES ($1, 'BIOMETRIC_DEVICE_REGISTERED', $2, $3, $4::jsonb, NOW())`,
      [
        orgKey,
        actor,
        deviceId,
        JSON.stringify({ deviceName, deviceType, serialNumber, locationName, status })
      ]
    ).catch(() => { });

    return sendJson(res, 201, {
      ok: true,
      message: 'Device registered successfully.',
      device: sanitizeDevice(created)
    });
  } catch (err) {
    if (err.code === '23505') {
      return sendJson(res, 409, {
        ok: false,
        error: `Conflict: Unique constraint violated on device registration (${err.detail || err.message}).`
      });
    }
    throw err;
  }
}

/**
 * Handle PUT /api/biometrics/devices
 * Updates an existing device's metadata, status, or configuration.
 */
async function handleUpdateDevice(req, res, authUser) {
  if (!checkPermission(req, res, 'masterBiometric')) return;

  const userRoleLower = authUser.role.toLowerCase();

  // Modification requires administrative or HR operational authority
  if (!POWER_ROLES.has(userRoleLower) && !hasPermission(authUser.role, 'masterBio_editStaff')) {
    return sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: Insufficient permissions to modify biometric devices.'
    });
  }

  const body = await parseRequestBody(req).catch(() => ({}));
  const rawDeviceId = body.deviceId || body.id || (req.query && req.query.deviceId);

  if (!rawDeviceId || typeof rawDeviceId !== 'string') {
    return sendJson(res, 400, {
      ok: false,
      error: 'Missing required field "deviceId".'
    });
  }
  const deviceId = rawDeviceId.trim();

  // Fetch target device
  const existingDevice = await pgQueryOne(
    'SELECT * FROM biometric_devices WHERE device_id = $1 LIMIT 1',
    [deviceId]
  );

  if (!existingDevice) {
    return sendJson(res, 404, {
      ok: false,
      error: `Device not found: "${deviceId}".`
    });
  }

  // Tenant isolation verification
  if (!SOVEREIGN_ROLES.has(userRoleLower)) {
    if (existingDevice.org_key !== authUser.orgKey) {
      return sendJson(res, 403, {
        ok: false,
        error: `Forbidden: Cross-organization access denied. You are only authorized for organization: ${authUser.orgKey}.`
      });
    }
  }

  // Prohibit device ownership hijacking
  if (body.orgKey && String(body.orgKey).trim().toLowerCase() !== existingDevice.org_key.toLowerCase()) {
    return sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: Modifying device organization ownership is not permitted.'
    });
  }

  // Validate updates
  let updatedName = existingDevice.device_name;
  if (body.deviceName !== undefined) {
    if (typeof body.deviceName !== 'string' || body.deviceName.trim().length === 0) {
      return sendJson(res, 400, { ok: false, error: 'Field "deviceName" cannot be empty.' });
    }
    updatedName = body.deviceName.trim().slice(0, 150);
  }

  let updatedType = existingDevice.device_type;
  if (body.deviceType !== undefined) {
    const rawType = String(body.deviceType).trim().toLowerCase();
    if (!ALLOWED_DEVICE_TYPES.has(rawType)) {
      return sendJson(res, 400, {
        ok: false,
        error: `Invalid "deviceType": "${body.deviceType}". Allowed types: ${Array.from(ALLOWED_DEVICE_TYPES).join(', ')}.`
      });
    }
    updatedType = rawType;
  }

  let updatedStatus = existingDevice.status;
  if (body.status !== undefined) {
    const rawStatus = String(body.status).trim().toLowerCase();
    if (!ALLOWED_STATUSES.has(rawStatus)) {
      return sendJson(res, 400, {
        ok: false,
        error: `Invalid "status": "${body.status}". Allowed statuses: ${Array.from(ALLOWED_STATUSES).join(', ')}.`
      });
    }
    updatedStatus = rawStatus;
  }

  let updatedSn = existingDevice.serial_number;
  if (body.serialNumber !== undefined) {
    const rawSn = String(body.serialNumber).trim();
    if (!/^[\w.-]{3,100}$/.test(rawSn)) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Invalid "serialNumber": Must be 3-100 characters.'
      });
    }
    // Check if new serialNumber collides with another registered device
    if (rawSn !== existingDevice.serial_number) {
      const snConflict = await pgQueryOne(
        'SELECT device_id, org_key FROM biometric_devices WHERE serial_number = $1 AND device_id != $2 LIMIT 1',
        [rawSn, deviceId]
      );
      if (snConflict) {
        return sendJson(res, 409, {
          ok: false,
          error: `Conflict: Serial number "${rawSn}" is already registered to device "${snConflict.device_id}".`
        });
      }
      updatedSn = rawSn;
    }
  }

  const updatedIp = body.ipAddress !== undefined
    ? (body.ipAddress ? String(body.ipAddress).trim().slice(0, 45) : null)
    : existingDevice.ip_address;

  const updatedLoc = body.locationName !== undefined
    ? String(body.locationName).trim().slice(0, 100)
    : existingDevice.location_name;

  const updatedSim = body.isSimulated !== undefined
    ? Boolean(body.isSimulated)
    : existingDevice.is_simulated;

  let updatedConfig = existingDevice.config || {};
  if (body.config && typeof body.config === 'object' && !Array.isArray(body.config)) {
    updatedConfig = { ...updatedConfig, ...body.config };
  }

  // Execute update
  const updateRes = await pgQuery(
    `UPDATE biometric_devices
     SET device_name = $1,
         device_type = $2,
         status = $3,
         serial_number = $4,
         ip_address = $5,
         location_name = $6,
         is_simulated = $7,
         config = $8::jsonb,
         updated_at = NOW()
     WHERE device_id = $9
     RETURNING *`,
    [
      updatedName, updatedType, updatedStatus, updatedSn,
      updatedIp, updatedLoc, updatedSim, JSON.stringify(updatedConfig),
      deviceId
    ]
  );

  const updated = updateRes.rows[0];

  // Enterprise audit trail
  const actor = String(authUser.name || authUser.phone || 'Admin').slice(0, 100);
  await pgQuery(
    `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
     VALUES ($1, 'BIOMETRIC_DEVICE_UPDATED', $2, $3, $4::jsonb, NOW())`,
    [
      existingDevice.org_key,
      actor,
      deviceId,
      JSON.stringify({ deviceName: updatedName, status: updatedStatus, serialNumber: updatedSn })
    ]
  ).catch(() => { });

  return sendJson(res, 200, {
    ok: true,
    message: 'Device updated successfully.',
    device: sanitizeDevice(updated)
  });
}

/**
 * Handle DELETE /api/biometrics/devices
 * Deletes a registered biometric terminal.
 */
async function handleDeleteDevice(req, res, authUser) {
  if (!checkPermission(req, res, 'masterBiometric')) return;

  const userRoleLower = authUser.role.toLowerCase();

  // Deletion requires administrative or HR authority
  if (!POWER_ROLES.has(userRoleLower) && !hasPermission(authUser.role, 'masterBio_editStaff')) {
    return sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: Insufficient permissions to delete biometric devices.'
    });
  }

  const body = (req.method === 'DELETE' && req.headers['content-type']?.includes('json'))
    ? await parseRequestBody(req).catch(() => ({}))
    : {};
  const parsedUrl = new URL(req.url, 'http://localhost');
  const rawDeviceId = parsedUrl.searchParams.get('deviceId') || (req.query && req.query.deviceId) || body.deviceId || body.id;

  if (!rawDeviceId || typeof rawDeviceId !== 'string') {
    return sendJson(res, 400, {
      ok: false,
      error: 'Missing required parameter "deviceId".'
    });
  }
  const deviceId = rawDeviceId.trim();

  // Fetch device
  const existingDevice = await pgQueryOne(
    'SELECT * FROM biometric_devices WHERE device_id = $1 LIMIT 1',
    [deviceId]
  );

  if (!existingDevice) {
    return sendJson(res, 404, {
      ok: false,
      error: `Device not found: "${deviceId}".`
    });
  }

  // Tenant isolation
  if (!SOVEREIGN_ROLES.has(userRoleLower)) {
    if (existingDevice.org_key !== authUser.orgKey) {
      return sendJson(res, 403, {
        ok: false,
        error: `Forbidden: Cross-organization access denied. You are only authorized for organization: ${authUser.orgKey}.`
      });
    }
  }

  // Delete device from database
  await pgQuery(
    'DELETE FROM biometric_devices WHERE device_id = $1',
    [deviceId]
  );

  // Enterprise audit trail
  const actor = String(authUser.name || authUser.phone || 'Admin').slice(0, 100);
  await pgQuery(
    `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
     VALUES ($1, 'BIOMETRIC_DEVICE_DELETED', $2, $3, $4::jsonb, NOW())`,
    [
      existingDevice.org_key,
      actor,
      deviceId,
      JSON.stringify({
        deviceName: existingDevice.device_name,
        serialNumber: existingDevice.serial_number,
        locationName: existingDevice.location_name
      })
    ]
  ).catch(() => { });

  return sendJson(res, 200, {
    ok: true,
    message: `Biometric terminal "${existingDevice.device_name}" (${deviceId}) deleted successfully.`,
    deviceId
  });
}

/**
 * Handle POST /api/biometrics/devices/heartbeat
 * Records live terminal telemetry, online status, and IP address.
 *
 * NOTE: last_sync_at is updated ONLY when syncSuccess === true is explicitly reported.
 */
async function handleHeartbeat(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. POST is required.' });
  }

  // Authenticate token
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  // Authorization check (masterBiometric capability)
  if (!checkPermission(req, res, 'masterBiometric')) return;

  const body = await parseRequestBody(req).catch(() => ({}));
  const rawDeviceId = body.deviceId || body.id;
  const rawSerialNumber = body.serialNumber || body.serial_number || body.sn;

  if (!rawDeviceId && !rawSerialNumber) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Missing required field: Either "deviceId" or "serialNumber" must be provided.'
    });
  }

  // Resolve device
  let device;
  if (rawDeviceId) {
    device = await pgQueryOne(
      'SELECT * FROM biometric_devices WHERE device_id = $1 LIMIT 1',
      [String(rawDeviceId).trim()]
    );
  } else {
    device = await pgQueryOne(
      'SELECT * FROM biometric_devices WHERE serial_number = $1 LIMIT 1',
      [String(rawSerialNumber).trim()]
    );
  }

  if (!device) {
    return sendJson(res, 404, {
      ok: false,
      error: `Device not found for provided ${rawDeviceId ? 'deviceId' : 'serialNumber'}.`
    });
  }

  // Tenant isolation verification
  const userRoleLower = authUser.role.toLowerCase();
  if (!SOVEREIGN_ROLES.has(userRoleLower)) {
    if (device.org_key !== authUser.orgKey) {
      return sendJson(res, 403, {
        ok: false,
        error: `Forbidden: Cross-organization access denied. Device belongs to "${device.org_key}".`
      });
    }
  }

  // Validate status if provided
  let newStatus = device.status;
  if (body.status !== undefined && body.status !== null) {
    const rawStatus = String(body.status).trim().toLowerCase();
    if (!ALLOWED_STATUSES.has(rawStatus)) {
      return sendJson(res, 400, {
        ok: false,
        error: `Invalid status "${body.status}". Allowed statuses: ${Array.from(ALLOWED_STATUSES).join(', ')}.`
      });
    }
    newStatus = rawStatus;
  }

  const newIp = body.ipAddress ? String(body.ipAddress).trim().slice(0, 45) : device.ip_address;

  // Enforce rule: update last_sync_at ONLY upon genuine successful sync confirmation
  const hasSyncSuccess = body.syncSuccess === true;

  const updateRes = await pgQuery(
    `UPDATE biometric_devices
     SET last_heartbeat_at = NOW(),
         status = $1,
         ip_address = $2,
         last_sync_at = CASE WHEN $3::boolean THEN NOW() ELSE last_sync_at END,
         updated_at = NOW()
     WHERE device_id = $4
     RETURNING *`,
    [newStatus, newIp, hasSyncSuccess, device.device_id]
  );

  const updated = updateRes.rows[0];

  return sendJson(res, 200, {
    ok: true,
    message: 'Heartbeat recorded successfully.',
    deviceId: updated.device_id,
    serialNumber: updated.serial_number,
    status: updated.status,
    lastHeartbeatAt: updated.last_heartbeat_at,
    lastSyncAt: updated.last_sync_at
  });
}

/**
 * Primary HTTP Dispatcher for /api/biometrics/devices
 */
async function handler(req, res) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost:3001'}`);
  const pathname = parsedUrl.pathname.replace(/\/+$/, '');

  // Dispatch heartbeat if accessed via subpath
  if (pathname.endsWith('/heartbeat')) {
    return handleHeartbeat(req, res);
  }

  if (req.method === 'GET') {
    const authUser = await authenticateToken(req, res);
    if (!authUser) return;
    return handleListDevices(req, res, authUser);
  }

  if (req.method === 'POST') {
    const authUser = await authenticateToken(req, res);
    if (!authUser) return;
    const out = await handleRegisterDevice(req, res, authUser);
    invalidateDeviceCache(authUser.orgKey);
    if (req.query && req.query.orgKey) invalidateDeviceCache(req.query.orgKey);
    return out;
  }

  if (req.method === 'PUT') {
    const authUser = await authenticateToken(req, res);
    if (!authUser) return;
    const out = await handleUpdateDevice(req, res, authUser);
    invalidateDeviceCache(authUser.orgKey);
    if (req.query && req.query.orgKey) invalidateDeviceCache(req.query.orgKey);
    return out;
  }

  if (req.method === 'DELETE') {
    const authUser = await authenticateToken(req, res);
    if (!authUser) return;
    if (!requireOwnerForDelete(req, res, 'biometric devices')) return;
    const out = await handleDeleteDevice(req, res, authUser);
    invalidateDeviceCache(authUser.orgKey);
    if (req.query && req.query.orgKey) invalidateDeviceCache(req.query.orgKey);
    return out;
  }

  res.setHeader('Allow', 'GET, POST, PUT, DELETE');
  return sendJson(res, 405, {
    ok: false,
    error: `Method ${req.method} not allowed. GET, POST, PUT, DELETE are supported.`
  });
}

handler.heartbeatHandler = handleHeartbeat;
handler.handleListDevices = handleListDevices;
handler.handleRegisterDevice = handleRegisterDevice;
handler.handleUpdateDevice = handleUpdateDevice;
handler.handleDeleteDevice = handleDeleteDevice;
handler.sanitizeDevice = sanitizeDevice;

module.exports = handler;
