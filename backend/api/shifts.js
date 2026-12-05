/**
 * Dynamic Shift Management API
 *
 * Implements Phase 2:
 * - Full CRUD for organization shifts:
 *     * Create Shift (Name, Start, End, Required Hours, Break Minutes, Break Policy, Active, Default)
 *     * Edit Shift
 *     * Activate / Deactivate Shift
 *     * Set Default Shift (atomic toggle per org)
 *     * Delete Shift with employee-assignment safeguard (409 Conflict if assigned)
 *     * Assign Shift to employee(s) (bulk or single)
 * - Strict organization isolation (prevents cross-org assignment)
 * - Audited via audit_logs table
 */

const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, transaction: pgTransaction, getDatabaseMode, getSanitizedDbInfo } = require('./_lib/db');
const { authenticateToken, checkPermission, enforceOrgAccess, SOVEREIGN_ROLES, requireOwnerForDelete } = require('./_lib/auth');
const { validateShiftAssignments, syncEmployeeShifts } = require('./_lib/shift-resolver');
const { broadcastToOrg } = require('./_lib/ws-server');
const { executeReconciliation, reconcileEmployeeAttendanceHistory } = require('./_lib/reconciliation-service');
const { getOrgAttendanceRules } = require('./_lib/rules');
const { getIstToday, formatDateIso } = require('./_lib/locks');

function validateTimeFormat(t) {
  return typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t.trim());
}

/**
 * GET /api/shifts
 * List all shifts for an organization
 */
async function handleListShifts(req, res, authUser) {
  const reqOrgKey = String(req.query.orgKey || req.query.org || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, reqOrgKey)) return;

  const dbMode = getDatabaseMode();
  if (dbMode === 'mock') {
    return sendJson(res, 200, {
      ok: true,
      orgKey: reqOrgKey,
      shifts: []
    });
  }

  try {
    const sql = `
      SELECT
        s.shift_id,
        s.org_key,
        s.name,
        s.start_time,
        s.end_time,
        s.required_hours,
        s.break_minutes,
        s.break_policy,
        COALESCE(s.grace_minutes, 5) AS grace_minutes,
        COALESCE(s.early_grace_minutes, 5) AS early_grace_minutes,
        s.is_active,
        s.is_default,
        s.config,
        s.created_at,
        s.updated_at,
        COUNT(DISTINCT es.emp_key)::int AS assigned_count
      FROM org_shifts s
      LEFT JOIN employee_shifts es ON es.org_key = s.org_key AND es.shift_id = s.shift_id
      WHERE s.org_key = $1
      GROUP BY s.org_key, s.shift_id
      ORDER BY s.is_default DESC, s.is_active DESC, s.start_time ASC, s.name ASC
    `;
    const result = await pgQuery(sql, [reqOrgKey]);
    let rows = result.rows || [];

    // Ensure any Department Special Shifts configured in attendance_rules.departmentShifts
    // are synced into org_shifts so they appear in Shift Management & Employee Master.
    try {
      const rules = await getOrgAttendanceRules(reqOrgKey);
      const deptShifts = (rules && rules.departmentShifts && typeof rules.departmentShifts === 'object') ? rules.departmentShifts : {};
      const existingIds = new Set(rows.map(r => r.shift_id));
      let syncedAny = false;
      for (const [deptName, ds] of Object.entries(deptShifts)) {
        const sTime = String(ds?.shiftStartTime || '').trim().slice(0, 5);
        const eTime = String(ds?.shiftEndTime || '').trim().slice(0, 5);
        if (!sTime || !eTime) continue;
        const slug = String(deptName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        const specId = `dept_special_${slug || 'custom'}`;
        if (!existingIds.has(specId)) {
          const [sh, sm] = sTime.split(':').map(Number);
          const [eh, em] = eTime.split(':').map(Number);
          let reqHrs = Number(ds?.requiredHours) || 0;
          if (!reqHrs && !isNaN(sh) && !isNaN(sm) && !isNaN(eh) && !isNaN(em)) {
            const sMin = sh * 60 + sm;
            const eMin = eh * 60 + em;
            reqHrs = Math.round(((eMin > sMin ? (eMin - sMin) : (1440 - sMin + eMin)) / 60) * 100) / 100;
          }
          await pgQuery(
            `INSERT INTO org_shifts (
               shift_id, org_key, name, start_time, end_time, required_hours,
               break_minutes, break_policy, grace_minutes, early_grace_minutes,
               is_active, is_default, config, created_at, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6,
               $7, 'inclusive', $8, $9,
               TRUE, FALSE, $10::jsonb, NOW(), NOW()
             )
             ON CONFLICT (shift_id) DO NOTHING`,
            [
              specId,
              reqOrgKey,
              `${deptName} Special Shift`,
              sTime,
              eTime,
              reqHrs || Number(rules.scheduledHours || 9),
              Number(rules.lunchBreakMinutes ?? 60),
              Number(rules.lateGraceMinutes ?? 5),
              Number(rules.earlyGraceMinutes ?? rules.lateGraceMinutes ?? 5),
              JSON.stringify({ isDepartmentSpecial: true, targetDepartment: deptName })
            ]
          );
          syncedAny = true;
        }
      }
      if (syncedAny) {
        const refreshed = await pgQuery(sql, [reqOrgKey]);
        rows = refreshed.rows || rows;
      }
    } catch (syncErr) {
      console.warn('[shifts] Non-fatal dept special shift sync warning:', syncErr.message);
    }

    return sendJson(res, 200, {
      ok: true,
      orgKey: reqOrgKey,
      shifts: rows
    });
  } catch (err) {
    console.error('[shifts] List failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to fetch shifts: ' + err.message });
  }
}

