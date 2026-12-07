/**
 * Automatic Biometric Device-to-Server Ingestion Adapter
 *
 * Implements Master Step 5.4:
 * - Real-time automated ingestion for physical terminals:
 *     * BioMax N-BM60W Pro (Cloud Push / HTTP Webhook)
 *     * eSSL SilkBio-101TC (ADMS / iClock Cloud Push protocol)
 * - Protocol-agnostic architecture:
 *     * Standard ADMS protocol: GET/POST /iclock/cdata
 *     * Modern REST JSON push: POST /api/biometrics/push
 * - Validates device identity against registered biometric_devices table.
 * - Enforces organization-level data isolation.
 * - Automatically resolves employee enrollment ID (punc) to matched_emp_key.
 * - Quarantines unmapped punches with processing_status = 'unmatched'.
 * - Deduplicates incoming punches via uq_raw_punch_event constraint.
 * - Records device telemetry (last_heartbeat_at, ip_address, status).
 * - Non-destructive: Does NOT alter attendance_monthly; leaves reconciliation to Step 5.3.
 * - Supports browser-based simulation and hardware-free test suites.
 */

const { sendJson } = require('../_lib/http');
const { getDatabaseMode, getSanitizedDbInfo, queryOne: pgQueryOne, query: pgQuery } = require('../_lib/db');
const { parseBiometricDat } = require('../_lib/biometric-parser');
const { executeReconciliation } = require('../_lib/reconciliation-service');
const { broadcastToOrg } = require('../_lib/ws-server');
const { getSyncSession, upsertStagingUser } = require('./adms-commands');

function parseUserInfoPayload(rawPayload) {
  if (!rawPayload || typeof rawPayload !== 'string') return [];
  const users = [];
  const lines = rawPayload.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (!/\bPIN=/i.test(line)) continue;
    const cleaned = line.replace(/^USER\s+/i, '');
    const fields = {};
    for (const part of cleaned.split(/\t+/)) {
      const eqIdx = part.indexOf('=');
      if (eqIdx > 0) {
        const k = part.slice(0, eqIdx).trim().toLowerCase();
        const v = part.slice(eqIdx + 1).trim();
        fields[k] = v;
      }
    }
    const pin = String(fields.pin || fields.userid || '').trim();
    if (!pin) continue;
    const name = String(fields.name || '').trim();
    users.push({ pin, name });
  }
  return users;
}

async function ensureMachineEmployee({ orgKey, pin, name = '', location = null, sourceChannel = 'adms_push' }) {
  const cleanPin = String(pin || '').trim();
  if (!cleanPin) return null;

  const existing = await pgQueryOne(
    `SELECT emp_key, name FROM org_employees WHERE org_key = $1 AND (punc = $2 OR emp_key = $3) LIMIT 1`,
    [orgKey, cleanPin, `punc_${cleanPin}`]
  );

  const cleanName = String(name || '').trim();
  if (existing) {
    const isPlaceholder = !existing.name || existing.name === `Employee_${cleanPin}` || existing.name.startsWith('Employee_');
    if (cleanName && isPlaceholder && cleanName !== existing.name) {
      await pgQuery(
        `UPDATE org_employees SET name = $1, updated_at = NOW() WHERE org_key = $2 AND emp_key = $3`,
        [cleanName, orgKey, existing.emp_key]
      ).catch(() => {});
    }
    return existing.emp_key;
  }

  const empKey = `punc_${cleanPin}`;
  const finalName = cleanName || `Employee_${cleanPin}`;
  const maxSlRow = await pgQueryOne(
    `SELECT COALESCE(MAX(sl), 0) + 1 AS next_sl FROM org_employees WHERE org_key = $1`,
    [orgKey]
  ).catch(() => ({ next_sl: 1 }));
  const sl = parseInt(maxSlRow?.next_sl || '1', 10);

  await pgQuery(
    `INSERT INTO org_employees (
       org_key, emp_key, sl, punc, name, dept_id, dept_name, badge_color,
       desig, loc, phone, email, doj, shift, salary, new_joiner,
       extra_meta, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, 'dept-unassigned', 'UNASSIGNED', 'bg-slate-600',
       NULL, $6, NULL, NULL, NULL, NULL, 0, FALSE,
       $7::jsonb, NOW(), NOW()
     )
     ON CONFLICT (org_key, emp_key) DO NOTHING`,
    [
      orgKey,
      empKey,
      sl,
      cleanPin,
      finalName,
      location || null,
      JSON.stringify({ status: 'active', autoCreatedFromMachine: true, sourceChannel })
    ]
  );

  return empKey;
}

