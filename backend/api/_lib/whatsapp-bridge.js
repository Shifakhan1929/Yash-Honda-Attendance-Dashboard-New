/**
 * WhatsApp Web Bridge Integration Engine (Render Baileys Microservice)
 *
 * Bridges the AWS / local dashboard backend with the isolated Render-hosted
 * Baileys WhatsApp bridge:
 * - Remote Baileys session & queue backup in PostgreSQL (whatsapp_bridge_sessions)
 * - Organization trigger configuration in organizations.company_profile.whatsapp_settings
 * - Persistent dispatch logs & daily/monthly quota tracking (whatsapp_dispatch_logs)
 * - Target resolution & message builders for Late, Early, Absent, Monthly Summary & Broadcasts
 * - Periodic keepalive ping so Render free-tier instances stay responsive
 */

const crypto = require('crypto');
const { sendJson } = require('./http');
const { getDatabaseMode, query, queryOne, select } = require('./db');
const { DEFAULT_ATTENDANCE_RULES, getOrgAttendanceRules } = require('./rules');
const {
  authenticateToken,
  enforceOrgAccess,
  SOVEREIGN_ROLES,
  hasPermission
} = require('./auth');
const {
  normalizeDateIso,
  isEmployeeInactive,
  getEmployeeLeftDateIso,
  isDateAfterExit
} = require('./employee-status');

const DEFAULT_WHATSAPP_CONFIG = {
  triggers: {
    late: true,
    early: false,
    absent: false,
    payslip: false
  },
  dailyLimit: 50,
  monthlyLimit: 1000,
  scheduleEnabled: false,
  scheduleTimeIst: '20:30'
};

const mockStore = {
  sessions: new Map(),
  configsByOrg: new Map(),
  logsByOrg: new Map(),
  employeesByOrg: new Map(),
  attendanceByOrg: new Map()
};

let tablesEnsuredPromise = null;

function resetMockWhatsAppStore() {
  mockStore.sessions.clear();
  mockStore.configsByOrg.clear();
  mockStore.logsByOrg.clear();
  mockStore.employeesByOrg.clear();
  mockStore.attendanceByOrg.clear();
}