/**
 * POST /api/shifts
 * Create new shift
 */
async function handleCreateShift(req, res, authUser) {
  if (!SOVEREIGN_ROLES.has(authUser.role) && !checkPermission(req, res, 'rules_edit')) {
    return;
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch (e) {
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
  }

  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  const name = String(body.name || '').trim();
  const startTime = String(body.startTime || body.start_time || '').trim();
  const endTime = String(body.endTime || body.end_time || '').trim();
  const requiredHours = Number(body.requiredHours || body.required_hours || 9.0);
  const breakMinutes = parseInt(body.breakMinutes ?? body.break_minutes ?? 60, 10);
  const breakPolicy = String(body.breakPolicy || body.break_policy || 'inclusive').toLowerCase().trim();
  const graceMinutes = parseInt(body.graceMinutes ?? body.grace_minutes ?? 5, 10);
  const earlyGraceMinutes = parseInt(body.earlyGraceMinutes ?? body.early_grace_minutes ?? graceMinutes, 10);
  const isActive = body.isActive !== undefined ? Boolean(body.isActive) : (body.is_active !== undefined ? Boolean(body.is_active) : true);
  const isDefault = body.isDefault !== undefined ? Boolean(body.isDefault) : (body.is_default !== undefined ? Boolean(body.is_default) : false);

  if (!name) {
    return sendJson(res, 400, { ok: false, error: 'Shift name is required.' });
  }
  if (!validateTimeFormat(startTime)) {
    return sendJson(res, 400, { ok: false, error: 'Start time must be in HH:mm 24-hour format (e.g. 09:30).' });
  }
  if (!validateTimeFormat(endTime)) {
    return sendJson(res, 400, { ok: false, error: 'End time must be in HH:mm 24-hour format (e.g. 18:30).' });
  }
  if (isNaN(requiredHours) || requiredHours <= 0 || requiredHours > 24) {
    return sendJson(res, 400, { ok: false, error: 'Required hours must be a positive number up to 24.' });
  }
  if (isNaN(breakMinutes) || breakMinutes < 0 || breakMinutes > 360) {
    return sendJson(res, 400, { ok: false, error: 'Break duration must be between 0 and 360 minutes.' });
  }
  if (isNaN(graceMinutes) || graceMinutes < 0 || graceMinutes > 120) {
    return sendJson(res, 400, { ok: false, error: 'Grace period must be between 0 and 120 minutes.' });
  }

  const shiftId = String(body.shiftId || body.shift_id || `shift_${Date.now()}_${Math.floor(Math.random() * 1000)}`).trim();

  try {
    return await pgTransaction(async (tx) => {
      // Prevent duplicate shift names within same org
      const dupCheck = await tx.query(
        'SELECT shift_id FROM org_shifts WHERE org_key = $1 AND LOWER(name) = LOWER($2) LIMIT 1',
        [orgKey, name]
      );
      if (dupCheck.rows.length > 0) {
        return sendJson(res, 409, { ok: false, error: `A shift named "${name}" already exists.` });
      }

      // Prevent normal shift from duplicating an existing Department Special Shift timing
      if (!shiftId.startsWith('dept_special_')) {
        const dupSpecial = await tx.query(
          `SELECT name FROM org_shifts
           WHERE org_key = $1 AND shift_id LIKE 'dept_special_%'
             AND LEFT(start_time, 5) = $2 AND LEFT(end_time, 5) = $3
           LIMIT 1`,
          [orgKey, startTime.slice(0, 5), endTime.slice(0, 5)]
        );
        if (dupSpecial.rows.length > 0) {
          return sendJson(res, 409, {
            ok: false,
            error: `Timing ${startTime} - ${endTime} is already used by Department Special Shift "${dupSpecial.rows[0].name}". Use a distinct timing.`
          });
        }
      }

      // If setting this shift as default, unset existing default
      if (isDefault) {
        await tx.query(
          'UPDATE org_shifts SET is_default = FALSE, updated_at = NOW() WHERE org_key = $1',
          [orgKey]
        );
      }

      const insertSql = `
        INSERT INTO org_shifts (
          shift_id, org_key, name, start_time, end_time, required_hours,
          break_minutes, break_policy, grace_minutes, early_grace_minutes,
          is_active, is_default, config, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10,
          $11, $12, $13::jsonb, NOW(), NOW()
        )
        RETURNING *;
      `;
      const config = body.config && typeof body.config === 'object' ? body.config : { description: body.description || '' };

      const resInsert = await tx.query(insertSql, [
        shiftId,
        orgKey,
        name,
        startTime,
        endTime,
        requiredHours,
        breakMinutes,
        breakPolicy,
        graceMinutes,
        isNaN(earlyGraceMinutes) ? graceMinutes : earlyGraceMinutes,
        isActive,
        isDefault,
        JSON.stringify(config)
      ]);

      const createdShift = resInsert.rows[0];

      // Audit log
      const actor = authUser.name || authUser.phone || 'Admin';
      await tx.query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'SHIFT_CREATED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actor, shiftId, JSON.stringify({ name, startTime, endTime, requiredHours, isDefault })]
      );

      broadcastToOrg(orgKey, { type: 'SHIFT_UPDATED', resource: 'shift', action: 'created', shiftId });

      return sendJson(res, 201, {
        ok: true,
        message: `Shift "${name}" created successfully.`,
        shift: createdShift
      });
    });
  } catch (err) {
    console.error('[shifts] Create failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to create shift: ' + err.message });
  }
}

