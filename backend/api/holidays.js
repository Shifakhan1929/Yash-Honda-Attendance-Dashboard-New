/**
 * Holidays & Exception Days Management API (/api/holidays)
 *
 * - GET    /api/holidays  - List public holidays and exception days (filter by year, branch, date, kind)
 * - POST   /api/holidays  - Create public holiday or exception day (Admin/authorized)
 * - PUT    /api/holidays  - Update public holiday or exception day (Admin/authorized)
 * - DELETE /api/holidays  - Delete public holiday or exception day (Admin/authorized)
 */

const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, getDatabaseMode } = require('./_lib/db');
const { authenticateToken, checkPermission, enforceOrgAccess, SOVEREIGN_ROLES, requireOwnerForDelete } = require('./_lib/auth');
const { syncHolidayToAttendanceMonthly, seedStandardIndianHolidays } = require('./_lib/holiday-sync');
const { broadcastToOrg } = require('./_lib/ws-server');
const { isDemoUser, buildDemoHolidays } = require('./_lib/demo-sandbox');

const VALID_EXCEPTION_TYPES = new Set(['special_working_day', 'special_holiday', 'modified_working_hours']);

function isValidDateStr(d) {
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.trim());
}

function isValidTimeStr(t) {
  return typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t.trim());
}

function canManageHolidays(authUser) {
  if (!authUser) return false;
  if (SOVEREIGN_ROLES.has(String(authUser.role || '').trim().toLowerCase())) return true;
  return false;
}

