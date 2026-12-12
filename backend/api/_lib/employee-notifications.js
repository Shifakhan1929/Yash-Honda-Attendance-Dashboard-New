/**
 * Employee Notification History Ledger & Unified Query Engine
 *
 * Aggregates an employee's chronological notifications across:
 *  - employee_notifications (rich punch, criterion, and manual alerts)
 *  - push_notification_deliveries (historical punch IN/OUT & criterion Web Push receipts)
 *  - audit_logs (PWA_PUSH_ANNOUNCEMENT_SENT / PWA_PUSH_TEST_SENT matching the employee's scope)
 *  - whatsapp_dispatch_logs (Delivered/Queued/Failed WhatsApp attendance & broadcast alerts)
 *
 * Strictly enforces per-employee privacy scoping and tracks read/unread timestamps
 * in employee_notification_reads.
 */

const { getDatabaseMode, query, queryOne, select } = require('./db');
const { resolveAuthoritativeEmployee } = require('./employee-status');

let tablesEnsured = false;

const mockStore = {
  items: [], // Array of normalized employee_notifications rows
  reads: new Map() // `${orgKey}::${empKey || userKey}` -> ISO timestamp
};

function resetMockEmployeeNotifications() {
  mockStore.items = [];
  mockStore.reads.clear();
}