/**
 * PUT /api/shifts
 * Update existing shift
 */
async function handleUpdateShift(req, res, authUser) {
  if (!SOVEREIGN_ROLES.has(authUser.role) && !checkPermission(req, res, 'rules_edit')) {
    return;
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch (e) {
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
  }

  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  const shiftId = String(body.shiftId || body.shift_id || '').trim();
  if (!shiftId) {
    return sendJson(res, 400, { ok: false, error: 'Shift ID (shiftId) is required.' });
  }

  try {
    return await pgTransaction(async (tx) => {
      const existingRes = await tx.query(
        'SELECT * FROM org_shifts WHERE org_key = $1 AND shift_id = $2 LIMIT 1 FOR UPDATE',
        [orgKey, shiftId]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        return sendJson(res, 404, { ok: false, error: `Shift "${shiftId}" not found for organization "${orgKey}".` });
      }

      const name = body.name !== undefined ? String(body.name).trim() : existing.name;
      const startTime = body.startTime || body.start_time ? String(body.startTime || body.start_time).trim() : existing.start_time;
      const endTime = body.endTime || body.end_time ? String(body.endTime || body.end_time).trim() : existing.end_time;
      const requiredHours = body.requiredHours !== undefined ? Number(body.requiredHours) : (body.required_hours !== undefined ? Number(body.required_hours) : Number(existing.required_hours));
      const breakMinutes = body.breakMinutes !== undefined ? parseInt(body.breakMinutes, 10) : (body.break_minutes !== undefined ? parseInt(body.break_minutes, 10) : existing.break_minutes);
      const breakPolicy = body.breakPolicy !== undefined ? String(body.breakPolicy).toLowerCase().trim() : (body.break_policy !== undefined ? String(body.break_policy).toLowerCase().trim() : existing.break_policy);
      const graceMinutes = body.graceMinutes !== undefined ? parseInt(body.graceMinutes, 10) : (body.grace_minutes !== undefined ? parseInt(body.grace_minutes, 10) : (existing.grace_minutes ?? 5));
      const earlyGraceMinutes = body.earlyGraceMinutes !== undefined ? parseInt(body.earlyGraceMinutes, 10) : (body.early_grace_minutes !== undefined ? parseInt(body.early_grace_minutes, 10) : (existing.early_grace_minutes ?? graceMinutes));
      const isActive = body.isActive !== undefined ? Boolean(body.isActive) : (body.is_active !== undefined ? Boolean(body.is_active) : existing.is_active);
      const isDefault = body.isDefault !== undefined ? Boolean(body.isDefault) : (body.is_default !== undefined ? Boolean(body.is_default) : existing.is_default);
      const nextConfig = body.config && typeof body.config === 'object'
        ? body.config
        : (body.description !== undefined ? { ...(existing.config || {}), description: String(body.description || '') } : (existing.config || {}));

      if (!name) {
        return sendJson(res, 400, { ok: false, error: 'Shift name cannot be empty.' });
      }
      if (!validateTimeFormat(startTime)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid start time format (HH:mm).' });
      }
      if (!validateTimeFormat(endTime)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid end time format (HH:mm).' });
      }
      if (isNaN(graceMinutes) || graceMinutes < 0 || graceMinutes > 120) {
        return sendJson(res, 400, { ok: false, error: 'Grace period must be between 0 and 120 minutes.' });
      }

      // Prevent duplicate shift name on rename
      if (name.toLowerCase() !== String(existing.name || '').toLowerCase()) {
        const dupName = await tx.query(
          'SELECT shift_id FROM org_shifts WHERE org_key = $1 AND shift_id != $2 AND LOWER(name) = LOWER($3) LIMIT 1',
          [orgKey, shiftId, name]
        );
        if (dupName.rows.length > 0) {
          return sendJson(res, 409, { ok: false, error: `A shift named "${name}" already exists.` });
        }
      }

      // Prevent normal shift from duplicating an existing Department Special Shift timing
      if (!String(shiftId).startsWith('dept_special_')) {
        const dupSpecial = await tx.query(
          `SELECT name FROM org_shifts
           WHERE org_key = $1 AND shift_id LIKE 'dept_special_%'
             AND LEFT(start_time, 5) = $2 AND LEFT(end_time, 5) = $3
           LIMIT 1`,
          [orgKey, startTime.slice(0, 5), endTime.slice(0, 5)]
        );
        if (dupSpecial.rows.length > 0) {
          return sendJson(res, 409, {
            ok: false,
            error: `Timing ${startTime} - ${endTime} is already used by Department Special Shift "${dupSpecial.rows[0].name}". Use a distinct timing.`
          });
        }
      }

      // If making default, unset other defaults
      if (isDefault && !existing.is_default) {
        await tx.query(
          'UPDATE org_shifts SET is_default = FALSE, updated_at = NOW() WHERE org_key = $1 AND shift_id != $2',
          [orgKey, shiftId]
        );
      }

      // If unsetting default when it was default, ensure there's at least one default or alert
      if (!isDefault && existing.is_default) {
        const otherDefaults = await tx.query(
          'SELECT shift_id FROM org_shifts WHERE org_key = $1 AND shift_id != $2 AND is_default = TRUE LIMIT 1',
          [orgKey, shiftId]
        );
        if (otherDefaults.rows.length === 0) {
          return sendJson(res, 400, { ok: false, error: 'Cannot unset default status. Please designate another shift as default first.' });
        }
      }

      // Track whether timings / grace / required hours really changed. Only then do the
      // already-persisted attendance codes (Late / Early-Going) need recalculating.
      const normTime = (v) => String(v || '').trim().slice(0, 5);
      const nextGrace = isNaN(graceMinutes) ? 5 : graceMinutes;
      const nextEarlyGrace = isNaN(earlyGraceMinutes) ? nextGrace : earlyGraceMinutes;
      const timingChanged =
        normTime(existing.start_time) !== normTime(startTime) ||
        normTime(existing.end_time) !== normTime(endTime) ||
        Number(existing.grace_minutes ?? 5) !== Number(nextGrace) ||
        Number(existing.early_grace_minutes ?? existing.grace_minutes ?? 5) !== Number(nextEarlyGrace) ||
        Number(existing.required_hours ?? 0) !== Number(requiredHours ?? 0);

      const updateSql = `
        UPDATE org_shifts
        SET name = $1,
            start_time = $2,
            end_time = $3,
            required_hours = $4,
            break_minutes = $5,
            break_policy = $6,
            grace_minutes = $7,
            early_grace_minutes = $8,
            is_active = $9,
            is_default = $10,
            config = $11::jsonb,
            updated_at = NOW()
        WHERE org_key = $12 AND shift_id = $13
        RETURNING *;
      `;
      const updateRes = await tx.query(updateSql, [
        name,
        startTime,
        endTime,
        requiredHours,
        breakMinutes,
        breakPolicy,
        graceMinutes,
        isNaN(earlyGraceMinutes) ? graceMinutes : earlyGraceMinutes,
        isActive,
        isDefault,
        JSON.stringify(nextConfig),
        orgKey,
        shiftId
      ]);

      const updatedShift = updateRes.rows[0];

      // Audit log
      const actor = authUser.name || authUser.phone || 'Admin';
      await tx.query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'SHIFT_UPDATED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actor, shiftId, JSON.stringify({ name, startTime, endTime, requiredHours, isActive, isDefault, timingChanged })]
      );

      return { updatedShift, timingChanged, actor };
    }).then(async (txRes) => {
      // A validation / not-found branch inside the transaction already wrote the response.
      if (!txRes || !txRes.updatedShift) return;

      let reconciliation = null;
      if (txRes.timingChanged) {
        try {
          // Every employee currently mapped to this shift (multi-shift slots or the legacy
          // single assigned_shift_id) must be recalculated so Late / Early-Going codes follow
          // the edited timings instead of the values stored when the punches were ingested.
          const affected = await pgQuery(
            `SELECT DISTINCT emp_key FROM employee_shifts WHERE org_key = $1 AND shift_id = $2
             UNION
             SELECT emp_key FROM org_employees WHERE org_key = $1 AND assigned_shift_id = $2`,
            [orgKey, shiftId]
          );
          const empKeys = (affected.rows || []).map(r => r.emp_key).filter(Boolean);
          if (empKeys.length > 0) {
            reconciliation = await reconcileEmployeeAttendanceHistory({
              orgKey,
              empKeys,
              actor: txRes.actor
            });
          }
        } catch (recErr) {
          console.warn('[shifts] Non-fatal post-update re-reconciliation warning:', recErr.message);
        }
      }

      broadcastToOrg(orgKey, { type: 'SHIFT_UPDATED', resource: 'shift', action: 'updated', shiftId });

      return sendJson(res, 200, {
        ok: true,
        message: `Shift "${txRes.updatedShift.name}" updated successfully.`,
        shift: txRes.updatedShift,
        timingChanged: Boolean(txRes.timingChanged),
        reconciledPunches: reconciliation?.reconciledPunches || 0
      });
    });
  } catch (err) {
    console.error('[shifts] Update failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to update shift: ' + err.message });
  }
}