module.exports = async function handler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  if (isDemoUser(authUser)) {
    const orgKey = String(req.query.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
    if (!enforceOrgAccess(req, res, orgKey)) return;
    if (req.method === 'GET') {
      const y = req.query.year ? parseInt(req.query.year, 10) : new Date().getFullYear();
      return sendJson(res, 200, {
        ok: true,
        demoSandbox: true,
        orgKey,
        holidays: buildDemoHolidays(Number.isFinite(y) ? y : new Date().getFullYear()),
        exceptions: []
      });
    }
    return sendJson(res, 403, { ok: false, error: 'Forbidden: Demo sandbox cannot modify holidays.' });
  }

  if (getDatabaseMode() === 'mock') {
    return sendJson(res, 200, { ok: true, mock: true, holidays: [], exceptions: [] });
  }

  if (req.method === 'GET') {
    const orgKey = String(req.query.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
    if (!enforceOrgAccess(req, res, orgKey)) return;

    const year = req.query.year ? parseInt(req.query.year, 10) : null;
    const branch = req.query.branch ? String(req.query.branch).trim() : null;
    const date = req.query.date ? String(req.query.date).trim() : null;

    try {
      let hSql = `
        SELECT id, org_key, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date,
               description, branch, is_active, created_by, created_at, updated_at
        FROM org_holidays
        WHERE org_key = $1
      `;
      const hParams = [orgKey];
      let hIdx = 2;
      if (year && !isNaN(year)) { hSql += ` AND EXTRACT(YEAR FROM holiday_date) = $${hIdx++}`; hParams.push(year); }
      if (branch && branch !== 'ALL_FILTER') { hSql += ` AND LOWER(branch) = LOWER($${hIdx++})`; hParams.push(branch); }
      if (date && isValidDateStr(date)) { hSql += ` AND holiday_date = $${hIdx++}::date`; hParams.push(date); }
      hSql += ' ORDER BY holiday_date ASC, name ASC';

      let eSql = `
        SELECT id, org_key, name, TO_CHAR(exception_date, 'YYYY-MM-DD') AS exception_date,
               branch, exception_type, custom_start_time, custom_end_time, custom_required_hours,
               description, is_active, created_by, created_at, updated_at
        FROM org_exception_days
        WHERE org_key = $1
      `;
      const eParams = [orgKey];
      let eIdx = 2;
      if (year && !isNaN(year)) { eSql += ` AND EXTRACT(YEAR FROM exception_date) = $${eIdx++}`; eParams.push(year); }
      if (branch && branch !== 'ALL_FILTER') { eSql += ` AND LOWER(branch) = LOWER($${eIdx++})`; eParams.push(branch); }
      if (date && isValidDateStr(date)) { eSql += ` AND exception_date = $${eIdx++}::date`; eParams.push(date); }
      eSql += ' ORDER BY exception_date ASC, name ASC';

      const [hRes, eRes] = await Promise.all([pgQuery(hSql, hParams), pgQuery(eSql, eParams)]);
      return sendJson(res, 200, {
        ok: true,
        orgKey,
        holidays: hRes.rows || [],
        exceptions: eRes.rows || []
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to load holidays: ' + err.message });
    }
  }

  // All mutations require Admin/CEO or companyProfile / rules_edit permission
  if (!canManageHolidays(authUser) && !checkPermission(req, res, 'companyProfile') && !checkPermission(req, res, 'rules_edit')) {
    return;
  }

  let body = {};
  try {
    body = await parseRequestBody(req);
  } catch {
    if (req.method !== 'DELETE') {
      return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
    }
  }

  const orgKey = String(body.orgKey || req.query.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  const kind = String(body.kind || req.query.kind || 'holiday').toLowerCase().trim();
  const actor = String(authUser.name || authUser.phone || 'Admin').trim().slice(0, 150);

  if (req.method === 'POST') {
    if (kind === 'seed_indian_holidays') {
      try {
        const year = Number(body.year || new Date().getFullYear() || 2026);
        const seeded = await seedStandardIndianHolidays(orgKey, year, actor);
        return sendJson(res, 200, {
          ok: true,
          message: `Synced ${seeded.holidays.length} standard Indian public holidays (${seeded.insertedCount} new) and updated ${seeded.totalUpdatedRows} attendance records.`,
          ...seeded
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: 'Failed to seed public holidays: ' + err.message });
      }
    }

    const name = String(body.name || '').trim().slice(0, 150);
    const branch = String(body.branch || 'ALL').trim() || 'ALL';
    const description = String(body.description || '').trim();
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;

    if (!name) return sendJson(res, 400, { ok: false, error: 'Name is required.' });

    if (kind === 'exception') {
      const exceptionDate = String(body.exceptionDate || body.date || '').trim();
      const exceptionType = String(body.exceptionType || '').trim();
      const customStart = body.customStartTime ? String(body.customStartTime).trim() : null;
      const customEnd = body.customEndTime ? String(body.customEndTime).trim() : null;
      const customReqHours = body.customRequiredHours != null && body.customRequiredHours !== '' ? Number(body.customRequiredHours) : null;

      if (!isValidDateStr(exceptionDate)) return sendJson(res, 400, { ok: false, error: 'Valid exception date (YYYY-MM-DD) is required.' });
      if (!VALID_EXCEPTION_TYPES.has(exceptionType)) return sendJson(res, 400, { ok: false, error: 'Invalid exception type.' });
      if (exceptionType === 'modified_working_hours') {
        if (!isValidTimeStr(customStart) || !isValidTimeStr(customEnd)) {
          return sendJson(res, 400, { ok: false, error: 'Custom start and end times (HH:mm) are required for Modified Working Hours.' });
        }
      }

      try {
        const dup = await pgQueryOne(
          'SELECT id FROM org_exception_days WHERE org_key = $1 AND exception_date = $2::date AND LOWER(branch) = LOWER($3) LIMIT 1',
          [orgKey, exceptionDate, branch]
        );
        if (dup) {
          return sendJson(res, 409, { ok: false, error: `An exception day already exists on ${exceptionDate} for branch "${branch}".` });
        }

        const created = await pgQueryOne(
          `INSERT INTO org_exception_days (
             org_key, name, exception_date, branch, exception_type,
             custom_start_time, custom_end_time, custom_required_hours,
             description, is_active, created_by, created_at, updated_at
           ) VALUES (
             $1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), NOW()
           )
           RETURNING id, org_key, name, TO_CHAR(exception_date, 'YYYY-MM-DD') AS exception_date,
                     branch, exception_type, custom_start_time, custom_end_time, custom_required_hours,
                     description, is_active, created_by, created_at, updated_at`,
          [orgKey, name, exceptionDate, branch, exceptionType, customStart, customEnd, customReqHours, description, isActive, actor]
        );

        await pgQuery(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
           VALUES ($1, 'EXCEPTION_DAY_CREATED', $2, $3, $4::jsonb, NOW())`,
          [orgKey, actor, String(created.id), JSON.stringify({ name, exceptionDate, branch, exceptionType })]
        ).catch(() => {});

        broadcastToOrg(orgKey, { type: 'HOLIDAY_UPDATED', resource: 'holiday', action: 'exception-created', id: created.id });
        return sendJson(res, 201, { ok: true, message: `Exception day "${name}" created.`, exception: created });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: 'Failed to create exception day: ' + err.message });
      }
    }

    // Public Holiday
    const holidayDate = String(body.holidayDate || body.date || '').trim();
    if (!isValidDateStr(holidayDate)) return sendJson(res, 400, { ok: false, error: 'Valid holiday date (YYYY-MM-DD) is required.' });

    try {
      const dup = await pgQueryOne(
        'SELECT id FROM org_holidays WHERE org_key = $1 AND holiday_date = $2::date AND LOWER(branch) = LOWER($3) LIMIT 1',
        [orgKey, holidayDate, branch]
      );
      if (dup) {
        return sendJson(res, 409, { ok: false, error: `A public holiday already exists on ${holidayDate} for branch "${branch}".` });
      }

      const created = await pgQueryOne(
        `INSERT INTO org_holidays (
           org_key, name, holiday_date, description, branch, is_active, created_by, created_at, updated_at
         ) VALUES ($1, $2, $3::date, $4, $5, $6, $7, NOW(), NOW())
         RETURNING id, org_key, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date,
                   description, branch, is_active, created_by, created_at, updated_at`,
        [orgKey, name, holidayDate, description, branch, isActive, actor]
      );

      await pgQuery(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'HOLIDAY_CREATED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actor, String(created.id), JSON.stringify({ name, holidayDate, branch })]
      ).catch(() => {});

      const syncRes = await syncHolidayToAttendanceMonthly(orgKey, {
        holidayDate,
        branch,
        holidayName: name,
        isActive
      }).catch(() => ({ updatedEmployees: 0 }));

      broadcastToOrg(orgKey, { type: 'HOLIDAY_UPDATED', resource: 'holiday', action: 'created', id: created.id });

      return sendJson(res, 201, {
        ok: true,
        message: `Public holiday "${name}" created (${syncRes.updatedEmployees || 0} staff marked H).`,
        holiday: created,
        syncedEmployees: syncRes.updatedEmployees || 0
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to create holiday: ' + err.message });
    }
  }

  if (req.method === 'PUT') {
    const id = Number(body.id);
    if (!id || isNaN(id)) return sendJson(res, 400, { ok: false, error: 'Valid record ID is required.' });
    const name = String(body.name || '').trim().slice(0, 150);
    const branch = String(body.branch || 'ALL').trim() || 'ALL';
    const description = String(body.description || '').trim();
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;
    if (!name) return sendJson(res, 400, { ok: false, error: 'Name is required.' });

    if (kind === 'exception') {
      const exceptionDate = String(body.exceptionDate || body.date || '').trim();
      const exceptionType = String(body.exceptionType || '').trim();
      const customStart = body.customStartTime ? String(body.customStartTime).trim() : null;
      const customEnd = body.customEndTime ? String(body.customEndTime).trim() : null;
      const customReqHours = body.customRequiredHours != null && body.customRequiredHours !== '' ? Number(body.customRequiredHours) : null;

      if (!isValidDateStr(exceptionDate)) return sendJson(res, 400, { ok: false, error: 'Valid exception date (YYYY-MM-DD) is required.' });
      if (!VALID_EXCEPTION_TYPES.has(exceptionType)) return sendJson(res, 400, { ok: false, error: 'Invalid exception type.' });
      if (exceptionType === 'modified_working_hours' && (!isValidTimeStr(customStart) || !isValidTimeStr(customEnd))) {
        return sendJson(res, 400, { ok: false, error: 'Custom start and end times (HH:mm) are required for Modified Working Hours.' });
      }

      try {
        const updated = await pgQueryOne(
          `UPDATE org_exception_days
           SET name = $1, exception_date = $2::date, branch = $3, exception_type = $4,
               custom_start_time = $5, custom_end_time = $6, custom_required_hours = $7,
               description = $8, is_active = $9, updated_at = NOW()
           WHERE id = $10 AND org_key = $11
           RETURNING id, org_key, name, TO_CHAR(exception_date, 'YYYY-MM-DD') AS exception_date,
                     branch, exception_type, custom_start_time, custom_end_time, custom_required_hours,
                     description, is_active, created_by, created_at, updated_at`,
          [name, exceptionDate, branch, exceptionType, customStart, customEnd, customReqHours, description, isActive, id, orgKey]
        );
        if (!updated) return sendJson(res, 404, { ok: false, error: 'Exception day not found.' });

        await pgQuery(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
           VALUES ($1, 'EXCEPTION_DAY_UPDATED', $2, $3, $4::jsonb, NOW())`,
          [orgKey, actor, String(id), JSON.stringify({ name, exceptionDate, branch, exceptionType, isActive })]
        ).catch(() => {});

        broadcastToOrg(orgKey, { type: 'HOLIDAY_UPDATED', resource: 'holiday', action: 'exception-updated', id });
        return sendJson(res, 200, { ok: true, message: `Exception day "${name}" updated.`, exception: updated });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: 'Failed to update exception day: ' + err.message });
      }
    }

    const holidayDate = String(body.holidayDate || body.date || '').trim();
    if (!isValidDateStr(holidayDate)) return sendJson(res, 400, { ok: false, error: 'Valid holiday date (YYYY-MM-DD) is required.' });

    try {
      const updated = await pgQueryOne(
        `UPDATE org_holidays
         SET name = $1, holiday_date = $2::date, description = $3, branch = $4, is_active = $5, updated_at = NOW()
         WHERE id = $6 AND org_key = $7
         RETURNING id, org_key, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date,
                   description, branch, is_active, created_by, created_at, updated_at`,
        [name, holidayDate, description, branch, isActive, id, orgKey]
      );
      if (!updated) return sendJson(res, 404, { ok: false, error: 'Public holiday not found.' });

      await pgQuery(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'HOLIDAY_UPDATED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actor, String(id), JSON.stringify({ name, holidayDate, branch, isActive })]
      ).catch(() => {});

      await syncHolidayToAttendanceMonthly(orgKey, {
        holidayDate,
        branch,
        holidayName: name,
        isActive
      }).catch(() => {});

      broadcastToOrg(orgKey, { type: 'HOLIDAY_UPDATED', resource: 'holiday', action: 'updated', id });

      return sendJson(res, 200, { ok: true, message: `Public holiday "${name}" updated.`, holiday: updated });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to update holiday: ' + err.message });
    }
  }

  if (req.method === 'DELETE') {
    if (!requireOwnerForDelete(req, res, 'holidays and exception days')) return;
    const id = Number(body.id || req.query.id);
    if (!id || isNaN(id)) return sendJson(res, 400, { ok: false, error: 'Valid record ID is required.' });

    if (kind === 'exception') {
      const deleted = await pgQueryOne('DELETE FROM org_exception_days WHERE id = $1 AND org_key = $2 RETURNING id, name', [id, orgKey]);
      if (!deleted) return sendJson(res, 404, { ok: false, error: 'Exception day not found.' });
      await pgQuery(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'EXCEPTION_DAY_DELETED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actor, String(id), JSON.stringify({ name: deleted.name })]
      ).catch(() => {});
      broadcastToOrg(orgKey, { type: 'HOLIDAY_UPDATED', resource: 'holiday', action: 'exception-deleted', id });
      return sendJson(res, 200, { ok: true, message: `Exception day "${deleted.name}" deleted.` });
    }

    const deleted = await pgQueryOne(
      `DELETE FROM org_holidays WHERE id = $1 AND org_key = $2
       RETURNING id, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, branch`,
      [id, orgKey]
    );
    if (!deleted) return sendJson(res, 404, { ok: false, error: 'Public holiday not found.' });
    await syncHolidayToAttendanceMonthly(orgKey, {
      holidayDate: deleted.holiday_date,
      branch: deleted.branch || 'ALL',
      holidayName: deleted.name,
      isActive: false
    }).catch(() => {});
    await pgQuery(
      `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
       VALUES ($1, 'HOLIDAY_DELETED', $2, $3, $4::jsonb, NOW())`,
      [orgKey, actor, String(id), JSON.stringify({ name: deleted.name })]
    ).catch(() => {});
    broadcastToOrg(orgKey, { type: 'HOLIDAY_UPDATED', resource: 'holiday', action: 'deleted', id });
    return sendJson(res, 200, { ok: true, message: `Public holiday "${deleted.name}" deleted.` });
  }

  res.setHeader('Allow', 'GET, POST, PUT, DELETE');
  return sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed.` });
};