const IST_OFFSET = '+05:30';

/**
 * Read raw payload from request stream as UTF-8 string.
 *
 * @param {Object} req
 * @returns {Promise<string>}
 */
function readRawPayload(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return Promise.resolve(req.body);
    if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body.toString('utf8'));
    return Promise.resolve(JSON.stringify(req.body));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Standardize timestamp to canonical ISO 8601 string in IST (+05:30).
 *
 * @param {string|Date} rawTime
 * @returns {string|null}
 */
function normalizeToIstIso(rawTime, defaultOffset = IST_OFFSET) {
  if (!rawTime) return null;
  let str = String(rawTime).trim();

  // Match YYYY-MM-DD HH:mm:ss without timezone
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{1,2}(?::\d{1,2})?$/.test(str)) {
    const safeOffset = (typeof defaultOffset === 'string' && /^(?:Z|[+-]\d{2}:\d{2})$/.test(defaultOffset.trim()))
      ? defaultOffset.trim()
      : IST_OFFSET;
    str = str.replace(' ', 'T') + safeOffset;
  }

  const dateObj = new Date(str);
  if (isNaN(dateObj.getTime())) return null;
  return dateObj.toISOString();
}

/**
 * Extract device serial number from query parameters, HTTP headers, or request body.
 *
 * @param {Object} req
 * @param {Object} [parsedBody]
 * @returns {string|null}
 */
function extractSerialNumber(req, parsedBody = {}) {
  // 1. Query parameters (standard eSSL / BioMax ADMS convention)
  if (req.query) {
    const sn = req.query.SN || req.query.sn || req.query.serialNumber || req.query.serial_number;
    if (sn) return String(sn).trim();
  }

  // 2. HTTP Headers
  if (req.headers) {
    const snHeader = req.headers['x-device-sn'] ||
      req.headers['x-serial-number'] ||
      req.headers['x-sn'] ||
      req.headers['x-device-serial'];
    if (snHeader) return String(snHeader).trim();
  }

  // 3. Request Body
  if (parsedBody && typeof parsedBody === 'object') {
    const bodySn = parsedBody.serialNumber || parsedBody.serial_number || parsedBody.sn || parsedBody.SN;
    if (bodySn) return String(bodySn).trim();
  }

  return null;
}

/**
 * Primary HTTP Handler for Biometric Push Ingestion
 * Mount points:
 * - POST /api/biometrics/push (REST JSON & ADMS)
 * - GET  /api/biometrics/push (ADMS Handshake / Heartbeat)
 * - GET  /iclock/cdata (eSSL/BioMax ADMS Handshake)
 * - POST /iclock/cdata (eSSL/BioMax ADMS Log Push)
 */
