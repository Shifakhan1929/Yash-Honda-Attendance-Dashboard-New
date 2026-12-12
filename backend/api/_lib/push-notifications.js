const crypto = require('crypto');
const webpush = require('web-push');
const { getDatabaseMode, query, queryOne, select } = require('./db');
const { recordEmployeeNotification } = require('./employee-notifications');

const DEFAULT_ICON_PATH = '/icons/icon-192.png';
const DEFAULT_BADGE_PATH = '/icons/icon-96.png';
const MAX_ENDPOINT_LENGTH = 2000;
const PUNCH_EVENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PUNCH_EVENT_MAX_FUTURE_MS = 60 * 60 * 1000;
const PUSH_BATCH_SIZE = 20;
const DEFAULT_RETRY_DELAYS_MS = [2000, 6000, 15000];

let activeWebPushClient = webpush;
let lastConfiguredVapidSig = null;
let activeRetryDelaysMs = DEFAULT_RETRY_DELAYS_MS;

const inFlightDedupKeys = new Set();
const activeRetryPromises = new Set();

// Isolated in-memory fallback store used strictly when DB_MODE=mock (e.g., CI unit tests)
const mockState = {
  subscriptions: new Map(), // endpoint -> row
  deliveries: new Map()     // dedupKey -> row
};

function setRetryDelaysMs(delays) {
  if (Array.isArray(delays)) {
    activeRetryDelaysMs = delays.map((ms) => Math.max(0, Number(ms) || 0));
  } else {
    activeRetryDelaysMs = DEFAULT_RETRY_DELAYS_MS;
  }
}

async function flushPendingPushRetriesForTest() {
  while (activeRetryPromises.size > 0) {
    await Promise.allSettled(Array.from(activeRetryPromises));
  }
}

function setWebPushClient(customClient) {
  activeWebPushClient = customClient || webpush;
  lastConfiguredVapidSig = null;
}

function resetWebPushClient() {
  activeWebPushClient = webpush;
  lastConfiguredVapidSig = null;
  activeRetryDelaysMs = DEFAULT_RETRY_DELAYS_MS;
}

function resetMockPushStore() {
  mockState.subscriptions.clear();
  mockState.deliveries.clear();
  inFlightDedupKeys.clear();
}

function getVapidConfig() {
  const publicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = String(process.env.VAPID_SUBJECT || 'mailto:admin@yashhonda.com').trim();
  return {
    publicKey,
    privateKey,
    subject,
    configured: Boolean(publicKey && privateKey)
  };
}

function ensureVapidConfigured() {
  const cfg = getVapidConfig();
  if (!cfg.configured) {
    return { ok: false, reason: 'VAPID_NOT_CONFIGURED', config: cfg };
  }
  const sig = `${cfg.subject}|${cfg.publicKey}|${cfg.privateKey}`;
  if (lastConfiguredVapidSig !== sig && typeof activeWebPushClient.setVapidDetails === 'function') {
    activeWebPushClient.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
    lastConfiguredVapidSig = sig;
  }
  return { ok: true, config: cfg };
}

