/**
 * Attendance Rules Configuration API Endpoint
 *
 * Implements:
 * - GET /api/rules  - Retrieve authoritative attendance rules for organization
 * - PUT /api/rules  - Update organization attendance rules (requires rules_edit / Admin / CEO / HR)
 */

const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, transaction: pgTransaction, getDatabaseMode } = require('./_lib/db');
const { authenticateToken, checkPermission, enforceOrgAccess, hasPermission, POWER_ROLES, SOVEREIGN_ROLES } = require('./_lib/auth');
const { getOrgAttendanceRules, saveOrgAttendanceRules } = require('./_lib/rules');
const { broadcastToOrg } = require('./_lib/ws-server');

function makeDeptSpecialShiftId(deptName) {
  const slug = String(deptName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `dept_special_${slug || 'custom'}`;
}

function computeSpanHours(startStr, endStr, fallback = 9) {
  const [sh, sm] = String(startStr || '').split(':').map(Number);
  const [eh, em] = String(endStr || '').split(':').map(Number);
  if (isNaN(sh) || isNaN(sm) || isNaN(eh) || isNaN(em)) return fallback;
  const sMin = sh * 60 + sm;
  const eMin = eh * 60 + em;
  const span = eMin > sMin ? (eMin - sMin) : ((1440 - sMin) + eMin);
  return Math.round((span / 60) * 100) / 100;
}

module.exports = async function handler(req, res) {
  // 1. Authenticate Token
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const userRoleLower = authUser.role.toLowerCase();

  // Resolve target organization
  let orgKey = authUser.orgKey || 'yashhonda';
  const queryOrg = req.query && req.query.orgKey ? String(req.query.orgKey).trim().toLowerCase() : null;

  if (queryOrg) {
    if (SOVEREIGN_ROLES.has(userRoleLower)) {
      orgKey = queryOrg;
    } else {
      if (!enforceOrgAccess(req, res, queryOrg)) return;
    }
  }

  // 2. Handle GET /api/rules
  if (req.method === 'GET') {
    if (!checkPermission(req, res, 'rules_view') && !checkPermission(req, res, 'rulesConfig')) {
      return;
    }

    const rules = await getOrgAttendanceRules(orgKey);
    return sendJson(res, 200, {
      ok: true,
      orgKey,
      rules
    });
  }

  // 3. Handle PUT /api/rules
  if (req.method === 'PUT') {
    // Only authorized roles (Admin, CEO, HR or roles with rules_edit) may update rules
    if (!POWER_ROLES.has(userRoleLower) && !hasPermission(authUser.role, 'rules_edit')) {
      return sendJson(res, 403, {
        ok: false,
        error: 'Forbidden: Insufficient permissions to modify organization attendance rules.'
      });
    }

    const body = await parseRequestBody(req).catch(() => ({}));
    if (body.orgKey && SOVEREIGN_ROLES.has(userRoleLower)) {
      orgKey = String(body.orgKey).trim().toLowerCase();
    }

    const updatedRulesPayload = body.rules || body;
    if (typeof updatedRulesPayload !== 'object' || Array.isArray(updatedRulesPayload)) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Invalid payload: rules must be an object of key-value pairs.'
      });
    }

    if (updatedRulesPayload.singlePunchPolicy !== undefined) {
      const spp = String(updatedRulesPayload.singlePunchPolicy).trim().toUpperCase();
      if (!['P', 'HD', 'A', 'MP'].includes(spp)) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Invalid singlePunchPolicy. Must be one of: MP, P, HD, A.'
        });
      }
      updatedRulesPayload.singlePunchPolicy = spp;
    }

    // Validate & sync departmentShifts against normal org_shifts (no duplicate timings allowed)
    if (updatedRulesPayload.departmentShifts && typeof updatedRulesPayload.departmentShifts === 'object' && getDatabaseMode() === 'postgres') {
      const deptEntries = Object.entries(updatedRulesPayload.departmentShifts);
      const normalShiftsRes = await pgQuery(
        `SELECT shift_id, name, start_time, end_time FROM org_shifts
         WHERE org_key = $1 AND shift_id NOT LIKE 'dept_special_%'`,
        [orgKey]
      ).catch(() => ({ rows: [] }));
      const normalShifts = normalShiftsRes.rows || [];

      for (const [deptName, ds] of deptEntries) {
        const sTime = String(ds?.shiftStartTime || '').trim().slice(0, 5);
        const eTime = String(ds?.shiftEndTime || '').trim().slice(0, 5);
        if (!sTime || !eTime) continue;
        const dupNormal = normalShifts.find(ns =>
          String(ns.start_time || '').trim().slice(0, 5) === sTime &&
          String(ns.end_time || '').trim().slice(0, 5) === eTime
        );
        if (dupNormal) {
          return sendJson(res, 409, {
            ok: false,
            error: `Cannot set Department Special Shift for "${deptName}" (${sTime} - ${eTime}): normal shift "${dupNormal.name}" already uses the exact same timing.`
          });
        }
      }
    }

    const actor = String(authUser.name || authUser.phone || 'Admin').slice(0, 100);
    const savedRules = await saveOrgAttendanceRules(orgKey, updatedRulesPayload, actor);

    // Sync departmentShifts into org_shifts so Employee Master & Shift Management see them
    if (updatedRulesPayload.departmentShifts && typeof updatedRulesPayload.departmentShifts === 'object' && getDatabaseMode() === 'postgres') {
      try {
        const entries = Object.entries(savedRules.departmentShifts || {});
        const activeSpecialIds = [];
        await pgTransaction(async (tx) => {
          for (const [deptName, ds] of entries) {
            const sTime = String(ds?.shiftStartTime || '').trim().slice(0, 5);
            const eTime = String(ds?.shiftEndTime || '').trim().slice(0, 5);
            if (!sTime || !eTime) continue;
            const shiftId = makeDeptSpecialShiftId(deptName);
            activeSpecialIds.push(shiftId);
            const reqHours = Number(ds?.requiredHours) || computeSpanHours(sTime, eTime, Number(savedRules.scheduledHours || 9));
            const cfg = { isDepartmentSpecial: true, targetDepartment: deptName };
            await tx.query(
              `INSERT INTO org_shifts (
                 shift_id, org_key, name, start_time, end_time, required_hours,
                 break_minutes, break_policy, grace_minutes, early_grace_minutes,
                 is_active, is_default, config, created_at, updated_at
               ) VALUES (
                 $1, $2, $3, $4, $5, $6,
                 $7, 'inclusive', $8, $9,
                 TRUE, FALSE, $10::jsonb, NOW(), NOW()
               )
               ON CONFLICT (shift_id) DO UPDATE SET
                 name = EXCLUDED.name,
                 start_time = EXCLUDED.start_time,
                 end_time = EXCLUDED.end_time,
                 required_hours = EXCLUDED.required_hours,
                 grace_minutes = EXCLUDED.grace_minutes,
                 early_grace_minutes = EXCLUDED.early_grace_minutes,
                 config = EXCLUDED.config,
                 is_active = TRUE,
                 updated_at = NOW()`,
              [
                shiftId,
                orgKey,
                `${deptName} Special Shift`,
                sTime,
                eTime,
                reqHours,
                Number(savedRules.lunchBreakMinutes ?? 60),
                Number(savedRules.lateGraceMinutes ?? 5),
                Number(savedRules.earlyGraceMinutes ?? savedRules.lateGraceMinutes ?? 5),
                JSON.stringify(cfg)
              ]
            );
          }

          if (activeSpecialIds.length > 0) {
            await tx.query(
              `DELETE FROM org_shifts WHERE org_key = $1 AND shift_id LIKE 'dept_special_%' AND NOT (shift_id = ANY($2::text[]))`,
              [orgKey, activeSpecialIds]
            );
          } else {
            await tx.query(
              `DELETE FROM org_shifts WHERE org_key = $1 AND shift_id LIKE 'dept_special_%'`,
              [orgKey]
            );
          }
        });
        broadcastToOrg(orgKey, { type: 'SHIFT_UPDATED', resource: 'shift', action: 'updated' });
      } catch (syncErr) {
        console.warn('[rules] Non-fatal departmentShifts -> org_shifts sync warning:', syncErr.message);
      }
    }

    broadcastToOrg(orgKey, { type: 'RULES_UPDATED', resource: 'rules', actor });

    return sendJson(res, 200, {
      ok: true,
      message: 'Attendance rules updated successfully.',
      orgKey,
      rules: savedRules
    });
  }

  res.setHeader('Allow', 'GET, PUT');
  return sendJson(res, 405, { ok: false, error: 'Method not allowed. GET and PUT are supported.' });
};
