const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, transaction: pgTransaction, getDatabaseMode } = require('./_lib/db');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES } = require('./_lib/auth');
const { broadcastToOrg } = require('./_lib/ws-server');
const {
  isDemoUser,
  buildDemoRegularizationsPayload,
  simulateDemoRegularizationCreate
} = require('./_lib/demo-sandbox');

const ALLOWED_STATUS_CODES = new Set(['P', 'HD', 'FILD', 'LT', 'EG']);

function isPowerUser(authUser) {
  const roleUpper = String(authUser?.role || '').toUpperCase();
  return (
    SOVEREIGN_ROLES.has(roleUpper) ||
    ['ADMIN', 'HR', 'MANAGER', 'OWNER', 'SUPERADMIN', 'SUPER_ADMIN', 'SUB_ADMIN'].includes(roleUpper)
  );
}

function getAuthEmpKey(authUser) {
  return authUser?.empKey || authUser?.emp_key || authUser?.sub || '';
}

function generateReqId() {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `REG-${ts}-${rnd}`;
}

/**
 * GET /api/regularizations
 * List regularization requests (Admin sees org-wide; Employee sees only own)
 */
async function handleListRegularizations(req, res, authUser, urlObj) {
  const reqOrgKey = urlObj.searchParams.get('orgKey') || authUser.orgKey || 'yash-honda';
  if (!enforceOrgAccess(req, res, reqOrgKey)) return;

  if (isDemoUser(authUser)) {
    return sendJson(res, 200, buildDemoRegularizationsPayload(reqOrgKey));
  }

  const isPower = isPowerUser(authUser);
  const statusFilter = urlObj.searchParams.get('status');
  const empKeyFilter = urlObj.searchParams.get('empKey');

  const mode = getDatabaseMode();
  if (mode === 'MOCK') {
    return sendJson(res, 200, { ok: true, regularizations: [] });
  }

  try {
    const params = [reqOrgKey];
    let sql = `
      SELECT
        id, org_key, emp_key, employee_name, punch_code, department, location,
        year, month_idx, day_num, requested_status, in_time, out_time,
        reason_category, reason, status, admin_remark, action_by, action_at,
        created_at, updated_at
      FROM org_regularization_requests
      WHERE org_key = $1
    `;

    if (!isPower) {
      const ownEmpKey = getAuthEmpKey(authUser);
      params.push(ownEmpKey);
      sql += ` AND emp_key = $${params.length}`;
    } else if (empKeyFilter) {
      params.push(empKeyFilter);
      sql += ` AND emp_key = $${params.length}`;
    }

    if (statusFilter && ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(statusFilter.toUpperCase())) {
      params.push(statusFilter.toUpperCase());
      sql += ` AND status = $${params.length}`;
    }

    sql += ` ORDER BY created_at DESC LIMIT 200`;

    const result = await pgQuery(sql, params);
    return sendJson(res, 200, { ok: true, regularizations: result.rows });
  } catch (err) {
    console.error('[regularizations] Error listing requests:', err);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

/**
 * POST /api/regularizations
 * Submit a punch regularization request
 */
async function handleCreateRegularization(req, res, authUser) {
  const body = await parseRequestBody(req);
  if (!body) return sendJson(res, 400, { ok: false, error: 'Empty or invalid JSON body.' });

  const reqOrgKey = body.orgKey || authUser.orgKey || 'yash-honda';
  if (!enforceOrgAccess(req, res, reqOrgKey)) return;

  if (isDemoUser(authUser)) {
    return sendJson(res, 201, simulateDemoRegularizationCreate(body, reqOrgKey));
  }

  const isPower = isPowerUser(authUser);
  const authEmpKey = getAuthEmpKey(authUser);
  const requestedEmpKey = body.empKey || body.emp_key;

  if (!isPower && requestedEmpKey && requestedEmpKey !== authEmpKey) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden. You can only submit regularization requests for yourself.' });
  }

  const empKey = isPower ? (requestedEmpKey || authEmpKey) : authEmpKey;
  if (!empKey) {
    return sendJson(res, 400, { ok: false, error: 'Missing employee key (empKey).' });
  }

  const year = Number(body.year);
  const monthIdx = Number(body.monthIdx ?? body.month_idx);
  const dayNum = Number(body.dayNum ?? body.day_num);
  const requestedStatus = String(body.requestedStatus ?? body.requested_status ?? 'P').trim().toUpperCase();
  const inTime = body.inTime ?? body.in_time ?? null;
  const outTime = body.outTime ?? body.out_time ?? null;
  const reasonCategory = String(body.reasonCategory ?? body.reason_category ?? 'Missed Punch').trim();
  const reason = String(body.reason || '').trim();

  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    return sendJson(res, 400, { ok: false, error: 'Invalid year.' });
  }
  if (!Number.isInteger(monthIdx) || monthIdx < 0 || monthIdx > 11) {
    return sendJson(res, 400, { ok: false, error: 'Invalid monthIdx (expected 0-11).' });
  }
  if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) {
    return sendJson(res, 400, { ok: false, error: 'Invalid dayNum (expected 1-31).' });
  }
  if (!ALLOWED_STATUS_CODES.has(requestedStatus)) {
    return sendJson(res, 400, { ok: false, error: 'Invalid requestedStatus. Allowed: P, HD, FILD, LT, EG.' });
  }
  if (!reason) {
    return sendJson(res, 400, { ok: false, error: 'Reason for punch regularization is required.' });
  }

  const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
  if (inTime && !timeRegex.test(String(inTime).trim())) {
    return sendJson(res, 400, { ok: false, error: 'Invalid inTime format. Expected HH:MM.' });
  }
  if (outTime && !timeRegex.test(String(outTime).trim())) {
    return sendJson(res, 400, { ok: false, error: 'Invalid outTime format. Expected HH:MM.' });
  }

  const mode = getDatabaseMode();
  if (mode === 'MOCK') {
    return sendJson(res, 503, { ok: false, error: 'Database connection required for regularization persistence.' });
  }

  try {
    // Lookup canonical employee details when available
    let employeeName = body.employeeName || body.employee_name || authUser.name || 'Employee';
    let punchCode = body.punchCode || body.punch_code || authUser.punchCode || '';
    let department = body.department || '';
    let location = body.location || '';

    const empRes = await pgQuery(
      `SELECT name, punc, dept_name, loc
       FROM org_employees
       WHERE org_key = $1 AND emp_key = $2
       LIMIT 1`,
      [reqOrgKey, empKey]
    );
    if (empRes.rows.length > 0) {
      employeeName = empRes.rows[0].name || employeeName;
      punchCode = empRes.rows[0].punc || punchCode;
      department = empRes.rows[0].dept_name || department;
      location = empRes.rows[0].loc || location;
    }

    // Prevent duplicate PENDING request for the same date
    const dupRes = await pgQuery(
      `SELECT id
       FROM org_regularization_requests
       WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4 AND day_num = $5 AND status = 'PENDING'
       LIMIT 1`,
      [reqOrgKey, empKey, year, monthIdx, dayNum]
    );
    if (dupRes.rows.length > 0) {
      return sendJson(res, 400, {
        ok: false,
        error: `A pending regularization request (${dupRes.rows[0].id}) already exists for Day ${dayNum}.`
      });
    }

    const reqId = generateReqId();
    const insertSql = `
      INSERT INTO org_regularization_requests (
        id, org_key, emp_key, employee_name, punch_code, department, location,
        year, month_idx, day_num, requested_status, in_time, out_time,
        reason_category, reason, status, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13,
        $14, $15, 'PENDING', NOW(), NOW()
      ) RETURNING
        id, org_key, emp_key, employee_name, punch_code, department, location,
        year, month_idx, day_num, requested_status, in_time, out_time,
        reason_category, reason, status, admin_remark, action_by, action_at,
        created_at, updated_at
    `;

    const result = await pgQuery(insertSql, [
      reqId, reqOrgKey, empKey, employeeName, punchCode, department, location,
      year, monthIdx, dayNum, requestedStatus, inTime ? String(inTime).trim() : null, outTime ? String(outTime).trim() : null,
      reasonCategory, reason
    ]);

    const createdReg = result.rows[0];
    try {
      broadcastToOrg(reqOrgKey, {
        type: 'ATTENDANCE_UPDATED',
        resource: 'regularization',
        reason: 'REGULARIZATION_CREATED',
        orgKey: reqOrgKey,
        requestId: reqId
      });
    } catch (_) {}

    return sendJson(res, 201, {
      ok: true,
      regularization: createdReg,
      message: 'Punch regularization request submitted successfully.'
    });
  } catch (err) {
    console.error('[regularizations] Error submitting request:', err);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

/**
 * POST /api/regularizations/action
 * Approve or Reject a regularization request with atomic attendance reconciliation
 */
async function handleActionRegularization(req, res, authUser) {
  if (!isPowerUser(authUser)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden. Regularization approval requires Manager or Admin authority.' });
  }

  const body = await parseRequestBody(req);
  if (!body) return sendJson(res, 400, { ok: false, error: 'Empty or invalid JSON body.' });

  const requestId = body.requestId || body.id;
  const action = String(body.action || '').toUpperCase();
  const adminRemark = body.adminRemark || body.remark || null;

  if (!requestId) {
    return sendJson(res, 400, { ok: false, error: 'Missing requestId.' });
  }
  if (!['APPROVE', 'REJECT'].includes(action)) {
    return sendJson(res, 400, { ok: false, error: 'Invalid action. Allowed: APPROVE, REJECT.' });
  }

  const mode = getDatabaseMode();
  if (mode === 'MOCK') {
    return sendJson(res, 503, { ok: false, error: 'Database connection required.' });
  }

  const newStatus = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  const actionBy = authUser.name || authUser.mobile || authUser.sub || 'Admin';

  try {
    const txResult = await pgTransaction(async (client) => {
      const regRes = await client.query(
        `SELECT * FROM org_regularization_requests WHERE id = $1 FOR UPDATE`,
        [requestId]
      );

      if (regRes.rows.length === 0) {
        const err = new Error(`Regularization request ${requestId} not found.`);
        err.statusCode = 404;
        throw err;
      }

      const reg = regRes.rows[0];
      if (reg.status !== 'PENDING') {
        const err = new Error(`Regularization request ${requestId} is already ${reg.status}.`);
        err.statusCode = 400;
        throw err;
      }

      if (!enforceOrgAccess(req, res, reg.org_key)) {
        const err = new Error('Unauthorized cross-organization action.');
        err.statusCode = 403;
        throw err;
      }

      if (action === 'APPROVE') {
        const attRes = await client.query(
          `SELECT days, day_details, stats, is_locked
           FROM attendance_monthly
           WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4
           FOR UPDATE`,
          [reg.org_key, reg.emp_key, reg.year, reg.month_idx]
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
          const err = new Error(`Month ${reg.month_idx + 1}/${reg.year} is locked and cannot be modified.`);
          err.statusCode = 409;
          throw err;
        }

        const dStr = String(reg.day_num);
        const prevDetail = currentDetails[dStr] || {};
        currentDays[dStr] = reg.requested_status;
        currentDetails[dStr] = {
          ...prevDetail,
          status: reg.requested_status,
          inTime: reg.in_time || prevDetail.inTime || null,
          outTime: reg.out_time || prevDetail.outTime || null,
          regularizationId: reg.id,
          reasonCategory: reg.reason_category,
          reason: reg.reason,
          is_manual: true,
          approved_by: actionBy,
          approved_at: new Date().toISOString()
        };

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
            reg.org_key,
            reg.emp_key,
            reg.year,
            reg.month_idx,
            JSON.stringify(currentDays),
            JSON.stringify(currentDetails),
            JSON.stringify(currentStats)
          ]
        );
      }

      const updateRes = await client.query(
        `UPDATE org_regularization_requests
         SET status = $1,
             admin_remark = $2,
             action_by = $3,
             action_at = NOW(),
             updated_at = NOW()
         WHERE id = $4
         RETURNING
           id, org_key, emp_key, employee_name, punch_code, department, location,
           year, month_idx, day_num, requested_status, in_time, out_time,
           reason_category, reason, status, admin_remark, action_by, action_at,
           created_at, updated_at`,
        [newStatus, adminRemark, actionBy, requestId]
      );

      await client.query(
        `INSERT INTO audit_logs (
           org_key, action, actor, target_key, details, created_at
         ) VALUES (
           $1, $2, $3, $4, $5::jsonb, NOW()
         )`,
        [
          reg.org_key,
          `REGULARIZATION_REQUEST_${newStatus}`,
          actionBy,
          requestId,
          JSON.stringify({
            requestId,
            empKey: reg.emp_key,
            year: reg.year,
            monthIdx: reg.month_idx,
            dayNum: reg.day_num,
            requestedStatus: reg.requested_status,
            inTime: reg.in_time,
            outTime: reg.out_time,
            action,
            adminRemark
          })
        ]
      );

      return updateRes.rows[0];
    });

    try {
      broadcastToOrg(txResult.org_key, {
        type: 'ATTENDANCE_UPDATED',
        resource: 'regularization',
        reason: `REGULARIZATION_${txResult.status}`,
        orgKey: txResult.org_key,
        requestId: txResult.id
      });
    } catch (_) {}

    return sendJson(res, 200, {
      ok: true,
      regularization: txResult,
      message: `Regularization request ${newStatus.toLowerCase()} successfully.`
    });
  } catch (err) {
    console.error('[regularizations] Error actioning request:', err);
    if (res.headersSent) return;
    return sendJson(res, err.statusCode || 500, { ok: false, error: err.message });
  }
}

module.exports = async (req, res) => {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  if (req.method === 'GET' && pathname.endsWith('/api/regularizations')) {
    return handleListRegularizations(req, res, authUser, urlObj);
  }

  if (req.method === 'POST' && pathname.endsWith('/api/regularizations/action')) {
    return handleActionRegularization(req, res, authUser);
  }

  if (req.method === 'POST' && pathname.endsWith('/api/regularizations')) {
    return handleCreateRegularization(req, res, authUser);
  }

  return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
};
