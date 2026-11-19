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
const {
  getDatabaseMode,
  getSanitizedDbInfo,
  transaction: pgTransaction,
  sanitizeError
} = require('./_lib/db');
const {
  hashPassword,
  isPasswordHash,
  isTrustworthyPassword
} = require('./_lib/security');
const {
  authenticateToken,
  checkPermission,
  enforceOrgAccess,
  SOVEREIGN_ROLES
} = require('./_lib/auth');

const KNOWN_ROLES = new Set(['Admin', 'CEO', 'HR', 'Finance', 'Auditor', 'Manager', 'Employee']);

function resolveRoleKey(rawRole) {
  if (!rawRole) return null;
  const lower = String(rawRole).trim().toLowerCase();
  for (const r of KNOWN_ROLES) {
    if (r.toLowerCase() === lower) return r;
  }
  return null;
}

async function toDbUserRow(u, defaultOrgKey = 'yashhonda') {
  const phone = String(u.phone || '').trim();
  const id = String(u.id || u.empKey || u.emp_key || u.name || '').trim();
  const userKey = u.user_key || u.userKey || (phone ? `phone_${phone}` : `id_${id.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')}`);
  const hasExplicitPassword = Boolean(u.password || u.password_value);
  const explicitPassword = String(u.password || u.password_value || '').trim();

  let passwordHash = null;
  let passwordValueMarker = '[RESET_REQUIRED]';
  let mustChangePassword = true;

  if (u.password_hash && isPasswordHash(u.password_hash)) {
    passwordHash = u.password_hash;
    passwordValueMarker = '[MIGRATED]';
    mustChangePassword = u.must_change_password !== undefined
      ? Boolean(u.must_change_password)
      : (u.mustChangePassword !== undefined ? Boolean(u.mustChangePassword) : false);
  } else if (hasExplicitPassword && isTrustworthyPassword(explicitPassword, phone)) {
    try {
      passwordHash = await hashPassword(explicitPassword);
      passwordValueMarker = '[MIGRATED]';
      mustChangePassword = u.must_change_password !== undefined
        ? Boolean(u.must_change_password)
        : (u.mustChangePassword !== undefined ? Boolean(u.mustChangePassword) : false);
    } catch {
      passwordHash = null;
    }
  }

  return {
    user_key: userKey,
    org_key: String(u.orgKey || u.org_key || defaultOrgKey || 'yashhonda'),
    emp_key: String(u.empKey || u.emp_key || u.id || ''),
    name: String(u.name || 'Employee'),
    phone,
    punch: String(u.punch || ''),
    role: String(u.role || 'Employee'),
    location: String(u.location || 'HQ'),
    dept: String(u.dept || 'General'),
    desig: String(u.desig || 'Staff'),
    doj: String(u.doj || ''),
    salary: Number(u.salary || 0) || 0,
    has_explicit_salary: u.salary !== undefined && u.salary !== null,
    has_explicit_password: hasExplicitPassword,
    password_value: passwordValueMarker,
    password_hash: passwordHash,
    must_change_password: mustChangePassword,
    updated_at: new Date().toISOString()
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. POST is required.' });
  }

  // 1. Authenticate Token (RFC 7519 Bearer token)
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  // 2. Enforce RBAC Permission: dataIngestion (Admin, CEO, HR)
  if (!checkPermission(req, res, 'dataIngestion')) {
    return;
  }

  const dbMode = getDatabaseMode();
  const cutoffIso = formatDateIso(getLockCutoffDate());

  // 1. Native PostgreSQL Dual-Mode Engine
  if (dbMode === 'postgres') {
    const dbInfo = getSanitizedDbInfo();
    if (!dbInfo.configured) {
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
      const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').trim();

      // 3. Enforce Organization Access
      if (!enforceOrgAccess(req, res, orgKey)) {
        return;
      }

      const year = Number(body.year || DEFAULT_YEAR);
      const monthIdx = Number(body.monthIdx);
      const mode = String(body.mode || 'append');
      const fileName = String(body.fileName || 'Manual Upload');
      const actor = String(body.actor || authUser.name || 'Admin');
      const departments = Array.isArray(body.departments) ? body.departments : [];

      if (!Number.isInteger(monthIdx) || monthIdx < 0 || monthIdx > 11) {
        return sendJson(res, 400, { ok: false, error: 'Invalid monthIdx (expected 0..11)' });
      }

      // Persist attendance, employees, period locks, and ingest_batch via persistOrgMonthBatch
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

      // Provision users and insert audit log within a transaction
      await pgTransaction(async (tx) => {
        if (Array.isArray(body.provisionedUsers) && body.provisionedUsers.length > 0) {
          const rows = await Promise.all(body.provisionedUsers.map(u => toDbUserRow(u, orgKey)));
          const dedupUsers = Array.from(new Map(rows.map(r => [r.user_key, r])).values());

          for (const u of dedupUsers) {
            let rawRole = String(u.role || 'Employee').trim();
            // Prevent non-sovereign users from granting sovereign roles (Admin/CEO) during ingest
            if (!SOVEREIGN_ROLES.has(authUser.role.toLowerCase()) && SOVEREIGN_ROLES.has(rawRole.toLowerCase())) {
              rawRole = 'Employee';
            }
            const roleKey = resolveRoleKey(rawRole);

            await tx.query(
              `INSERT INTO provisioned_users (
                 user_key, org_key, emp_key, name, phone, punch, role, role_key,
                 location, dept, desig, doj, salary, password_value, password_hash, must_change_password,
                 created_at, updated_at
               ) VALUES (
                 $1, $2, $3, $4, $5, $6, $7, $8,
                 $9, $10, $11, $12, $13, $14, $15, $16,
                 NOW(), NOW()
               )
               ON CONFLICT (user_key) DO UPDATE SET
                 org_key = EXCLUDED.org_key,
                 emp_key = CASE WHEN EXCLUDED.emp_key != '' THEN EXCLUDED.emp_key ELSE provisioned_users.emp_key END,
                 name = EXCLUDED.name,
                 phone = EXCLUDED.phone,
                 punch = CASE WHEN EXCLUDED.punch != '' THEN EXCLUDED.punch ELSE provisioned_users.punch END,
                 role = EXCLUDED.role,
                 role_key = COALESCE(EXCLUDED.role_key, provisioned_users.role_key),
                 location = EXCLUDED.location,
                 dept = EXCLUDED.dept,
                 desig = EXCLUDED.desig,
                 doj = CASE WHEN EXCLUDED.doj != '' THEN EXCLUDED.doj ELSE provisioned_users.doj END,
                 salary = CASE WHEN $17 = TRUE THEN EXCLUDED.salary ELSE provisioned_users.salary END,
                 password_value = CASE WHEN $18 = TRUE THEN EXCLUDED.password_value ELSE provisioned_users.password_value END,
                 password_hash = CASE WHEN $18 = TRUE THEN EXCLUDED.password_hash ELSE provisioned_users.password_hash END,
                 must_change_password = EXCLUDED.must_change_password,
                 updated_at = NOW()`,
              [
                u.user_key,
                u.org_key,
                u.emp_key,
                u.name,
                u.phone,
                u.punch,
                rawRole,
                roleKey,
                u.location,
                u.dept,
                u.desig,
                u.doj,
                u.salary,
                u.password_value,
                u.password_hash,
                u.must_change_password,
                u.has_explicit_salary,
                u.has_explicit_password
              ]
            );
          }
        }

        await tx.query(
          `INSERT INTO audit_logs (
             org_key, action, actor, target_key, details, created_at
           ) VALUES (
             $1, 'ingest_commit', $2, $3, $4::jsonb, NOW()
           )`,
          [
            orgKey,
            actor,
            `${orgKey}:${year}:${monthIdx}`,
            JSON.stringify({
              fileName,
              mode,
              ...result
            })
          ]
        );
      });

      return sendJson(res, 200, {
        ok: true,
        dbConfigured: true,
        lockPolicyDays: LOCK_AGE_DAYS,
        lockCutoffDate: cutoffIso,
        ...result
      });
    } catch (err) {
      const sanitized = sanitizeError(err);
      return sendJson(res, 500, {
        ok: false,
        dbConfigured: true,
        error: sanitized.message
      });
    }
  }

  // 2. Legacy Supabase & Mock Fallback (Preserved verbatim when PostgreSQL mode is inactive)
  const cfg = getSupabaseConfig();
  if (!cfg.configured || dbMode === 'mock') {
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