module.exports = async function handler(req, res) {
  const dbMode = getDatabaseMode();
  if (dbMode === 'mock') {
    return sendJson(res, 200, {
      ok: true,
      mock: true,
      message: 'Automatic biometric ingestion simulated in mock mode.'
    });
  }

  const dbInfo = getSanitizedDbInfo();
  if (!dbInfo.configured) {
    return sendJson(res, 503, { ok: false, error: 'Database service is unavailable.' });
  }

  const clientIp = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1').split(',')[0].trim();

  try {
    const rawPayload = await readRawPayload(req);
    let parsedJson = null;
    if (rawPayload && (rawPayload.startsWith('{') || rawPayload.startsWith('['))) {
      try { parsedJson = JSON.parse(rawPayload); } catch (_) {}
    }

    const serialNumber = extractSerialNumber(req, parsedJson);
    const wantsJson = (req.headers.accept && req.headers.accept.includes('application/json')) ||
      (req.headers['content-type'] && req.headers['content-type'].includes('application/json')) ||
      Boolean(parsedJson);

    // 1. Device Identification & Registration Check
    if (!serialNumber) {
      if (wantsJson) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Missing device serial number. Provide SN in query (?SN=...), x-device-sn header, or payload.'
        });
      }
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/plain');
      return res.end('ERROR: Missing SN');
    }

    // Look up registered terminal in biometric_devices
    const device = await pgQueryOne(
      'SELECT device_id, org_key, device_name, device_type, serial_number, status, config FROM biometric_devices WHERE serial_number = $1 LIMIT 1',
      [serialNumber]
    );

    if (!device) {
      if (wantsJson) {
        return sendJson(res, 403, {
          ok: false,
          error: `Forbidden: Biometric terminal with serial number "${serialNumber}" is not registered in terminal registry.`
        });
      }
      res.statusCode = 403;
      res.setHeader('Content-Type', 'text/plain');
      return res.end(`ERROR: UNREGISTERED_DEVICE: ${serialNumber}`);
    }

    if (device.status === 'inactive') {
      if (wantsJson) {
        return sendJson(res, 403, {
          ok: false,
          error: `Forbidden: Biometric terminal "${serialNumber}" is currently deactivated.`
        });
      }
      res.statusCode = 403;
      res.setHeader('Content-Type', 'text/plain');
      return res.end(`ERROR: DEACTIVATED_DEVICE: ${serialNumber}`);
    }

    // 2. Update Device Telemetry & Online Status (Heartbeat)
    await pgQuery(
      `UPDATE biometric_devices
       SET last_heartbeat_at = NOW(),
           ip_address = $1,
           status = CASE WHEN status = 'offline' THEN 'active' ELSE status END,
           updated_at = NOW()
       WHERE device_id = $2`,
      [clientIp, device.device_id]
    ).catch(() => {});

    // 3. Handle Handshake / Heartbeat (HTTP GET)
    if (req.method === 'GET') {
      if (wantsJson) {
        return sendJson(res, 200, {
          ok: true,
          message: 'Device handshake and heartbeat recorded successfully.',
          device: {
            deviceId: device.device_id,
            serialNumber: device.serial_number,
            orgKey: device.org_key,
            status: 'active'
          }
        });
      }

      const devCfg = (device.config && typeof device.config === 'object') ? device.config : {};
      const admsTz = (devCfg.admsTimeZone !== undefined && devCfg.admsTimeZone !== null && String(devCfg.admsTimeZone).trim() !== '')
        ? String(devCfg.admsTimeZone).trim()
        : '330';

      // Standard eSSL / BioMax ADMS options response (TimeZone=330 minutes = exact UTC+05:30 IST)
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain');
      return res.end(
        `GET OPTION FROM: ${serialNumber}\n` +
        `Stamp=9999\n` +
        `OpStamp=9999\n` +
        `ErrorDelay=30\n` +
        `Delay=10\n` +
        `TransTimes=00:00;14:05\n` +
        `TransInterval=1\n` +
        `TransFlag=1111111111\n` +
        `TimeZone=${admsTz}\n` +
        `Realtime=1\n` +
        `Encrypt=0\n`
      );
    }

    // 4. Handle Attendance Data Ingestion (HTTP POST)
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return sendJson(res, 405, { ok: false, error: 'Method not allowed. GET and POST are supported.' });
    }

    // 4.0 Handle USERINFO table pushes (BioMax ADMS)
    const tableParam = String((req.query && req.query.table) || '').trim().toUpperCase();
    const syncSession = await getSyncSession(device.org_key).catch(() => ({ status: 'IDLE', allowed_pins: [] }));
    const allowedPinSet = new Set(
      (Array.isArray(syncSession?.allowed_pins) ? syncSession.allowed_pins : [])
        .map(p => String(p || '').trim())
        .filter(Boolean)
    );

    if (tableParam === 'USERINFO' || (!parsedJson && rawPayload && /(?:^|\n)\s*USER\s+PIN=/i.test(rawPayload))) {
      const parsedUsers = parseUserInfoPayload(rawPayload);
      let syncedUsers = 0;

      if (syncSession.status === 'STAGING_USERS') {
        for (const u of parsedUsers) {
          await upsertStagingUser({
            orgKey: device.org_key,
            deviceSn: device.serial_number,
            pin: u.pin,
            name: u.name
          });
          syncedUsers++;
        }
        if (wantsJson) {
          return sendJson(res, 200, { ok: true, table: 'USERINFO', stagedUsers: syncedUsers });
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain');
        return res.end(`OK: ${syncedUsers}`);
      }

      for (const u of parsedUsers) {
        if (syncSession.status === 'SYNCING_SELECTED' && allowedPinSet.size > 0 && !allowedPinSet.has(String(u.pin || '').trim())) {
          continue;
        }
        await ensureMachineEmployee({
          orgKey: device.org_key,
          pin: u.pin,
          name: u.name,
          location: device.location_name || null,
          sourceChannel: 'adms_userinfo'
        });
        syncedUsers++;
      }
      if (syncedUsers > 0) {
        broadcastToOrg(device.org_key, { type: 'ROSTER_UPDATED', reason: 'adms_userinfo', count: syncedUsers });
      }
      if (wantsJson) {
        return sendJson(res, 200, { ok: true, table: 'USERINFO', syncedUsers });
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain');
      return res.end(`OK: ${syncedUsers}`);
    }

    // Pre-load employee punch map for this organization (punc -> emp_key)
    const empRows = await pgQuery(
      'SELECT emp_key, punc FROM org_employees WHERE org_key = $1 AND punc IS NOT NULL AND punc != \'\'',
      [device.org_key]
    );
    const puncToEmpMap = new Map();
    for (const er of (empRows.rows || [])) {
      puncToEmpMap.set(String(er.punc).trim(), er.emp_key);
    }

    let rawPunchesToIngest = [];

    // 4.A Parse JSON format
    if (parsedJson) {
      if (Array.isArray(parsedJson)) {
        rawPunchesToIngest = parsedJson;
      } else if (Array.isArray(parsedJson.punches)) {
        rawPunchesToIngest = parsedJson.punches;
      } else if (parsedJson.enrollNumber || parsedJson.punc) {
        rawPunchesToIngest = [parsedJson];
      }
    }

    const devCfg = (device.config && typeof device.config === 'object') ? device.config : {};
    const punchOffset = (typeof devCfg.punchOffset === 'string' && /^(?:Z|[+-]\d{2}:\d{2})$/.test(devCfg.punchOffset.trim()))
      ? devCfg.punchOffset.trim()
      : IST_OFFSET;

    // 4.B Parse Text / ADMS format (ATTLOG)
    if (rawPunchesToIngest.length === 0 && rawPayload) {
      const parsedDat = parseBiometricDat(rawPayload, { defaultOffset: punchOffset });
      for (const rec of parsedDat.records) {
        rawPunchesToIngest.push({
          enrollNumber: rec.enrollNumber,
          punchTime: rec.punchTime,
          punchType: rec.punchType,
          verifyMode: rec.verifyMode,
          deviceStatusCode: rec.deviceStatusCode,
          workCode: rec.workCode
        });
      }
    }

    if (rawPunchesToIngest.length === 0) {
      if (wantsJson) {
        return sendJson(res, 400, {
          ok: false,
          error: 'No valid biometric punch records found in request payload.'
        });
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain');
      return res.end('OK: 0');
    }

    // 5. Ingest into raw_biometric_punches (Idempotent via unique constraint)
    let insertedCount = 0;
    let duplicateCount = 0;
    let matchedCount = 0;
    let unmatchedCount = 0;
    const newlyInsertedPunchIds = [];

    for (const p of rawPunchesToIngest) {
      const enroll = String(p.enrollNumber || p.punc || p.pin || p.userId || '').trim();
      if (!enroll) continue;

      const normTime = normalizeToIstIso(p.punchTime || p.timestamp || p.time, punchOffset);
      if (!normTime) continue;

      const punchType = String(p.punchType || 'check_in').trim().toLowerCase();
      const verifyMode = String(p.verifyMode || 'fingerprint').trim().toLowerCase();
      const deviceStatusCode = String(p.deviceStatusCode || '0').trim();
      const workCode = String(p.workCode || '0').trim();

      let matchedEmpKey = puncToEmpMap.get(enroll) || null;
      if (!matchedEmpKey) {
        // During selective sync or staging, NEVER auto-create or store punches for unselected employees
        if (syncSession.status === 'STAGING_USERS' || syncSession.status === 'SYNCING_SELECTED') {
          continue;
        }
        matchedEmpKey = await ensureMachineEmployee({
          orgKey: device.org_key,
          pin: enroll,
          name: '',
          location: device.location_name || null,
          sourceChannel: 'adms_attlog'
        });
        if (matchedEmpKey) {
          puncToEmpMap.set(enroll, matchedEmpKey);
        }
      }
      const processingStatus = matchedEmpKey ? 'pending' : 'unmatched';

      if (matchedEmpKey) matchedCount++;
      else unmatchedCount++;

      const insertRes = await pgQuery(
        `INSERT INTO raw_biometric_punches (
           org_key, device_id, device_sn, enroll_number, punch_time,
           device_status_code, punch_type, verify_mode, work_code,
           source_channel, raw_payload, matched_emp_key, processing_status, created_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9,
           'adms_push', $10, $11, $12, NOW()
         )
         ON CONFLICT (org_key, device_sn, enroll_number, punch_time)
         DO NOTHING
         RETURNING id`,
        [
          device.org_key,
          device.device_id,
          device.serial_number,
          enroll,
          normTime,
          deviceStatusCode,
          punchType,
          verifyMode,
          workCode,
          JSON.stringify(p),
          matchedEmpKey,
          processingStatus
        ]
      );

      if (insertRes.rows && insertRes.rows.length > 0) {
        insertedCount++;
        if (matchedEmpKey && insertRes.rows[0].id) {
          newlyInsertedPunchIds.push(insertRes.rows[0].id);
        }
      } else {
        duplicateCount++;
      }
    }

    // 6. Automatic Biometric Reconciliation (Master Step 5.8)
    // Whenever new eligible punches are successfully ingested, trigger reconciliation immediately.
    let autoReconciliation = null;
    if (insertedCount > 0 && matchedCount > 0) {
      try {
        autoReconciliation = await executeReconciliation({
          orgKey: device.org_key,
          actor: `BiometricTerminal:${device.serial_number}`,
          notifyPunchIds: newlyInsertedPunchIds
        });
      } catch (recErr) {
        console.error('[biometric-push] Automatic reconciliation error (punches remain safely in raw ledger):', recErr);
        broadcastToOrg(device.org_key, { type: 'ATTENDANCE_UPDATED', reason: 'adms_push', insertedCount });
      }
    }

    // 7. Response Generation
    if (wantsJson) {
      return sendJson(res, 200, {
        ok: true,
        message: 'Biometric punches ingested into raw ledger successfully.',
        device: {
          deviceId: device.device_id,
          serialNumber: device.serial_number,
          orgKey: device.org_key,
          deviceName: device.device_name
        },
        totalReceived: rawPunchesToIngest.length,
        insertedCount,
        duplicateCount,
        matchedCount,
        unmatchedCount,
        autoReconciled: Boolean(autoReconciliation && autoReconciliation.ok),
        reconciliation: autoReconciliation ? {
          reconciledPunches: autoReconciliation.reconciledPunches,
          employeesUpdated: autoReconciliation.employeesUpdated,
          lockedDaysSkipped: autoReconciliation.lockedDaysSkipped
        } : null
      });
    }

    // ADMS Standard Response format (eSSL / BioMax firmware acknowledgment)
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain');
    return res.end(`OK: ${insertedCount}`);

  } catch (err) {
    console.error('[biometric-push] Error during ingestion:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ok: false, error: err.message }));
  }
};
