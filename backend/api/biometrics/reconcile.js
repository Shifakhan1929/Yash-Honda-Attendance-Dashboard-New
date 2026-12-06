/**
 * Biometric Punch Reconciliation API Endpoint (POST /api/biometrics/reconcile)
 *
 * Implements Master Step 5.3 & Step 5.8:
 * - Pairs raw biometric punch events into daily attendance records.
 * - Enforces organization isolation and RFC 7519 JWT Bearer authentication.
 * - Protects manually regularized records (FILD, FLEX, SL, CL) and 14-day locked attendance.
 * - Uses authoritative organizational rules stored in PostgreSQL organizations.company_profile.
 * - Executes within atomic ACID transactions, preventing concurrent race conditions.
 * - Marks raw punches as 'processed' with timestamp, keeping unmatched punches quarantined.
 * - Delegates core transactional logic to shared reconciliation-service.js.
 */

const { sendJson, parseRequestBody } = require('../_lib/http');
const { getDatabaseMode, getSanitizedDbInfo } = require('../_lib/db');
const { authenticateToken, hasPermission, enforceOrgAccess, SOVEREIGN_ROLES } = require('../_lib/auth');
const { executeReconciliation } = require('../_lib/reconciliation-service');

/**
 * Determine the current year and 0-based month in Asia/Kolkata timezone.
 */
function getCurrentAsiaKolkataDate() {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric'
  });
  const parts = formatter.formatToParts(new Date());
  let year = new Date().getFullYear();
  let month = new Date().getMonth() + 1;
  for (const part of parts) {
    if (part.type === 'year') year = parseInt(part.value, 10);
    if (part.type === 'month') month = parseInt(part.value, 10);
  }
  return { year, monthIdx: month - 1 };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. POST is required.' });
  }

  // 1. Authenticate Token
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  // 2. Authorize Capability (dataIngestion / masterBiometric)
  const roleLower = String(authUser.role || '').trim().toLowerCase();
  if (!SOVEREIGN_ROLES.has(roleLower) && !hasPermission(authUser.role, 'dataIngestion') && !hasPermission(authUser.role, 'masterBiometric')) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden: Insufficient permissions to reconcile biometric punches.' });
  }

  try {
    const body = await parseRequestBody(req).catch(() => ({}));
    const userRoleLower = authUser.role.toLowerCase();

    // 3. Resolve and Enforce Organization Scoping
    let orgKey = authUser.orgKey || 'yashhonda';
    if (body.orgKey && typeof body.orgKey === 'string') {
      const requestedOrg = body.orgKey.trim().toLowerCase();
      if (SOVEREIGN_ROLES.has(userRoleLower)) {
        orgKey = requestedOrg;
      } else {
        if (!enforceOrgAccess(req, res, requestedOrg)) return;
      }
    }

    // 3.1 Dynamically resolve Year and Month (Asia/Kolkata timezone default)
    const kolkataNow = getCurrentAsiaKolkataDate();
    let year = (body.year !== undefined && body.year !== null && body.year !== '')
      ? Number(body.year)
      : kolkataNow.year;
    if (isNaN(year) || year < 2000 || year > 2100) {
      year = kolkataNow.year;
    }

    let monthIdx;
    if (body.monthIdx !== undefined && body.monthIdx !== null && body.monthIdx !== '') {
      const parsedMonth = Number(body.monthIdx);
      if (isNaN(parsedMonth) || parsedMonth < 0 || parsedMonth > 11) {
        return sendJson(res, 400, {
          ok: false,
          error: `Invalid "monthIdx": ${body.monthIdx}. Value must be an integer between 0 and 11.`
        });
      }
      monthIdx = parsedMonth;
    } else {
      monthIdx = kolkataNow.monthIdx;
    }

    const dbMode = getDatabaseMode();
    if (dbMode === 'mock') {
      return sendJson(res, 200, {
        ok: true,
        mock: true,
        message: 'Biometric reconciliation simulated in mock mode.',
        year,
        monthIdx,
        reconciledPunches: 0,
        employeesUpdated: 0
      });
    }

    const dbInfo = getSanitizedDbInfo();
    if (!dbInfo.configured) {
      return sendJson(res, 200, { ok: true, dbConfigured: false, message: 'Database not configured.' });
    }
    const targetEmpKey = body.empKey ? String(body.empKey).trim() : null;
    const targetBatchId = body.batchId ? Number(body.batchId) : null;
    let startDate = body.startDate ? String(body.startDate).trim() : null;
    let endDate = body.endDate ? String(body.endDate).trim() : null;

    // "Reprocess" replays already-processed punches so the selected month is recalculated
    // against the currently assigned shift timings (needed after a shift is assigned or
    // its timings are edited). Pending-only reconciliation stays the default.
    const reprocess = body.reprocess === true || body.includeProcessed === true;
    if (reprocess) {
      const monthPrefix = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
      const lastDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
      if (!startDate) startDate = `${monthPrefix}-01`;
      if (!endDate) endDate = `${monthPrefix}-${String(lastDay).padStart(2, '0')}`;
    }

    // 4. Delegate to Shared Reconciliation Service
    const actor = String(authUser.name || authUser.phone || 'Admin').slice(0, 100);
    const reconciliationSummary = await executeReconciliation({
      orgKey,
      empKey: targetEmpKey,
      batchId: targetBatchId,
      startDate,
      endDate,
      year,
      monthIdx,
      includeProcessed: reprocess,
      actor
    });

    return sendJson(res, 200, {
      ok: true,
      message: reprocess
        ? 'Biometric reconciliation completed and the month was recalculated against the assigned shifts.'
        : 'Biometric punch reconciliation completed successfully.',
      orgKey,
      year,
      monthIdx,
      reprocessed: reprocess,
      reconciledPunches: reconciliationSummary.reconciledPunches,
      employeesUpdated: reconciliationSummary.employeesUpdated,
      lockedDaysSkipped: reconciliationSummary.lockedDaysSkipped
    });
  } catch (err) {
    console.error('[reconcile] Reconciliation error:', err);
    return sendJson(res, 500, {
      ok: false,
      error: `Reconciliation failed: ${err.message}`
    });
  }
};
