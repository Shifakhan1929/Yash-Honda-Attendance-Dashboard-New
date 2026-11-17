const {
  getSupabaseConfig,
  sendJson,
  parseRequestBody,
  sbInsert,
  sbUpsert
} = require('./_lib/supabase');
const {
  LOCK_AGE_DAYS,
  getLockCutoffDate,
  formatDateIso
} = require('./_lib/locks');
const {
  DEFAULT_YEAR,
  persistOrgMonthBatch
} = require('./_lib/attendance-sync');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  const cfg = getSupabaseConfig();
  const cutoffIso = formatDateIso(getLockCutoffDate());

  if (!cfg.configured) {
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: false,
      lockPolicyDays: LOCK_AGE_DAYS,
      lockCutoffDate: cutoffIso,
      lockedDaysSkipped: 0
    });
  }

  try {
    const body = await parseRequestBody(req);
    const orgKey = String(body.orgKey || 'yashhonda').trim();
    const year = Number(body.year || DEFAULT_YEAR);
    const monthIdx = Number(body.monthIdx);
    const mode = String(body.mode || 'append');
    const fileName = String(body.fileName || 'Manual Upload');
    const actor = String(body.actor || 'Admin');
    const departments = Array.isArray(body.departments) ? body.departments : [];

    if (!Number.isInteger(monthIdx) || monthIdx < 0 || monthIdx > 11) {
      return sendJson(res, 400, { ok: false, error: 'Invalid monthIdx (expected 0..11)' });
    }

    // Even if UI mode is "replace", backend mergeMonthlyAttendanceWithLocks preserves locked historical DB records
    const result = await persistOrgMonthBatch({
      orgKey,
      year,
      monthIdx,
      departments,
      locations: body.locations || null,
      companyProfile: body.companyProfile || null,
      fileName,
      mode,
      actor
    });

    if (Array.isArray(body.provisionedUsers) && body.provisionedUsers.length > 0) {
      const userRows = body.provisionedUsers.map(u => {
        const phone = String(u.phone || '').trim();
        const id = String(u.id || u.empKey || u.name || '').trim();
        return {
          user_key: phone ? `phone_${phone}` : `id_${id.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')}`,
          org_key: String(u.orgKey || orgKey),
          emp_key: String(u.empKey || u.id || ''),
          name: String(u.name || 'Employee'),
          phone,
          punch: String(u.punch || ''),
          role: String(u.role || 'Employee'),
          location: String(u.location || 'HQ'),
          dept: String(u.dept || 'General'),
          desig: String(u.desig || 'Staff'),
          doj: String(u.doj || ''),
          salary: Number(u.salary || 0) || 0,
          password_value: String(u.password || phone || 'Password@1'),
          must_change_password: u.mustChangePassword !== undefined ? Boolean(u.mustChangePassword) : true,
          updated_at: new Date().toISOString()
        };
      });
      const dedupUsers = Array.from(new Map(userRows.map(r => [r.user_key, r])).values());
      await sbUpsert('provisioned_users', dedupUsers, 'user_key');
    }

    await sbInsert('audit_logs', [{
      org_key: orgKey,
      action: 'ingest_commit',
      actor,
      target_key: `${orgKey}:${year}:${monthIdx}`,
      details: {
        fileName,
        mode,
        ...result
      }
    }]);

    return sendJson(res, 200, {
      ok: true,
      dbConfigured: true,
      lockPolicyDays: LOCK_AGE_DAYS,
      lockCutoffDate: cutoffIso,
      ...result
    });
  } catch (err) {
    return sendJson(res, 500, {
      ok: false,
      dbConfigured: true,
      error: err.message
    });
  }
};

