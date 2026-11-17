const { getSupabaseConfig, sendJson, sbSelect } = require('./_lib/supabase');
const { LOCK_AGE_DAYS, getLockCutoffDate, formatDateIso } = require('./_lib/locks');

module.exports = async function handler(req, res) {
  const cfg = getSupabaseConfig();
  const cutoffIso = formatDateIso(getLockCutoffDate());

  if (!cfg.configured) {
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: false,
      lockPolicyDays: LOCK_AGE_DAYS,
      lockCutoffDate: cutoffIso,
      message: 'Backend API ready. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel to enable PostgreSQL persistence.'
    });
  }

  try {
    const orgs = await sbSelect('organizations', 'select=org_key,label');
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: true,
      organizationsCount: Array.isArray(orgs) ? orgs.length : 0,
      lockPolicyDays: LOCK_AGE_DAYS,
      lockCutoffDate: cutoffIso
    });
  } catch (err) {
    return sendJson(res, 500, {
      ok: false,
      dbConfigured: true,
      error: err.message
    });
  }
};

