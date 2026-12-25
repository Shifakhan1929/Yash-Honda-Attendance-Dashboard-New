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

    CREATE TABLE IF NOT EXISTS adms_staging_users (
      org_key VARCHAR(50) NOT NULL DEFAULT 'yashhonda',
      device_sn VARCHAR(100) DEFAULT '',
      pin VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL DEFAULT '',
      fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (org_key, pin)
    );

    CREATE TABLE IF NOT EXISTS adms_sync_sessions (
      org_key VARCHAR(50) PRIMARY KEY,
      status VARCHAR(32) NOT NULL DEFAULT 'IDLE',
      allowed_pins JSONB DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `).catch(() => {});
  tableEnsured = true;
}

async function getSyncSession(orgKey) {
  await ensureAdmsQueueTable();
  if (getDatabaseMode() === 'mock') {
    return { org_key: orgKey, status: 'IDLE', allowed_pins: [] };
  }
  const row = await pgQueryOne(
    `SELECT org_key, status, allowed_pins, updated_at FROM adms_sync_sessions WHERE org_key = $1 LIMIT 1`,
    [orgKey]
  ).catch(() => null);
  return row || { org_key: orgKey, status: 'IDLE', allowed_pins: [] };
}

async function upsertStagingUser({ orgKey, deviceSn = '', pin, name = '' }) {
  await ensureAdmsQueueTable();
  if (getDatabaseMode() === 'mock') return;
  const cleanPin = String(pin || '').trim();
  if (!cleanPin) return;
  const cleanName = String(name || '').trim() || `Employee_${cleanPin}`;
  await pgQuery(
    `INSERT INTO adms_staging_users (org_key, device_sn, pin, name, fetched_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (org_key, pin)
     DO UPDATE SET
       name = CASE WHEN EXCLUDED.name <> '' THEN EXCLUDED.name ELSE adms_staging_users.name END,
       device_sn = COALESCE(NULLIF(EXCLUDED.device_sn, ''), adms_staging_users.device_sn),
       fetched_at = NOW()`,
    [orgKey, String(deviceSn || ''), cleanPin, cleanName]
  );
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

async function queueCommandList({ orgKey = 'yashhonda', deviceSn, commands = [], actor = 'Admin' }) {
  await ensureAdmsQueueTable();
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
 * Queue historical sync commands (USERINFO + ATTLOG) for a device serial number.
 */
async function queueHistoricalSyncCommands({ orgKey = 'yashhonda', deviceSn, startTime = DEFAULT_START_TIME, endTime = getTodayEndTimeIst(), actor = 'Admin' }) {
  return queueCommandList({
    orgKey,
    deviceSn,
    commands: [
      'DATA QUERY USERINFO',
      `DATA QUERY ATTLOG StartTime=${startTime}\tEndTime=${endTime}`
    ],
    actor
  });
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
    const action = String((req.query && req.query.action) || '').trim().toLowerCase();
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

    if (action === 'staging') {
      const [session, stagedRes, existingRes, lastPunchRes, orgRow] = await Promise.all([
        getSyncSession(orgKey),
        pgQuery(
          `SELECT device_sn, pin, name, fetched_at
           FROM adms_staging_users
           WHERE org_key = $1
           ORDER BY LENGTH(pin) ASC, pin ASC`,
          [orgKey]
        ),
        pgQuery(
          `SELECT punc, emp_key, name FROM org_employees WHERE org_key = $1`,
          [orgKey]
        ),
        pgQuery(
          `SELECT enroll_number, MAX(punch_time) AS last_punch_at
           FROM raw_biometric_punches
           WHERE org_key = $1
           GROUP BY enroll_number`,
          [orgKey]
        ).catch(() => ({ rows: [] })),
        pgQueryOne(
          `SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1`,
          [orgKey]
        ).catch(() => null)
      ]);
      const existingPins = new Set(
        (existingRes.rows || []).map(r => String(r.punc || '').trim()).filter(Boolean)
      );
      const lastPunchMap = new Map(
        (lastPunchRes.rows || []).map(r => [String(r.enroll_number || '').trim(), r.last_punch_at])
      );
      const ignoredList = Array.isArray(orgRow?.company_profile?.adms_ignored_pins)
        ? orgRow.company_profile.adms_ignored_pins.map(p => String(p || '').trim()).filter(Boolean)
        : [];
      const ignoredPins = new Set(ignoredList);
      const nowMs = Date.now();
      const users = (stagedRes.rows || []).map(u => {
        const pinStr = String(u.pin || '').trim();
        const lastPunchAt = lastPunchMap.get(pinStr) || null;
        const daysSinceLastPunch = lastPunchAt
          ? Math.max(0, Math.floor((nowMs - new Date(lastPunchAt).getTime()) / (24 * 60 * 60 * 1000)))
          : null;
        return {
          pin: pinStr,
          name: u.name,
          deviceSn: u.device_sn,
          fetchedAt: u.fetched_at,
          alreadyExists: existingPins.has(pinStr),
          isIgnored: ignoredPins.has(pinStr),
          lastPunchAt,
          daysSinceLastPunch
        };
      });
      return sendJson(res, 200, {
        ok: true,
        sessionStatus: session?.status || 'IDLE',
        ignoredPins: Array.from(ignoredPins),
        users,
        commands: rowsRes.rows || []
      });
    }

    return sendJson(res, 200, { ok: true, commands: rowsRes.rows || [] });
  }

  if (req.method === 'POST') {
    const roleLower = String(authUser.role || '').trim().toLowerCase();
    if (!SOVEREIGN_ROLES.has(roleLower)) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden: Only Owner/Admin can trigger ADMS historical sync.' });
    }

    const body = await parseRequestBody(req).catch(() => ({}));
    const action = String(body.action || 'start_preview').trim().toLowerCase();
    const startTime = String(body.startTime || DEFAULT_START_TIME).trim();
    const endTime = String(body.endTime || getTodayEndTimeIst()).trim();
    const targetSn = String(body.serialNumber || body.sn || '').trim();
    const actor = String(authUser.name || authUser.userKey || 'Admin');

    if (action === 'ignore_pins' || action === 'unignore_pins') {
      const targetPins = Array.isArray(body.pins || body.selectedPins)
        ? Array.from(new Set((body.pins || body.selectedPins).map(p => String(p || '').trim()).filter(Boolean)))
        : [];
      if (targetPins.length === 0) {
        return sendJson(res, 400, { ok: false, error: 'Please select at least one Punch ID.' });
      }
      const orgRow = await pgQueryOne(
        `SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1`,
        [orgKey]
      );
      const currentSet = new Set(
        Array.isArray(orgRow?.company_profile?.adms_ignored_pins)
          ? orgRow.company_profile.adms_ignored_pins.map(p => String(p || '').trim()).filter(Boolean)
          : []
      );
      for (const p of targetPins) {
        if (action === 'ignore_pins') currentSet.add(p);
        else currentSet.delete(p);
      }
      const nextList = Array.from(currentSet).sort();
      await pgQuery(
        `UPDATE organizations
         SET company_profile = jsonb_set(COALESCE(company_profile, '{}'::jsonb), '{adms_ignored_pins}', $2::jsonb, true),
             updated_at = NOW()
         WHERE org_key = $1`,
        [orgKey, JSON.stringify(nextList)]
      );
      return sendJson(res, 200, {
        ok: true,
        ignoredPins: nextList,
        message: action === 'ignore_pins'
          ? `Added ${targetPins.length} Punch ID(s) to the Ignore List.`
          : `Restored ${targetPins.length} Punch ID(s) from the Ignore List.`
      });
    }

    if (action === 'cancel_staging') {
      await pgQuery(`DELETE FROM adms_staging_users WHERE org_key = $1`, [orgKey]);
      await pgQuery(
        `INSERT INTO adms_sync_sessions (org_key, status, allowed_pins, updated_at)
         VALUES ($1, 'IDLE', '[]'::jsonb, NOW())
         ON CONFLICT (org_key) DO UPDATE SET status = 'IDLE', allowed_pins = '[]'::jsonb, updated_at = NOW()`,
        [orgKey]
      );
      return sendJson(res, 200, { ok: true, message: 'Sync preview cancelled. No data saved.' });
    }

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

    if (action === 'confirm_selected') {
      const selectedPins = Array.isArray(body.selectedPins)
        ? Array.from(new Set(body.selectedPins.map(p => String(p || '').trim()).filter(Boolean)))
        : [];
      if (selectedPins.length === 0) {
        return sendJson(res, 400, { ok: false, error: 'Please select at least one employee to sync.' });
      }

      const stagedRes = await pgQuery(
        `SELECT device_sn, pin, name FROM adms_staging_users WHERE org_key = $1 AND pin = ANY($2::text[])`,
        [orgKey, selectedPins]
      );
      const devLocRes = await pgQuery(
        `SELECT serial_number, location_name FROM biometric_devices WHERE org_key = $1`,
        [orgKey]
      );
      const devLocMap = new Map((devLocRes.rows || []).map(d => [d.serial_number, d.location_name || null]));
      const stagedMap = new Map((stagedRes.rows || []).map(r => [String(r.pin).trim(), r]));

      const maxSlRes = await pgQueryOne(
        `SELECT COALESCE(MAX(sl), 0) AS max_sl FROM org_employees WHERE org_key = $1`,
        [orgKey]
      ).catch(() => ({ max_sl: 0 }));
      let nextSl = parseInt(maxSlRes?.max_sl || '0', 10) + 1;

      let createdCount = 0;
      for (const pin of selectedPins) {
        const staged = stagedMap.get(pin);
        const empKey = `punc_${pin}`;
        const empName = (staged && staged.name) ? staged.name : `Employee_${pin}`;
        const loc = (staged && staged.device_sn && devLocMap.get(staged.device_sn)) || null;
        const ins = await pgQuery(
          `INSERT INTO org_employees (
             org_key, emp_key, sl, punc, name, dept_id, dept_name, badge_color,
             desig, loc, phone, email, doj, shift, salary, new_joiner,
             extra_meta, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, 'dept-unassigned', 'UNASSIGNED', 'bg-slate-600',
             NULL, $6, NULL, NULL, NULL, NULL, 0, FALSE,
             $7::jsonb, NOW(), NOW()
           )
           ON CONFLICT (org_key, emp_key) DO UPDATE SET
             name = CASE WHEN org_employees.name LIKE 'Employee_%' AND EXCLUDED.name <> '' THEN EXCLUDED.name ELSE org_employees.name END,
             updated_at = NOW()
           RETURNING emp_key`,
          [orgKey, empKey, nextSl, pin, empName, loc, JSON.stringify({ status: 'active', selectedFromMachine: true })]
        );
        if (ins.rows?.length) {
          createdCount++;
          nextSl++;
        }
      }

      // Clear staging & set SYNCING_SELECTED so unselected users/punches are never saved
      await pgQuery(`DELETE FROM adms_staging_users WHERE org_key = $1`, [orgKey]);
      await pgQuery(
        `INSERT INTO adms_sync_sessions (org_key, status, allowed_pins, updated_at)
         VALUES ($1, 'SYNCING_SELECTED', $2::jsonb, NOW())
         ON CONFLICT (org_key) DO UPDATE SET status = 'SYNCING_SELECTED', allowed_pins = $2::jsonb, updated_at = NOW()`,
        [orgKey, JSON.stringify(selectedPins)]
      );

      const allQueued = [];
      for (const sn of deviceSns) {
        const q = await queueCommandList({
          orgKey,
          deviceSn: sn,
          commands: [`DATA QUERY ATTLOG StartTime=${startTime}\tEndTime=${endTime}`],
          actor
        });
        allQueued.push(...q);
      }

      return sendJson(res, 200, {
        ok: true,
        selectedCount: selectedPins.length,
        createdCount,
        devices: deviceSns,
        queued: allQueued,
        message: `Synced ${selectedPins.length} selected employee(s) and queued attendance (${startTime} to ${endTime}).`
      });
    }

    if (deviceSns.length === 0) {
      return sendJson(res, 400, { ok: false, error: 'No active biometric devices found with a serial number.' });
    }

    // action === 'start_preview': clear staging, set STAGING_USERS, queue ONLY USERINFO
    await pgQuery(`DELETE FROM adms_staging_users WHERE org_key = $1`, [orgKey]);
    await pgQuery(
      `INSERT INTO adms_sync_sessions (org_key, status, allowed_pins, updated_at)
       VALUES ($1, 'STAGING_USERS', '[]'::jsonb, NOW())
       ON CONFLICT (org_key) DO UPDATE SET status = 'STAGING_USERS', allowed_pins = '[]'::jsonb, updated_at = NOW()`,
      [orgKey]
    );

    const allQueued = [];
    for (const sn of deviceSns) {
      const q = await queueCommandList({
        orgKey,
        deviceSn: sn,
        commands: ['DATA QUERY USERINFO'],
        actor
      });
      allQueued.push(...q);
    }

    return sendJson(res, 200, {
      ok: true,
      mode: 'staging_users',
      message: `Fetching registered users from ${deviceSns.length} device(s)...`,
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
  queueHistoricalSyncCommands,
  getSyncSession,
  upsertStagingUser
};