function buildSubscriptionKey(orgKey, endpoint) {
  const hash = crypto.createHash('sha256').update(String(endpoint || '')).digest('hex').slice(0, 32);
  const cleanOrg = String(orgKey || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
  return `${cleanOrg}:${hash}`;
}

function summarizeUserAgent(ua) {
  const s = String(ua || '').trim();
  if (!s) return 'Unknown device';
  if (/android/i.test(s)) return 'Android Browser / PWA';
  if (/iphone|ipad|ipod/i.test(s)) return 'iOS Safari / PWA';
  if (/edg\//i.test(s)) return 'Microsoft Edge';
  if (/chrome\//i.test(s)) return 'Google Chrome';
  if (/firefox\//i.test(s)) return 'Mozilla Firefox';
  if (/safari\//i.test(s)) return 'Safari';
  return s.slice(0, 48);
}

function normalizeSubscriptionInput(subscription) {
  if (!subscription || typeof subscription !== 'object') {
    return { ok: false, error: 'Missing push subscription object.' };
  }
  const endpoint = String(subscription.endpoint || '').trim();
  const p256dh = String((subscription.keys && subscription.keys.p256dh) || '').trim();
  const auth = String((subscription.keys && subscription.keys.auth) || '').trim();

  if (!endpoint || !/^https?:\/\//i.test(endpoint) || endpoint.length > MAX_ENDPOINT_LENGTH) {
    return { ok: false, error: 'Invalid push subscription endpoint URL.' };
  }
  if (!p256dh || !auth) {
    return { ok: false, error: 'Push subscription keys (p256dh and auth) are required.' };
  }
  return {
    ok: true,
    endpoint,
    p256dh,
    auth
  };
}

function isIstSundayNow() {
  const istNow = new Date(Date.now() + 330 * 60 * 1000);
  return istNow.getUTCDay() === 0;
}

function sanitizeSafeRelativeUrl(rawUrl) {
  const val = String(rawUrl || '/').trim();
  if (val.startsWith('/') && !val.startsWith('//')) {
    return val;
  }
  return '/';
}

function toPublicSubscriptionSummary(row) {
  return {
    subKey: row.sub_key,
    orgKey: row.org_key,
    userKey: row.user_key,
    empKey: row.emp_key || null,
    userName: row.user_name || '',
    role: row.role || 'Employee',
    dept: row.dept || '',
    loc: row.loc || '',
    deviceLabel: summarizeUserAgent(row.user_agent),
    skipSundays: Boolean(row.skip_sundays),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

async function resolveEmpKeyFallback(orgKey, userKey, providedEmpKey) {
  if (providedEmpKey && String(providedEmpKey).trim()) {
    return String(providedEmpKey).trim();
  }
  if (getDatabaseMode() !== 'postgres' || !userKey) {
    return null;
  }
  const userRow = await queryOne(
    'SELECT emp_key FROM provisioned_users WHERE org_key = $1 AND user_key = $2',
    [orgKey, userKey]
  ).catch(() => null);
  return (userRow && userRow.emp_key) ? String(userRow.emp_key).trim() : null;
}

async function upsertPushSubscription({
  orgKey,
  userKey,
  empKey,
  userName,
  phone,
  role,
  dept,
  loc,
  userAgent,
  subscription,
  skipSundays = false
}) {
  const normalized = normalizeSubscriptionInput(subscription);
  if (!normalized.ok) {
    const err = new Error(normalized.error);
    err.statusCode = 400;
    throw err;
  }

  const resolvedEmpKey = await resolveEmpKeyFallback(orgKey, userKey, empKey);
  const subKey = buildSubscriptionKey(orgKey, normalized.endpoint);
  const cleanSkipSundays = Boolean(skipSundays);
  const cleanUserAgent = String(userAgent || '').slice(0, 500);
  const nowIso = new Date().toISOString();

  if (getDatabaseMode() !== 'postgres') {
    const existing = mockState.subscriptions.get(normalized.endpoint);
    const row = {
      sub_key: subKey,
      org_key: orgKey,
      user_key: userKey,
      emp_key: resolvedEmpKey || '',
      user_name: String(userName || ''),
      phone: phone ? String(phone) : '',
      role: String(role || 'Employee'),
      dept: dept ? String(dept) : 'General',
      loc: loc ? String(loc) : 'ALL',
      user_agent: cleanUserAgent,
      endpoint: normalized.endpoint,
      p256dh: normalized.p256dh,
      auth: normalized.auth,
      skip_sundays: cleanSkipSundays,
      created_at: (existing && existing.created_at) || nowIso,
      updated_at: nowIso
    };
    mockState.subscriptions.set(normalized.endpoint, row);
    return toPublicSubscriptionSummary(row);
  }

  const saved = await queryOne(
    `INSERT INTO pwa_push_subscriptions (
       sub_key, org_key, user_key, emp_key, user_name, phone, role, dept, loc,
       user_agent, endpoint, p256dh, auth, skip_sundays, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9,
       $10, $11, $12, $13, $14, NOW(), NOW()
     )
     ON CONFLICT (endpoint) DO UPDATE SET
       sub_key = EXCLUDED.sub_key,
       org_key = EXCLUDED.org_key,
       user_key = EXCLUDED.user_key,
       emp_key = EXCLUDED.emp_key,
       user_name = EXCLUDED.user_name,
       phone = EXCLUDED.phone,
       role = EXCLUDED.role,
       dept = EXCLUDED.dept,
       loc = EXCLUDED.loc,
       user_agent = EXCLUDED.user_agent,
       p256dh = EXCLUDED.p256dh,
       auth = EXCLUDED.auth,
       skip_sundays = EXCLUDED.skip_sundays,
       updated_at = NOW()
     RETURNING sub_key, org_key, user_key, emp_key, user_name, role, dept, loc, user_agent, skip_sundays, created_at, updated_at`,
    [
      subKey,
      orgKey,
      userKey,
      resolvedEmpKey ? String(resolvedEmpKey).slice(0, 100) : '',
      String(userName || '').slice(0, 150),
      phone ? String(phone).slice(0, 30) : '',
      String(role || 'Employee').slice(0, 50),
      dept ? String(dept).slice(0, 100) : 'General',
      loc ? String(loc).slice(0, 100) : 'ALL',
      cleanUserAgent,
      normalized.endpoint,
      normalized.p256dh,
      normalized.auth,
      cleanSkipSundays
    ]
  );

  return toPublicSubscriptionSummary(saved);
}

async function deletePushSubscription({ orgKey, userKey, endpoint, subKey, isAdmin = false }) {
  const cleanEndpoint = endpoint ? String(endpoint).trim() : '';
  const cleanSubKey = subKey ? String(subKey).trim() : '';

  if (!cleanEndpoint && !cleanSubKey && !userKey) {
    return { deletedCount: 0 };
  }

  if (getDatabaseMode() !== 'postgres') {
    let deletedCount = 0;
    for (const [ep, row] of mockState.subscriptions.entries()) {
      if (row.org_key !== orgKey) continue;
      if (cleanEndpoint && ep === cleanEndpoint) {
        mockState.subscriptions.delete(ep);
        deletedCount++;
      } else if (cleanSubKey && row.sub_key === cleanSubKey && (isAdmin || row.user_key === userKey)) {
        mockState.subscriptions.delete(ep);
        deletedCount++;
      } else if (!cleanEndpoint && !cleanSubKey && row.user_key === userKey) {
        mockState.subscriptions.delete(ep);
        deletedCount++;
      }
    }
    return { deletedCount };
  }

  if (cleanEndpoint) {
    // Endpoint is a high-entropy push capability secret from the browser itself; scope deletion by org_key + endpoint.
    const res = await query(
      `DELETE FROM pwa_push_subscriptions WHERE org_key = $1 AND endpoint = $2 RETURNING sub_key`,
      [orgKey, cleanEndpoint]
    );
    return { deletedCount: res.rowCount || 0 };
  }

  if (cleanSubKey) {
    const res = isAdmin
      ? await query(`DELETE FROM pwa_push_subscriptions WHERE org_key = $1 AND sub_key = $2 RETURNING sub_key`, [orgKey, cleanSubKey])
      : await query(`DELETE FROM pwa_push_subscriptions WHERE org_key = $1 AND sub_key = $2 AND user_key = $3 RETURNING sub_key`, [orgKey, cleanSubKey, userKey]);
    return { deletedCount: res.rowCount || 0 };
  }

  const res = await query(
    `DELETE FROM pwa_push_subscriptions WHERE org_key = $1 AND user_key = $2 RETURNING sub_key`,
    [orgKey, userKey]
  );
  return { deletedCount: res.rowCount || 0 };
}

async function listOrgSubscriptions({ orgKey, userKey = null, empKey = null, ownOnly = false }) {
  if (getDatabaseMode() !== 'postgres') {
    const cleanEmpKey = empKey ? String(empKey).trim() : '';
    const rows = Array.from(mockState.subscriptions.values())
      .filter((r) => r.org_key === orgKey)
      .filter((r) => !ownOnly || (userKey && r.user_key === userKey) || (cleanEmpKey && r.emp_key === cleanEmpKey))
      .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
    return rows.map(toPublicSubscriptionSummary);
  }

  if (ownOnly) {
    const cleanEmpKey = empKey ? String(empKey).trim() : '';
    const rows = await select(
      `SELECT sub_key, org_key, user_key, emp_key, user_name, role, dept, loc, user_agent, skip_sundays, created_at, updated_at
       FROM pwa_push_subscriptions
       WHERE org_key = $1 AND (user_key = $2 OR ($3::text <> '' AND emp_key = $3))
       ORDER BY updated_at DESC`,
      [orgKey, userKey || '', cleanEmpKey]
    );
    return rows.map(toPublicSubscriptionSummary);
  }

  const rows = await select(
    `SELECT sub_key, org_key, user_key, emp_key, user_name, role, dept, loc, user_agent, skip_sundays, created_at, updated_at
     FROM pwa_push_subscriptions
     WHERE org_key = $1
     ORDER BY updated_at DESC`,
    [orgKey]
  );
  return rows.map(toPublicSubscriptionSummary);
}

async function deleteExpiredEndpoints(orgKey, endpoints) {
  if (!endpoints || endpoints.length === 0) return 0;
  if (getDatabaseMode() !== 'postgres') {
    let count = 0;
    for (const ep of endpoints) {
      const existing = mockState.subscriptions.get(ep);
      if (existing && existing.org_key === orgKey) {
        mockState.subscriptions.delete(ep);
        count++;
      }
    }
    return count;
  }
  const res = await query(
    `DELETE FROM pwa_push_subscriptions WHERE org_key = $1 AND endpoint = ANY($2::text[])`,
    [orgKey, endpoints]
  );
  return res.rowCount || 0;
}

async function deliverPushToSubscriptions({ orgKey, subscriptions, payload }) {
  if (!subscriptions || subscriptions.length === 0) {
    return { ok: true, attempted: 0, sent: 0, failed: 0, cleanedUp: 0 };
  }

  const vapidCheck = ensureVapidConfigured();
  if (!vapidCheck.ok) {
    return {
      ok: false,
      error: 'VAPID keys are not configured on the backend server.',
      reason: vapidCheck.reason,
      attempted: subscriptions.length,
      sent: 0,
      failed: subscriptions.length,
      cleanedUp: 0
    };
  }

  const wirePayload = JSON.stringify({
    title: String(payload.title || 'Yash Honda Attendance').slice(0, 120),
    body: String(payload.body || '').slice(0, 500),
    icon: payload.icon || DEFAULT_ICON_PATH,
    badge: payload.badge || DEFAULT_BADGE_PATH,
    tag: payload.tag || 'yash-honda-notification',
    renotify: Boolean(payload.renotify),
    requireInteraction: Boolean(payload.requireInteraction),
    silent: Boolean(payload.silent),
    url: sanitizeSafeRelativeUrl(payload.url),
    data: Object.assign(
      { url: sanitizeSafeRelativeUrl(payload.url) },
      payload.data && typeof payload.data === 'object' ? payload.data : {}
    )
  });

  let sent = 0;
  let failed = 0;
  const expiredEndpoints = [];
  const transientFailedSubs = [];

  for (let i = 0; i < subscriptions.length; i += PUSH_BATCH_SIZE) {
    const batch = subscriptions.slice(i, i + PUSH_BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map((sub) =>
        activeWebPushClient.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth
            }
          },
          wirePayload,
          { TTL: 86400 }
        )
      )
    );

    results.forEach((res, idx) => {
      if (res.status === 'fulfilled') {
        sent++;
        return;
      }
      failed++;
      const statusCode = res.reason && (res.reason.statusCode || (res.reason.response && res.reason.response.status));
      if (statusCode === 404 || statusCode === 410) {
        expiredEndpoints.push(batch[idx].endpoint);
      } else {
        const isTransient = !statusCode || statusCode === 408 || statusCode === 429 || statusCode >= 500;
        if (isTransient) {
          transientFailedSubs.push(batch[idx]);
        }
        const msg = (res.reason && res.reason.message) || 'Unknown web-push error';
        console.warn(`[push-notifications] Delivery error (${statusCode || 'ERR'}${isTransient ? ', retryable' : ''}): ${msg}`);
      }
    });
  }

  let cleanedUp = 0;
  if (expiredEndpoints.length > 0) {
    cleanedUp = await deleteExpiredEndpoints(orgKey, expiredEndpoints).catch(() => 0);
  }

  return {
    ok: true,
    attempted: subscriptions.length,
    sent,
    failed,
    cleanedUp,
    transientFailedSubs
  };
}

const LOCATION_ALIAS_GROUPS = [
  ['redwing', 'rw', 'red wing', 'service red wing', 'hadapsar sales showroom red wing'],
  ['bigwing', 'bw', 'big wing', 'main facility', 'main branch', 'hadapsar hq', 'pune main', 'service big wing', 'krome mall sales showroom'],
  ['wadki', 'ws', 'workshop', 'service workshop'],
  ['phursungi', 'sm', 'fursungi'],
  ['saswad', 'sdg', 'sangvi'],
  ['hairport', 'hairpot', 'hp']
];

function expandLocationAliases(rawLoc) {
  const clean = String(rawLoc || '').trim().toLowerCase();
  if (!clean) return [];
  const aliases = new Set([clean]);
  for (const grp of LOCATION_ALIAS_GROUPS) {
    if (grp.includes(clean)) {
      for (const a of grp) aliases.add(a);
    }
  }
  return Array.from(aliases);
}

async function fetchRawSubscriptionsForAudience({
  orgKey,
  targetType = 'all',
  targetEmpKey = null,
  targetRole = null,
  targetDept = null,
  targetLocation = null,
  targetUserKey = null,
  respectSkipSundays = false
}) {
  const skipSundayCheck = Boolean(respectSkipSundays && isIstSundayNow());
  const adminRoleSet = ['admin', 'owner', 'ceo'];
  const locAliases = targetType === 'location' ? expandLocationAliases(targetLocation) : [];

  if (getDatabaseMode() !== 'postgres') {
    return Array.from(mockState.subscriptions.values()).filter((row) => {
      if (row.org_key !== orgKey) return false;
      if (skipSundayCheck && row.skip_sundays) return false;
      if (targetType === 'self' || targetType === 'user') return row.user_key === targetUserKey;
      if (targetType === 'employee') return row.emp_key === targetEmpKey;
      if (targetType === 'role') return Boolean(targetRole) && String(row.role || '').toLowerCase() === String(targetRole || '').toLowerCase();
      if (targetType === 'dept') return Boolean(targetDept) && String(row.dept || '').toLowerCase() === String(targetDept || '').toLowerCase();
      if (targetType === 'location') return locAliases.includes(String(row.loc || '').trim().toLowerCase());
      if (targetType === 'admins') return adminRoleSet.includes(String(row.role || '').trim().toLowerCase());
      return true;
    });
  }

  const conditions = ['org_key = $1'];
  const params = [orgKey];

  if (skipSundayCheck) {
    conditions.push('skip_sundays = FALSE');
  }

  if (targetType === 'self' || targetType === 'user') {
    params.push(String(targetUserKey || ''));
    conditions.push(`user_key = $${params.length}`);
  } else if (targetType === 'employee') {
    const cleanEmp = String(targetEmpKey || '').trim();
    if (!cleanEmp) return [];
    params.push(cleanEmp);
    conditions.push(`emp_key = $${params.length}`);
  } else if (targetType === 'role') {
    const cleanRole = String(targetRole || '').trim();
    if (!cleanRole) return [];
    params.push(cleanRole);
    conditions.push(`LOWER(role) = LOWER($${params.length})`);
  } else if (targetType === 'dept') {
    const cleanDept = String(targetDept || '').trim();
    if (!cleanDept) return [];
    params.push(cleanDept);
    conditions.push(`LOWER(COALESCE(dept, '')) = LOWER($${params.length})`);
  } else if (targetType === 'location') {
    if (locAliases.length === 0) return [];
    params.push(locAliases);
    conditions.push(`LOWER(COALESCE(loc, '')) = ANY($${params.length}::text[])`);
  } else if (targetType === 'admins') {
    conditions.push(`LOWER(COALESCE(role, '')) IN ('admin', 'owner', 'ceo')`);
  }

  if (targetType !== 'self') {
    conditions.push(`NOT EXISTS (
      SELECT 1 FROM org_employees e
       WHERE e.org_key = pwa_push_subscriptions.org_key
         AND e.emp_key = pwa_push_subscriptions.emp_key
         AND (
           LOWER(COALESCE(e.extra_meta->>'status', 'active')) = 'inactive'
           OR COALESCE((e.extra_meta->>'terminated')::boolean, FALSE) = TRUE
         )
    )`);
  }

  return select(
    `SELECT sub_key, org_key, user_key, emp_key, user_name, role, dept, loc, endpoint, p256dh, auth, skip_sundays
     FROM pwa_push_subscriptions
     WHERE ${conditions.join(' AND ')}`,
    params
  );
}

async function resolveEmployeeNameForEmpKey(orgKey, empKey, fallbackSubs = []) {
  const fromSub = (Array.isArray(fallbackSubs) ? fallbackSubs : [])
    .map((s) => String(s && s.user_name ? s.user_name : '').trim())
    .find(Boolean);
  if (fromSub) return fromSub;

  if (getDatabaseMode() === 'postgres' && orgKey && empKey) {
    try {
      const row = await queryOne(
        `SELECT name FROM org_employees WHERE org_key = $1 AND emp_key = $2 LIMIT 1`,
        [String(orgKey).trim().toLowerCase(), String(empKey).trim()]
      );
      if (row && row.name && String(row.name).trim()) {
        return String(row.name).trim();
      }
    } catch {}
  }
  return '';
}

async function sendPushToOrgAudience({
  orgKey,
  targetType = 'all',
  targetEmpKey = null,
  targetRole = null,
  targetDept = null,
  targetLocation = null,
  targetUserKey = null,
  payload,
  respectSkipSundays = true,
  personalize = false
}) {
  const subscriptions = await fetchRawSubscriptionsForAudience({
    orgKey,
    targetType,
    targetEmpKey,
    targetRole,
    targetDept,
    targetLocation,
    targetUserKey,
    respectSkipSundays
  });

  if (subscriptions.length === 0) {
    return {
      ok: true,
      attempted: 0,
      sent: 0,
      failed: 0,
      cleanedUp: 0
    };
  }

  const rawTextBlob = `${payload?.title || ''} ${payload?.body || ''}`;
  const needsPerRecipientPersonalization = Boolean(
    personalize || /\{(?:name|greeting)\}|\{\{(?:name|greeting)\}\}/i.test(rawTextBlob)
  );

  if (needsPerRecipientPersonalization) {
    const greeting = getIstGreeting();
    const subsByRecipientName = new Map();
    for (const sub of subscriptions) {
      const recipientName = resolveRecipientDisplayName(sub.user_name);
      if (!subsByRecipientName.has(recipientName)) {
        subsByRecipientName.set(recipientName, []);
      }
      subsByRecipientName.get(recipientName).push(sub);
    }

    let ok = true;
    let firstError = null;
    let firstReason = null;
    let attempted = 0;
    let sent = 0;
    let failed = 0;
    let cleanedUp = 0;
    const allTransientSubs = [];

    for (const [recipientName, groupSubs] of subsByRecipientName.entries()) {
      const personalized = personalizeMessageForRecipient({
        title: payload?.title,
        body: payload?.body,
        userName: recipientName,
        greeting,
        autoPrefix: true
      });
      const groupPayload = {
        ...payload,
        title: personalized.title,
        body: personalized.body
      };
      const res = await deliverPushToSubscriptions({
        orgKey,
        subscriptions: groupSubs,
        payload: groupPayload
      });
      if (res.ok === false) {
        ok = false;
        if (!firstError && res.error) firstError = res.error;
        if (!firstReason && res.reason) firstReason = res.reason;
      }
      attempted += res.attempted || 0;
      sent += res.sent || 0;
      failed += res.failed || 0;
      cleanedUp += res.cleanedUp || 0;
      if (res.transientFailedSubs && res.transientFailedSubs.length > 0 && activeRetryDelaysMs.length > 0) {
        allTransientSubs.push({ subs: res.transientFailedSubs, payload: groupPayload, initialSent: res.sent || 0 });
      }
    }

    for (const item of allTransientSubs) {
      scheduleTransientRetry({
        orgKey,
        dedupKey: null,
        transientSubs: item.subs,
        payload: item.payload,
        initialSent: item.initialSent
      });
    }

    return {
      ok,
      error: firstError || undefined,
      reason: firstReason || undefined,
      attempted,
      sent,
      failed,
      cleanedUp
    };
  }

  const res = await deliverPushToSubscriptions({
    orgKey,
    subscriptions,
    payload
  });

  if (res.transientFailedSubs && res.transientFailedSubs.length > 0 && activeRetryDelaysMs.length > 0) {
    scheduleTransientRetry({
      orgKey,
      dedupKey: null,
      transientSubs: res.transientFailedSubs,
      payload,
      initialSent: res.sent || 0
    });
  }

  return {
    ok: res.ok,
    error: res.error,
    reason: res.reason,
    attempted: res.attempted,
    sent: res.sent,
    failed: res.failed,
    cleanedUp: res.cleanedUp
  };
}

async function reserveDeliveryIdempotency(dedupKey, orgKey, empKey, eventType) {
  if (inFlightDedupKeys.has(dedupKey)) {
    return false;
  }

  if (getDatabaseMode() !== 'postgres') {
    const existing = mockState.deliveries.get(dedupKey);
    if (existing) {
      if (existing.sent_count === 0 && existing.failed_count > 0) {
        existing.failed_count = 0;
        return true;
      }
      return false;
    }
    mockState.deliveries.set(dedupKey, {
      dedup_key: dedupKey,
      org_key: orgKey,
      emp_key: empKey,
      event_type: eventType,
      sent_count: 0,
      failed_count: 0,
      created_at: new Date().toISOString()
    });
    return true;
  }

  const row = await queryOne(
    `INSERT INTO push_notification_deliveries (dedup_key, org_key, emp_key, event_type, sent_count, failed_count, created_at)
     VALUES ($1, $2, $3, $4, 0, 0, NOW())
     ON CONFLICT (dedup_key) DO NOTHING
     RETURNING dedup_key`,
    [dedupKey, orgKey, empKey, eventType]
  );
  if (row && row.dedup_key) {
    return true;
  }

  // Reclaim only if prior delivery had 0 successful sends and finished with failure
  const reclaimed = await queryOne(
    `UPDATE push_notification_deliveries
     SET failed_count = 0
     WHERE dedup_key = $1 AND sent_count = 0 AND failed_count > 0
     RETURNING dedup_key`,
    [dedupKey]
  );
  return Boolean(reclaimed && reclaimed.dedup_key);
}

async function finalizeDeliveryCounts(dedupKey, sentCount, failedCount) {
  if (getDatabaseMode() !== 'postgres') {
    const rec = mockState.deliveries.get(dedupKey);
    if (rec) {
      rec.sent_count = sentCount;
      rec.failed_count = failedCount;
    }
    return;
  }

  await query(
    `UPDATE push_notification_deliveries
     SET sent_count = $2, failed_count = $3
     WHERE dedup_key = $1`,
    [dedupKey, sentCount, failedCount]
  ).catch(() => {});
}

function resolveRecipientDisplayName(rawName) {
  const cleaned = String(rawName || '').trim();
  if (!cleaned || cleaned.toLowerCase() === 'undefined' || cleaned.toLowerCase() === 'null') {
    return 'Team Member';
  }
  return cleaned;
}

function getIstGreeting({ timeStr = '', punchTimeIso = '', nowDate = null } = {}) {
  let hour = null;
  const hhmmMatch = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (hhmmMatch) {
    const parsedH = Number(hhmmMatch[1]);
    if (Number.isInteger(parsedH) && parsedH >= 0 && parsedH <= 23) {
      hour = parsedH;
    }
  }
  if (hour === null && punchTimeIso) {
    const parsed = new Date(punchTimeIso);
    if (!Number.isNaN(parsed.getTime())) {
      const ist = new Date(parsed.getTime() + 330 * 60 * 1000);
      hour = ist.getUTCHours();
    }
  }
  if (hour === null) {
    const ref = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
    const ist = new Date(ref.getTime() + 330 * 60 * 1000);
    hour = ist.getUTCHours();
  }
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function formatTimeDisplay12h(timeStr = '') {
  const clean = String(timeStr || '').trim();
  const m = clean.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return clean;
  const h24 = Number(m[1]);
  const mins = String(m[2]).padStart(2, '0');
  if (!Number.isInteger(h24) || h24 < 0 || h24 > 23) return clean;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${mins} ${period}`;
}

function personalizeMessageForRecipient({ title = '', body = '', userName = '', greeting = null, autoPrefix = true } = {}) {
  const nameLabel = resolveRecipientDisplayName(userName);
  const greet = greeting || getIstGreeting();
  const replaceTokens = (str) => String(str || '')
    .replace(/\{\{\s*name\s*\}\}|\{\s*name\s*\}/gi, nameLabel)
    .replace(/\{\{\s*greeting\s*\}\}|\{\s*greeting\s*\}/gi, greet);

  const hadToken = /\{\{?\s*(?:name|greeting)\s*\}?\}/i.test(String(body || ''));
  const resolvedTitle = replaceTokens(title).trim();
  let resolvedBody = replaceTokens(body).trim();

  if (autoPrefix && !hadToken && resolvedBody) {
    const alreadyGreeted = /^(?:good\s+(?:morning|afternoon|evening)|hi\b|hello\b|dear\b)/i.test(resolvedBody);
    if (!alreadyGreeted) {
      resolvedBody = `${greet} ${nameLabel}, ${resolvedBody}`;
    }
  }

  return {
    title: resolvedTitle,
    body: resolvedBody
  };
}

function formatAttendanceStatusLabel(dayStatus) {
  const code = String(dayStatus || '').trim().toUpperCase();
  switch (code) {
    case 'P': return 'Present (P)';
    case 'LT': return 'Present — Late In (LT)';
    case 'EG': return 'Early Go (EG)';
    case 'LT/EG': return 'Late In / Early Go (LT/EG)';
    case 'HD': return 'Half Day (HD)';
    case 'A': return 'Absent (A)';
    case 'MP': return 'Missing Punch (MP)';
    case 'WO': return 'Weekly Off (WO)';
    case 'H': return 'Holiday (H)';
    default: return code;
  }
}

function buildPunchNotificationPayload({ rawPunchId, direction, timeStr, location, empName, punchTimeIso, dayStatus = '', duration = '' }) {
  const isOut = direction === 'out';
  const greeting = getIstGreeting({ timeStr, punchTimeIso });
  const nameLabel = resolveRecipientDisplayName(empName);
  const timeDisplay = formatTimeDisplay12h(timeStr);
  const atTime = timeDisplay ? ` at ${timeDisplay}` : '';
  const cleanLoc = String(location || '').trim();
  const locPhrase = cleanLoc ? ` (${cleanLoc})` : '';

  if (isOut) {
    const statusLabel = formatAttendanceStatusLabel(dayStatus);
    const cleanDuration = String(duration || '').trim();
    const durationNote = cleanDuration ? ` (Worked: ${cleanDuration})` : '';
    const statusSentence = statusLabel
      ? `Thank you for your work today — your attendance for today is marked as ${statusLabel}${durationNote}.`
      : 'Thank you for your work today — your attendance has been updated.';
    return {
      title: 'Punch OUT Successful',
      body: `${greeting} ${nameLabel}, your Punch OUT has been recorded${atTime}${locPhrase}. ${statusSentence}`,
      tag: `punch-out-${rawPunchId}`,
      renotify: true,
      url: '/',
      data: {
        type: 'punch_out',
        rawPunchId: String(rawPunchId),
        timeStr: timeStr || '',
        location: location || '',
        empName: nameLabel,
        dayStatus: String(dayStatus || ''),
        duration: cleanDuration,
        url: '/'
      }
    };
  }
  return {
    title: 'Attendance Marked',
    body: `${greeting} ${nameLabel}, your Punch IN is recorded${atTime}${locPhrase}. Have a productive day ahead!`,
    tag: `punch-in-${rawPunchId}`,
    renotify: true,
    url: '/',
    data: {
      type: 'punch_in',
      rawPunchId: String(rawPunchId),
      timeStr: timeStr || '',
      location: location || '',
      empName: nameLabel,
      url: '/'
    }
  };
}

function scheduleTransientRetry({
  orgKey,
  dedupKey = null,
  transientSubs,
  payload,
  initialSent = 0,
  initialPermanentFailures = 0
}) {
  if (!Array.isArray(transientSubs) || transientSubs.length === 0 || activeRetryDelaysMs.length === 0) {
    if (dedupKey) inFlightDedupKeys.delete(dedupKey);
    return;
  }

  const retryTask = (async () => {
    let remainingSubs = transientSubs;
    let cumulativeSent = initialSent;

    try {
      for (let attempt = 0; attempt < activeRetryDelaysMs.length && remainingSubs.length > 0; attempt++) {
        const delayMs = activeRetryDelaysMs[attempt];
        await new Promise((resolve) => {
          const t = setTimeout(resolve, delayMs);
          if (typeof t.unref === 'function' && delayMs >= 500) t.unref();
        });

        const retryRes = await deliverPushToSubscriptions({
          orgKey,
          subscriptions: remainingSubs,
          payload
        });
        cumulativeSent += retryRes.sent || 0;
        remainingSubs = retryRes.transientFailedSubs || [];
      }

      if (dedupKey) {
        await finalizeDeliveryCounts(dedupKey, cumulativeSent, initialPermanentFailures + remainingSubs.length);
      }
    } catch (err) {
      console.warn('[push-notifications] Background retry sequence failed:', err.message);
      if (dedupKey) {
        await finalizeDeliveryCounts(dedupKey, cumulativeSent, initialPermanentFailures + remainingSubs.length);
      }
    } finally {
      if (dedupKey) {
        inFlightDedupKeys.delete(dedupKey);
      }
    }
  })();

  activeRetryPromises.add(retryTask);
  retryTask.finally(() => activeRetryPromises.delete(retryTask));
}

/**
 * Asynchronously dispatches biometric punch notifications to an employee's subscribed PWA devices.
 * Guarantees idempotency via push_notification_deliveries, retries transient push failures with backoff,
 * and isolates all errors from attendance commits.
 */
async function notifyEmployeePunchEvents({ orgKey, events = [] }) {
  if (!orgKey || !Array.isArray(events) || events.length === 0) {
    return { processed: 0, sent: 0, skippedDuplicates: 0, skippedStale: 0 };
  }

  const vapidCheck = ensureVapidConfigured();
  if (!vapidCheck.ok) {
    return { processed: 0, sent: 0, skippedDuplicates: 0, skippedStale: 0, reason: vapidCheck.reason };
  }

  const nowMs = Date.now();
  let processed = 0;
  let totalSent = 0;
  let skippedDuplicates = 0;
  let skippedStale = 0;

  for (const ev of events) {
    if (!ev || !ev.rawPunchId || !ev.empKey || (ev.direction !== 'in' && ev.direction !== 'out')) {
      continue;
    }

    // Skip historical offline dumps / backdated history logs older than 24 hours
    if (ev.punchTimeIso) {
      const punchMs = new Date(ev.punchTimeIso).getTime();
      if (!Number.isFinite(punchMs) || (nowMs - punchMs) > PUNCH_EVENT_MAX_AGE_MS || (punchMs - nowMs) > PUNCH_EVENT_MAX_FUTURE_MS) {
        skippedStale++;
        continue;
      }
    }

    const dedupKey = ev.attendanceDate
      ? `punch_day:${orgKey}:${ev.empKey}:${ev.attendanceDate}:${ev.direction}`
      : `punch:${orgKey}:${ev.rawPunchId}:${ev.direction}`;
    const eventType = ev.direction === 'out' ? 'punch_out' : 'punch_in';

    let subs = [];
    try {
      subs = await fetchRawSubscriptionsForAudience({
        orgKey,
        targetType: 'employee',
        targetEmpKey: ev.empKey,
        respectSkipSundays: false // Always notify real-time punch confirmation regardless of reminder preference
      });
    } catch (err) {
      console.warn(`[push-notifications] Failed fetching subscriptions for ${ev.empKey}:`, err.message);
      continue;
    }

    if (!subs || subs.length === 0) {
      continue;
    }

    let reserved = false;
    try {
      reserved = await reserveDeliveryIdempotency(dedupKey, orgKey, ev.empKey, eventType);
    } catch (err) {
      console.warn('[push-notifications] Idempotency check failed:', err.message);
      continue;
    }

    if (!reserved) {
      skippedDuplicates++;
      continue;
    }

    inFlightDedupKeys.add(dedupKey);
    processed++;

    try {
      const resolvedEmpName = ev.empName && String(ev.empName).trim()
        ? String(ev.empName).trim()
        : await resolveEmployeeNameForEmpKey(orgKey, ev.empKey, subs);
      const payload = buildPunchNotificationPayload({ ...ev, empName: resolvedEmpName });
      const delivery = await deliverPushToSubscriptions({
        orgKey,
        subscriptions: subs,
        payload
      });

      const initialSent = delivery.sent || 0;
      const transientSubs = delivery.transientFailedSubs || [];
      const nonTransientFailures = Math.max(0, (delivery.failed || 0) - transientSubs.length);

      totalSent += initialSent;
      await finalizeDeliveryCounts(dedupKey, initialSent, delivery.failed || 0);
      await recordEmployeeNotification({
        orgKey,
        empKey: ev.empKey,
        channel: 'push',
        category: 'punch',
        eventKey: dedupKey,
        title: payload.title,
        body: payload.body,
        actor: 'Biometric System',
        status: initialSent > 0 ? 'Delivered' : 'Failed',
        meta: {
          direction: ev.direction,
          timeStr: ev.timeStr || '',
          location: ev.location || '',
          dateIso: ev.attendanceDate || ''
        }
      });

      if (transientSubs.length > 0 && activeRetryDelaysMs.length > 0) {
        scheduleTransientRetry({
          orgKey,
          dedupKey,
          transientSubs,
          payload,
          initialSent,
          initialPermanentFailures: nonTransientFailures
        });
      } else {
        inFlightDedupKeys.delete(dedupKey);
      }
    } catch (err) {
      inFlightDedupKeys.delete(dedupKey);
      console.warn(`[push-notifications] Failed delivering punch alert for ${ev.empKey}:`, err.message);
      await finalizeDeliveryCounts(dedupKey, 0, 1);
    }
  }

  return {
    processed,
    sent: totalSent,
    skippedDuplicates,
    skippedStale
  };
}

module.exports = {
  getVapidConfig,
  setWebPushClient,
  resetWebPushClient,
  setRetryDelaysMs,
  flushPendingPushRetriesForTest,
  resetMockPushStore,
  upsertPushSubscription,
  deletePushSubscription,
  listOrgSubscriptions,
  fetchRawSubscriptionsForAudience,
  reserveDeliveryIdempotency,
  finalizeDeliveryCounts,
  deliverPushToSubscriptions,
  sendPushToOrgAudience,
  notifyEmployeePunchEvents,
  getIstGreeting,
  formatTimeDisplay12h,
  resolveRecipientDisplayName,
  personalizeMessageForRecipient,
  buildPunchNotificationPayload
};
