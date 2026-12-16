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

const {
  getIstClockNow,
  normalizeTimeHhmm,
  parseTimeToMinutes,
  isWithinQuietHours,
  isLateCode,
  isEarlyCode,
  isHalfDayCode,
  isAbsentCode,
  fetchHolidayContext,
  isDayBlockedForEmployee
} = require('./notification-centre');
const { resolveTodayAbsentCutoff } = require('./shift-resolver');

const WA_CRITERIA_KEYS = ['lateArrival', 'missingPunch', 'absentToday', 'earlyLogout', 'halfDay'];
const WA_ADMIN_ALERT_KEYS = ['attendanceUploaded', 'lockWarning'];
const TRIGGER_MODES = new Set(['after_update_delay', 'immediate', 'scheduled_time']);

function isMissingPunchCode(code, detail = null) {
  const c = String(code || '').trim().toUpperCase();
  if (c === 'MP' || c === 'MISSING' || c === 'MISSING PUNCH' || c === 'MISSED') return true;
  return Boolean(detail && detail.singlePunch && !detail.cleared && !detail.is_manual && !detail.approved_cr);
}

const DEFAULT_WHATSAPP_CONFIG = {
  criteria: {
    lateArrival: { enabled: true },
    missingPunch: { enabled: true },
    absentToday: { enabled: false },
    earlyLogout: { enabled: false },
    halfDay: { enabled: true }
  },
  adminAlerts: {
    attendanceUploaded: true,
    lockWarning: true
  },
  schedule: {
    triggerMode: 'scheduled_time',
    triggerActive: false,
    delaySeconds: 10,
    delayMinutes: 10,
    delayUnit: 'seconds',
    scheduledTimeIst: '',
    skipSundaysHolidays: false,
    quietHoursEnabled: false,
    quietStartIst: '21:00',
    quietEndIst: '08:00'
  },
  triggers: {
    late: true,
    early: false,
    absent: false,
    payslip: false
  },
  dailyLimit: 50,
  monthlyLimit: 1000,
  scheduleEnabled: false,
  scheduleTimeIst: '',
  savedTriggers: []
};

const mockStore = {
  sessions: new Map(),
  configsByOrg: new Map(),
  logsByOrg: new Map(),
  employeesByOrg: new Map(),
  attendanceByOrg: new Map(),
  preferencesByOrg: new Map(),
  runtimeByOrg: new Map(),
  earlyDeliveryUpdates: new Map()
};

const reconcileDelayTimersByOrg = new Map();

let tablesEnsuredPromise = null;

