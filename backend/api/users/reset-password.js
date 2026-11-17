const {
  getSupabaseConfig,
  sendJson,
  parseRequestBody,
  sbSelect,
  sbUpsert,
  sbInsert
} = require('../_lib/supabase');

const POWER_ROLES = new Set(['owner', 'admin', 'ceo', 'hr', 'manager']);

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message });
  }

  const requesterRole = String(body.requesterRole || '').trim().toLowerCase();
  if (!POWER_ROLES.has(requesterRole)) {
    return sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: Only Owner, Admin, CEO, HR, or Manager can reset user passwords.'
    });
  }

  const targetPhone = String(body.targetPhone || '').trim();
  const targetName = String(body.targetName || 'Employee').trim();
  const targetEmpKey = String(body.targetEmpKey || '').trim();
  const orgKey = String(body.orgKey || 'yashhonda').trim();
  const actor = String(body.actor || 'Admin').trim();

  if (!targetPhone) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Employee mobile number is required before resetting password to phone number.'
    });
  }

  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: false,
      resetTo: targetPhone,
      mustChangePassword: true
    });
  }

  try {
    const existing = await sbSelect(
      'provisioned_users',
      `phone=eq.${encodeURIComponent(targetPhone)}&select=*&limit=1`
    );
    const existingRow = (existing && existing[0]) || null;
    const userKey = (existingRow && existingRow.user_key) || `phone_${targetPhone}`;

    await sbUpsert('provisioned_users', [{
      user_key: userKey,
      org_key: (existingRow && existingRow.org_key) || orgKey,
      emp_key: (existingRow && existingRow.emp_key) || targetEmpKey,
      name: (existingRow && existingRow.name) || targetName,
      phone: targetPhone,
      punch: (existingRow && existingRow.punch) || String(body.targetPunch || ''),
      role: (existingRow && existingRow.role) || String(body.targetRole || 'Employee'),
      location: (existingRow && existingRow.location) || String(body.targetLocation || 'HQ'),
      dept: (existingRow && existingRow.dept) || String(body.targetDept || 'General'),
      desig: (existingRow && existingRow.desig) || String(body.targetDesig || 'Staff'),
      doj: (existingRow && existingRow.doj) || '',
      salary: Number((existingRow && existingRow.salary) || 0) || 0,
      password_value: targetPhone,
      must_change_password: true,
      updated_at: new Date().toISOString()
    }], 'user_key');

    await sbInsert('audit_logs', [{
      org_key: orgKey,
      action: 'admin_reset_password',
      actor,
      target_key: targetPhone,
      details: {
        targetName,
        targetEmpKey,
        requesterRole
      }
    }]);

    return sendJson(res, 200, {
      ok: true,
      dbConfigured: true,
      resetTo: targetPhone,
      mustChangePassword: true
    });
  } catch (err) {
    return sendJson(res, 500, {
      ok: false,
      dbConfigured: true,
      error: err.message
    });
  }
};

