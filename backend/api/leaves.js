/**
 * Leave Management API
 *
 * Implements:
 * - Employee leave application with validation:
 *     * Leave types: Paid Leave, Casual Leave, Sick Leave, Emergency Leave, Other
 *     * Full Day / Half Day (First Half / Second Half)
 *     * Reason (required)
 *     * Overlapping date detection
 * - Admin approval/rejection with optional remarks and audit logging
 * - Real-time attendance ledger reconciliation for approved leaves:
 *     * Updates attendance_monthly days and day_details
 *     * Preserves existing punch records while setting authoritative leave status
 *     * Half-day leaves marked as HDL without zeroing full day
 * - Strict multi-tenant organization isolation and RBAC
 */

const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, transaction: pgTransaction, getDatabaseMode } = require('./_lib/db');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES } = require('./_lib/auth');
const { broadcastToOrg } = require('./_lib/ws-server');
const { isDemoUser, buildDemoLeavesPayload, simulateDemoLeaveCreate } = require('./_lib/demo-sandbox');

function isPowerUser(authUser) {
  const roleLower = String(authUser?.role || authUser?.roleKey || 'employee').trim().toLowerCase();
  return SOVEREIGN_ROLES.has(roleLower) || ['owner', 'hr', 'manager', 'superadmin'].includes(roleLower);
}

const VALID_LEAVE_TYPES = [
  'Paid Leave',
  'Casual Leave',
  'Sick Leave',
  'Emergency Leave',
  'Other'
];

const LEAVE_TYPE_CODES = {
  'Paid Leave': 'PL',
  'Casual Leave': 'CL',
  'Sick Leave': 'SL',
  'Emergency Leave': 'EL',
  'Other': 'L'
};

function isValidDateFormat(d) {
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.trim());
}

function getDatesBetween(startDateStr, endDateStr) {
  const dates = [];
  const [sy, sm, sd] = String(startDateStr).split('-').map(Number);
  const [ey, em, ed] = String(endDateStr).split('-').map(Number);
  const start = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  const curr = new Date(start);

  while (curr <= end) {
    const y = curr.getFullYear();
    const m = String(curr.getMonth() + 1).padStart(2, '0');
    const d = String(curr.getDate()).padStart(2, '0');
    dates.push({
      dateStr: `${y}-${m}-${d}`,
      year: y,
      monthIdx: curr.getMonth(), // 0-indexed
      dayNum: curr.getDate()
    });
    curr.setDate(curr.getDate() + 1);
  }
  return dates;
}

/**
 * In-memory fallback store for mock mode
 */
const mockLeaveStore = [];

/**
 * GET /api/leaves
 * List leaves filtered by org, employee, status
 */
