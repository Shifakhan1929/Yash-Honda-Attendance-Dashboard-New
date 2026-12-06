/**
 * Biometric Hardware Punch Simulator API Endpoint
 *
 * Implements: POST /api/biometrics/simulate-punch
 *
 * Enables end-to-end integration testing and hardware simulation without physical devices:
 * - Injects raw punch records into raw_biometric_punches with status = 'pending'.
 * - Automatically resolves matched_emp_key using org_employees.punc.
 * - Enforces organization isolation and JWT authentication.
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const { getDatabaseMode, getSanitizedDbInfo, queryOne: pgQueryOne, query: pgQuery } = require('../_lib/db');
const { authenticateToken, hasPermission, enforceOrgAccess, SOVEREIGN_ROLES } = require('../_lib/auth');
const { executeReconciliation } = require('../_lib/reconciliation-service');
const { broadcastToOrg } = require('../_lib/ws-server');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. POST is required.' });
  }

  // 1. Authenticate Token
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  // 2. Authorize Capability
  const roleLower = String(authUser.role || '').trim().toLowerCase();
  if (!SOVEREIGN_ROLES.has(roleLower) && !hasPermission(authUser.role, 'dataIngestion') && !hasPermission(authUser.role, 'masterBiometric')) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden: Insufficient permissions to simulate biometric punches.' });
  }

  const dbInfo = getSanitizedDbInfo();
  if (!dbInfo.configured) {
    return sendJson(res, 200, { ok: true, dbConfigured: false, message: 'Database not configured.' });
  }

  try {
    const body = await parseRequestBody(req).catch(() => ({}));
    const userRoleLower = authUser.role.toLowerCase();

    // Derive target organization
    let orgKey = authUser.orgKey || 'yashhonda';
    if (body.orgKey && typeof body.orgKey === 'string') {
      const requestedOrg = body.orgKey.trim().toLowerCase();
      if (SOVEREIGN_ROLES.has(userRoleLower)) {
        orgKey = requestedOrg;
      } else {
        if (!enforceOrgAccess(req, res, requestedOrg)) return;
      }
    }

    const enrollNumber = String(body.enrollNumber || body.punc || '').trim();
    if (!enrollNumber) {
      return sendJson(res, 400, { ok: false, error: 'Missing required field "enrollNumber".' });
    }

    const rawPunchTime = body.punchTime || body.timestamp;
    if (!rawPunchTime) {
      return sendJson(res, 400, { ok: false, error: 'Missing required field "punchTime" (ISO string or YYYY-MM-DD HH:mm:ss).' });
    }

    // Standardize punch timestamp to ISO string with IST offset if missing
    let punchTimeIso = String(rawPunchTime).trim();
    if (/^\d{4}[-/]\d{2}[-/]\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(punchTimeIso)) {
      punchTimeIso = punchTimeIso.replace(' ', 'T') + '+05:30';
    }

    const punchDate = new Date(punchTimeIso);
    if (isNaN(punchDate.getTime())) {
      return sendJson(res, 400, { ok: false, error: `Invalid punch timestamp: "${rawPunchTime}".` });
    }

    const deviceSn = String(body.deviceSn || body.serialNumber || 'SIMULATOR-01').trim();
    const deviceId = body.deviceId ? String(body.deviceId).trim() : null;
    const punchType = String(body.punchType || 'check_in').trim().toLowerCase();
    const verifyMode = String(body.verifyMode || 'fingerprint').trim().toLowerCase();
    const deviceStatusCode = String(body.deviceStatusCode || '0').trim();

    // Look up employee punch ID match
    const empRow = await pgQueryOne(
      'SELECT emp_key FROM org_employees WHERE org_key = $1 AND punc = $2 LIMIT 1',
      [orgKey, enrollNumber]
    );

    const matchedEmpKey = empRow ? empRow.emp_key : (body.empKey ? String(body.empKey).trim() : null);
    const processingStatus = matchedEmpKey ? 'pending' : 'unmatched';

    // Insert into raw_biometric_punches (Idempotent via unique constraint)
    const insertRes = await pgQuery(
      `INSERT INTO raw_biometric_punches (
         org_key, device_id, device_sn, enroll_number, punch_time,
         device_status_code, punch_type, verify_mode, source_channel,
         raw_payload, matched_emp_key, processing_status, created_at
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, 'simulator',
         $9, $10, $11, NOW()
       )
       ON CONFLICT (org_key, device_sn, enroll_number, punch_time)
       DO NOTHING
       RETURNING *`,
      [
        orgKey, deviceId, deviceSn, enrollNumber, punchDate.toISOString(),
        deviceStatusCode, punchType, verifyMode,
        JSON.stringify({ simulated: true, timestamp: punchTimeIso }),
        matchedEmpKey, processingStatus
      ]
    );

    if (insertRes.rows.length === 0) {
      return sendJson(res, 200, {
        ok: true,
        duplicate: true,
        message: 'Duplicate punch ignored (identical punch already exists in ledger).'
      });
    }

    // Automatically reconcile simulated punch and notify connected dashboards via WebSocket
    let reconciliation = null;
    if (matchedEmpKey) {
      try {
        reconciliation = await executeReconciliation({
          orgKey,
          actor: `SimulatedDevice:${deviceSn}`
        });
      } catch (recErr) {
        console.error('[simulate-punch] Auto-reconciliation error:', recErr);
      }
    }
    if (!reconciliation || !reconciliation.reconciledPunches) {
      try {
        broadcastToOrg(orgKey, { type: 'ATTENDANCE_UPDATED', reason: 'punch', orgKey });
      } catch (_) {}
    }

    return sendJson(res, 201, {
      ok: true,
      message: 'Simulated punch recorded in raw biometric ledger.',
      punch: insertRes.rows[0],
      reconciliation
    });
  } catch (err) {
    console.error('[simulate-punch] Error:', err);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
};
