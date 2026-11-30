const { getDatabaseMode, checkDbHealth } = require('./_lib/db');
const { sendJson } = require('./_lib/http');
const { LOCK_AGE_DAYS, getLockCutoffDate, formatDateIso } = require('./_lib/locks');

// /api/health is unauthenticated, so the response is limited to what an uptime monitor needs.
// Connection details (host / port / database name), the engine version, tenant counts and raw
// driver errors are deliberately NOT returned - anyone on the internet can read this endpoint.
// The full detail stays in the server log for operators.
function publicFields(dbMode, cutoffIso) {
  return {
    dbConfigured: true,
    dbMode,
    lockPolicyDays: LOCK_AGE_DAYS,
    lockCutoffDate: cutoffIso
  };
}

module.exports = async function handler(req, res) {
  const dbMode = getDatabaseMode();
  const cutoffIso = formatDateIso(getLockCutoffDate());

  // 1. Native PostgreSQL Mode
  if (dbMode === 'postgres') {
    const health = await checkDbHealth();
    if (!health.ok) {
      console.error('[health] PostgreSQL check failed:', health.error);
      return sendJson(res, 500, {
        ok: false,
        ...publicFields('postgres', cutoffIso),
        code: 'DB_UNREACHABLE',
        latencyMs: health.latencyMs,
        error: 'Database connectivity check failed.'
      });
    }
    return sendJson(res, 200, {
      ok: true,
      ...publicFields('postgres', cutoffIso),
      latencyMs: health.latencyMs,
      serverTime: health.serverTime
    });
  }

  // 2. No database configured.
  // Returning 200/ok:true here would let a misconfigured deployment look healthy
  // while serving an empty in-memory dataset, so it is reported as a hard failure.
  return sendJson(res, 503, {
    ok: false,
    code: 'DB_NOT_CONFIGURED',
    dbConfigured: false,
    dbMode: 'mock',
    lockPolicyDays: LOCK_AGE_DAYS,
    lockCutoffDate: cutoffIso,
    error: 'No database is configured. Set DB_MODE=postgres and DATABASE_URL.',
    message: 'Backend API is not connected to a database; all data would be lost on restart.'
  });
};