async function handleListLeaves(req, res, authUser) {
  const reqOrgKey = String(req.query.orgKey || req.query.org || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, reqOrgKey)) return;

  if (isDemoUser(authUser)) {
    return sendJson(res, 200, buildDemoLeavesPayload(reqOrgKey));
  }

  const isPower = isPowerUser(authUser);

  // If regular employee, strictly scope to their own empKey or punch
  const targetEmpKey = !isPower
    ? (authUser.empKey || ('punc_' + (authUser.punch || '')))
    : (req.query.empKey || null);

  const statusFilter = req.query.status ? String(req.query.status).toUpperCase().trim() : null;

  const dbMode = getDatabaseMode();
  if (dbMode === 'mock') {
    let leaves = mockLeaveStore.filter(l => l.org_key === reqOrgKey);
    if (targetEmpKey) {
      leaves = leaves.filter(l => l.emp_key === targetEmpKey || (authUser.punch && l.punch_code === String(authUser.punch)));
    }
    if (statusFilter && statusFilter !== 'ALL') {
      leaves = leaves.filter(l => l.status === statusFilter);
    }
    return sendJson(res, 200, { ok: true, orgKey: reqOrgKey, leaves });
  }

  try {
    let sql = `
      SELECT
        id,
        org_key,
        emp_key,
        employee_name,
        punch_code,
        department,
        location,
        leave_type,
        to_char(from_date, 'YYYY-MM-DD') as from_date,
        to_char(to_date, 'YYYY-MM-DD') as to_date,
        duration_type,
        half_day_session,
        total_days,
        reason,
        status,
        admin_remark,
        action_by,
        action_at,
        created_at,
        updated_at
      FROM org_leave_requests
      WHERE org_key = $1
    `;
    const params = [reqOrgKey];

    if (targetEmpKey) {
      params.push(targetEmpKey);
      if (!isPower && authUser.punch) {
        params.push(String(authUser.punch));
        sql += ` AND (emp_key = $${params.length - 1} OR punch_code = $${params.length})`;
      } else {
        sql += ` AND emp_key = $${params.length}`;
      }
    }

    if (statusFilter && statusFilter !== 'ALL') {
      params.push(statusFilter);
      sql += ` AND status = $${params.length}`;
    }

    sql += ` ORDER BY created_at DESC`;

    const result = await pgQuery(sql, params);
    return sendJson(res, 200, {
      ok: true,
      orgKey: reqOrgKey,
      leaves: result.rows
    });
  } catch (err) {
    console.error('[leaves] Error listing leaves:', err);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

/**
 * POST /api/leaves
 * Submit a new leave request
 */
async function handleCreateLeave(req, res, authUser) {
  const body = await parseRequestBody(req);
  if (!body) return sendJson(res, 400, { ok: false, error: 'Empty or invalid JSON body.' });

  const reqOrgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, reqOrgKey)) return;

  if (isDemoUser(authUser)) {
    return sendJson(res, 201, simulateDemoLeaveCreate(body, reqOrgKey));
  }

  const isPower = isPowerUser(authUser);

  // For regular employee, enforce their own credentials
  const empKey = !isPower
    ? (authUser.empKey || ('punc_' + (authUser.punch || '1042')))
    : String(body.empKey || authUser.empKey || 'punc_1042').trim();

  const employeeName = String(body.employeeName || authUser.name || 'Employee').trim();
  const punchCode = String(body.punchCode || authUser.punch || '').trim();
  const department = String(body.department || authUser.dept || '').trim();
  const location = String(body.location || authUser.location || '').trim();

  const leaveType = String(body.leaveType || '').trim();
  if (!VALID_LEAVE_TYPES.includes(leaveType)) {
    return sendJson(res, 400, {
      ok: false,
      error: `Invalid leaveType. Allowed values: ${VALID_LEAVE_TYPES.join(', ')}`
    });
  }

  const fromDate = String(body.fromDate || '').trim();
  const toDate = String(body.toDate || '').trim();

  if (!isValidDateFormat(fromDate) || !isValidDateFormat(toDate)) {
    return sendJson(res, 400, { ok: false, error: 'Dates must be in YYYY-MM-DD format.' });
  }

  if (fromDate > toDate) {
    return sendJson(res, 400, { ok: false, error: 'From Date cannot be after To Date.' });
  }

  const durationType = String(body.durationType || 'FULL_DAY').toUpperCase().trim();
  if (!['FULL_DAY', 'HALF_DAY'].includes(durationType)) {
    return sendJson(res, 400, { ok: false, error: 'durationType must be FULL_DAY or HALF_DAY.' });
  }

  let halfDaySession = null;
  let totalDays = 1.0;

  if (durationType === 'HALF_DAY') {
    if (fromDate !== toDate) {
      return sendJson(res, 400, { ok: false, error: 'Half-day leave must be for a single day (From Date = To Date).' });
    }
    halfDaySession = String(body.halfDaySession || 'FIRST_HALF').toUpperCase().trim();
    if (!['FIRST_HALF', 'SECOND_HALF'].includes(halfDaySession)) {
      return sendJson(res, 400, { ok: false, error: 'halfDaySession must be FIRST_HALF or SECOND_HALF.' });
    }
    totalDays = 0.5;
  } else {
    const dates = getDatesBetween(fromDate, toDate);
    totalDays = dates.length;
  }

  const reason = String(body.reason || '').trim();
  if (!reason) {
    return sendJson(res, 400, { ok: false, error: 'Reason for leave is required.' });
  }

  const dbMode = getDatabaseMode();
  const leaveId = `leave_req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  if (dbMode === 'mock') {
    // Check overlap in mock store
    const overlap = mockLeaveStore.find(l =>
      l.org_key === reqOrgKey &&
      l.emp_key === empKey &&
      ['PENDING', 'APPROVED'].includes(l.status) &&
      l.from_date <= toDate &&
      l.to_date >= fromDate
    );
    if (overlap) {
      return sendJson(res, 400, {
        ok: false,
        error: `Overlapping leave request already exists (#${overlap.id}) for these dates.`
      });
    }

    const newLeave = {
      id: leaveId,
      org_key: reqOrgKey,
      emp_key: empKey,
      employee_name: employeeName,
      punch_code: punchCode,
      department,
      location,
      leave_type: leaveType,
      from_date: fromDate,
      to_date: toDate,
      duration_type: durationType,
      half_day_session: halfDaySession,
      total_days: totalDays,
      reason,
      status: 'PENDING',
      admin_remark: null,
      action_by: null,
      action_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    mockLeaveStore.unshift(newLeave);
    return sendJson(res, 201, { ok: true, leave: newLeave });
  }

  try {
    // Check overlapping leave requests in database
    const overlapRes = await pgQuery(
      `SELECT id, leave_type, to_char(from_date, 'YYYY-MM-DD') as from_date, to_char(to_date, 'YYYY-MM-DD') as to_date, status
       FROM org_leave_requests
       WHERE org_key = $1
         AND emp_key = $2
         AND status IN ('PENDING', 'APPROVED')
         AND from_date <= $4
         AND to_date >= $3
       LIMIT 1`,
      [reqOrgKey, empKey, fromDate, toDate]
    );

    if (overlapRes.rows.length > 0) {
      const ov = overlapRes.rows[0];
      return sendJson(res, 400, {
        ok: false,
        error: `An existing ${ov.status.toLowerCase()} leave (${ov.leave_type} from ${ov.from_date} to ${ov.to_date}) already covers or overlaps these dates.`
      });
    }

    const insertSql = `
      INSERT INTO org_leave_requests (
        id, org_key, emp_key, employee_name, punch_code, department, location,
        leave_type, from_date, to_date, duration_type, half_day_session, total_days,
        reason, status, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13,
        $14, 'PENDING', NOW(), NOW()
      ) RETURNING
        id, org_key, emp_key, employee_name, punch_code, department, location,
        leave_type, to_char(from_date, 'YYYY-MM-DD') as from_date, to_char(to_date, 'YYYY-MM-DD') as to_date,
        duration_type, half_day_session, total_days, reason, status, created_at, updated_at
    `;

    const result = await pgQuery(insertSql, [
      leaveId, reqOrgKey, empKey, employeeName, punchCode, department, location,
      leaveType, fromDate, toDate, durationType, halfDaySession, totalDays,
      reason
    ]);

    const createdLeave = result.rows[0];
    try {
      broadcastToOrg(reqOrgKey, {
        type: 'ATTENDANCE_UPDATED',
        resource: 'leave',
        reason: 'LEAVE_CREATED',
        orgKey: reqOrgKey,
        leaveId
      });
    } catch (_) {}

    return sendJson(res, 201, {
      ok: true,
      leave: createdLeave,
      message: 'Leave request submitted successfully and is pending approval.'
    });
  } catch (err) {
    console.error('[leaves] Error submitting leave request:', err);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

/**
 * POST /api/leaves/action
 * Approve or Reject a leave request with attendance reconciliation
 */
async function handleActionLeave(req, res, authUser) {
  const isPower = isPowerUser(authUser);

  if (!isPower) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden. Leave approval requires Manager or Admin authority.' });
  }

  const body = await parseRequestBody(req);
  if (!body) return sendJson(res, 400, { ok: false, error: 'Empty or invalid JSON body.' });

  const leaveId = String(body.leaveId || body.id || '').trim();
  const action = String(body.action || '').toUpperCase().trim(); // 'APPROVE' or 'REJECT'
  const adminRemark = String(body.adminRemark || body.remark || '').trim();

  if (!leaveId) {
    return sendJson(res, 400, { ok: false, error: 'leaveId is required.' });
  }

  if (!['APPROVE', 'REJECT'].includes(action)) {
    return sendJson(res, 400, { ok: false, error: 'action must be APPROVE or REJECT.' });
  }

  const newStatus = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  const actionBy = `${authUser.name || 'Admin'} (${authUser.role || 'Admin'})`;

  const dbMode = getDatabaseMode();
  if (dbMode === 'mock') {
    const leave = mockLeaveStore.find(l => l.id === leaveId);
    if (!leave) {
      return sendJson(res, 404, { ok: false, error: `Leave request ${leaveId} not found.` });
    }
    if (leave.status !== 'PENDING') {
      return sendJson(res, 400, { ok: false, error: `Leave request is already ${leave.status}.` });
    }
    leave.status = newStatus;
    leave.admin_remark = adminRemark || null;
    leave.action_by = actionBy;
    leave.action_at = new Date().toISOString();
    leave.updated_at = new Date().toISOString();
    return sendJson(res, 200, { ok: true, leave, message: `Leave request ${action.toLowerCase()}d successfully.` });
  }

  try {
    const result = await pgTransaction(async (client) => {
      // 1. Lock and fetch leave request
      const leaveRes = await client.query(
        `SELECT
           id, org_key, emp_key, employee_name, punch_code, department, location,
           leave_type, to_char(from_date, 'YYYY-MM-DD') as from_date, to_char(to_date, 'YYYY-MM-DD') as to_date,
           duration_type, half_day_session, total_days, reason, status
         FROM org_leave_requests
         WHERE id = $1
         FOR UPDATE`,
        [leaveId]
      );

      if (leaveRes.rows.length === 0) {
        throw new Error(`Leave request ${leaveId} not found.`);
      }

      const leave = leaveRes.rows[0];
      if (leave.status !== 'PENDING') {
        throw new Error(`Leave request ${leaveId} is already ${leave.status}. Only PENDING leaves can be actioned.`);
      }

      // Enforce org boundary
      if (!enforceOrgAccess(req, res, leave.org_key)) {
        throw new Error('Unauthorized cross-organization action.');
      }

      // 2. Update leave request status
      const updateRes = await client.query(
        `UPDATE org_leave_requests
         SET status = $1,
             admin_remark = $2,
             action_by = $3,
             action_at = NOW(),
             updated_at = NOW()
         WHERE id = $4
         RETURNING
           id, org_key, emp_key, employee_name, punch_code, department, location,
           leave_type, to_char(from_date, 'YYYY-MM-DD') as from_date, to_char(to_date, 'YYYY-MM-DD') as to_date,
           duration_type, half_day_session, total_days, reason, status, admin_remark,
           action_by, action_at, created_at, updated_at`,
        [newStatus, adminRemark || null, actionBy, leaveId]
      );

      const updatedLeave = updateRes.rows[0];

      // 3. IF APPROVED: Reconcile attendance in attendance_monthly
      const affectedDates = [];
      if (action === 'APPROVE') {
        const datesToMark = getDatesBetween(leave.from_date, leave.to_date);

        // Group dates by year and month_idx
        const byMonth = {};
        for (const d of datesToMark) {
          const key = `${d.year}_${d.monthIdx}`;
          if (!byMonth[key]) {
            byMonth[key] = { year: d.year, monthIdx: d.monthIdx, days: [] };
          }
          byMonth[key].days.push(d.dayNum);
        }

        // Determine leave status code
        const isHalfDay = leave.duration_type === 'HALF_DAY';
        const fullDayCode = LEAVE_TYPE_CODES[leave.leave_type] || 'PL';
        const statusCode = isHalfDay ? 'HDL' : fullDayCode;

        for (const mKey of Object.keys(byMonth)) {
          const { year, monthIdx, days } = byMonth[mKey];

          // Lock attendance_monthly record
          const attRes = await client.query(
            `SELECT days, day_details, stats, is_locked
             FROM attendance_monthly
             WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4
             FOR UPDATE`,
            [leave.org_key, leave.emp_key, year, monthIdx]
          );

          let currentDays = {};
          let currentDetails = {};
          let currentStats = {};
          let isLocked = false;

          if (attRes.rows.length > 0) {
            currentDays = attRes.rows[0].days || {};
            currentDetails = attRes.rows[0].day_details || {};
            currentStats = attRes.rows[0].stats || {};
            isLocked = Boolean(attRes.rows[0].is_locked);
          }

          if (isLocked) {
            console.warn(`[leaves] Month ${monthIdx + 1}/${year} is locked for ${leave.emp_key}. Skipping locked month.`);
            continue;
          }

          // Apply leave codes to each day
          for (const dNum of days) {
            const dStr = String(dNum);
            const prevDetail = currentDetails[dStr] || {};

            // Record attendance code
            currentDays[dStr] = statusCode;

            // Update day_details while preserving any raw punches
            currentDetails[dStr] = {
              ...prevDetail,
              status: statusCode,
              leaveType: leave.leave_type,
              leaveRequestId: leave.id,
              reason: leave.reason,
              durationType: leave.duration_type,
              halfDaySession: leave.half_day_session,
              is_manual: true,
              approved_by: actionBy,
              approved_at: new Date().toISOString()
            };

            affectedDates.push(`${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`);
          }

          // Recalculate stats for the month
          let pCount = 0, aCount = 0, hdCount = 0, woCount = 0, lCount = 0;
          for (const k of Object.keys(currentDays)) {
            const code = String(currentDays[k]).toUpperCase();
            if (/PL|CL|SL|EL|\bL\b|LEAVE/.test(code)) lCount++;
            else if (/HDL|HD-L/.test(code)) { hdCount++; lCount += 0.5; }
            else if (/^P\b|LT|EG/.test(code)) pCount++;
            else if (/^HD/.test(code)) hdCount++;
            else if (/^A\b|LOP/.test(code)) aCount++;
            else if (/^WO\b|SWO/.test(code)) woCount++;
          }
          currentStats.p = pCount;
          currentStats.a = aCount;
          currentStats.hd = hdCount;
          currentStats.wo = woCount;
          currentStats.leaves = lCount;

          // Upsert attendance_monthly
          await client.query(
            `INSERT INTO attendance_monthly (
               org_key, emp_key, year, month_idx, days, day_details, stats, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, NOW()
             ) ON CONFLICT (org_key, emp_key, year, month_idx) DO UPDATE SET
               days = EXCLUDED.days,
               day_details = EXCLUDED.day_details,
               stats = EXCLUDED.stats,
               updated_at = NOW()`,
            [
              leave.org_key,
              leave.emp_key,
              year,
              monthIdx,
              JSON.stringify(currentDays),
              JSON.stringify(currentDetails),
              JSON.stringify(currentStats)
            ]
          );
        }
      }

      // 4. Write audit log
      await client.query(
        `INSERT INTO audit_logs (
           org_key, action, actor, target_key, details, created_at
         ) VALUES (
           $1, $2, $3, $4, $5::jsonb, NOW()
         )`,
        [
          leave.org_key,
          `LEAVE_REQUEST_${newStatus}`,
          actionBy,
          leaveId,
          JSON.stringify({
            leaveId,
            empKey: leave.emp_key,
            leaveType: leave.leave_type,
            fromDate: leave.from_date,
            toDate: leave.to_date,
            action,
            adminRemark,
            affectedDates
          })
        ]
      );

      return { updatedLeave, affectedDates };
    });

    try {
      broadcastToOrg(result.updatedLeave.org_key, {
        type: 'ATTENDANCE_UPDATED',
        resource: 'leave',
        reason: `LEAVE_${result.updatedLeave.status}`,
        orgKey: result.updatedLeave.org_key,
        leaveId: result.updatedLeave.id
      });
    } catch (_) {}

    return sendJson(res, 200, {
      ok: true,
      leave: result.updatedLeave,
      affectedDates: result.affectedDates,
      message: `Leave request ${action.toLowerCase()}d successfully.`
    });
  } catch (err) {
    console.error('[leaves] Error actioning leave request:', err);
    return sendJson(res, 400, { ok: false, error: err.message });
  }
}

/**
 * Main HTTP Handler
 */
module.exports = async function handler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const url = req.url || '';
  if (url.includes('/action')) {
    if (req.method === 'POST') {
      return handleActionLeave(req, res, authUser);
    }
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed for /action.' });
  }

  switch (req.method) {
    case 'GET':
      return handleListLeaves(req, res, authUser);
    case 'POST':
      return handleCreateLeave(req, res, authUser);
    default:
      res.setHeader('Allow', 'GET, POST');
      return sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed.` });
  }
};
