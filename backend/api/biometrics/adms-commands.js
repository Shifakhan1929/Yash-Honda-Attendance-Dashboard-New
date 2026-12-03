/**
 * BioMax / eSSL ADMS Command Queue Protocol Handlers
 *
 * Mount points:
 * - GET  /iclock/getrequest(.aspx)  -> Dispatches next pending command as C:<cmd_id>:<command_text>
 * - POST /iclock/devicecmd(.aspx)   -> Marks command completed/failed when device replies (ID=<cmd_id>&Return=0)
 * - GET/POST /api/biometrics/adms-sync -> Admin endpoint to inspect or queue historical sync commands
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, getDatabaseMode } = require('../_lib/db');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES } = require('../_lib/auth');

const DEFAULT_START_TIME = '2026-11-01 00:00:00';
function getTodayEndTimeIst() {
  const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return `${istNow.toISOString().slice(0, 10)} 23:59:59`;
}

let tableEnsured = false;
async function ensureAdmsQueueTable() {
  if (tableEnsured || getDatabaseMode() === 'mock') return;
  await pgQuery(`
    CREATE TABLE IF NOT EXISTS adms_command_queue (
      cmd_id BIGSERIAL PRIMARY KEY,
      org_key VARCHAR(50) NOT NULL DEFAULT 'yashhonda',
      device_sn VARCHAR(100) NOT NULL,
      command_text TEXT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      device_return_code VARCHAR(50) DEFAULT NULL,
      device_reply TEXT DEFAULT NULL,
      created_by VARCHAR(100) DEFAULT 'system',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      sent_at TIMESTAMPTZ DEFAULT NULL,
      completed_at TIMESTAMPTZ DEFAULT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_adms_cmd_sn_status ON adms_command_queue (device_sn, status, cmd_id);
  `).catch(() => {});
  tableEnsured = true;
}

function readRawBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return Promise.resolve(req.body);
    if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body.toString('utf8'));
    return Promise.resolve(JSON.stringify(req.body));
  }
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}

function extractSn(req) {
  if (!req || !req.query) return '';
  return String(req.query.SN || req.query.sn || req.query.serialNumber || '').trim();
}

function parseDeviceCmdReply(rawBody, query = {}) {
  const results = [];
  const combined = [rawBody || '', query && query.ID ? `ID=${query.ID}&Return=${query.Return ?? '0'}` : '']
    .filter(Boolean)
    .join('\n');

  const lines = combined.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    const params = new URLSearchParams(line);
    const idVal = params.get('ID') || params.get('id') || params.get('cmd_id');
    const retVal = params.get('Return') ?? params.get('return') ?? '0';
    if (idVal && /^\d+$/.test(idVal.trim())) {
      results.push({ cmdId: Number(idVal.trim()), returnCode: String(retVal).trim(), raw: line });
    }
  }
  return results;
}

/**
 * GET /iclock/getrequest & /iclock/getrequest.aspx
 */
async function getRequestHandler(req, res) {
  if (getDatabaseMode() === 'mock') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain');
    return res.end('OK');
  }

  const sn = extractSn(req);
  if (!sn) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain');
    return res.end('OK');
  }

  try {
    await ensureAdmsQueueTable();

    // Update device heartbeat
    const clientIp = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1').split(',')[0].trim();
    await pgQuery(
      `UPDATE biometric_devices
       SET last_heartbeat_at = NOW(),
           ip_address = $1,
           status = CASE WHEN status = 'offline' THEN 'active' ELSE status END,
           updated_at = NOW()
       WHERE serial_number = $2`,
      [clientIp, sn]
    ).catch(() => {});

    // Fetch oldest pending command for this device
    const nextCmd = await pgQueryOne(
      `SELECT cmd_id, command_text
       FROM adms_command_queue
       WHERE device_sn = $1 AND status = 'pending'
       ORDER BY cmd_id ASC
       LIMIT 1`,
      [sn]
    );

    if (!nextCmd) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain');
      return res.end('OK');
    }

    await pgQuery(
      `UPDATE adms_command_queue
       SET status = 'sent', sent_at = NOW()
       WHERE cmd_id = $1`,
      [nextCmd.cmd_id]
    );

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain');
    return res.end(`C:${nextCmd.cmd_id}:${nextCmd.command_text}\n`);
  } catch (err) {
    console.error('[adms-getrequest] Error:', err.message);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain');
    return res.end('OK');
  }
}

/**
 * POST /iclock/devicecmd & /iclock/devicecmd.aspx
 */