function getBridgeConfig() {
  const url = String(process.env.WA_BRIDGE_URL || process.env.WA_WORKER_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const secret = String(
    process.env.WHATSAPP_BRIDGE_SECRET ||
      process.env.WA_BRIDGE_SECRET ||
      process.env.WA_WORKER_SECRET ||
      ''
  ).trim();
  return {
    configured: Boolean(url),
    hasSecret: Boolean(secret),
    url,
    secret
  };
}

function timingSafeMatch(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyBridgeSecret(req) {
  const cfg = getBridgeConfig();
  if (!cfg.secret) return false;
  const auth = String(req.headers.authorization || req.headers.Authorization || '');
  const bearer = auth.replace(/^Bearer\s+/i, '').trim();
  const headerSecret = String(req.headers['x-whatsapp-bridge-secret'] || '').trim();
  return timingSafeMatch(bearer, cfg.secret) || timingSafeMatch(headerSecret, cfg.secret);
}

async function ensureWhatsAppTables() {
  if (getDatabaseMode() !== 'postgres') return;
  if (tablesEnsuredPromise) return tablesEnsuredPromise;

  tablesEnsuredPromise = (async () => {
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS whatsapp_bridge_sessions (
          session_key VARCHAR(64) PRIMARY KEY,
          auth_bundle JSONB NOT NULL DEFAULT '{}'::jsonb,
          queue_state JSONB NOT NULL DEFAULT '{}'::jsonb,
          status VARCHAR(32) NOT NULL DEFAULT 'DISCONNECTED',
          connected_phone VARCHAR(30) NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS whatsapp_dispatch_logs (
          id BIGSERIAL PRIMARY KEY,
          org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
          ref_id VARCHAR(32) NOT NULL,
          recipient_name VARCHAR(150) NOT NULL DEFAULT '',
          recipient_phone VARCHAR(30) NOT NULL DEFAULT '',
          emp_key VARCHAR(100) NOT NULL DEFAULT '',
          trigger_type VARCHAR(60) NOT NULL DEFAULT 'Test Alert',
          status VARCHAR(32) NOT NULL DEFAULT 'Queued',
          message_preview TEXT NOT NULL DEFAULT '',
          error_text TEXT NOT NULL DEFAULT '',
          dedup_key VARCHAR(180) NOT NULL DEFAULT '',
          actor VARCHAR(100) NOT NULL DEFAULT 'Admin',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_dispatch_ref_id ON whatsapp_dispatch_logs (ref_id);
        CREATE INDEX IF NOT EXISTS idx_wa_dispatch_org_created ON whatsapp_dispatch_logs (org_key, created_at DESC);
      `);
    } catch (err) {
      tablesEnsuredPromise = null;
      console.warn('[whatsapp-bridge] Table auto-ensure notice:', err.message);
    }
  })();

  return tablesEnsuredPromise;
}

async function callBridge(endpoint, { method = 'GET', body = null, timeoutMs = 15000 } = {}) {
  const cfg = getBridgeConfig();
  if (!cfg.configured) {
    const err = new Error('WA_BRIDGE_URL is not configured in backend environment variables.');
    err.code = 'WA_BRIDGE_NOT_CONFIGURED';
    err.status = 400;
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers = {
      ...(cfg.secret ? { Authorization: `Bearer ${cfg.secret}` } : {})
    };
    if (body !== null) {
      headers['Content-Type'] = 'application/json';
    }

    const resp = await fetch(`${cfg.url}${endpoint}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });

    const text = await resp.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }

    if (!resp.ok) {
      const err = new Error((data && data.error) || `WhatsApp bridge error (${resp.status})`);
      err.status = resp.status;
      err.details = data;
      throw err;
    }

    return data;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      const timeoutErr = new Error('WhatsApp bridge timed out (Render free tier may be waking up—please retry in 20 seconds).');
      timeoutErr.status = 504;
      timeoutErr.code = 'WA_BRIDGE_TIMEOUT';
      throw timeoutErr;
    }
    if (!err.status) {
      err.status = 502;
      err.code = 'WA_BRIDGE_UNREACHABLE';
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function getIstClock(nowDate = new Date()) {
  const baseMs = nowDate instanceof Date ? nowDate.getTime() : Date.now();
  const ist = new Date(baseMs + 330 * 60 * 1000);
  const year = ist.getUTCFullYear();
  const monthIdx = ist.getUTCMonth();
  const dayNum = ist.getUTCDate();
  const dateIso = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return {
    year,
    monthIdx,
    dayNum,
    dateIso,
    displayDate: `${String(dayNum).padStart(2, '0')}-${monthNames[monthIdx]}-${year}`,
    monthLabel: `${monthNames[monthIdx]} ${year}`
  };
}

function normalizePhoneDigits(rawPhone, defaultCountryCode = '91') {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }
  if (digits.length === 10 && defaultCountryCode) {
    digits = defaultCountryCode + digits;
  }
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

function normalizeWhatsAppConfig(raw = {}, base = DEFAULT_WHATSAPP_CONFIG) {
  const current = base && typeof base === 'object' ? base : DEFAULT_WHATSAPP_CONFIG;
  const src = raw && typeof raw === 'object' ? raw : {};
  const srcTrig = src.triggers && typeof src.triggers === 'object' ? src.triggers : {};
  const baseTrig = current.triggers || DEFAULT_WHATSAPP_CONFIG.triggers;

  const dailyRaw = src.dailyLimit !== undefined ? Number(src.dailyLimit) : Number(current.dailyLimit || 50);
  const monthlyRaw = src.monthlyLimit !== undefined ? Number(src.monthlyLimit) : Number(current.monthlyLimit || 1000);
  const schedTime = /^\d{2}:\d{2}$/.test(String(src.scheduleTimeIst || ''))
    ? String(src.scheduleTimeIst)
    : (current.scheduleTimeIst || '20:30');

  return {
    triggers: {
      late: typeof srcTrig.late === 'boolean' ? srcTrig.late : Boolean(baseTrig.late),
      early: typeof srcTrig.early === 'boolean' ? srcTrig.early : Boolean(baseTrig.early),
      absent: typeof srcTrig.absent === 'boolean' ? srcTrig.absent : Boolean(baseTrig.absent),
      payslip: typeof srcTrig.payslip === 'boolean' ? srcTrig.payslip : Boolean(baseTrig.payslip)
    },
    dailyLimit: Number.isFinite(dailyRaw) ? Math.max(1, Math.min(250, Math.round(dailyRaw))) : 50,
    monthlyLimit: Number.isFinite(monthlyRaw) ? Math.max(1, Math.min(5000, Math.round(monthlyRaw))) : 1000,
    scheduleEnabled: typeof src.scheduleEnabled === 'boolean' ? src.scheduleEnabled : Boolean(current.scheduleEnabled),
    scheduleTimeIst: schedTime
  };
}

async function getWhatsAppConfig(orgKey = 'yashhonda') {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  if (getDatabaseMode() !== 'postgres') {
    const saved = mockStore.configsByOrg.get(normalizedOrg);
    return saved ? normalizeWhatsAppConfig(saved) : JSON.parse(JSON.stringify(DEFAULT_WHATSAPP_CONFIG));
  }

  try {
    const row = await queryOne(
      'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
      [normalizedOrg]
    );
    const saved = row && row.company_profile && row.company_profile.whatsapp_settings;
    return saved ? normalizeWhatsAppConfig(saved) : JSON.parse(JSON.stringify(DEFAULT_WHATSAPP_CONFIG));
  } catch (err) {
    console.warn(`[whatsapp-bridge] Failed to read config for "${normalizedOrg}":`, err.message);
    return JSON.parse(JSON.stringify(DEFAULT_WHATSAPP_CONFIG));
  }
}

async function saveWhatsAppConfig(orgKey = 'yashhonda', patch = {}, actor = 'Admin') {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const current = await getWhatsAppConfig(normalizedOrg);
  const merged = normalizeWhatsAppConfig(patch, current);

  if (getDatabaseMode() !== 'postgres') {
    mockStore.configsByOrg.set(normalizedOrg, merged);
    return merged;
  }

  await query(
    `INSERT INTO organizations (org_key, label, company_profile, updated_at)
     VALUES ($1, $2, jsonb_build_object('whatsapp_settings', $3::jsonb), NOW())
     ON CONFLICT (org_key) DO UPDATE
       SET company_profile = COALESCE(organizations.company_profile, '{}'::jsonb) || jsonb_build_object('whatsapp_settings', $3::jsonb),
           updated_at = NOW()`,
    [normalizedOrg, normalizedOrg === 'yashhonda' ? 'Yash Honda' : normalizedOrg, JSON.stringify(merged)]
  );

  await query(
    `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
     VALUES ($1, 'WHATSAPP_CONFIG_UPDATED', $2, 'whatsapp_settings', $3::jsonb, NOW())`,
    [normalizedOrg, String(actor || 'Admin').slice(0, 100), JSON.stringify(merged)]
  ).catch(() => {});

  return merged;
}

async function getBridgeSession(sessionKey = 'default') {
  const cleanKey = String(sessionKey || 'default').trim().slice(0, 64) || 'default';
  if (getDatabaseMode() !== 'postgres') {
    const saved = mockStore.sessions.get(cleanKey);
    return saved || {
      sessionKey: cleanKey,
      authFiles: {},
      queueState: {},
      status: 'DISCONNECTED',
      connectedPhone: '',
      updatedAt: null
    };
  }

  await ensureWhatsAppTables();
  const row = await queryOne(
    `SELECT session_key, auth_bundle, queue_state, status, connected_phone, updated_at
     FROM whatsapp_bridge_sessions
     WHERE session_key = $1
     LIMIT 1`,
    [cleanKey]
  ).catch(() => null);

  if (!row) {
    return {
      sessionKey: cleanKey,
      authFiles: {},
      queueState: {},
      status: 'DISCONNECTED',
      connectedPhone: '',
      updatedAt: null
    };
  }

  return {
    sessionKey: row.session_key,
    authFiles: row.auth_bundle && typeof row.auth_bundle === 'object' ? row.auth_bundle : {},
    queueState: row.queue_state && typeof row.queue_state === 'object' ? row.queue_state : {},
    status: row.status || 'DISCONNECTED',
    connectedPhone: row.connected_phone || '',
    updatedAt: row.updated_at || null
  };
}

async function saveBridgeSession({
  sessionKey = 'default',
  authFiles,
  queueState,
  status,
  connectedPhone,
  clearAuth = false,
  deliveryUpdate = null
} = {}) {
  const cleanKey = String(sessionKey || 'default').trim().slice(0, 64) || 'default';
  const current = await getBridgeSession(cleanKey);

  const nextAuth = clearAuth
    ? {}
    : (authFiles && typeof authFiles === 'object' ? authFiles : current.authFiles);
  const nextQueue = queueState && typeof queueState === 'object' ? queueState : current.queueState;
  const nextStatus = status ? String(status).slice(0, 32) : current.status;
  const nextPhone = clearAuth
    ? ''
    : (connectedPhone !== undefined ? String(connectedPhone || '').replace(/\D/g, '').slice(0, 30) : current.connectedPhone);

  if (getDatabaseMode() !== 'postgres') {
    mockStore.sessions.set(cleanKey, {
      sessionKey: cleanKey,
      authFiles: nextAuth,
      queueState: nextQueue,
      status: nextStatus,
      connectedPhone: nextPhone,
      updatedAt: new Date().toISOString()
    });
    if (deliveryUpdate && deliveryUpdate.refId) {
      await updateDispatchStatusByRef(deliveryUpdate);
    }
    return { ok: true, sessionKey: cleanKey, status: nextStatus, connectedPhone: nextPhone };
  }

  await ensureWhatsAppTables();
  await query(
    `INSERT INTO whatsapp_bridge_sessions (session_key, auth_bundle, queue_state, status, connected_phone, updated_at)
     VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, NOW())
     ON CONFLICT (session_key) DO UPDATE SET
       auth_bundle = EXCLUDED.auth_bundle,
       queue_state = EXCLUDED.queue_state,
       status = EXCLUDED.status,
       connected_phone = EXCLUDED.connected_phone,
       updated_at = NOW()`,
    [cleanKey, JSON.stringify(nextAuth), JSON.stringify(nextQueue), nextStatus, nextPhone]
  );

  if (deliveryUpdate && deliveryUpdate.refId) {
    await updateDispatchStatusByRef(deliveryUpdate);
  }

  return { ok: true, sessionKey: cleanKey, status: nextStatus, connectedPhone: nextPhone };
}

function makeRefId() {
  return `WA-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function insertDispatchLogs(orgKey = 'yashhonda', entries = []) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  if (!Array.isArray(entries) || entries.length === 0) return [];

  const normalized = entries.map((e) => ({
    refId: String(e.refId || makeRefId()).slice(0, 32),
    recipientName: String(e.recipientName || '').slice(0, 150),
    recipientPhone: String(e.recipientPhone || '').slice(0, 30),
    empKey: String(e.empKey || '').slice(0, 100),
    triggerType: String(e.triggerType || 'Attendance Alert').slice(0, 60),
    status: String(e.status || 'Queued').slice(0, 32),
    messagePreview: String(e.messagePreview || '').slice(0, 500),
    errorText: String(e.errorText || '').slice(0, 300),
    dedupKey: String(e.dedupKey || '').slice(0, 180),
    actor: String(e.actor || 'Admin').slice(0, 100),
    createdAt: e.createdAt || new Date().toISOString()
  }));

  if (getDatabaseMode() !== 'postgres') {
    const arr = mockStore.logsByOrg.get(normalizedOrg) || [];
    for (const item of [...normalized].reverse()) {
      arr.unshift(item);
    }
    mockStore.logsByOrg.set(normalizedOrg, arr.slice(0, 200));
    return normalized;
  }

  await ensureWhatsAppTables();
  for (const item of normalized) {
    await query(
      `INSERT INTO whatsapp_dispatch_logs (
         org_key, ref_id, recipient_name, recipient_phone, emp_key, trigger_type,
         status, message_preview, error_text, dedup_key, actor, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), NOW())
       ON CONFLICT (ref_id) DO UPDATE SET
         status = EXCLUDED.status,
         error_text = EXCLUDED.error_text,
         updated_at = NOW()`,
      [
        normalizedOrg,
        item.refId,
        item.recipientName,
        item.recipientPhone,
        item.empKey,
        item.triggerType,
        item.status,
        item.messagePreview,
        item.errorText,
        item.dedupKey,
        item.actor
      ]
    ).catch(() => {});
  }

  return normalized;
}

async function updateDispatchStatusByRef({ refId, status, error = '' }) {
  if (!refId || !status) return;
  const cleanRef = String(refId).trim().slice(0, 32);
  const cleanStatus = String(status).trim().slice(0, 32);
  const cleanErr = String(error || '').trim().slice(0, 300);

  if (getDatabaseMode() !== 'postgres') {
    for (const arr of mockStore.logsByOrg.values()) {
      for (const row of arr) {
        if (row.refId === cleanRef) {
          row.status = cleanStatus;
          row.errorText = cleanErr;
        }
      }
    }
    return;
  }

  await ensureWhatsAppTables();
  await query(
    `UPDATE whatsapp_dispatch_logs
     SET status = $2, error_text = $3, updated_at = NOW()
     WHERE ref_id = $1`,
    [cleanRef, cleanStatus, cleanErr]
  ).catch(() => {});
}

async function listDispatchLogs(orgKey = 'yashhonda', limit = 50) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));

  if (getDatabaseMode() !== 'postgres') {
    return (mockStore.logsByOrg.get(normalizedOrg) || []).slice(0, safeLimit).map((r) => ({
      id: r.refId,
      refId: r.refId,
      timestamp: r.createdAt,
      recipient: r.recipientName ? `${r.recipientName} (${r.recipientPhone})` : r.recipientPhone,
      recipientName: r.recipientName,
      recipientPhone: r.recipientPhone,
      empKey: r.empKey,
      type: r.triggerType,
      status: r.status,
      errorText: r.errorText || '',
      actor: r.actor
    }));
  }

  await ensureWhatsAppTables();
  const rows = await select(
    `SELECT ref_id, recipient_name, recipient_phone, emp_key, trigger_type, status, error_text, actor, created_at
     FROM whatsapp_dispatch_logs
     WHERE org_key = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [normalizedOrg, safeLimit]
  ).catch(() => []);

  return rows.map((r) => ({
    id: r.ref_id,
    refId: r.ref_id,
    timestamp: r.created_at,
    recipient: r.recipient_name ? `${r.recipient_name} (${r.recipient_phone})` : r.recipient_phone,
    recipientName: r.recipient_name,
    recipientPhone: r.recipient_phone,
    empKey: r.emp_key,
    type: r.trigger_type,
    status: r.status,
    errorText: r.error_text || '',
    actor: r.actor
  }));
}

async function clearDispatchLogs(orgKey = 'yashhonda') {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  if (getDatabaseMode() !== 'postgres') {
    mockStore.logsByOrg.set(normalizedOrg, []);
    return { ok: true };
  }
  await ensureWhatsAppTables();
  await query('DELETE FROM whatsapp_dispatch_logs WHERE org_key = $1', [normalizedOrg]);
  return { ok: true };
}

async function getQuotaSummary(orgKey = 'yashhonda') {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const ist = getIstClock();
  const monthPrefix = ist.dateIso.slice(0, 7);

  if (getDatabaseMode() !== 'postgres') {
    const arr = mockStore.logsByOrg.get(normalizedOrg) || [];
    let dailyCount = 0;
    let monthlyCount = 0;
    for (const r of arr) {
      if (r.status === 'Failed') continue;
      const dIso = getIstClock(new Date(r.createdAt || Date.now())).dateIso;
      if (dIso === ist.dateIso) dailyCount += 1;
      if (dIso.startsWith(monthPrefix)) monthlyCount += 1;
    }
    return { dailyCount, monthlyCount };
  }

  await ensureWhatsAppTables();
  const row = await queryOne(
    `SELECT
       COUNT(*) FILTER (
         WHERE status <> 'Failed'
           AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
       )::int AS daily_count,
       COUNT(*) FILTER (
         WHERE status <> 'Failed'
           AND DATE_TRUNC('month', created_at AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', NOW() AT TIME ZONE 'Asia/Kolkata')
       )::int AS monthly_count
     FROM whatsapp_dispatch_logs
     WHERE org_key = $1`,
    [normalizedOrg]
  ).catch(() => null);

  return {
    dailyCount: Number(row?.daily_count || 0),
    monthlyCount: Number(row?.monthly_count || 0)
  };
}

function isLateCode(code) {
  const c = String(code || '').trim().toUpperCase();
  return c === 'LT' || /^LT-\d+$/.test(c);
}

function isEarlyCode(code) {
  const c = String(code || '').trim().toUpperCase();
  return c === 'EG' || /^EG-\d+$/.test(c);
}

function isAbsentCode(code) {
  const c = String(code || '').trim().toUpperCase();
  return c === 'A' || c === 'AB';
}

async function fetchEmployeesWithAttendance(orgKey, year, monthIdx) {
  if (getDatabaseMode() !== 'postgres') {
    const emps = mockStore.employeesByOrg.get(orgKey) || [];
    const att = mockStore.attendanceByOrg.get(`${orgKey}::${year}::${monthIdx}`) || new Map();
    return emps.map((e) => ({
      ...e,
      days: (att.get(e.empKey)?.days) || e.days || {},
      dayDetails: (att.get(e.empKey)?.dayDetails) || e.dayDetails || {}
    }));
  }

  const empRows = await select(
    `SELECT emp_key, name, phone, dept_name, loc, doj, extra_meta
     FROM org_employees
     WHERE org_key = $1`,
    [orgKey]
  );

  const attRows = await select(
    `SELECT emp_key, days, day_details
     FROM attendance_monthly
     WHERE org_key = $1 AND year = $2 AND month_idx = $3`,
    [orgKey, year, monthIdx]
  );

  const attMap = new Map();
  for (const r of attRows) {
    attMap.set(r.emp_key, { days: r.days || {}, dayDetails: r.day_details || {} });
  }

  return empRows.map((emp) => {
    const att = attMap.get(emp.emp_key) || { days: {}, dayDetails: {} };
    return {
      empKey: emp.emp_key,
      name: emp.name || emp.emp_key,
      phone: emp.phone || '',
      dept: emp.dept_name || '',
      loc: emp.loc || '',
      doj: emp.doj || '',
      extraMeta: emp.extra_meta || {},
      days: att.days,
      dayDetails: att.dayDetails
    };
  });
}

function filterActiveEmployee(emp, evalDateIso) {
  const meta = { ...(emp.extraMeta || {}), status: emp.extraMeta?.status, terminated: emp.extraMeta?.terminated };
  if (isEmployeeInactive(meta) && !getEmployeeLeftDateIso(meta)) return false;
  if (getEmployeeLeftDateIso(meta) && isDateAfterExit(evalDateIso, meta)) return false;
  const dojIso = normalizeDateIso(emp.doj || emp.extraMeta?.doj);
  if (dojIso && evalDateIso < dojIso) return false;
  return true;
}

async function buildBroadcastMessages({
  orgKey = 'yashhonda',
  text,
  targetType = 'all',
  targetDept = '',
  targetLocation = '',
  targetEmpKey = ''
}) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const ist = getIstClock();
  const snapshot = await fetchEmployeesWithAttendance(normalizedOrg, ist.year, ist.monthIdx);

  const messages = [];
  let skippedNoPhone = 0;

  for (const emp of snapshot) {
    if (!filterActiveEmployee(emp, ist.dateIso)) continue;

    if (targetType === 'dept' && targetDept && String(emp.dept).trim().toLowerCase() !== String(targetDept).trim().toLowerCase()) {
      continue;
    }
    if (targetType === 'location' && targetLocation && String(emp.loc).trim().toLowerCase() !== String(targetLocation).trim().toLowerCase()) {
      continue;
    }
    if (targetType === 'employee' && targetEmpKey && emp.empKey !== targetEmpKey) {
      continue;
    }

    const digits = normalizePhoneDigits(emp.phone);
    if (!digits) {
      skippedNoPhone += 1;
      continue;
    }

    const refId = makeRefId();
    const formatted = `Dear *${emp.name}*,\n\n*[Yash Honda Announcement]*\n${String(text || '').trim()}\n\n— Yash Honda HR & Management`;
    messages.push({
      refId,
      empKey: emp.empKey,
      name: emp.name,
      phone: digits,
      type: 'Broadcast',
      text: formatted
    });
  }

  return { messages, skippedNoPhone, dateIso: ist.dateIso };
}

async function buildTriggerMessages({
  orgKey = 'yashhonda',
  triggerKey,
  dateIso = null
}) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const ist = getIstClock();
  let evalYear = ist.year;
  let evalMonthIdx = ist.monthIdx;
  let evalDayNum = ist.dayNum;
  let evalDateIso = ist.dateIso;
  let displayDate = ist.displayDate;
  let monthLabel = ist.monthLabel;

  if (dateIso && /^\d{4}-\d{2}-\d{2}$/.test(String(dateIso).trim())) {
    const clean = String(dateIso).trim();
    const [y, m, d] = clean.split('-').map(Number);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    evalYear = y;
    evalMonthIdx = m - 1;
    evalDayNum = d;
    evalDateIso = clean;
    displayDate = `${String(d).padStart(2, '0')}-${monthNames[m - 1]}-${y}`;
    monthLabel = `${monthNames[m - 1]} ${y}`;
  }

  const [snapshot, rules] = await Promise.all([
    fetchEmployeesWithAttendance(normalizedOrg, evalYear, evalMonthIdx),
    getDatabaseMode() === 'postgres'
      ? getOrgAttendanceRules(normalizedOrg)
      : Promise.resolve({ ...DEFAULT_ATTENDANCE_RULES })
  ]);

  const lateGrace = rules?.lateGraceMinutes ?? 5;
  const earlyGrace = rules?.earlyGraceMinutes ?? 5;
  const shiftStart = rules?.shiftStartTime || '09:30';
  const shiftEnd = rules?.shiftEndTime || '18:30';
  const absentCeil = Number(rules?.absentCeilingHours !== undefined ? rules.absentCeilingHours : 4.0).toFixed(1);
  const dayKey = String(evalDayNum);

  const typeLabelMap = {
    late: 'Late Alert',
    early: 'Early Logout',
    absent: 'Absent Alert',
    payslip: 'Monthly Attendance Summary'
  };

  const messages = [];
  let matchedCount = 0;
  let skippedNoPhone = 0;

  for (const emp of snapshot) {
    if (!filterActiveEmployee(emp, evalDateIso)) continue;
    const code = emp.days[dayKey];
    const detail = emp.dayDetails[dayKey] || null;

    let bodyText = '';
    if (triggerKey === 'late' && isLateCode(code)) {
      const inNote = detail?.inTime ? ` (IN: ${detail.inTime})` : '';
      bodyText = `Dear *${emp.name}*, your clock-in exceeded the shift grace limit (${lateGrace} mins) on *${displayDate}*${inNote}. Shift start: ${shiftStart}. Status logged as *LATE*.`;
    } else if (triggerKey === 'early' && isEarlyCode(code)) {
      const outNote = detail?.outTime ? ` (OUT: ${detail.outTime})` : '';
      bodyText = `Dear *${emp.name}*, your punch-out was recorded before scheduled shift completion (*${shiftEnd}*) on *${displayDate}*${outNote}. Early tolerance buffer: ${earlyGrace} mins. Status logged as *EARLY LOGOUT*.`;
    } else if (triggerKey === 'absent' && isAbsentCode(code)) {
      bodyText = `Dear *${emp.name}*, your recorded work duration on *${displayDate}* was below the minimum shift threshold (< ${absentCeil} hrs). Status logged as *ABSENT*. Please submit a regularization request in Employee Portal if applicable.`;
    } else if (triggerKey === 'payslip') {
      const presentCount = Object.values(emp.days || {}).filter((v) => String(v || '').trim().toUpperCase() === 'P').length;
      bodyText = `Dear *${emp.name}*, your monthly attendance summary for *${monthLabel}* (${presentCount} Present day(s) recorded so far) is ready to view in your Employee Portal.`;
    }

    if (!bodyText) continue;
    matchedCount += 1;

    const digits = normalizePhoneDigits(emp.phone);
    if (!digits) {
      skippedNoPhone += 1;
      continue;
    }

    const refId = makeRefId();
    messages.push({
      refId,
      empKey: emp.empKey,
      name: emp.name,
      phone: digits,
      type: typeLabelMap[triggerKey] || 'Attendance Alert',
      text: bodyText,
      dedupKey: `wa:${triggerKey}:${normalizedOrg}:${emp.empKey}:${evalDateIso}`
    });
  }

  return {
    messages,
    matchedCount,
    skippedNoPhone,
    dateIso: evalDateIso
  };
}

