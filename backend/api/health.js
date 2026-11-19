const { getDatabaseMode, checkDbHealth } = require('./_lib/db');
const { getSupabaseConfig, sendJson, sbSelect } = require('./_lib/supabase');
const { LOCK_AGE_DAYS, getLockCutoffDate, formatDateIso } = require('./_lib/locks');

module.exports = async function handler(req, res) {
  const dbMode = getDatabaseMode();
  const cutoffIso = formatDateIso(getLockCutoffDate());

  // 1. Native PostgreSQL Mode
  if (dbMode === 'postgres') {
    const health = await checkDbHealth();
    if (!health.ok) {
      return sendJson(res, 500, {
        ok: false,
        dbConfigured: true,
        dbMode: 'postgres',
        lockPolicyDays: LOCK_AGE_DAYS,
        lockCutoffDate: cutoffIso,
        target: health.target,
        latencyMs: health.latencyMs,
        error: health.error
      });
    }
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: true,
      dbMode: 'postgres',
      lockPolicyDays: LOCK_AGE_DAYS,
      lockCutoffDate: cutoffIso,
      target: health.target,
      latencyMs: health.latencyMs,
      serverTime: health.serverTime,
      version: health.version,
      organizationsCount: health.organizationsCount
    });
  }

  // 2. Supabase PostgREST Mode
  if (dbMode === 'supabase') {
    const cfg = getSupabaseConfig();
    try {
      const orgs = await sbSelect('organizations', 'select=org_key,label');
      return sendJson(res, 200, {
        ok: true,
        dbConfigured: true,
        dbMode: 'supabase',
        organizationsCount: Array.isArray(orgs) ? orgs.length : 0,
        lockPolicyDays: LOCK_AGE_DAYS,
        lockCutoffDate: cutoffIso
      });
    } catch (err) {
      return sendJson(res, 500, {
        ok: false,
        dbConfigured: true,
        dbMode: 'supabase',
        error: err.message
      });
    }
  }

  // 3. Offline / Mock Demo Mode (Default when no database is configured)
  return sendJson(res, 200, {
    ok: true,
    dbConfigured: false,
    dbMode: 'mock',
    lockPolicyDays: LOCK_AGE_DAYS,
    lockCutoffDate: cutoffIso,
    message: 'Backend API running in offline demo mode. Set DATABASE_URL in .env.local to enable PostgreSQL persistence.'
  });
};