async function deviceCmdHandler(req, res) {
  if (getDatabaseMode() === 'mock') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain');
    return res.end('OK');
  }

  try {
    await ensureAdmsQueueTable();
    const rawBody = await readRawBody(req);
    const acks = parseDeviceCmdReply(rawBody, req.query || {});

    for (const ack of acks) {
      const nextStatus = ack.returnCode === '0' ? 'completed' : 'failed';
      await pgQuery(
        `UPDATE adms_command_queue
         SET status = $1,
             device_return_code = $2,
             device_reply = $3,
             completed_at = NOW()
         WHERE cmd_id = $4`,
        [nextStatus, ack.returnCode, ack.raw, ack.cmdId]
      );
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain');
    return res.end('OK');
  } catch (err) {
    console.error('[adms-devicecmd] Error:', err.message);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain');
    return res.end('OK');
  }
}

/**
 * Queue historical sync commands (USERINFO + ATTLOG) for a device serial number.
 */
async function queueHistoricalSyncCommands({ orgKey = 'yashhonda', deviceSn, startTime = DEFAULT_START_TIME, endTime = getTodayEndTimeIst(), actor = 'Admin' }) {
  await ensureAdmsQueueTable();
  const commands = [
    'DATA QUERY USERINFO',
    `DATA QUERY ATTLOG StartTime=${startTime}\tEndTime=${endTime}`
  ];
  const queued = [];

  for (const cmdText of commands) {
    const existing = await pgQueryOne(
      `SELECT cmd_id FROM adms_command_queue
       WHERE device_sn = $1 AND command_text = $2 AND status IN ('pending', 'sent')
       LIMIT 1`,
      [deviceSn, cmdText]
    );
    if (existing) {
      queued.push({ cmd_id: existing.cmd_id, command_text: cmdText, alreadyQueued: true });
      continue;
    }
    const inserted = await pgQueryOne(
      `INSERT INTO adms_command_queue (org_key, device_sn, command_text, status, created_by)
       VALUES ($1, $2, $3, 'pending', $4)
       RETURNING cmd_id, device_sn, command_text, status, created_at`,
      [orgKey, deviceSn, cmdText, String(actor).slice(0, 100)]
    );
    if (inserted) queued.push(inserted);
  }
  return queued;
}

/**
 * Authenticated Admin API: GET / POST /api/biometrics/adms-sync
 */
async function adminQueueHandler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const orgKey = String((req.query && req.query.orgKey) || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  if (getDatabaseMode() === 'mock') {
    return sendJson(res, 200, { ok: true, mock: true, commands: [], queued: [] });
  }

  await ensureAdmsQueueTable();

  if (req.method === 'GET') {
    const sn = extractSn(req);
    const rowsRes = sn
      ? await pgQuery(
          `SELECT cmd_id, org_key, device_sn, command_text, status, device_return_code, created_by, created_at, sent_at, completed_at
           FROM adms_command_queue
           WHERE org_key = $1 AND device_sn = $2
           ORDER BY cmd_id DESC LIMIT 50`,
          [orgKey, sn]
        )
      : await pgQuery(
          `SELECT cmd_id, org_key, device_sn, command_text, status, device_return_code, created_by, created_at, sent_at, completed_at
           FROM adms_command_queue
           WHERE org_key = $1
           ORDER BY cmd_id DESC LIMIT 50`,
          [orgKey]
        );
    return sendJson(res, 200, { ok: true, commands: rowsRes.rows || [] });
  }

  if (req.method === 'POST') {
    const roleLower = String(authUser.role || '').trim().toLowerCase();
    if (!SOVEREIGN_ROLES.has(roleLower)) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden: Only Owner/Admin can trigger ADMS historical sync.' });
    }

    const body = await parseRequestBody(req).catch(() => ({}));
    const startTime = String(body.startTime || DEFAULT_START_TIME).trim();
    const endTime = String(body.endTime || getTodayEndTimeIst()).trim();
    const targetSn = String(body.serialNumber || body.sn || '').trim();
    const actor = String(authUser.name || authUser.userKey || 'Admin');

    let deviceSns = [];
    if (targetSn) {
      deviceSns = [targetSn];
    } else {
      const devRes = await pgQuery(
        `SELECT serial_number FROM biometric_devices WHERE org_key = $1 AND status <> 'inactive' AND serial_number IS NOT NULL`,
        [orgKey]
      );
      deviceSns = (devRes.rows || []).map(d => d.serial_number).filter(Boolean);
    }

    if (deviceSns.length === 0) {
      return sendJson(res, 400, { ok: false, error: 'No active biometric devices found with a serial number.' });
    }

    const allQueued = [];
    for (const sn of deviceSns) {
      const q = await queueHistoricalSyncCommands({ orgKey, deviceSn: sn, startTime, endTime, actor });
      allQueued.push(...q);
    }

    return sendJson(res, 200, {
      ok: true,
      message: `Queued ADMS historical sync (USERINFO + ATTLOG ${startTime} to ${endTime}) for ${deviceSns.length} device(s).`,
      devices: deviceSns,
      queued: allQueued
    });
  }

  res.setHeader('Allow', 'GET, POST');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
}

module.exports = {
  getRequestHandler,
  deviceCmdHandler,
  adminQueueHandler,
  queueHistoricalSyncCommands
};