async function pingBridgeKeepAlive() {
  const cfg = getBridgeConfig();
  if (!cfg.configured) return { ok: false, skipped: true };
  try {
    const res = await fetch(`${cfg.url}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(8000)
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function authorizeWhatsAppRequest(req, res, { requireEdit = false, requestedOrgKey = null } = {}) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return null;

  const orgKey = String(requestedOrgKey || authUser.orgKey || 'yashhonda').trim().toLowerCase();
  if (!enforceOrgAccess(req, res, orgKey)) return null;

  const roleLower = String(authUser.role || '').trim().toLowerCase();
  if (!SOVEREIGN_ROLES.has(roleLower)) {
    const matrix = req.orgRbac ? req.orgRbac.matrix : null;
    const allowed = requireEdit
      ? hasPermission(authUser.role, 'whatsapp_editConfig', matrix)
      : (hasPermission(authUser.role, 'whatsapp_view', matrix) || hasPermission(authUser.role, 'whatsappMeta', matrix));
    if (!allowed) {
      sendJson(res, 403, {
        ok: false,
        error: 'Forbidden: Insufficient permissions for WhatsApp Bridge controls.'
      });
      return null;
    }
  }

  return { authUser, orgKey };
}

module.exports = {
  DEFAULT_WHATSAPP_CONFIG,
  mockStore,
  resetMockWhatsAppStore,
  getBridgeConfig,
  verifyBridgeSecret,
  ensureWhatsAppTables,
  callBridge,
  getIstClock,
  normalizePhoneDigits,
  normalizeWhatsAppConfig,
  getWhatsAppConfig,
  saveWhatsAppConfig,
  getBridgeSession,
  saveBridgeSession,
  makeRefId,
  insertDispatchLogs,
  updateDispatchStatusByRef,
  listDispatchLogs,
  clearDispatchLogs,
  getQuotaSummary,
  buildBroadcastMessages,
  buildTriggerMessages,
  pingBridgeKeepAlive,
  authorizeWhatsAppRequest
};
