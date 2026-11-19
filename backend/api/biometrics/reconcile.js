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

const { sendJson, parseRequestBody } = require('../_lib/supabase');
const { getDatabaseMode, getSanitizedDbInfo } = require('../_lib/db');
const { authenticateToken, checkPermission, enforceOrgAccess, SOVEREIGN_ROLES } = require('../_lib/auth');
const { executeReconciliation } = require('../_lib/reconciliation-service');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. POST is required.' });
  }

  // 1. Authenticate Token
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  // 2. Authorize Capability (dataIngestion / masterBiometric)
  if (!checkPermission(req, res, 'dataIngestion') && !checkPermission(req, res, 'masterBiometric')) {
    return;
  }

  const dbMode = getDatabaseMode();
  if (dbMode === 'mock') {
    return sendJson(res, 200, {
      ok: true,
      mock: true,
      message: 'Biometric reconciliation simulated in mock mode.',
      reconciledPunches: 0,
      employeesUpdated: 0
    });
  }

  const dbInfo = getSanitizedDbInfo();
  if (!dbInfo.configured) {
    return sendJson(res, 200, { ok: true, dbConfigured: false, message: 'Database not configured.' });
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

    const year = Number(body.year) || 2026;
    const monthIdx = (body.monthIdx !== undefined && body.monthIdx !== null) ? Number(body.monthIdx) : 9;
    const targetEmpKey = body.empKey ? String(body.empKey).trim() : null;
    const targetBatchId = body.batchId ? Number(body.batchId) : null;
    const startDate = body.startDate ? String(body.startDate).trim() : null;
    const endDate = body.endDate ? String(body.endDate).trim() : null;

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
      actor
    });

    return sendJson(res, 200, {
      ok: true,
      message: 'Biometric punch reconciliation completed successfully.',
      orgKey,
      year,
      monthIdx,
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
