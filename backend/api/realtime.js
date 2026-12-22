/**
 * Real-Time Sync Heartbeat (/api/realtime/version)
 *
 * A deliberately cheap endpoint the dashboard polls while it is visible. It returns a
 * single opaque revision stamp derived from row counts plus the newest updated_at in every
 * table the UI renders. Clients compare the stamp and only refetch /api/state, /api/shifts
 * and the request queues when it actually changes.
 *
 * Why this exists: a WebSocket can be blocked by corporate proxies, hotel wifi or a phone
 * that came back from sleep without the browser noticing. The socket still delivers the
 * instant path; this endpoint guarantees the UI converges within one poll interval even
 * when the socket is silently dead, so nobody ever has to reload the page.
 *
 * GET /api/realtime/version?orgKey=yashhonda
 */

const crypto = require('crypto');
const { sendJson } = require('./_lib/http');
const { queryOne: pgQueryOne, getDatabaseMode } = require('./_lib/db');
const { authenticateToken, enforceOrgAccess } = require('./_lib/auth');
const { isDemoUser } = require('./_lib/demo-sandbox');

const REVISION_SQL = `
  SELECT
    (SELECT COUNT(*)::int FROM org_employees WHERE org_key = $1) AS employees,
    (SELECT COALESCE(MAX(updated_at), TIMESTAMPTZ 'epoch') FROM org_employees WHERE org_key = $1) AS employees_updated,
    (SELECT COUNT(*)::int FROM org_shifts WHERE org_key = $1) AS shifts,
    (SELECT COALESCE(MAX(updated_at), TIMESTAMPTZ 'epoch') FROM org_shifts WHERE org_key = $1) AS shifts_updated,
    (SELECT COUNT(*)::int FROM employee_shift_schedules WHERE org_key = $1) AS schedules,
    (SELECT COALESCE(MAX(updated_at), TIMESTAMPTZ 'epoch') FROM employee_shift_schedules WHERE org_key = $1) AS schedules_updated,
    (SELECT COUNT(*)::int FROM attendance_monthly WHERE org_key = $1) AS attendance_rows,
    (SELECT COALESCE(MAX(updated_at), TIMESTAMPTZ 'epoch') FROM attendance_monthly WHERE org_key = $1) AS attendance_updated,
    (SELECT COUNT(*)::int FROM org_leave_requests WHERE org_key = $1) AS leaves,
    (SELECT COALESCE(MAX(updated_at), TIMESTAMPTZ 'epoch') FROM org_leave_requests WHERE org_key = $1) AS leaves_updated,
    (SELECT COUNT(*)::int FROM org_regularization_requests WHERE org_key = $1) AS regularizations,
    (SELECT COALESCE(MAX(updated_at), TIMESTAMPTZ 'epoch') FROM org_regularization_requests WHERE org_key = $1) AS regularizations_updated
`;

function buildRevision(row) {
  const toMs = (value) => new Date(value).getTime();
  // One stamp per surface the dashboard renders, so a client can refetch only what moved.
  const parts = {
    employees: `${row.employees}:${toMs(row.employees_updated)}`,
    shifts: `${row.shifts}:${toMs(row.shifts_updated)}`,
    schedules: `${row.schedules}:${toMs(row.schedules_updated)}`,
    attendance: `${row.attendance_rows}:${toMs(row.attendance_updated)}`,
    leaves: `${row.leaves}:${toMs(row.leaves_updated)}`,
    regularizations: `${row.regularizations}:${toMs(row.regularizations_updated)}`
  };
  const rev = crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
  return { rev, parts };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. GET is supported.' });
  }

  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const orgKey = String(req.query.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  if (isDemoUser(authUser)) {
    return sendJson(res, 200, { ok: true, demoSandbox: true, orgKey, rev: 'demo-sandbox-v1', parts: {}, ts: Date.now() });
  }

  if (getDatabaseMode() !== 'postgres') {
    return sendJson(res, 200, { ok: true, orgKey, rev: 'mock', ts: Date.now() });
  }

  try {
    const row = await pgQueryOne(REVISION_SQL, [orgKey]);
    if (!row) {
      return sendJson(res, 200, { ok: true, orgKey, rev: 'empty', parts: {}, ts: Date.now() });
    }
    const { rev, parts } = buildRevision(row);
    return sendJson(res, 200, {
      ok: true,
      orgKey,
      rev,
      parts,
      ts: Date.now()
    });
  } catch (err) {
    console.error('[realtime] Revision query failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to read realtime revision.' });
  }
};
