const {
  getSupabaseConfig,
  sendJson,
  parseRequestBody,
  sbSelect,
  sbUpsert,
  sbInsert
} = require('./_lib/supabase');
const {
  LOCK_AGE_DAYS,
  getLockCutoffDate,
  formatDateIso
} = require('./_lib/locks');
const {
  DEFAULT_YEAR,
  buildOrgStoreFromDbRows,
  persistOrgMonthBatch
} = require('./_lib/attendance-sync');

function toDbUserRow(u) {
  const phone = String(u.phone || '').trim();
  const id = String(u.id || u.empKey || u.name || '').trim();
  const userKey = phone ? `phone_${phone}` : `id_${id.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')}`;
  return {
    user_key: userKey,
    org_key: String(u.orgKey || 'yashhonda'),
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
}

function fromDbUserRow(row) {
  return {
    id: row.emp_key || row.user_key,
    orgKey: row.org_key || 'yashhonda',
    empKey: row.emp_key || '',
    name: row.name,
    phone: row.phone || '',
    punch: row.punch || '',
    role: row.role || 'Employee',
    location: row.location || 'HQ',
    dept: row.dept || 'General',
    desig: row.desig || 'Staff',
    doj: row.doj || '',
    salary: Number(row.salary || 0),
    password: row.password_value || row.phone || '',
    mustChangePassword: Boolean(row.must_change_password)
  };
}

module.exports = async function handler(req, res) {
  const cfg = getSupabaseConfig();
  const cutoffIso = formatDateIso(getLockCutoffDate());

  if (!cfg.configured) {
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: false,
      lockPolicyDays: LOCK_AGE_DAYS,
      lockCutoffDate: cutoffIso,
      orgStore: null,
      locksByOrg: {},
      provisionedUsers: null
    });
  }

  try {
    if (req.method === 'GET') {
      const orgFilter = req.query && req.query.org ? `org_key=eq.${encodeURIComponent(req.query.org)}&` : '';
      const [orgRows, empRows, attRows, lockRows, userRows] = await Promise.all([
        sbSelect('organizations', `${orgFilter}select=*`),
        sbSelect('org_employees', `${orgFilter}select=*`),
        sbSelect('attendance_monthly', `${orgFilter}select=*`),
        sbSelect('period_locks', `${orgFilter}select=*`),
        sbSelect('provisioned_users', 'select=*&order=name.asc')
      ]);

      const { orgStore, locksByOrg } = buildOrgStoreFromDbRows({ orgRows, empRows, attRows, lockRows });
      const provisionedUsers = (userRows || []).map(fromDbUserRow);

      return sendJson(res, 200, {
        ok: true,
        dbConfigured: true,
        lockPolicyDays: LOCK_AGE_DAYS,
        lockCutoffDate: cutoffIso,
        orgStore,
        locksByOrg,
        provisionedUsers,
        hasAnyRecords: (empRows && empRows.length > 0) || (attRows && attRows.length > 0)
      });
    }

    if (req.method === 'POST') {
      const body = await parseRequestBody(req);
      const year = Number(body.year || DEFAULT_YEAR);
      const actor = String(body.actor || 'Admin');
      const results = {};

      if (body.orgStore && typeof body.orgStore === 'object') {
        for (const [orgKey, orgObj] of Object.entries(body.orgStore)) {
          if (!orgObj) continue;
          results[orgKey] = await persistOrgMonthBatch({
            orgKey,
            year,
            monthIdx: body.monthIdx !== undefined ? body.monthIdx : null,
            departments: orgObj.departments || [],
            locations: orgObj.locations || null,
            companyProfile: orgObj.companyProfile || null,
            mode: 'sync',
            actor
          });
        }
      } else if (body.orgKey && Array.isArray(body.departments)) {
        results[body.orgKey] = await persistOrgMonthBatch({
          orgKey: body.orgKey,
          year,
          monthIdx: body.monthIdx !== undefined ? body.monthIdx : null,
          departments: body.departments,
          locations: body.locations || null,
          companyProfile: body.companyProfile || null,
          mode: 'sync',
          actor
        });
      }

      if (Array.isArray(body.provisionedUsers) && body.provisionedUsers.length > 0) {
        const rows = body.provisionedUsers.map(toDbUserRow);
        const dedup = Array.from(new Map(rows.map(r => [r.user_key, r])).values());
        await sbUpsert('provisioned_users', dedup, 'user_key');
      }

      if (body.auditAction) {
        await sbInsert('audit_logs', [{
          org_key: String(body.orgKey || 'yashhonda'),
          action: String(body.auditAction),
          actor,
          target_key: String(body.targetKey || ''),
          details: body.auditDetails || {}
        }]);
      }

      return sendJson(res, 200, {
        ok: true,
        dbConfigured: true,
        lockPolicyDays: LOCK_AGE_DAYS,
        lockCutoffDate: cutoffIso,
        results
      });
    }

    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  } catch (err) {
    return sendJson(res, 500, {
      ok: false,
      dbConfigured: true,
      error: err.message
    });
  }
};