function resetMockWhatsAppStore() {
  for (const timer of reconcileDelayTimersByOrg.values()) {
    clearTimeout(timer);
  }
  reconcileDelayTimersByOrg.clear();
  mockStore.sessions.clear();
  mockStore.configsByOrg.clear();
  mockStore.logsByOrg.clear();
  mockStore.employeesByOrg.clear();
  mockStore.attendanceByOrg.clear();
  mockStore.preferencesByOrg.clear();
  mockStore.runtimeByOrg.clear();
  mockStore.earlyDeliveryUpdates.clear();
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
        CREATE INDEX IF NOT EXISTS idx_wa_dispatch_dedup ON whatsapp_dispatch_logs (org_key, dedup_key);
        CREATE TABLE IF NOT EXISTS whatsapp_employee_preferences (
          pref_key VARCHAR(120) PRIMARY KEY,
          org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
          user_key VARCHAR(150) NOT NULL DEFAULT '',
          emp_key VARCHAR(100) NOT NULL DEFAULT '',
          phone VARCHAR(30) NOT NULL DEFAULT '',
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_wa_emp_pref_org_emp ON whatsapp_employee_preferences (org_key, emp_key);
        CREATE INDEX IF NOT EXISTS idx_wa_emp_pref_org_user ON whatsapp_employee_preferences (org_key, user_key);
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

function normalizeSavedTriggers(rawList, fallbackList = []) {
  const source = Array.isArray(rawList) ? rawList : (Array.isArray(fallbackList) ? fallbackList : []);
  const out = [];
  const seenIds = new Set();
  for (const item of source) {
    if (!item || typeof item !== 'object') continue;
    const rawMode = String(item.triggerMode || 'scheduled_time').trim();
    const triggerMode = TRIGGER_MODES.has(rawMode) ? rawMode : 'scheduled_time';
    const rawSecs = item.delaySeconds !== undefined ? Number(item.delaySeconds) : Number(item.delayMinutes);
    const delaySeconds = Number.isFinite(rawSecs) ? Math.max(0, Math.min(3600, Math.round(rawSecs))) : 10;
    const rawMins = Number(item.delayMinutes);
    const delayMinutes = Number.isFinite(rawMins) ? Math.max(0, Math.min(720, Math.round(rawMins))) : Math.min(720, delaySeconds);
    const scheduledTimeIst = item.scheduledTimeIst === '' ? '' : normalizeTimeHhmm(item.scheduledTimeIst, '');
    const id = String(item.id || `${triggerMode}_${delaySeconds}s_${scheduledTimeIst}_${out.length + 1}`).trim().slice(0, 80);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({
      id,
      triggerMode,
      delaySeconds,
      delayMinutes,
      scheduledTimeIst,
      savedAt: item.savedAt ? String(item.savedAt).slice(0, 64) : new Date().toISOString()
    });
    if (out.length >= 25) break;
  }
  return out;
}

function getAfterUpdateDelayWaitMs(schedule = {}) {
  if (schedule.delayUnit === 'minutes') {
    return Math.max(0, Number(schedule.delayMinutes || 0)) * 60 * 1000;
  }
  const secs = schedule.delaySeconds !== undefined ? Number(schedule.delaySeconds) : Number(schedule.delayMinutes || 0);
  return Math.max(0, Number.isFinite(secs) ? secs : 10) * 1000;
}

function getBridgeQueueIntervalOptions(settings = {}) {
  const rawSecs = Number(settings?.schedule?.delaySeconds);
  const delaySeconds = Number.isFinite(rawSecs) && rawSecs >= 0 ? Math.min(3600, Math.round(rawSecs)) : 10;
  return {
    delaySeconds,
    minIntervalMs: delaySeconds * 1000
  };
}

function normalizeWhatsAppConfig(raw = {}, base = DEFAULT_WHATSAPP_CONFIG) {
  const current = base && typeof base === 'object' ? base : DEFAULT_WHATSAPP_CONFIG;
  const src = raw && typeof raw === 'object' ? raw : {};

  const srcCrit = src.criteria && typeof src.criteria === 'object' ? src.criteria : {};
  const baseCrit = current.criteria || DEFAULT_WHATSAPP_CONFIG.criteria;
  const srcTrig = src.triggers && typeof src.triggers === 'object' ? src.triggers : {};
  const baseTrig = current.triggers || DEFAULT_WHATSAPP_CONFIG.triggers;

  const normalizedCriteria = {};
  for (const key of WA_CRITERIA_KEYS) {
    const baseItem = baseCrit[key] || DEFAULT_WHATSAPP_CONFIG.criteria[key];
    const inItem = srcCrit[key] && typeof srcCrit[key] === 'object' ? srcCrit[key] : {};
    let enabled = typeof inItem.enabled === 'boolean' ? inItem.enabled : Boolean(baseItem.enabled);

    // Sync legacy trigger toggles when caller passed `triggers` without `criteria`
    if (typeof inItem.enabled !== 'boolean') {
      if (key === 'lateArrival' && typeof srcTrig.late === 'boolean') enabled = srcTrig.late;
      if (key === 'earlyLogout' && typeof srcTrig.early === 'boolean') enabled = srcTrig.early;
      if (key === 'absentToday' && typeof srcTrig.absent === 'boolean') enabled = srcTrig.absent;
    }

    normalizedCriteria[key] = { enabled };
  }

  const srcAlerts = src.adminAlerts && typeof src.adminAlerts === 'object' ? src.adminAlerts : {};
  const baseAlerts = current.adminAlerts || DEFAULT_WHATSAPP_CONFIG.adminAlerts;
  const normalizedAlerts = {
    attendanceUploaded: typeof srcAlerts.attendanceUploaded === 'boolean'
      ? srcAlerts.attendanceUploaded
      : Boolean(baseAlerts.attendanceUploaded),
    lockWarning: typeof srcAlerts.lockWarning === 'boolean'
      ? srcAlerts.lockWarning
      : Boolean(baseAlerts.lockWarning)
  };

  const hasSchedulePatch = Boolean(src.schedule && typeof src.schedule === 'object');
  const srcSched = hasSchedulePatch ? src.schedule : {};
  const baseSched = current.schedule || DEFAULT_WHATSAPP_CONFIG.schedule;
  const candidateMode = String(srcSched.triggerMode || baseSched.triggerMode || 'scheduled_time').trim();
  const triggerMode = TRIGGER_MODES.has(candidateMode) ? candidateMode : 'scheduled_time';
  const triggerActive = typeof srcSched.triggerActive === 'boolean'
    ? srcSched.triggerActive
    : (hasSchedulePatch ? true : Boolean(baseSched.triggerActive));
  const rawDelaySecs = srcSched.delaySeconds !== undefined ? Number(srcSched.delaySeconds) : Number(baseSched.delaySeconds);
  const delaySeconds = Number.isFinite(rawDelaySecs) ? Math.max(0, Math.min(3600, Math.round(rawDelaySecs))) : 10;
  const rawDelay = srcSched.delayMinutes !== undefined ? Number(srcSched.delayMinutes) : Number(baseSched.delayMinutes);
  const delayMinutes = Number.isFinite(rawDelay) ? Math.max(0, Math.min(720, Math.round(rawDelay))) : 10;
  const delayUnit = srcSched.delaySeconds !== undefined || srcSched.delayUnit === 'seconds'
    ? 'seconds'
    : (srcSched.delayMinutes !== undefined && srcSched.delaySeconds === undefined
      ? 'minutes'
      : (baseSched.delayUnit === 'minutes' ? 'minutes' : 'seconds'));
  const rawScheduledTime = srcSched.scheduledTimeIst !== undefined ? srcSched.scheduledTimeIst : src.scheduleTimeIst;
  const scheduledTimeIst = rawScheduledTime === ''
    ? ''
    : normalizeTimeHhmm(
      rawScheduledTime,
      baseSched.scheduledTimeIst || ''
    );

  const dailyRaw = src.dailyLimit !== undefined ? Number(src.dailyLimit) : Number(current.dailyLimit || 50);
  const monthlyRaw = src.monthlyLimit !== undefined ? Number(src.monthlyLimit) : Number(current.monthlyLimit || 1000);

  let savedTriggers = normalizeSavedTriggers(src.savedTriggers, current.savedTriggers);
  if (savedTriggers.length === 0 && triggerActive && (triggerMode !== 'scheduled_time' || scheduledTimeIst)) {
    savedTriggers = [{
      id: 'trig_active_default',
      triggerMode,
      delaySeconds,
      scheduledTimeIst,
      savedAt: new Date().toISOString()
    }];
  }

  return {
    criteria: normalizedCriteria,
    adminAlerts: normalizedAlerts,
    schedule: {
      triggerMode,
      triggerActive,
      delaySeconds,
      delayMinutes,
      delayUnit,
      scheduledTimeIst,
      skipSundaysHolidays: typeof srcSched.skipSundaysHolidays === 'boolean'
        ? srcSched.skipSundaysHolidays
        : Boolean(baseSched.skipSundaysHolidays),
      quietHoursEnabled: typeof srcSched.quietHoursEnabled === 'boolean'
        ? srcSched.quietHoursEnabled
        : Boolean(baseSched.quietHoursEnabled),
      quietStartIst: normalizeTimeHhmm(srcSched.quietStartIst, baseSched.quietStartIst || '21:00'),
      quietEndIst: normalizeTimeHhmm(srcSched.quietEndIst, baseSched.quietEndIst || '08:00')
    },
    triggers: {
      late: normalizedCriteria.lateArrival.enabled,
      early: normalizedCriteria.earlyLogout.enabled,
      absent: normalizedCriteria.absentToday.enabled,
      payslip: typeof srcTrig.payslip === 'boolean' ? srcTrig.payslip : Boolean(baseTrig.payslip)
    },
    dailyLimit: Number.isFinite(dailyRaw) ? Math.max(1, Math.min(250, Math.round(dailyRaw))) : 50,
    monthlyLimit: Number.isFinite(monthlyRaw) ? Math.max(1, Math.min(5000, Math.round(monthlyRaw))) : 1000,
    scheduleEnabled: Boolean(triggerActive && triggerMode === 'scheduled_time' && scheduledTimeIst),
    scheduleTimeIst: scheduledTimeIst,
    savedTriggers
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

  const normalized = entries.map((e) => {
    const refId = String(e.refId || makeRefId()).slice(0, 32);
    const early = mockStore.earlyDeliveryUpdates.get(refId);
    if (early) mockStore.earlyDeliveryUpdates.delete(refId);
    return {
      refId,
      recipientName: String(e.recipientName || '').slice(0, 150),
      recipientPhone: String(e.recipientPhone || '').slice(0, 30),
      empKey: String(e.empKey || '').slice(0, 100),
      triggerType: String(e.triggerType || 'Attendance Alert').slice(0, 60),
      status: early ? early.status : String(e.status || 'Queued').slice(0, 32),
      messagePreview: String(e.messagePreview || '').slice(0, 500),
      errorText: early ? early.errorText : String(e.errorText || '').slice(0, 300),
      dedupKey: String(e.dedupKey || '').slice(0, 180),
      actor: String(e.actor || 'Admin').slice(0, 100),
      createdAt: e.createdAt || new Date().toISOString()
    };
  });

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
         status = CASE
           WHEN whatsapp_dispatch_logs.status IN ('Delivered', 'Failed') THEN whatsapp_dispatch_logs.status
           ELSE EXCLUDED.status
         END,
         error_text = CASE
           WHEN whatsapp_dispatch_logs.status IN ('Delivered', 'Failed') THEN whatsapp_dispatch_logs.error_text
           ELSE EXCLUDED.error_text
         END,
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
    let matched = false;
    for (const arr of mockStore.logsByOrg.values()) {
      for (const row of arr) {
        if (row.refId === cleanRef) {
          row.status = cleanStatus;
          row.errorText = cleanErr;
          row.updatedAt = new Date().toISOString();
          matched = true;
        }
      }
    }
    if (!matched) {
      mockStore.earlyDeliveryUpdates.set(cleanRef, { status: cleanStatus, errorText: cleanErr });
    }
    return;
  }

  await ensureWhatsAppTables();
  const upd = await query(
    `UPDATE whatsapp_dispatch_logs
     SET status = $2, error_text = $3, updated_at = NOW()
     WHERE ref_id = $1`,
    [cleanRef, cleanStatus, cleanErr]
  ).catch(() => null);

  if (!upd || !upd.rowCount) {
    mockStore.earlyDeliveryUpdates.set(cleanRef, { status: cleanStatus, errorText: cleanErr });
    if (mockStore.earlyDeliveryUpdates.size > 500) {
      const oldest = mockStore.earlyDeliveryUpdates.keys().next().value;
      if (oldest) mockStore.earlyDeliveryUpdates.delete(oldest);
    }
  }
}

async function listDispatchLogs(orgKey = 'yashhonda', limit = 50) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));

  if (getDatabaseMode() !== 'postgres') {
    return (mockStore.logsByOrg.get(normalizedOrg) || []).slice(0, safeLimit).map((r) => ({
      id: r.refId,
      refId: r.refId,
      timestamp: (r.status === 'Delivered' || r.status === 'Failed') ? (r.updatedAt || r.createdAt) : r.createdAt,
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
    `SELECT ref_id, recipient_name, recipient_phone, emp_key, trigger_type, status, error_text, actor, created_at, updated_at
     FROM whatsapp_dispatch_logs
     WHERE org_key = $1
     ORDER BY COALESCE(updated_at, created_at) DESC
     LIMIT $2`,
    [normalizedOrg, safeLimit]
  ).catch(() => []);

  return rows.map((r) => ({
    id: r.ref_id,
    refId: r.ref_id,
    timestamp: (r.status === 'Delivered' || r.status === 'Failed') ? (r.updated_at || r.created_at) : r.created_at,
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

async function fetchEmployeesWithAttendance(orgKey, year, monthIdx) {
  if (getDatabaseMode() !== 'postgres') {
    const emps = mockStore.employeesByOrg.get(orgKey) || [];
    const att = mockStore.attendanceByOrg.get(`${orgKey}::${year}::${monthIdx}`) || new Map();
    return emps.map((e) => ({
      ...e,
      role: e.role || e.extraMeta?.role || 'Employee',
      days: (att.get(e.empKey)?.days) || e.days || {},
      dayDetails: (att.get(e.empKey)?.dayDetails) || e.dayDetails || {}
    }));
  }

  const empRows = await select(
    `SELECT emp_key, name, phone, dept_name, loc, assigned_shift_id, shift, is_dynamic_shift, doj, extra_meta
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
      assignedShiftId: emp.assigned_shift_id || '',
      shift: emp.shift || '',
      isDynamicShift: Boolean(emp.is_dynamic_shift),
      role: (emp.extra_meta && emp.extra_meta.role) || 'Employee',
      doj: emp.doj || '',
      extraMeta: emp.extra_meta || {},
      days: att.days,
      dayDetails: att.dayDetails
    };
  });
}

function buildPrefKey(orgKey, empKey, userKey) {
  const cleanOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const id = String(empKey || userKey || 'unknown').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return `${cleanOrg}:${id}`;
}

async function getEmployeeWhatsAppPreference({ orgKey = 'yashhonda', userKey = '', empKey = '', phone = '' }) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const digits = normalizePhoneDigits(phone);

  if (getDatabaseMode() !== 'postgres') {
    const orgMap = mockStore.preferencesByOrg.get(normalizedOrg) || new Map();
    const row = (empKey && orgMap.get(empKey)) || (userKey && orgMap.get(userKey)) || null;
    return {
      enabled: row ? Boolean(row.enabled) : true,
      hasPhone: Boolean(digits),
      phone: digits || ''
    };
  }

  await ensureWhatsAppTables();
  const row = await queryOne(
    `SELECT enabled, phone
       FROM whatsapp_employee_preferences
      WHERE org_key = $1
        AND (($2 <> '' AND emp_key = $2) OR ($3 <> '' AND user_key = $3))
      ORDER BY updated_at DESC
      LIMIT 1`,
    [normalizedOrg, String(empKey || '').trim(), String(userKey || '').trim()]
  ).catch(() => null);

  return {
    enabled: row ? Boolean(row.enabled) : true,
    hasPhone: Boolean(digits),
    phone: digits || ''
  };
}

async function setEmployeeWhatsAppPreference({
  orgKey = 'yashhonda',
  userKey = '',
  empKey = '',
  phone = '',
  enabled = true
}) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const digits = normalizePhoneDigits(phone);
  const nextEnabled = Boolean(enabled);

  if (getDatabaseMode() !== 'postgres') {
    if (!mockStore.preferencesByOrg.has(normalizedOrg)) {
      mockStore.preferencesByOrg.set(normalizedOrg, new Map());
    }
    const orgMap = mockStore.preferencesByOrg.get(normalizedOrg);
    const entry = { userKey, empKey, phone: digits || '', enabled: nextEnabled, updatedAt: new Date().toISOString() };
    if (empKey) orgMap.set(empKey, entry);
    if (userKey) orgMap.set(userKey, entry);
    return {
      enabled: nextEnabled,
      hasPhone: Boolean(digits),
      phone: digits || ''
    };
  }

  await ensureWhatsAppTables();
  const prefKey = buildPrefKey(normalizedOrg, empKey, userKey);
  await query(
    `INSERT INTO whatsapp_employee_preferences (
       pref_key, org_key, user_key, emp_key, phone, enabled, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (pref_key) DO UPDATE SET
       user_key = EXCLUDED.user_key,
       emp_key = EXCLUDED.emp_key,
       phone = EXCLUDED.phone,
       enabled = EXCLUDED.enabled,
       updated_at = NOW()`,
    [prefKey, normalizedOrg, String(userKey || '').slice(0, 150), String(empKey || '').slice(0, 100), digits || '', nextEnabled]
  );

  return {
    enabled: nextEnabled,
    hasPhone: Boolean(digits),
    phone: digits || ''
  };
}

async function fetchOptedOutKeys(orgKey = 'yashhonda') {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const empKeys = new Set();
  const userKeys = new Set();
  const phones10 = new Set();

  if (getDatabaseMode() !== 'postgres') {
    const orgMap = mockStore.preferencesByOrg.get(normalizedOrg);
    if (orgMap) {
      for (const row of orgMap.values()) {
        if (row.enabled !== false) continue;
        if (row.empKey) empKeys.add(row.empKey);
        if (row.userKey) userKeys.add(row.userKey);
        const p = String(row.phone || '').replace(/\D/g, '');
        if (p.length >= 10) phones10.add(p.slice(-10));
      }
    }
    return { empKeys, userKeys, phones10 };
  }

  await ensureWhatsAppTables();
  const rows = await select(
    `SELECT emp_key, user_key, phone
       FROM whatsapp_employee_preferences
      WHERE org_key = $1 AND enabled = FALSE`,
    [normalizedOrg]
  ).catch(() => []);

  for (const r of rows) {
    if (r.emp_key) empKeys.add(r.emp_key);
    if (r.user_key) userKeys.add(r.user_key);
    const p = String(r.phone || '').replace(/\D/g, '');
    if (p.length >= 10) phones10.add(p.slice(-10));
  }
  return { empKeys, userKeys, phones10 };
}

function isOptedOut(optedOut, { empKey = '', userKey = '', phone = '' }) {
  if (!optedOut) return false;
  if (empKey && optedOut.empKeys.has(empKey)) return true;
  if (userKey && optedOut.userKeys.has(userKey)) return true;
  const p = String(phone || '').replace(/\D/g, '');
  if (p.length >= 10 && optedOut.phones10.has(p.slice(-10))) return true;
  return false;
}

async function listOrgWhatsAppSubscribers(orgKey = 'yashhonda') {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const ist = getIstClock();
  const [snapshot, optedOut] = await Promise.all([
    fetchEmployeesWithAttendance(normalizedOrg, ist.year, ist.monthIdx),
    fetchOptedOutKeys(normalizedOrg)
  ]);

  const list = [];
  for (const emp of snapshot) {
    if (!filterActiveEmployee(emp, ist.dateIso)) continue;
    if (String(emp.role || '').trim().toLowerCase() === 'super_admin') continue;
    const digits = normalizePhoneDigits(emp.phone);
    const opted = isOptedOut(optedOut, { empKey: emp.empKey, phone: digits || emp.phone });
    list.push({
      empKey: emp.empKey,
      name: emp.name,
      phone: digits || '',
      hasPhone: Boolean(digits),
      dept: emp.dept || '',
      loc: emp.loc || '',
      role: emp.role || 'Employee',
      enabled: Boolean(digits) && !opted,
      optedOut: opted
    });
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

async function fetchProvisionedRecipients(orgKey = 'yashhonda', { roles = null } = {}) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const roleSet = roles ? new Set(roles.map((r) => String(r).toLowerCase())) : null;

  if (getDatabaseMode() !== 'postgres') {
    const emps = mockStore.employeesByOrg.get(normalizedOrg) || [];
    return emps
      .filter((e) => {
        const r = String(e.role || e.extraMeta?.role || 'employee').toLowerCase();
        if (r === 'super_admin' || e.isPlatformSuperAdmin) return false;
        return !roleSet || roleSet.has(r);
      })
      .map((e) => ({
        userKey: e.userKey || e.empKey,
        empKey: e.empKey,
        name: e.name,
        phone: e.phone,
        role: e.role || 'Employee'
      }));
  }

  const rows = await select(
    `SELECT user_key, emp_key, name, phone, location, COALESCE(role_key, role, 'Employee') AS role_name
       FROM provisioned_users
      WHERE org_key = $1
        AND COALESCE(is_platform_super_admin, FALSE) = FALSE
        AND LOWER(COALESCE(role_key, role, '')) <> 'super_admin'`,
    [normalizedOrg]
  ).catch(() => []);

  return rows
    .filter((r) => !roleSet || roleSet.has(String(r.role_name || '').trim().toLowerCase()))
    .map((r) => ({
      userKey: r.user_key,
      empKey: r.emp_key || '',
      name: r.name || r.user_key,
      phone: r.phone || '',
      loc: r.location || '',
      role: r.role_name || 'Employee'
    }));
}

async function hasSentDedupKey(orgKey, dedupKey) {
  if (!dedupKey) return false;
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();

  if (getDatabaseMode() !== 'postgres') {
    const arr = mockStore.logsByOrg.get(normalizedOrg) || [];
    return arr.some((r) => r.dedupKey === dedupKey && r.status !== 'Failed');
  }

  await ensureWhatsAppTables();
  const row = await queryOne(
    `SELECT 1 AS found
       FROM whatsapp_dispatch_logs
      WHERE org_key = $1 AND dedup_key = $2 AND status <> 'Failed'
      LIMIT 1`,
    [normalizedOrg, String(dedupKey).slice(0, 180)]
  ).catch(() => null);
  return Boolean(row);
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
  title = '',
  text,
  targetType = 'all',
  targetRole = '',
  targetDept = '',
  targetLocation = '',
  targetEmpKey = ''
}) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const ist = getIstClock();
  const [snapshot, optedOut, branchBrands] = await Promise.all([
    fetchEmployeesWithAttendance(normalizedOrg, ist.year, ist.monthIdx),
    fetchOptedOutKeys(normalizedOrg),
    fetchOrgBranchBrands(normalizedOrg)
  ]);

  const empLocByKey = new Map();
  for (const e of snapshot) {
    if (e.empKey && e.loc) empLocByKey.set(e.empKey, e.loc);
  }

  const messages = [];
  let skippedNoPhone = 0;
  let skippedOptOut = 0;
  const customTitle = String(title || '').trim();
  const cleanBody = String(text || '').trim();

  if (targetType === 'admins' || targetType === 'role') {
    const targetRoles = targetType === 'admins'
      ? ['admin', 'owner', 'ceo']
      : [String(targetRole || 'Employee').trim().toLowerCase()];
    const recipients = await fetchProvisionedRecipients(normalizedOrg, { roles: targetRoles });
    const seenPhones = new Set();

    // Fall back to org_employees role metadata if provisioned_users had no role matches
    const candidates = recipients.length > 0
      ? recipients
      : snapshot
          .filter((emp) => filterActiveEmployee(emp, ist.dateIso) && targetRoles.includes(String(emp.role || 'Employee').toLowerCase()))
          .map((emp) => ({ userKey: '', empKey: emp.empKey, name: emp.name, phone: emp.phone, loc: emp.loc || '' }));

    for (const rec of candidates) {
      if (isOptedOut(optedOut, rec)) {
        skippedOptOut += 1;
        continue;
      }
      const digits = normalizePhoneDigits(rec.phone);
      if (!digits) {
        skippedNoPhone += 1;
        continue;
      }
      if (seenPhones.has(digits)) continue;
      seenPhones.add(digits);

      const recLoc = rec.loc || empLocByKey.get(rec.empKey) || '';
      const brandCfg = resolveBrandForLocation(recLoc, branchBrands);
      const heading = customTitle || `${brandCfg.brandName} Announcement`;

      messages.push({
        refId: makeRefId(),
        empKey: rec.empKey || '',
        name: rec.name,
        phone: digits,
        type: 'Broadcast',
        text: appendEmployeeBrandFooter(
          `Dear *${rec.name}*,\n\n*[${heading}]*\n${cleanBody}\n\n— ${brandCfg.brandName} HR & Management`,
          recLoc,
          branchBrands
        ),
        includeFooter: false
      });
    }
    return { messages, skippedNoPhone, skippedOptOut, dateIso: ist.dateIso };
  }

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

    if (isOptedOut(optedOut, { empKey: emp.empKey, phone: emp.phone })) {
      skippedOptOut += 1;
      continue;
    }

    const digits = normalizePhoneDigits(emp.phone);
    if (!digits) {
      skippedNoPhone += 1;
      continue;
    }

    const brandCfg = resolveBrandForLocation(emp.loc, branchBrands);
    const heading = customTitle || `${brandCfg.brandName} Announcement`;
    messages.push({
      refId: makeRefId(),
      empKey: emp.empKey,
      name: emp.name,
      phone: digits,
      type: 'Broadcast',
      text: appendEmployeeBrandFooter(`Dear *${emp.name}*,\n\n*[${heading}]*\n${cleanBody}\n\n— ${brandCfg.brandName} HR & Management`, emp.loc, branchBrands),
      includeFooter: false
    });
  }

  return { messages, skippedNoPhone, skippedOptOut, dateIso: ist.dateIso };
}

function isHairportLocation(loc) {
  return /\bhairport\b/i.test(String(loc || '').trim());
}

async function fetchOrgBranchBrands(orgKey = 'yashhonda') {
  if (getDatabaseMode() !== 'postgres') return {};
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const row = await queryOne(
    'SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1',
    [normalizedOrg]
  ).catch(() => null);
  return (row?.company_profile && typeof row.company_profile.branchBrands === 'object')
    ? row.company_profile.branchBrands
    : {};
}

function resolveBrandForLocation(loc, branchBrands = {}) {
  const key = String(loc || '').trim().toLowerCase();
  let stored = null;
  if (key && branchBrands && typeof branchBrands === 'object') {
    for (const [k, v] of Object.entries(branchBrands)) {
      if (String(k || '').trim().toLowerCase() === key && v && typeof v === 'object') {
        stored = v;
        break;
      }
    }
  }
  const brandName = String(stored?.brandName || '').trim() || (isHairportLocation(loc) ? 'Hairport' : 'Yash Honda');
  const hrFooter = String(stored?.hrFooter || '').trim()
    || `Please save this official ${brandName} HR number in your contacts to ensure uninterrupted attendance alerts.`;
  return { brandName, hrFooter };
}

function getEmployeeBrandFooter(loc, branchBrands = {}) {
  return resolveBrandForLocation(loc, branchBrands).hrFooter;
}

function appendEmployeeBrandFooter(text, loc, branchBrands = {}) {
  const body = String(text || '').trim();
  const footer = getEmployeeBrandFooter(loc, branchBrands);
  if (!body || body.includes(footer)) return body;
  return `${body}\n\n_${footer}_`;
}

function getWhatsAppCriterionLabel(criterion) {
  switch (criterion) {
    case 'lateArrival': return 'Late Arrival (Daily)';
    case 'missingPunch': return 'Missing Punch (MP)';
    case 'absentToday': return 'Marked Absent Today';
    case 'earlyLogout': return 'Early Logout';
    case 'halfDay': return 'Half Day (HD)';
    default: return criterion;
  }
}

function parseHhMmToMins(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function buildWhatsAppCriterionText({ criterion, empName, displayDate, detail, rules }) {
  const shiftStart = (detail?.shiftInfo?.start && String(detail.shiftInfo.start).trim()) || rules?.shiftStartTime || '09:30';
  const shiftEnd = (detail?.shiftInfo?.end && String(detail.shiftInfo.end).trim()) || rules?.shiftEndTime || '18:30';
  const absentCeil = Number(rules?.absentCeilingHours !== undefined ? rules.absentCeilingHours : 4.0).toFixed(1);
  const inTime = (detail?.inTime && String(detail.inTime).trim()) || '';
  const outTime = (detail?.outTime && String(detail.outTime).trim()) || '';

  let lateMins = Number(detail?.lateMin ?? detail?.rawLateMin ?? 0);
  if ((!Number.isFinite(lateMins) || lateMins <= 0) && inTime) {
    const inM = parseHhMmToMins(inTime);
    const startM = parseHhMmToMins(shiftStart);
    if (inM !== null && startM !== null && inM > startM) {
      lateMins = inM - startM;
    }
  }

  let earlyMins = Number(detail?.earlyMin ?? detail?.rawEarlyMin ?? 0);
  if ((!Number.isFinite(earlyMins) || earlyMins <= 0) && outTime) {
    const outM = parseHhMmToMins(outTime);
    const endM = parseHhMmToMins(shiftEnd);
    if (outM !== null && endM !== null && endM > outM) {
      earlyMins = endM - outM;
    }
  }

  switch (criterion) {
    case 'lateArrival': {
      const latePart = lateMins > 0 ? ` by *${Math.round(lateMins)} mins*` : '';
      const inPart = inTime ? ` | Clock-in: *${inTime}*` : '';
      return `Dear *${empName}*, you are marked *LATE*${latePart} today (*${displayDate}*). Shift: *${shiftStart}–${shiftEnd}*${inPart}.`;
    }
    case 'missingPunch': {
      const punchTime = inTime || outTime;
      const punchPart = punchTime ? ` (*${punchTime}*)` : '';
      return `Dear *${empName}*, you are marked *MISSING PUNCH (MP)* today (*${displayDate}*) as only one punch${punchPart} was recorded.`;
    }
    case 'absentToday': {
      const hasAnyPunch = Boolean(inTime || outTime || detail?.singlePunch || Number(detail?.punchCount || 0) > 0);
      if (!hasAnyPunch) {
        return `Dear *${empName}*, you are marked *ABSENT* today (*${displayDate}*) due to *no biometric punches*.`;
      }
      return `Dear *${empName}*, you are marked *ABSENT* today (*${displayDate}*) as work hours were below minimum (< ${absentCeil} hrs).`;
    }
    case 'earlyLogout': {
      const earlyPart = earlyMins > 0 ? ` by *${Math.round(earlyMins)} mins*` : '';
      const outPart = outTime ? ` | Clock-out: *${outTime}*` : '';
      return `Dear *${empName}*, you are marked *EARLY LOGOUT*${earlyPart} today (*${displayDate}*). Shift: *${shiftStart}–${shiftEnd}*${outPart}.`;
    }
    case 'halfDay':
      return `Dear *${empName}*, your attendance for *${displayDate}* is marked as *HALF DAY (HD)* (Shift: *${shiftStart}–${shiftEnd}*).`;
    default:
      return `Dear *${empName}*, please check your attendance update for *${displayDate}* in Employee Portal.`;
  }
}

async function evaluateAndDispatchWhatsAppCriterion({
  orgKey = 'yashhonda',
  criterion,
  mode = 'manual',
  actor = 'Admin',
  settingsOverride = null,
  nowDate = new Date(),
  targetDateIso = null
}) {
  if (!WA_CRITERIA_KEYS.includes(criterion)) {
    throw new Error(`Invalid WhatsApp criterion: ${criterion}`);
  }

  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const settings = settingsOverride || (await getWhatsAppConfig(normalizedOrg));
  const critConfig = settings.criteria?.[criterion] || {};

  if (mode === 'auto' && critConfig.enabled !== true) {
    return { ok: true, criterion, skipped: true, reason: 'rule_disabled', matchedCount: 0, queued: 0 };
  }

  if (mode === 'auto' && isWithinQuietHours(settings.schedule, nowDate)) {
    return { ok: true, criterion, skipped: true, reason: 'quiet_hours', matchedCount: 0, queued: 0 };
  }

  const bridgeCfg = getBridgeConfig();
  if (!bridgeCfg.configured) {
    if (mode === 'auto') {
      return { ok: true, criterion, skipped: true, reason: 'bridge_not_configured', matchedCount: 0, queued: 0 };
    }
    const err = new Error('WA_BRIDGE_URL is not configured yet. Deploy whatsapp-bridge on Render first.');
    err.status = 400;
    throw err;
  }

  const ist = getIstClockNow(nowDate);
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let evalYear = ist.year;
  let evalMonthIdx = ist.monthIdx;
  let evalDayNum = ist.dayNum;
  let evalDayOfWeek = ist.dayOfWeek;
  let evalDateIso = ist.dateIso;

  if (targetDateIso && /^\d{4}-\d{2}-\d{2}$/.test(String(targetDateIso).trim())) {
    const clean = String(targetDateIso).trim();
    const [y, m, d] = clean.split('-').map(Number);
    evalYear = y;
    evalMonthIdx = m - 1;
    evalDayNum = d;
    evalDayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    evalDateIso = clean;
  }
  const displayDate = `${String(evalDayNum).padStart(2, '0')}-${monthNames[evalMonthIdx]}-${evalYear}`;

  const needAbsentCutoffContext = Boolean(
    criterion === 'absentToday' &&
    evalDateIso === ist.dateIso &&
    getDatabaseMode() === 'postgres'
  );

  const [holidayCtx, snapshot, rules, optedOut, quota, orgShiftsRows, empShiftsRows] = await Promise.all([
    (settings.schedule?.skipSundaysHolidays || needAbsentCutoffContext)
      ? fetchHolidayContext(normalizedOrg)
      : Promise.resolve({ holidays: [], exceptions: [] }),
    fetchEmployeesWithAttendance(normalizedOrg, evalYear, evalMonthIdx),
    getDatabaseMode() === 'postgres'
      ? getOrgAttendanceRules(normalizedOrg)
      : Promise.resolve({ ...DEFAULT_ATTENDANCE_RULES }),
    fetchOptedOutKeys(normalizedOrg),
    getQuotaSummary(normalizedOrg),
    needAbsentCutoffContext
      ? select('SELECT * FROM org_shifts WHERE org_key = $1', [normalizedOrg]).catch(() => [])
      : Promise.resolve([]),
    needAbsentCutoffContext
      ? select('SELECT emp_key, shift_id, slot_order, is_primary, applicable_days FROM employee_shifts WHERE org_key = $1 ORDER BY slot_order ASC', [normalizedOrg]).catch(() => [])
      : Promise.resolve([])
  ]);
  const holidays = holidayCtx?.holidays || [];
  const exceptions = holidayCtx?.exceptions || [];

  const shiftsMap = new Map();
  const empShiftsMap = new Map();
  if (needAbsentCutoffContext) {
    for (const s of (orgShiftsRows || [])) {
      shiftsMap.set(s.shift_id, s);
    }
    for (const es of (empShiftsRows || [])) {
      if (!empShiftsMap.has(es.emp_key)) empShiftsMap.set(es.emp_key, []);
      empShiftsMap.get(es.emp_key).push(es);
    }
  }

  const dayKey = String(evalDayNum);
  const matched = [];

  for (const emp of snapshot) {
    if (!filterActiveEmployee(emp, evalDateIso)) continue;
    if (mode === 'auto' && settings.schedule?.skipSundaysHolidays) {
      if (isDayBlockedForEmployee({ dateIso: evalDateIso, dayOfWeek: evalDayOfWeek, empBranch: emp.loc, holidays, exceptions })) {
        continue;
      }
    }

    const code = emp.days[dayKey];
    const detail = emp.dayDetails[dayKey] || null;
    if (criterion === 'lateArrival' && isLateCode(code)) {
      matched.push({ emp, code, detail });
    } else if (criterion === 'earlyLogout' && isEarlyCode(code)) {
      matched.push({ emp, code, detail });
    } else if (criterion === 'halfDay' && isHalfDayCode(code)) {
      matched.push({ emp, code: 'HD', detail });
    } else if (criterion === 'absentToday') {
      let effectiveAbsent = isAbsentCode(code);
      const hasBlankCode = !code || String(code).trim() === '' || String(code).trim() === '-';
      const hasPunchOrOverride = Boolean(
        detail && (
          detail.is_manual ||
          detail.approved_cr ||
          detail.cleared ||
          detail.inTime ||
          detail.outTime ||
          detail.singlePunch ||
          Number(detail.punchCount || 0) > 0
        )
      );
      if (!effectiveAbsent && needAbsentCutoffContext && hasBlankCode && !hasPunchOrOverride) {
        const cutoff = resolveTodayAbsentCutoff({
          dateStr: evalDateIso,
          dayOfWeek: evalDayOfWeek,
          empMeta: {
            loc: emp.loc || '',
            assigned_shift_id: emp.assignedShiftId || '',
            shift: emp.shift || '',
            is_dynamic_shift: Boolean(emp.isDynamicShift)
          },
          empShiftsList: empShiftsMap.get(emp.empKey) || [],
          shiftsMap,
          orgHolidays: holidays,
          orgExceptions: exceptions,
          graceMinutes: 60
        });
        if (cutoff.shouldCheckCutoff && ist.minutesOfDay >= cutoff.absentAfterMin) {
          effectiveAbsent = true;
        }
      }
      if (effectiveAbsent) {
        matched.push({ emp, code: code || 'A', detail });
      }
    } else if (criterion === 'missingPunch' && isMissingPunchCode(code, detail)) {
      matched.push({ emp, code: code || 'MP', detail });
    }
  }

  const label = getWhatsAppCriterionLabel(criterion);
  if (matched.length === 0) {
    return {
      ok: true,
      criterion,
      dateIso: evalDateIso,
      matchedCount: 0,
      queued: 0,
      skippedNoPhone: 0,
      skippedOptOut: 0,
      skippedDuplicate: 0,
      quota,
      logs: await listDispatchLogs(normalizedOrg, 50),
      message: `No active employees matched "${label}" on ${evalDateIso}.`
    };
  }

  const branchBrands = await fetchOrgBranchBrands(normalizedOrg);
  const messagesToQueue = [];
  let skippedNoPhone = 0;
  let skippedOptOut = 0;
  let skippedDuplicate = 0;

  for (const item of matched) {
    if (isOptedOut(optedOut, { empKey: item.emp.empKey, phone: item.emp.phone })) {
      skippedOptOut += 1;
      continue;
    }

    const digits = normalizePhoneDigits(item.emp.phone);
    if (!digits) {
      skippedNoPhone += 1;
      continue;
    }

    const dedupKey = mode === 'auto'
      ? `auto_wa:${criterion}:${normalizedOrg}:${item.emp.empKey}:${evalDateIso}`
      : '';
    if (dedupKey && (await hasSentDedupKey(normalizedOrg, dedupKey))) {
      skippedDuplicate += 1;
      continue;
    }

    messagesToQueue.push({
      refId: makeRefId(),
      empKey: item.emp.empKey,
      name: item.emp.name,
      phone: digits,
      type: `${label}${mode === 'auto' ? ' (Auto)' : ''}`,
      text: appendEmployeeBrandFooter(
        buildWhatsAppCriterionText({
          criterion,
          empName: item.emp.name,
          displayDate,
          detail: item.detail,
          rules
        }),
        item.emp.loc,
        branchBrands
      ),
      includeFooter: false,
      dedupKey
    });
  }

  if (messagesToQueue.length === 0) {
    return {
      ok: true,
      criterion,
      dateIso: evalDateIso,
      matchedCount: matched.length,
      queued: 0,
      skippedNoPhone,
      skippedOptOut,
      skippedDuplicate,
      quota,
      logs: await listDispatchLogs(normalizedOrg, 50),
      message: skippedDuplicate > 0
        ? `Matched ${matched.length} employee(s), already sent automatically today.`
        : `Matched ${matched.length} employee(s), but none had an active WhatsApp opt-in with a valid mobile number.`
    };
  }

  if (quota.monthlyCount + messagesToQueue.length > settings.monthlyLimit) {
    const err = new Error(`WhatsApp dispatch of ${messagesToQueue.length} messages would exceed the ${settings.monthlyLimit} monthly limit.`);
    err.status = 429;
    throw err;
  }

  const bridgeRes = await callBridge('/queue/enqueue', {
    method: 'POST',
    body: {
      messages: messagesToQueue,
      ...getBridgeQueueIntervalOptions(settings)
    },
    timeoutMs: 20000
  });

  const queuedCount = Number(bridgeRes.queued || 0);
  if (queuedCount > 0) {
    const queuedRefs = new Set((bridgeRes.queuedItems || []).map((q) => q.refId));
    const toInsert = queuedRefs.size > 0
      ? messagesToQueue.filter((m) => queuedRefs.has(m.refId))
      : messagesToQueue;

    await insertDispatchLogs(
      normalizedOrg,
      toInsert.map((m) => ({
        refId: m.refId,
        recipientName: m.name,
        recipientPhone: m.phone,
        empKey: m.empKey,
        triggerType: m.type,
        status: 'Queued',
        messagePreview: m.text,
        dedupKey: m.dedupKey,
        actor
      }))
    );
  }

  const [logs, nextQuota] = await Promise.all([
    listDispatchLogs(normalizedOrg, 50),
    getQuotaSummary(normalizedOrg)
  ]);

  return {
    ok: true,
    criterion,
    dateIso: evalDateIso,
    matchedCount: matched.length,
    queued: queuedCount,
    skippedNoPhone,
    skippedOptOut,
    skippedDuplicate: skippedDuplicate + Number(bridgeRes.skippedDuplicate || 0),
    estimatedMinutes: Number(bridgeRes.estimatedMinutes || 0),
    quota: nextQuota,
    logs,
    message: queuedCount > 0
      ? `Queued ${queuedCount} WhatsApp "${label}" alert(s) across ${matched.length} matched employee(s).`
      : `All matching "${label}" alerts were deduplicated.`
  };
}

async function dispatchWhatsAppAdminAlert({
  orgKey = 'yashhonda',
  alertKey,
  title,
  body,
  dedupKey = null,
  actor = 'System'
}) {
  if (!WA_ADMIN_ALERT_KEYS.includes(alertKey)) {
    return { ok: false, skipped: true, reason: 'invalid_alert_key' };
  }
  const bridgeCfg = getBridgeConfig();
  if (!bridgeCfg.configured) {
    return { ok: true, skipped: true, reason: 'bridge_not_configured' };
  }

  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const settings = await getWhatsAppConfig(normalizedOrg);
  if (!settings.adminAlerts || settings.adminAlerts[alertKey] !== true) {
    return { ok: true, skipped: true, reason: 'rule_disabled', queued: 0 };
  }

  const [admins, optedOut, quota] = await Promise.all([
    fetchProvisionedRecipients(normalizedOrg, { roles: ['admin', 'owner', 'ceo'] }),
    fetchOptedOutKeys(normalizedOrg),
    getQuotaSummary(normalizedOrg)
  ]);

  const seenPhones = new Set();
  const messages = [];
  for (const admin of admins) {
    if (isOptedOut(optedOut, admin)) continue;
    const digits = normalizePhoneDigits(admin.phone);
    if (!digits || seenPhones.has(digits)) continue;
    seenPhones.add(digits);

    const perAdminDedup = dedupKey ? `${dedupKey}:${digits}` : '';
    if (perAdminDedup && (await hasSentDedupKey(normalizedOrg, perAdminDedup))) continue;

    messages.push({
      refId: makeRefId(),
      empKey: admin.empKey || '',
      name: admin.name,
      phone: digits,
      type: `Admin Alert: ${title}`,
      text: `*${title}*\n${body}`,
      dedupKey: perAdminDedup
    });
  }

  if (messages.length === 0 || quota.monthlyCount + messages.length > settings.monthlyLimit) {
    return { ok: true, skipped: true, reason: messages.length === 0 ? 'no_recipients_or_dedup' : 'quota_limit', queued: 0 };
  }

  const bridgeRes = await callBridge('/queue/enqueue', {
    method: 'POST',
    body: {
      messages,
      ...getBridgeQueueIntervalOptions(settings)
    },
    timeoutMs: 15000
  });
  const queuedCount = Number(bridgeRes.queued || 0);
  if (queuedCount > 0) {
    await insertDispatchLogs(
      normalizedOrg,
      messages.map((m) => ({
        refId: m.refId,
        recipientName: m.name,
        recipientPhone: m.phone,
        empKey: m.empKey,
        triggerType: m.type,
        status: 'Queued',
        messagePreview: m.text,
        dedupKey: m.dedupKey,
        actor
      }))
    );
  }
  return { ok: true, queued: queuedCount };
}

async function recordWhatsAppAttendanceActivity(orgKey = 'yashhonda', atIso = new Date().toISOString()) {
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  if (getDatabaseMode() !== 'postgres') {
    mockStore.runtimeByOrg.set(normalizedOrg, { lastAttendanceUpdateAt: atIso });
    return;
  }

  await query(
    `UPDATE organizations
        SET company_profile = COALESCE(company_profile, '{}'::jsonb) || jsonb_build_object(
          'whatsapp_runtime',
          COALESCE(company_profile->'whatsapp_runtime', '{}'::jsonb) || jsonb_build_object('lastAttendanceUpdateAt', $2::text)
        ),
        updated_at = NOW()
      WHERE org_key = $1`,
    [normalizedOrg, atIso]
  ).catch(() => {});
}

async function runEnabledWhatsAppAutoCriteriaForOrg({ orgKey, settings, nowDate = new Date() }) {
  const results = {};
  for (const criterion of WA_CRITERIA_KEYS) {
    if (settings.criteria?.[criterion]?.enabled !== true) continue;
    try {
      results[criterion] = await evaluateAndDispatchWhatsAppCriterion({
        orgKey,
        criterion,
        mode: 'auto',
        actor: 'AutoScheduler',
        settingsOverride: settings,
        nowDate
      });
    } catch (err) {
      console.error(`[whatsapp-bridge] Auto rule "${criterion}" failed for "${orgKey}":`, err.message);
      results[criterion] = { ok: false, error: err.message };
    }
  }
  return results;
}

async function triggerWhatsAppAutoCriteriaAfterReconcile({ orgKey = 'yashhonda', nowDate = new Date() }) {
  try {
    const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
    await recordWhatsAppAttendanceActivity(normalizedOrg, new Date(nowDate).toISOString());

    if (!getBridgeConfig().configured) {
      return { ok: true, skipped: true, reason: 'bridge_not_configured' };
    }
    const settings = await getWhatsAppConfig(normalizedOrg);
    if (!settings.schedule?.triggerActive) {
      return { ok: true, skipped: true, reason: 'trigger_inactive' };
    }
    const mode = settings.schedule.triggerMode;
    if (mode === 'immediate') {
      return await runEnabledWhatsAppAutoCriteriaForOrg({ orgKey: normalizedOrg, settings, nowDate });
    }
    if (mode === 'after_update_delay') {
      const waitMs = getAfterUpdateDelayWaitMs(settings.schedule);
      if (waitMs === 0) {
        return await runEnabledWhatsAppAutoCriteriaForOrg({ orgKey: normalizedOrg, settings, nowDate });
      }
      if (waitMs <= 120000) {
        const existingTimer = reconcileDelayTimersByOrg.get(normalizedOrg);
        if (existingTimer) clearTimeout(existingTimer);
        const timer = setTimeout(() => {
          reconcileDelayTimersByOrg.delete(normalizedOrg);
          getWhatsAppConfig(normalizedOrg)
            .then((latest) => {
              if (!latest.schedule?.triggerActive || latest.schedule?.triggerMode !== 'after_update_delay') return;
              return runEnabledWhatsAppAutoCriteriaForOrg({
                orgKey: normalizedOrg,
                settings: latest,
                nowDate: new Date()
              });
            })
            .catch(() => {});
        }, waitMs);
        if (typeof timer.unref === 'function') timer.unref();
        reconcileDelayTimersByOrg.set(normalizedOrg, timer);
        return { ok: true, scheduledAfterDelayMs: waitMs };
      }
    }
    return { ok: true, skipped: true, reason: `mode_${mode || 'scheduled_time'}` };
  } catch (err) {
    console.error('[whatsapp-bridge] Immediate reconcile trigger error:', err.message);
    return { ok: false, error: err.message };
  }
}

async function processScheduledWhatsAppAutoAlerts(nowDate = new Date()) {
  if (!getBridgeConfig().configured) {
    return { ok: true, skipped: true, reason: 'bridge_not_configured' };
  }

  try {
    const isPg = getDatabaseMode() === 'postgres';
    const orgEntries = isPg
      ? (await select('SELECT org_key, company_profile FROM organizations')).map((row) => {
          const profile = row.company_profile && typeof row.company_profile === 'object' ? row.company_profile : {};
          return {
            orgKey: row.org_key,
            settings: normalizeWhatsAppConfig(profile.whatsapp_settings || {}),
            runtime: profile.whatsapp_runtime || {}
          };
        })
      : Array.from(mockStore.configsByOrg.entries()).map(([orgKey, saved]) => ({
          orgKey,
          settings: normalizeWhatsAppConfig(saved || {}),
          runtime: mockStore.runtimeByOrg.get(orgKey) || {}
        }));

    const ist = getIstClockNow(nowDate);
    const nowMs = nowDate instanceof Date ? nowDate.getTime() : Date.now();
    const summary = {};

    for (const { orgKey, settings, runtime } of orgEntries) {
      if (!settings.schedule?.triggerActive) continue;

      const anyRuleEnabled = WA_CRITERIA_KEYS.some((k) => settings.criteria?.[k]?.enabled === true);
      if (!anyRuleEnabled) continue;

      if (isWithinQuietHours(settings.schedule, nowDate)) continue;

      const mode = settings.schedule.triggerMode;
      let shouldRun = false;

      if (mode === 'immediate') {
        shouldRun = true;
      } else if (mode === 'scheduled_time') {
        if (!/^\d{2}:\d{2}$/.test(settings.schedule.scheduledTimeIst || '')) continue;
        const targetMin = parseTimeToMinutes(settings.schedule.scheduledTimeIst);
        if (ist.minutesOfDay >= targetMin) shouldRun = true;
      } else if (mode === 'after_update_delay') {
        const lastUpdateIso = runtime.lastAttendanceUpdateAt;
        if (lastUpdateIso) {
          const updateMs = new Date(lastUpdateIso).getTime();
          if (Number.isFinite(updateMs)) {
            const updateIst = getIstClockNow(new Date(updateMs));
            const delayMs = getAfterUpdateDelayWaitMs(settings.schedule);
            if (updateIst.dateIso === ist.dateIso && (nowMs - updateMs) >= delayMs) {
              shouldRun = true;
            }
          }
        }
      }

      if (shouldRun) {
        summary[orgKey] = await runEnabledWhatsAppAutoCriteriaForOrg({ orgKey, settings, nowDate });
      }
    }

    return { ok: true, processedOrgs: Object.keys(summary).length, summary };
  } catch (err) {
    console.error('[whatsapp-bridge] Scheduled tick error:', err.message);
    return { ok: false, error: err.message };
  }
}

const LEGACY_TRIGGER_MAP = {
  late: 'lateArrival',
  early: 'earlyLogout',
  absent: 'absentToday'
};

async function buildTriggerMessages({
  orgKey = 'yashhonda',
  triggerKey,
  dateIso = null
}) {
  const mappedCriterion = LEGACY_TRIGGER_MAP[triggerKey];
  if (mappedCriterion) {
    const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
    const ist = getIstClock();
    const targetIso = dateIso || ist.dateIso;
    const [y, m, d] = targetIso.split('-').map(Number);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const displayDate = `${String(d).padStart(2, '0')}-${monthNames[m - 1]}-${y}`;
    const [snapshot, rules, optedOut] = await Promise.all([
      fetchEmployeesWithAttendance(normalizedOrg, y, m - 1),
      getDatabaseMode() === 'postgres' ? getOrgAttendanceRules(normalizedOrg) : Promise.resolve({ ...DEFAULT_ATTENDANCE_RULES }),
      fetchOptedOutKeys(normalizedOrg)
    ]);
    const dayKey = String(d);
    const messages = [];
    let matchedCount = 0;
    let skippedNoPhone = 0;
    let skippedOptOut = 0;

    for (const emp of snapshot) {
      if (!filterActiveEmployee(emp, targetIso)) continue;
      const code = emp.days[dayKey];
      const detail = emp.dayDetails[dayKey] || null;
      const matches =
        (mappedCriterion === 'lateArrival' && isLateCode(code)) ||
        (mappedCriterion === 'earlyLogout' && isEarlyCode(code)) ||
        (mappedCriterion === 'absentToday' && isAbsentCode(code));
      if (!matches) continue;
      matchedCount += 1;
      if (isOptedOut(optedOut, { empKey: emp.empKey, phone: emp.phone })) {
        skippedOptOut += 1;
        continue;
      }
      const digits = normalizePhoneDigits(emp.phone);
      if (!digits) {
        skippedNoPhone += 1;
        continue;
      }
      messages.push({
        refId: makeRefId(),
        empKey: emp.empKey,
        name: emp.name,
        phone: digits,
        type: getWhatsAppCriterionLabel(mappedCriterion),
        text: buildWhatsAppCriterionText({ criterion: mappedCriterion, empName: emp.name, displayDate, detail, rules }),
        dedupKey: `wa:${triggerKey}:${normalizedOrg}:${emp.empKey}:${targetIso}`
      });
    }
    return { messages, matchedCount, skippedNoPhone, skippedOptOut, dateIso: targetIso };
  }

  // Monthly Attendance Summary ('payslip')
  const normalizedOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const ist = getIstClock();
  const targetIso = dateIso && /^\d{4}-\d{2}-\d{2}$/.test(String(dateIso).trim()) ? String(dateIso).trim() : ist.dateIso;
  const [y, m] = targetIso.split('-').map(Number);
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabel = `${monthNames[m - 1]} ${y}`;

  const [snapshot, optedOut] = await Promise.all([
    fetchEmployeesWithAttendance(normalizedOrg, y, m - 1),
    fetchOptedOutKeys(normalizedOrg)
  ]);

  const messages = [];
  let matchedCount = 0;
  let skippedNoPhone = 0;
  let skippedOptOut = 0;

  for (const emp of snapshot) {
    if (!filterActiveEmployee(emp, targetIso)) continue;
    matchedCount += 1;
    if (isOptedOut(optedOut, { empKey: emp.empKey, phone: emp.phone })) {
      skippedOptOut += 1;
      continue;
    }
    const digits = normalizePhoneDigits(emp.phone);
    if (!digits) {
      skippedNoPhone += 1;
      continue;
    }
    const presentCount = Object.values(emp.days || {}).filter((v) => String(v || '').trim().toUpperCase() === 'P').length;
    messages.push({
      refId: makeRefId(),
      empKey: emp.empKey,
      name: emp.name,
      phone: digits,
      type: 'Monthly Attendance Summary',
      text: `Dear *${emp.name}*, your monthly attendance summary for *${monthLabel}* (${presentCount} Present day(s) recorded so far) is ready to view in your Employee Portal.`,
      dedupKey: `wa:payslip:${normalizedOrg}:${emp.empKey}:${targetIso}`
    });
  }

  return { messages, matchedCount, skippedNoPhone, skippedOptOut, dateIso: targetIso };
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
  CRITERIA_KEYS: WA_CRITERIA_KEYS,
  WA_CRITERIA_KEYS,
  WA_ADMIN_ALERT_KEYS,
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
  getEmployeeWhatsAppPreference,
  setEmployeeWhatsAppPreference,
  listOrgWhatsAppSubscribers,
  getBridgeSession,
  saveBridgeSession,
  makeRefId,
  insertDispatchLogs,
  updateDispatchStatusByRef,
  listDispatchLogs,
  clearDispatchLogs,
  getEmployeeBrandFooter,
  appendEmployeeBrandFooter,
  fetchOrgBranchBrands,
  resolveBrandForLocation,
  isHairportLocation,
  getQuotaSummary,
  buildBroadcastMessages,
  buildTriggerMessages,
  evaluateAndDispatchWhatsAppCriterion,
  dispatchWhatsAppAdminAlert,
  recordWhatsAppAttendanceActivity,
  triggerWhatsAppAutoCriteriaAfterReconcile,
  processScheduledWhatsAppAutoAlerts,
  pingBridgeKeepAlive,
  authorizeWhatsAppRequest
};