/**
 * DELETE /api/shifts
 * Delete shift with assignment prevention check
 */
async function handleDeleteShift(req, res, authUser) {
  if (!requireOwnerForDelete(req, res, 'shifts')) return;
  if (!SOVEREIGN_ROLES.has(String(authUser.role || '').trim().toLowerCase()) && !checkPermission(req, res, 'rules_edit')) {
    return;
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch (e) {
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
  }

  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  const shiftId = String(body.shiftId || body.shift_id || req.query.shiftId || '').trim();
  if (!shiftId) {
    return sendJson(res, 400, { ok: false, error: 'Shift ID (shiftId) is required.' });
  }

  try {
    return await pgTransaction(async (tx) => {
      const shiftRes = await tx.query(
        'SELECT * FROM org_shifts WHERE org_key = $1 AND shift_id = $2 LIMIT 1 FOR UPDATE',
        [orgKey, shiftId]
      );
      const shift = shiftRes.rows[0];
      if (!shift) {
        return sendJson(res, 404, { ok: false, error: `Shift "${shiftId}" not found for organization "${orgKey}".` });
      }

      if (shift.is_default) {
        return sendJson(res, 409, {
          ok: false,
          error: `Cannot delete default shift "${shift.name}". Mark another shift as default first.`
        });
      }

      // Unassign any employees currently linked to this shift so Owner/Admin can delete cleanly
      await tx.query('DELETE FROM employee_shifts WHERE org_key = $1 AND shift_id = $2', [orgKey, shiftId]);
      await tx.query('DELETE FROM employee_shift_schedules WHERE org_key = $1 AND shift_id = $2', [orgKey, shiftId]);
      await tx.query('UPDATE org_employees SET assigned_shift_id = NULL WHERE org_key = $1 AND assigned_shift_id = $2', [orgKey, shiftId]);

      await tx.query('DELETE FROM org_shifts WHERE org_key = $1 AND shift_id = $2', [orgKey, shiftId]);

      // Audit log
      const actor = authUser.name || authUser.phone || 'Admin';
      await tx.query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'SHIFT_DELETED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actor, shiftId, JSON.stringify({ name: shift.name, shiftId })]
      );

      broadcastToOrg(orgKey, { type: 'SHIFT_UPDATED', resource: 'shift', action: 'deleted', shiftId });

      return sendJson(res, 200, {
        ok: true,
        message: `Shift "${shift.name}" deleted successfully.`
      });
    });
  } catch (err) {
    console.error('[shifts] Delete failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to delete shift: ' + err.message });
  }
}

