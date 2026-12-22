const { sendJson, parseRequestBody } = require('./_lib/http');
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
const {
  getDatabaseMode,
  getSanitizedDbInfo,
  select: pgSelect,
  transaction: pgTransaction,
  sanitizeError
} = require('./_lib/db');
const {
  hashPassword,
  isPasswordHash,
  isTrustworthyPassword,
  decryptAdminViewPassword,
  canViewTargetPassword
} = require('./_lib/security');
const {
  authenticateToken,
  checkPermission,
  enforceOrgAccess,
  hasPermission,
  normalizeRoleName,
  SOVEREIGN_ROLES
} = require('./_lib/auth');
const { isDemoUser, buildDemoStatePayload } = require('./_lib/demo-sandbox');
const { broadcastToOrg } = require('./_lib/ws-server');
const { triggerWhatsAppAutoCriteriaAfterReconcile } = require('./_lib/whatsapp-bridge');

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

function fromDbUserRow(row, requesterRole = '') {
  const targetRole = normalizeRoleName(row.role_key || row.role);
  const out = {
    id: row.emp_key || row.user_key,
    userKey: row.user_key || '',
    orgKey: row.org_key || 'yashhonda',
    empKey: row.emp_key || '',
    name: row.name,
    phone: row.phone || '',
    punch: row.punch || '',
    // role_key is what authentication resolves (see _lib/auth authenticateToken), so the
    // directory must report the same value. Reading only `role` used to surface a stale
    // 'Employee' for accounts that authenticate as Admin.
    role: targetRole,
    role_key: targetRole,
    location: row.location || 'HQ',
    dept: row.dept || 'General',
    desig: row.desig || 'Staff',
    doj: row.doj || '',
    salary: Number(row.salary || 0),
    mustChangePassword: Boolean(row.must_change_password)
  };
  if (canViewTargetPassword(requesterRole, targetRole)) {
    out.adminVisiblePassword = row.must_change_password
      ? (row.phone || null)
      : (decryptAdminViewPassword(row.password_value) || null);
  }
  return out;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. GET or POST is required.' });
  }

  // 1. Authenticate Token (RFC 7519 Bearer token)
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  // Virtual Demo Sandbox: return static isolated state without touching PostgreSQL
  if (isDemoUser(authUser)) {
    if (req.method !== 'GET') {
      return sendJson(res, 403, { ok: false, demoSandbox: true, error: 'Forbidden: Demo sandbox account is read-only.' });
    }
    const rawOrgParam = (req.query && req.query.org) ? String(req.query.org).trim() : null;
    if (rawOrgParam && !enforceOrgAccess(req, res, rawOrgParam)) {
      return;
    }
    return sendJson(res, 200, buildDemoStatePayload(rawOrgParam || authUser.orgKey));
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
        orgStore: null,
        locksByOrg: {},
        provisionedUsers: null
      });
    }

    try {
      if (req.method === 'GET') {
        const rawOrgParam = (req.query && req.query.org) ? String(req.query.org).trim() : null;

        // Enforce organization-level access
        if (rawOrgParam && !enforceOrgAccess(req, res, rawOrgParam)) {
          return;
        }

        // Auto-scope non-sovereign roles to their assigned organization
        const isSovereign = SOVEREIGN_ROLES.has(authUser.role.toLowerCase());
        const effectiveOrg = rawOrgParam || (isSovereign ? null : authUser.orgKey);

        const ORG_COLS = 'org_key, label, company_profile, locations';
        const EMP_COLS = 'org_key, emp_key, sl, punc, name, dept_id, dept_name, badge_color, desig, loc, phone, email, doj, dob, dob_month, shift, is_dynamic_shift, assigned_shift_id, source, eme_person, eme_contact, salary, new_joiner, master_overrides, extra_meta';
        const ATT_COLS = 'org_key, emp_key, year, month_idx, days, day_details, stats, is_locked, source_file';
        const LOCK_COLS = 'lock_key, org_key, year, month_idx, day_num, lock_date, locked_at, locked_by, reason';
        const SHIFT_COLS = 'shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, grace_minutes, early_grace_minutes, is_active, is_default, config';
        const EMP_SHIFT_COLS = 'org_key, emp_key, shift_id, slot_order, is_primary, applicable_days';
        const USER_COLS = 'user_key, org_key, emp_key, name, phone, punch, role, role_key, location, dept, desig, doj, salary, must_change_password, is_platform_super_admin';

        let orgRows, empRows, attRows, lockRows, userRows, shiftRows, empShiftRows, shiftScheduleRows, holidayRows, exceptionRows;
        if (effectiveOrg) {
          [orgRows, empRows, attRows, lockRows, shiftRows, empShiftRows, shiftScheduleRows, holidayRows, exceptionRows] = await Promise.all([
            pgSelect(`SELECT ${ORG_COLS} FROM organizations WHERE org_key = $1 ORDER BY org_key ASC`, [effectiveOrg]),
            pgSelect(`SELECT ${EMP_COLS} FROM org_employees WHERE org_key = $1 ORDER BY sl ASC, name ASC`, [effectiveOrg]),
            pgSelect(`SELECT ${ATT_COLS} FROM attendance_monthly WHERE org_key = $1 ORDER BY year ASC, month_idx ASC`, [effectiveOrg]),
            pgSelect(`SELECT ${LOCK_COLS} FROM period_locks WHERE org_key = $1 ORDER BY year ASC, month_idx ASC, day_num ASC`, [effectiveOrg]),
            pgSelect(`SELECT ${SHIFT_COLS} FROM org_shifts WHERE org_key = $1 ORDER BY is_default DESC, is_active DESC, start_time ASC, name ASC`, [effectiveOrg]).catch(() => []),
            pgSelect(`SELECT ${EMP_SHIFT_COLS} FROM employee_shifts WHERE org_key = $1 ORDER BY slot_order ASC`, [effectiveOrg]).catch(() => []),
            pgSelect("SELECT org_key, emp_key, TO_CHAR(schedule_date, 'YYYY-MM-DD') AS schedule_date, shift_id, notes FROM employee_shift_schedules WHERE org_key = $1 ORDER BY schedule_date ASC", [effectiveOrg]).catch(() => []),
            pgSelect("SELECT id, org_key, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, description, branch, is_active FROM org_holidays WHERE org_key = $1 ORDER BY holiday_date ASC", [effectiveOrg]).catch(() => []),
            pgSelect("SELECT id, org_key, name, TO_CHAR(exception_date, 'YYYY-MM-DD') AS exception_date, branch, exception_type, custom_start_time, custom_end_time, custom_required_hours, description, is_active FROM org_exception_days WHERE org_key = $1 ORDER BY exception_date ASC", [effectiveOrg]).catch(() => [])
          ]);
        } else {
          [orgRows, empRows, attRows, lockRows, shiftRows, empShiftRows, shiftScheduleRows, holidayRows, exceptionRows] = await Promise.all([
            pgSelect(`SELECT ${ORG_COLS} FROM organizations ORDER BY org_key ASC`),
            pgSelect(`SELECT ${EMP_COLS} FROM org_employees ORDER BY org_key ASC, sl ASC, name ASC`),
            pgSelect(`SELECT ${ATT_COLS} FROM attendance_monthly ORDER BY org_key ASC, year ASC, month_idx ASC`),
            pgSelect(`SELECT ${LOCK_COLS} FROM period_locks ORDER BY org_key ASC, year ASC, month_idx ASC, day_num ASC`),
            pgSelect(`SELECT ${SHIFT_COLS} FROM org_shifts ORDER BY org_key ASC, is_default DESC, is_active DESC, start_time ASC, name ASC`).catch(() => []),
            pgSelect(`SELECT ${EMP_SHIFT_COLS} FROM employee_shifts ORDER BY org_key ASC, slot_order ASC`).catch(() => []),
            pgSelect("SELECT org_key, emp_key, TO_CHAR(schedule_date, 'YYYY-MM-DD') AS schedule_date, shift_id, notes FROM employee_shift_schedules ORDER BY org_key ASC, schedule_date ASC").catch(() => []),
            pgSelect("SELECT id, org_key, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, description, branch, is_active FROM org_holidays ORDER BY org_key ASC, holiday_date ASC").catch(() => []),
            pgSelect("SELECT id, org_key, name, TO_CHAR(exception_date, 'YYYY-MM-DD') AS exception_date, branch, exception_type, custom_start_time, custom_end_time, custom_required_hours, description, is_active FROM org_exception_days ORDER BY org_key ASC, exception_date ASC").catch(() => [])
          ]);
        }

        // Scope user directory: Admin/Owner see all, others see own profile only
        if (isSovereign) {
          userRows = await pgSelect(`SELECT ${USER_COLS} FROM provisioned_users ORDER BY name ASC`);
        } else if (hasPermission(authUser.role, 'accessMgt_view')) {
          userRows = await pgSelect(`SELECT ${USER_COLS} FROM provisioned_users WHERE org_key = $1 ORDER BY name ASC`, [authUser.orgKey]);
        } else {
          userRows = await pgSelect(`SELECT ${USER_COLS} FROM provisioned_users WHERE user_key = $1`, [authUser.userKey]);
        }

        // Scope employee view: Staff role sees only their own employee attendance record
        if (authUser.role === 'Employee') {
          const staffEmpKey = authUser.empKey;
          const staffPhone = authUser.phone;
          empRows = (empRows || []).filter(e => (staffEmpKey && e.emp_key === staffEmpKey) || (staffPhone && e.phone === staffPhone));
          const allowedEmpKeys = new Set(empRows.map(e => e.emp_key));
          attRows = (attRows || []).filter(a => allowedEmpKeys.has(a.emp_key));
        }

        const userRoleByEmpKey = new Map();
        const userRoleByPhone = new Map();
        const superAdminEmpKeys = new Set();
        const superAdminPhones10 = new Set();
        const normPhone10 = (p) => {
          const d = String(p || '').replace(/\D/g, '');
          return d.length >= 10 ? d.slice(-10) : d;
        };
        for (const u of (userRows || [])) {
          const r = u.role_key || u.role || 'Employee';
          const rUpper = String(r).trim().toUpperCase();
          const isSuperRow = rUpper === 'SUPER_ADMIN' || Boolean(u.is_platform_super_admin);
          if (u.emp_key) {
            userRoleByEmpKey.set(String(u.emp_key), r);
            if (isSuperRow) superAdminEmpKeys.add(String(u.emp_key));
          }
          const p10 = normPhone10(u.phone);
          if (p10) {
            userRoleByPhone.set(p10, r);
            if (isSuperRow) superAdminPhones10.add(p10);
          }
        }
        const requesterRoleUpper = String(authUser.role || '').trim().toUpperCase();
        const isSuper = requesterRoleUpper === 'SUPER_ADMIN';
        const isOwner = requesterRoleUpper === 'OWNER' || requesterRoleUpper === 'CEO';

        empRows = (empRows || []).map(e => ({
          ...e,
          role: userRoleByEmpKey.get(String(e.emp_key || '')) ||
            userRoleByPhone.get(normPhone10(e.phone)) ||
            (e.extra_meta && (e.extra_meta.role || e.extra_meta.roleKey || e.extra_meta.type)) ||
            'Employee'
        }));
        if (!isSuper) {
          empRows = empRows.filter(e => {
            if (e.emp_key && superAdminEmpKeys.has(String(e.emp_key))) return false;
            const p10 = normPhone10(e.phone);
            if (p10 && superAdminPhones10.has(p10)) return false;
            if (String(e.role || '').trim().toUpperCase() === 'SUPER_ADMIN') return false;
            return true;
          });
        }

        const { orgStore, locksByOrg } = buildOrgStoreFromDbRows({ orgRows, empRows, attRows, lockRows, shiftRows, empShiftRows, shiftScheduleRows, holidayRows, exceptionRows });
        const visibleUsers = isSuper
          ? (userRows || [])
          : (userRows || []).filter(u => {
              const r = String(u.role_key || u.role || '').trim().toUpperCase();
              if (r === 'SUPER_ADMIN' || u.is_platform_super_admin) return false;
              if (!isOwner && (r === 'OWNER' || r === 'CEO')) return false;
              return true;
            });
        const provisionedUsers = visibleUsers.map(u => fromDbUserRow(u, authUser.role));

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
        const bodyActor = String(body.actor || '').trim();
        const actor = String(
          authUser.name ||
          (bodyActor && bodyActor.toLowerCase() !== 'admin' ? bodyActor : '') ||
          authUser.phone ||
          'Admin'
        ).trim();
        const results = {};

        // Enforce organization access on mutation
        if (body.orgKey && !enforceOrgAccess(req, res, body.orgKey)) {
          return;
        }

        const hasUsers = Array.isArray(body.provisionedUsers) && body.provisionedUsers.length > 0;
        const hasAttendance = Boolean((body.orgStore && typeof body.orgStore === 'object') || (body.orgKey && Array.isArray(body.departments)));

        // Enforce RBAC permissions for state mutation:
        // Updating users requires accessMgt_editRbac (Admin, CEO) or masterBio_addEmployee (HR)
        if (hasUsers && !checkPermission(req, res, 'accessMgt_editRbac') && !checkPermission(req, res, 'masterBio_addEmployee')) {
          return;
        }

        // Updating attendance/roster requires monthMatrix_inlineEdit, masterBio_editStaff, or masterBio_addEmployee (Admin, CEO, HR)
        if (hasAttendance && !checkPermission(req, res, 'monthMatrix_inlineEdit') && !checkPermission(req, res, 'masterBio_editStaff') && !checkPermission(req, res, 'masterBio_addEmployee')) {
          return;
        }

        // 1. Attendance & Employee Persistence (reusing persistOrgMonthBatch)
        if (body.orgStore && typeof body.orgStore === 'object') {
          for (const [orgKey, orgObj] of Object.entries(body.orgStore)) {
            if (!orgObj) continue;
            if (!enforceOrgAccess(req, res, orgKey)) return;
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

        // 2. Provisioned Users & Audit Logs in ACID Transaction
        const hasAudit = Boolean(body.auditAction);

        if (hasUsers || hasAudit) {
          await pgTransaction(async (tx) => {
            if (hasUsers) {
              const rows = await Promise.all(body.provisionedUsers.map(u => toDbUserRow(u, body.orgKey)));
              const dedup = Array.from(new Map(rows.map(r => [r.user_key, r])).values());

              for (const u of dedup) {
                const rawRole = String(u.role || 'Employee').trim();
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
                     role = CASE
                       WHEN LOWER(TRIM(COALESCE(EXCLUDED.role, ''))) IN ('employee', 'manager', 'staff', '', 'null')
                            AND LOWER(TRIM(COALESCE(provisioned_users.role, ''))) IN ('admin', 'owner', 'ceo', 'super_admin')
                         THEN provisioned_users.role
                       ELSE EXCLUDED.role
                     END,
                     role_key = CASE
                       WHEN LOWER(TRIM(COALESCE(EXCLUDED.role_key, ''))) IN ('employee', 'manager', 'staff', '')
                            AND LOWER(TRIM(COALESCE(provisioned_users.role_key, ''))) IN ('admin', 'owner', 'ceo', 'super_admin')
                         THEN provisioned_users.role_key
                       ELSE COALESCE(EXCLUDED.role_key, provisioned_users.role_key)
                     END,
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

            if (hasAudit) {
              await tx.query(
                `INSERT INTO audit_logs (
                   org_key, action, actor, target_key, details, created_at
                 ) VALUES (
                   $1, $2, $3, $4, $5::jsonb, NOW()
                 )`,
                [
                  String(body.orgKey || 'yashhonda'),
                  String(body.auditAction),
                  actor,
                  String(body.targetKey || ''),
                  JSON.stringify(body.auditDetails || {})
                ]
              );
            }
          });
        }

        const syncedOrgs = Object.keys(results);
        for (const syncedOrgKey of syncedOrgs) {
          broadcastToOrg(syncedOrgKey, {
            type: 'ATTENDANCE_UPDATED',
            resource: 'attendance',
            reason: 'state_sync',
            actor
          });
          if ((results[syncedOrgKey]?.attendanceRowsSaved || 0) > 0) {
            setImmediate(() => {
              triggerWhatsAppAutoCriteriaAfterReconcile({ orgKey: syncedOrgKey }).catch(() => {});
            });
          }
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
      const sanitized = sanitizeError(err);
      return sendJson(res, 500, {
        ok: false,
        dbConfigured: true,
        error: sanitized.message
      });
    }
  }
  // 2. No database configured: offline contract, served from local seed data.
  if (dbMode === 'mock') {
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

  return sendJson(res, 503, {
    ok: false,
    code: 'DB_NOT_CONFIGURED',
    error: 'No database is configured. Set DB_MODE=postgres and DATABASE_URL.'
  });
};