function normalizePhone10(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

function normalizeKey(v) {
  return String(v || '').trim().toLowerCase();
}

async function ensureEmployeeNotificationTables() {
  if (getDatabaseMode() !== 'postgres' || tablesEnsured) return;
  await query(`
    CREATE TABLE IF NOT EXISTS employee_notifications (
      id BIGSERIAL PRIMARY KEY,
      org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
      emp_key VARCHAR(100) NOT NULL DEFAULT '',
      user_key VARCHAR(150) NOT NULL DEFAULT '',
      channel VARCHAR(24) NOT NULL DEFAULT 'push',
      category VARCHAR(40) NOT NULL DEFAULT 'general',
      event_key VARCHAR(180) NOT NULL DEFAULT '',
      title VARCHAR(180) NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      actor VARCHAR(100) NOT NULL DEFAULT 'System',
      status VARCHAR(32) NOT NULL DEFAULT 'Delivered',
      meta JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_emp_notif_org_emp_created
      ON employee_notifications (org_key, emp_key, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_emp_notif_org_event
      ON employee_notifications (org_key, event_key);
    CREATE TABLE IF NOT EXISTS employee_notification_reads (
      read_key VARCHAR(180) PRIMARY KEY,
      org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
      emp_key VARCHAR(100) NOT NULL DEFAULT '',
      user_key VARCHAR(150) NOT NULL DEFAULT '',
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  tablesEnsured = true;
}

/**
 * Resolve the target employee's identity (empKey, userKey, phone, dept, loc, role, name).
 * When requestedEmpKey is supplied by an Admin/Owner previewing a staff portal, resolves that staff member.
 */
async function resolveTargetEmployeeForHistory({ orgKey, authUser, requestedEmpKey = null }) {
  const cleanOrg = String(orgKey || authUser?.orgKey || 'yashhonda').trim().toLowerCase();
  const cleanReqEmp = requestedEmpKey ? String(requestedEmpKey).trim() : '';

  if (cleanReqEmp) {
    if (getDatabaseMode() !== 'postgres') {
      return {
        empKey: cleanReqEmp,
        userKey: authUser?.empKey === cleanReqEmp ? (authUser.userKey || '') : '',
        phone: '',
        dept: '',
        loc: '',
        role: 'Employee',
        name: cleanReqEmp
      };
    }

    const empRow = await queryOne(
      `SELECT emp_key, punc, name, dept_name, loc, phone, extra_meta
         FROM org_employees
        WHERE org_key = $1 AND (emp_key = $2 OR TRIM(COALESCE(punc, '')) = $2)
        LIMIT 1`,
      [cleanOrg, cleanReqEmp]
    ).catch(() => null);

    const empKey = empRow?.emp_key || cleanReqEmp;
    const phone10 = normalizePhone10(empRow?.phone);

    const userRow = await queryOne(
      `SELECT user_key, role, dept, location, phone, name
         FROM provisioned_users
        WHERE org_key = $1
          AND (emp_key = $2 OR ($3 <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $3))
        LIMIT 1`,
      [cleanOrg, empKey, phone10]
    ).catch(() => null);

    return {
      empKey,
      userKey: userRow?.user_key || '',
      phone: empRow?.phone || userRow?.phone || '',
      dept: empRow?.dept_name || userRow?.dept || '',
      loc: empRow?.loc || userRow?.location || '',
      role: userRow?.role || empRow?.extra_meta?.role || 'Employee',
      name: empRow?.name || userRow?.name || empKey
    };
  }

  const resolved = await resolveAuthoritativeEmployee(cleanOrg, authUser, { getDatabaseMode, queryOne });
  return {
    empKey: resolved.empKey || '',
    userKey: authUser?.userKey || '',
    phone: resolved.phone || authUser?.phone || '',
    dept: resolved.dept || authUser?.dept || '',
    loc: resolved.loc || authUser?.location || '',
    role: authUser?.role || 'Employee',
    name: resolved.name || authUser?.name || ''
  };
}

/**
 * Append a normalized employee notification row cleanly (never throws to callers).
 */
async function recordEmployeeNotification({
  orgKey = 'yashhonda',
  empKey = '',
  userKey = '',
  channel = 'push',
  category = 'general',
  eventKey = '',
  title,
  body = '',
  actor = 'System',
  status = 'Delivered',
  meta = {},
  createdAt = null
}) {
  const cleanOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const cleanTitle = String(title || '').trim().slice(0, 180);
  if (!cleanTitle) return null;

  const entry = {
    orgKey: cleanOrg,
    empKey: String(empKey || '').trim().slice(0, 100),
    userKey: String(userKey || '').trim().slice(0, 150),
    channel: String(channel || 'push').trim().slice(0, 24),
    category: String(category || 'general').trim().slice(0, 40),
    eventKey: String(eventKey || '').trim().slice(0, 180),
    title: cleanTitle,
    body: String(body || '').trim().slice(0, 1000),
    actor: String(actor || 'System').trim().slice(0, 100),
    status: String(status || 'Delivered').trim().slice(0, 32),
    meta: meta && typeof meta === 'object' ? meta : {},
    createdAt: createdAt || new Date().toISOString()
  };

  if (getDatabaseMode() !== 'postgres') {
    const row = { id: mockStore.items.length + 1, ...entry };
    mockStore.items.unshift(row);
    if (mockStore.items.length > 500) mockStore.items.length = 500;
    return row;
  }

  try {
    await ensureEmployeeNotificationTables();
    const inserted = await queryOne(
      `INSERT INTO employee_notifications (
         org_key, emp_key, user_key, channel, category, event_key, title, body, actor, status, meta, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, NOW())
       RETURNING id, created_at`,
      [
        entry.orgKey,
        entry.empKey,
        entry.userKey,
        entry.channel,
        entry.category,
        entry.eventKey,
        entry.title,
        entry.body,
        entry.actor,
        entry.status,
        JSON.stringify(entry.meta)
      ]
    );
    return inserted ? { id: inserted.id, ...entry, createdAt: inserted.created_at } : null;
  } catch (err) {
    console.warn('[employee-notifications] Failed to record notification:', err.message);
    return null;
  }
}

function mapLegacyPushDelivery(row) {
  const ev = String(row.event_type || '').trim();
  const dedup = String(row.dedup_key || '');
  const dateMatch = dedup.match(/(\d{4}-\d{2}-\d{2})/);
  const dateLabel = dateMatch ? dateMatch[1] : '';
  const suffix = dateLabel ? ` (${dateLabel})` : '';
  const sent = Number(row.sent_count || 0);
  const status = sent > 0 ? 'Delivered' : 'Failed';

  switch (ev) {
    case 'punch_in':
      return {
        title: 'Attendance Marked',
        body: `Your biometric punch-in has been recorded successfully.${suffix}`,
        category: 'punch',
        status
      };
    case 'punch_out':
      return {
        title: 'Punch OUT Successful',
        body: `Your attendance punch-out has been updated.${suffix}`,
        category: 'punch',
        status
      };
    case 'crit_lateArrival':
      return { title: 'Late Arrival Alert', body: `A late arrival notification was triggered.${suffix}`, category: 'criterion', status };
    case 'crit_missingPunch':
      return { title: 'Missing Punch (MP) Alert', body: `A missing punch notification was triggered.${suffix}`, category: 'criterion', status };
    case 'crit_lateStreak':
      return { title: 'Late Arrival Streak Alert', body: `Late streak threshold alert was triggered.${suffix}`, category: 'criterion', status };
    case 'crit_absentToday':
      return { title: 'Marked Absent Today', body: `Absent attendance alert was sent.${suffix}`, category: 'criterion', status };
    case 'crit_earlyLogout':
      return { title: 'Early Logout Alert', body: `Early departure alert was sent.${suffix}`, category: 'criterion', status };
    case 'crit_halfDay':
      return { title: 'Half Day (HD) Alert', body: `Half-day attendance alert was sent.${suffix}`, category: 'criterion', status };
    default:
      return {
        title: ev.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) || 'Push Notification',
        body: `Attendance notification sent.${suffix}`,
        category: 'push',
        status
      };
  }
}

function doesAuditBroadcastMatchEmployee(details = {}, target = {}) {
  if (!details || typeof details !== 'object') return false;
  const targetType = String(details.targetType || '').trim().toLowerCase();
  const empKey = String(target.empKey || '').trim();
  const userKey = String(target.userKey || '').trim();
  const dept = normalizeKey(target.dept);
  const loc = normalizeKey(target.loc);
  const role = normalizeKey(target.role || 'employee');
  const isAdminViewer = ['admin', 'owner', 'ceo', 'super_admin'].includes(role);

  switch (targetType) {
    case 'all':
      return true;
    case 'admins':
      return isAdminViewer;
    case 'self':
      return Boolean(details.targetUserKey && userKey && String(details.targetUserKey).trim() === userKey);
    case 'user':
      return Boolean(details.targetUserKey && userKey && String(details.targetUserKey).trim() === userKey);
    case 'employee':
      return Boolean(details.targetEmpKey && empKey && String(details.targetEmpKey).trim() === empKey);
    case 'dept':
      return Boolean(details.targetDept && dept && normalizeKey(details.targetDept) === dept);
    case 'location':
      return Boolean(details.targetLocation && loc && normalizeKey(details.targetLocation) === loc);
    case 'role':
      return Boolean(details.targetRole && role && normalizeKey(details.targetRole) === role);
    default:
      return false;
  }
}

function buildReadKey(orgKey, empKey, userKey) {
  const idPart = String(empKey || userKey || '').trim();
  if (!idPart) return '';
  return `${String(orgKey || 'yashhonda').trim().toLowerCase()}::${idPart}`;
}

async function getLastSeenTimestamp({ orgKey, empKey, userKey }) {
  const readKey = buildReadKey(orgKey, empKey, userKey);
  if (!readKey) return null;

  if (getDatabaseMode() !== 'postgres') {
    return mockStore.reads.get(readKey) || null;
  }

  try {
    await ensureEmployeeNotificationTables();
    const row = await queryOne(
      'SELECT last_seen_at FROM employee_notification_reads WHERE read_key = $1 LIMIT 1',
      [readKey]
    );
    return row ? row.last_seen_at : null;
  } catch {
    return null;
  }
}

async function markEmployeeNotificationsRead({ orgKey, empKey, userKey }) {
  const cleanOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const readKey = buildReadKey(cleanOrg, empKey, userKey);
  if (!readKey) return { ok: true, lastSeenAt: new Date().toISOString() };

  const nowIso = new Date().toISOString();
  if (getDatabaseMode() !== 'postgres') {
    mockStore.reads.set(readKey, nowIso);
    return { ok: true, lastSeenAt: nowIso };
  }

  await ensureEmployeeNotificationTables();
  const row = await queryOne(
    `INSERT INTO employee_notification_reads (read_key, org_key, emp_key, user_key, last_seen_at, updated_at)
     VALUES ($1, $2, $3, $4, NOW(), NOW())
     ON CONFLICT (read_key) DO UPDATE SET
       last_seen_at = NOW(),
       updated_at = NOW()
     RETURNING last_seen_at`,
    [readKey, cleanOrg, String(empKey || ''), String(userKey || '')]
  );

  return { ok: true, lastSeenAt: (row && row.last_seen_at) || nowIso };
}

/**
 * List chronological notification history + unread count for one employee.
 */
async function listEmployeeNotifications({
  orgKey = 'yashhonda',
  empKey = '',
  userKey = '',
  phone = '',
  dept = '',
  loc = '',
  role = 'Employee',
  limit = 50
}) {
  const cleanOrg = String(orgKey || 'yashhonda').trim().toLowerCase();
  const cleanEmpKey = String(empKey || '').trim();
  const cleanUserKey = String(userKey || '').trim();
  const empPhone10 = normalizePhone10(phone);
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));

  const targetMeta = { empKey: cleanEmpKey, userKey: cleanUserKey, phone, dept, loc, role };
  const combined = [];
  const seenEventKeys = new Set();

  if (getDatabaseMode() !== 'postgres') {
    for (const row of mockStore.items) {
      if (row.orgKey !== cleanOrg) continue;
      const matchesEmp = (cleanEmpKey && row.empKey === cleanEmpKey) || (cleanUserKey && row.userKey === cleanUserKey);
      if (!matchesEmp) continue;
      if (row.eventKey) seenEventKeys.add(row.eventKey);
      combined.push({
        id: `empn_${row.id}`,
        channel: row.channel,
        category: row.category,
        title: row.title,
        body: row.body,
        actor: row.actor,
        status: row.status,
        createdAt: row.createdAt
      });
    }

    // Mock WhatsApp dispatch logs (lazy require avoids circular imports)
    try {
      const waBridge = require('./whatsapp-bridge');
      const waLogs = (waBridge.mockStore?.logsByOrg?.get(cleanOrg)) || [];
      for (const w of waLogs) {
        const wPhone10 = normalizePhone10(w.recipientPhone);
        const matchesWa = (cleanEmpKey && w.empKey === cleanEmpKey) ||
          (!w.empKey && empPhone10 && wPhone10 === empPhone10);
        if (!matchesWa) continue;
        combined.push({
          id: `wa_${w.refId || w.createdAt}`,
          channel: 'whatsapp',
          category: 'whatsapp',
          title: w.triggerType || 'WhatsApp Alert',
          body: w.messagePreview || '',
          actor: w.actor || 'System',
          status: w.status || 'Delivered',
          createdAt: w.createdAt
        });
      }
    } catch { /* ignore */ }
  } else {
    await ensureEmployeeNotificationTables();

    const [richRows, pushDelivRows, waRows, auditRows] = await Promise.all([
      select(
        `SELECT id, channel, category, event_key, title, body, actor, status, meta, created_at
           FROM employee_notifications
          WHERE org_key = $1
            AND (($2 <> '' AND emp_key = $2) OR ($3 <> '' AND user_key = $3))
          ORDER BY created_at DESC
          LIMIT $4`,
        [cleanOrg, cleanEmpKey, cleanUserKey, safeLimit]
      ).catch(() => []),

      cleanEmpKey
        ? select(
            `SELECT dedup_key, event_type, sent_count, failed_count, created_at
               FROM push_notification_deliveries
              WHERE org_key = $1 AND emp_key = $2
              ORDER BY created_at DESC
              LIMIT $3`,
            [cleanOrg, cleanEmpKey, safeLimit]
          ).catch(() => [])
        : Promise.resolve([]),

      select(
        `SELECT id, ref_id, emp_key, recipient_phone, trigger_type, status, message_preview, actor, created_at
           FROM whatsapp_dispatch_logs
          WHERE org_key = $1
            AND (
              ($2 <> '' AND emp_key = $2)
              OR (COALESCE(emp_key, '') = '' AND $3 <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(recipient_phone, ''), '\\D', '', 'g'), 10) = $3)
            )
          ORDER BY created_at DESC
          LIMIT $4`,
        [cleanOrg, cleanEmpKey, empPhone10, safeLimit]
      ).catch(() => []),

      select(
        `SELECT id, action, actor, details, created_at
           FROM audit_logs
          WHERE org_key = $1
            AND action IN ('PWA_PUSH_ANNOUNCEMENT_SENT', 'PWA_PUSH_TEST_SENT')
          ORDER BY created_at DESC
          LIMIT 80`,
        [cleanOrg]
      ).catch(() => [])
    ]);

    for (const r of richRows) {
      if (r.event_key) seenEventKeys.add(r.event_key);
      combined.push({
        id: `empn_${r.id}`,
        channel: r.channel || 'push',
        category: r.category || 'general',
        title: r.title,
        body: r.body || '',
        actor: r.actor || 'System',
        status: r.status || 'Delivered',
        createdAt: r.created_at
      });
    }

    for (const d of pushDelivRows) {
      if (d.dedup_key && seenEventKeys.has(d.dedup_key)) continue;
      const mapped = mapLegacyPushDelivery(d);
      combined.push({
        id: `pushd_${d.dedup_key || d.created_at}`,
        channel: 'push',
        category: mapped.category,
        title: mapped.title,
        body: mapped.body,
        actor: 'System',
        status: mapped.status,
        createdAt: d.created_at
      });
    }

    for (const w of waRows) {
      combined.push({
        id: `wa_${w.ref_id || w.id}`,
        channel: 'whatsapp',
        category: 'whatsapp',
        title: w.trigger_type || 'WhatsApp Alert',
        body: w.message_preview || '',
        actor: w.actor || 'System',
        status: w.status || 'Delivered',
        createdAt: w.created_at
      });
    }

    for (const a of auditRows) {
      const details = (a && a.details && typeof a.details === 'object') ? a.details : {};
      if (details.eventKey && seenEventKeys.has(details.eventKey)) continue;
      if (!doesAuditBroadcastMatchEmployee(details, targetMeta)) continue;
      combined.push({
        id: `audit_${a.id}`,
        channel: 'push',
        category: a.action === 'PWA_PUSH_TEST_SENT' ? 'test' : 'announcement',
        title: details.title || 'Announcement',
        body: details.body || (details.targetType === 'all' ? 'Organization-wide notification from management.' : 'Notification sent to your account.'),
        actor: a.actor || 'Admin',
        status: Number(details.sent || 0) > 0 ? 'Delivered' : 'Logged',
        createdAt: a.created_at
      });
    }
  }

  combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const sliced = combined.slice(0, safeLimit);

  const lastSeenAt = await getLastSeenTimestamp({ orgKey: cleanOrg, empKey: cleanEmpKey, userKey: cleanUserKey });
  const unreadCutoffMs = lastSeenAt
    ? new Date(lastSeenAt).getTime()
    : (Date.now() - 7 * 24 * 60 * 60 * 1000);

  let unreadCount = 0;
  const items = sliced.map((item) => {
    const itemMs = new Date(item.createdAt).getTime();
    const isUnread = Number.isFinite(itemMs) && itemMs > unreadCutoffMs;
    if (isUnread) unreadCount++;
    return { ...item, isUnread };
  });

  return {
    items,
    unreadCount,
    totalCount: items.length,
    lastSeenAt: lastSeenAt || null
  };
}

module.exports = {
  ensureEmployeeNotificationTables,
  resolveTargetEmployeeForHistory,
  recordEmployeeNotification,
  listEmployeeNotifications,
  markEmployeeNotificationsRead,
  doesAuditBroadcastMatchEmployee,
  resetMockEmployeeNotifications,
  mockStore
};