/**
 * POST /api/shifts/assign
 * Assign up to 3 shifts to one employee (assignedShifts) OR bulk-assign a single shiftId to empKeys
 */
async function handleAssignShift(req, res, authUser) {
  const roleLower = String(authUser.role || '').trim().toLowerCase();
  if (!SOVEREIGN_ROLES.has(roleLower) && !checkPermission(req, res, 'masterBio_editStaff')) {
    return;
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch (e) {
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
  }

  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  // Mode A: Multi-shift assignment for a single employee (up to 3 shifts)
  if (Array.isArray(body.assignedShifts)) {
    const empKey = String(body.empKey || body.id || '').trim();
    if (!empKey) {
      return sendJson(res, 400, { ok: false, error: 'Employee key (empKey) is required for multi-shift assignment.' });
    }
    const check = validateShiftAssignments(body.assignedShifts);
    if (!check.ok) {
      return sendJson(res, 400, { ok: false, error: check.error });
    }

    try {
      return await pgTransaction(async (tx) => {
        const empRes = await tx.query(
          'SELECT emp_key, name FROM org_employees WHERE org_key = $1 AND emp_key = $2 LIMIT 1',
          [orgKey, empKey]
        );
        if (!empRes.rows[0]) {
          return sendJson(res, 404, { ok: false, error: `Employee "${empKey}" not found.` });
        }
        const syncRes = await syncEmployeeShifts(tx, { orgKey, empKey, items: check.items });
        const actor = authUser.name || authUser.phone || 'Admin';
        await tx.query(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
           VALUES ($1, 'EMPLOYEE_SHIFTS_UPDATED', $2, $3, $4::jsonb, NOW())`,
          [orgKey, actor, empKey, JSON.stringify({ assignedShifts: check.items, primaryShiftId: syncRes.primaryShiftId })]
        );
        return { empName: empRes.rows[0].name, syncRes };
      }).then(async (txRes) => {
        if (!txRes || !txRes.syncRes) return;
        let reconciliation = null;
        try {
          // Recalculate every persisted day so Late / Early-Going codes follow the new shift.
          reconciliation = await reconcileEmployeeAttendanceHistory({
            orgKey,
            empKeys: [empKey],
            actor: authUser.name || authUser.phone || 'ShiftUpdate'
          });
        } catch (recErr) {
          console.warn('[shifts] Non-fatal post-assign re-reconciliation warning:', recErr.message);
        }
        return sendJson(res, 200, {
          ok: true,
          message: `Updated ${txRes.syncRes.count} shift assignment(s) for ${txRes.empName}.`,
          assignedCount: txRes.syncRes.count,
          primaryShiftId: txRes.syncRes.primaryShiftId,
          reconciledPunches: reconciliation?.reconciledPunches || 0
        });
      });
    } catch (err) {
      const code = err.statusCode || 500;
      return sendJson(res, code, { ok: false, error: err.message });
    }
  }

  // Mode B: Bulk assign single shiftId to multiple employees
  const shiftId = String(body.shiftId || body.shift_id || '').trim();
  const isDynamicShift = body.isDynamicShift !== undefined ? Boolean(body.isDynamicShift) : true;
  const rawEmpKeys = Array.isArray(body.empKeys) ? body.empKeys : [body.empKey || body.id];
  const empKeys = rawEmpKeys.filter(Boolean).map(String);

  if (!shiftId) {
    return sendJson(res, 400, { ok: false, error: 'Shift ID (shiftId) is required.' });
  }
  if (empKeys.length === 0) {
    return sendJson(res, 400, { ok: false, error: 'At least one employee key (empKey) is required.' });
  }

  try {
    return await pgTransaction(async (tx) => {
      const shiftRes = await tx.query(
        'SELECT * FROM org_shifts WHERE org_key = $1 AND shift_id = $2 LIMIT 1',
        [orgKey, shiftId]
      );
      const shift = shiftRes.rows[0];
      if (!shift) {
        return sendJson(res, 404, { ok: false, error: `Shift "${shiftId}" not found for organization "${orgKey}".` });
      }
      if (!shift.is_active) {
        return sendJson(res, 400, { ok: false, error: `Shift "${shift.name}" is inactive and cannot be assigned.` });
      }

      const formattedShiftStr = `${shift.start_time} - ${shift.end_time}`;
      const updateEmpSql = `
        UPDATE org_employees
        SET assigned_shift_id = $1,
            is_dynamic_shift = $2,
            shift = $3,
            updated_at = NOW()
        WHERE org_key = $4 AND emp_key = ANY($5::text[])
        RETURNING emp_key, name;
      `;
      const updateRes = await tx.query(updateEmpSql, [
        shiftId,
        isDynamicShift,
        formattedShiftStr,
        orgKey,
        empKeys
      ]);

      // Keep employee_shifts primary slot in sync while preserving existing secondary shift slots (up to 3 total)
      const updatedEmpKeys = [];
      for (const row of updateRes.rows || []) {
        updatedEmpKeys.push(row.emp_key);
        const existingSlotsRes = await tx.query(
          `SELECT shift_id, applicable_days FROM employee_shifts
           WHERE org_key = $1 AND emp_key = $2 AND shift_id <> $3
           ORDER BY slot_order ASC`,
          [orgKey, row.emp_key, shiftId]
        );
        const secondaryItems = (existingSlotsRes.rows || []).slice(0, 2).map(s => ({
          shiftId: s.shift_id,
          isPrimary: false,
          applicableDays: Array.isArray(s.applicable_days) ? s.applicable_days : [0, 1, 2, 3, 4, 5, 6]
        }));
        await syncEmployeeShifts(tx, {
          orgKey,
          empKey: row.emp_key,
          items: [
            { shiftId, isPrimary: true, applicableDays: [0, 1, 2, 3, 4, 5, 6] },
            ...secondaryItems
          ]
        });
      }

      const updatedCount = updateRes.rows.length;
      const actor = authUser.name || authUser.phone || 'Admin';
      await tx.query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'SHIFT_ASSIGNED', $2, $3, $4::jsonb, NOW())`,
        [
          orgKey,
          actor,
          shiftId,
          JSON.stringify({
            shiftName: shift.name,
            isDynamicShift,
            assignedCount: updatedCount,
            employees: updateRes.rows.map(r => r.name)
          })
        ]
      );

      return { updatedCount, shift, updatedEmpKeys };
    }).then(async (txRes) => {
      if (!txRes) return;
      let reconciliation = null;
      if (txRes.updatedEmpKeys.length > 0) {
        try {
          // Recalculate every persisted day so Late / Early-Going codes follow the new shift.
          reconciliation = await reconcileEmployeeAttendanceHistory({
            orgKey,
            empKeys: txRes.updatedEmpKeys,
            actor: authUser.name || authUser.phone || 'ShiftAssign'
          });
        } catch (recErr) {
          console.warn('[shifts] Non-fatal bulk-assign re-reconciliation warning:', recErr.message);
        }
      }
      broadcastToOrg(orgKey, { type: 'SHIFT_UPDATED', resource: 'shift', action: 'assigned', shiftId });

      return sendJson(res, 200, {
        ok: true,
        message: `Successfully assigned shift "${txRes.shift.name}" to ${txRes.updatedCount} employee(s).`,
        assignedCount: txRes.updatedCount,
        shift: txRes.shift,
        reconciledPunches: reconciliation?.reconciledPunches || 0
      });
    });
  } catch (err) {
    console.error('[shifts] Assign failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to assign shift: ' + err.message });
  }
}

/**
 * GET / POST / DELETE /api/shifts/schedule
 * Manage date-specific shift schedules (employee_shift_schedules)
 */
async function handleShiftSchedule(req, res, authUser) {
  if (req.method === 'GET') {
    const reqOrgKey = String(req.query.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
    if (!enforceOrgAccess(req, res, reqOrgKey)) return;
    const empKey = req.query.empKey ? String(req.query.empKey).trim() : null;
    const startDate = req.query.startDate ? String(req.query.startDate).trim() : null;
    const endDate = req.query.endDate ? String(req.query.endDate).trim() : null;

    let sql = `
      SELECT sc.org_key, sc.emp_key, TO_CHAR(sc.schedule_date, 'YYYY-MM-DD') AS schedule_date,
             sc.shift_id, sc.notes, sc.assigned_by, sc.updated_at,
             s.name AS shift_name, s.start_time, s.end_time
      FROM employee_shift_schedules sc
      JOIN org_shifts s ON s.org_key = sc.org_key AND s.shift_id = sc.shift_id
      WHERE sc.org_key = $1
    `;
    const params = [reqOrgKey];
    let idx = 2;
    if (empKey) { sql += ` AND sc.emp_key = $${idx++}`; params.push(empKey); }
    if (startDate) { sql += ` AND sc.schedule_date >= $${idx++}::date`; params.push(startDate); }
    if (endDate) { sql += ` AND sc.schedule_date <= $${idx++}::date`; params.push(endDate); }
    sql += ' ORDER BY sc.schedule_date ASC, sc.emp_key ASC';

    const r = await pgQuery(sql, params);
    return sendJson(res, 200, { ok: true, schedules: r.rows || [] });
  }

  if (!checkPermission(req, res, 'masterBio_editStaff') && !SOVEREIGN_ROLES.has(authUser.role)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden: Insufficient privileges to schedule shifts.' });
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch (e) {
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
  }

  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  const empKey = String(body.empKey || '').trim();
  const scheduleDate = String(body.scheduleDate || body.date || '').trim();
  if (!empKey || !/^\d{4}-\d{2}-\d{2}$/.test(scheduleDate)) {
    return sendJson(res, 400, { ok: false, error: 'empKey and valid scheduleDate (YYYY-MM-DD) are required.' });
  }

  if (req.method === 'DELETE') {
    if (!requireOwnerForDelete(req, res, 'shift schedules')) return;
    await pgQuery(
      'DELETE FROM employee_shift_schedules WHERE org_key = $1 AND emp_key = $2 AND schedule_date = $3::date',
      [orgKey, empKey, scheduleDate]
    );
    try {
      await executeReconciliation({
        orgKey,
        empKeys: [empKey],
        startDate: scheduleDate,
        endDate: scheduleDate,
        includeProcessed: true,
        actor: authUser.name || authUser.phone || 'ShiftScheduleClear'
      });
    } catch (recErr) {
      console.warn('[shifts] Non-fatal schedule-clear re-reconciliation warning:', recErr.message);
    }
    broadcastToOrg(orgKey, { type: 'SHIFT_UPDATED', resource: 'shift', action: 'schedule-cleared', empKey });
    return sendJson(res, 200, { ok: true, message: `Cleared shift schedule override for ${scheduleDate}.` });
  }

  if (req.method === 'POST') {
    const shiftId = String(body.shiftId || '').trim();
    const notes = String(body.notes || '').trim();
    if (!shiftId) {
      return sendJson(res, 400, { ok: false, error: 'shiftId is required.' });
    }

    const shiftRow = await pgQueryOne(
      'SELECT shift_id, name, is_active FROM org_shifts WHERE org_key = $1 AND shift_id = $2 LIMIT 1',
      [orgKey, shiftId]
    );
    if (!shiftRow) {
      return sendJson(res, 404, { ok: false, error: `Shift "${shiftId}" not found.` });
    }
    if (!shiftRow.is_active) {
      return sendJson(res, 400, { ok: false, error: `Cannot schedule inactive shift "${shiftRow.name}".` });
    }

    const actor = authUser.name || authUser.phone || 'Admin';
    await pgQuery(
      `INSERT INTO employee_shift_schedules (org_key, emp_key, schedule_date, shift_id, notes, assigned_by, created_at, updated_at)
       VALUES ($1, $2, $3::date, $4, $5, $6, NOW(), NOW())
       ON CONFLICT (org_key, emp_key, schedule_date)
       DO UPDATE SET shift_id = EXCLUDED.shift_id, notes = EXCLUDED.notes, assigned_by = EXCLUDED.assigned_by, updated_at = NOW()`,
      [orgKey, empKey, scheduleDate, shiftId, notes, actor]
    );

    let reconciliation = null;
    try {
      reconciliation = await executeReconciliation({
        orgKey,
        empKeys: [empKey],
        startDate: scheduleDate,
        endDate: scheduleDate,
        includeProcessed: true,
        actor
      });
    } catch (recErr) {
      console.warn('[shifts] Non-fatal schedule re-reconciliation warning:', recErr.message);
    }

    broadcastToOrg(orgKey, { type: 'SHIFT_UPDATED', resource: 'shift', action: 'schedule-saved', empKey });

    return sendJson(res, 200, {
      ok: true,
      message: `Scheduled "${shiftRow.name}" on ${scheduleDate}.`,
      reconciledPunches: reconciliation?.reconciledPunches || 0
    });
  }

  res.setHeader('Allow', 'GET, POST, DELETE');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed for /schedule.' });
}

/**
 * Main HTTP Handler for /api/shifts, /api/shifts/assign, and /api/shifts/schedule
 */
module.exports = async function handler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const url = req.url || '';
  if (url.includes('/schedule')) {
    return handleShiftSchedule(req, res, authUser);
  }
  if (url.includes('/assign')) {
    if (req.method === 'POST') {
      return handleAssignShift(req, res, authUser);
    }
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed for /assign.' });
  }

  switch (req.method) {
    case 'GET':
      return handleListShifts(req, res, authUser);
    case 'POST':
      return handleCreateShift(req, res, authUser);
    case 'PUT':
      return handleUpdateShift(req, res, authUser);
    case 'DELETE':
      return handleDeleteShift(req, res, authUser);
    default:
      res.setHeader('Allow', 'GET, POST, PUT, DELETE');
      return sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed.` });
  }
};
