/**
 * Shared Biometric Reconciliation Service
 *
 * Implements Master Step 5.8: Automatic Biometric Reconciliation
 *
 * Core capabilities:
 * - Centralized reconciliation service consumed by both automatic ingestion (push.js)
 *   and manual reconciliation endpoints (reconcile.js).
 * - ACID transactions with PostgreSQL row locking (SELECT ... FOR UPDATE on attendance_monthly).
 * - Concurrency control using FOR UPDATE SKIP LOCKED on pending raw_biometric_punches.
 * - Same-day multi-punch resolution: dynamically gathers all punches (morning IN, evening OUT,
 *   and intermediate) for the affected employee-dates so pairs and durations compute correctly.
 * - Enforces 14-day cutoff attendance locks via mergeMonthlyAttendanceWithLocks.
 * - Preserves manual overrides (FILD, FLEX, SL, CL, OD, approved CRs).
 * - Authoritative organizational rules from PostgreSQL organizations.company_profile.
 * - Strict multi-tenant organization isolation.
 * - Enterprise audit trail logging.
 */

const { getDatabaseMode, getSanitizedDbInfo, transaction: pgTransaction } = require('./db');
const { getOrgAttendanceRules } = require('./rules');
const { mergeMonthlyAttendanceWithLocks } = require('./locks');
const { toIstComponents, reconcileDayPunches, recomputeMonthlyStats } = require('./biometric-reconciler');
const { broadcastToOrg } = require('./ws-server');

/**
 * Execute biometric punch reconciliation for an organization.
 *
 * @param {Object} options
 * @param {string} options.orgKey - Target organization key (e.g. 'yashhonda') [REQUIRED]
 * @param {string} [options.empKey] - Optional target employee key filter
 * @param {number} [options.batchId] - Optional import batch id filter
 * @param {string} [options.startDate] - Optional start date (YYYY-MM-DD)
 * @param {string} [options.endDate] - Optional end date (YYYY-MM-DD)
 * @param {number} [options.year] - Optional year context
 * @param {number} [options.monthIdx] - Optional month index context (0-11)
 * @param {string} [options.actor='System'] - Actor name for audit logging
 * @param {Object} [options.tx] - Optional existing transaction client
 * @returns {Promise<{
 *   ok: boolean,
 *   orgKey: string,
 *   reconciledPunches: number,
 *   employeesUpdated: number,
 *   lockedDaysSkipped: number,
 *   processedPunchIds: Array<number|string>,
 *   affectedMonths: Array<{ year: number, monthIdx: number, empKey: string }>
 * }>}
 */
async function executeReconciliation(options = {}) {
  const {
    orgKey,
    empKey: targetEmpKey = null,
    batchId: targetBatchId = null,
    startDate = null,
    endDate = null,
    year: contextYear = null,
    monthIdx: contextMonthIdx = null,
    actor = 'System',
    tx: externalTx = null
  } = options;

  if (!orgKey || typeof orgKey !== 'string') {
    throw new Error('reconciliation-service: "orgKey" is required.');
  }

  const dbMode = getDatabaseMode();
  if (dbMode === 'mock') {
    return {
      ok: true,
      mock: true,
      orgKey,
      reconciledPunches: 0,
      employeesUpdated: 0,
      lockedDaysSkipped: 0,
      processedPunchIds: [],
      affectedMonths: []
    };
  }

  const dbInfo = getSanitizedDbInfo();
  if (!dbInfo.configured) {
    return {
      ok: false,
      error: 'Database service is not configured.',
      orgKey,
      reconciledPunches: 0,
      employeesUpdated: 0,
      lockedDaysSkipped: 0,
      processedPunchIds: [],
      affectedMonths: []
    };
  }

  // Load authoritative organizational attendance rules
  const rules = await getOrgAttendanceRules(orgKey);

  const runner = async (tx) => {
    // 1. Fetch pending raw punches for this org with SKIP LOCKED for high-concurrency safety
    let punchSql = `
      SELECT id, matched_emp_key, punch_time, punch_type, device_status_code, verify_mode, import_batch_id
      FROM raw_biometric_punches
      WHERE org_key = $1
        AND matched_emp_key IS NOT NULL
        AND processing_status = 'pending'
    `;
    const punchParams = [orgKey];
    let pIdx = 2;

    if (targetEmpKey) {
      punchSql += ` AND matched_emp_key = $${pIdx++}`;
      punchParams.push(targetEmpKey);
    }
    if (targetBatchId) {
      punchSql += ` AND import_batch_id = $${pIdx++}`;
      punchParams.push(targetBatchId);
    }
    if (startDate) {
      punchSql += ` AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date >= $${pIdx++}::date`;
      punchParams.push(startDate);
    }
    if (endDate) {
      punchSql += ` AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date <= $${pIdx++}::date`;
      punchParams.push(endDate);
    }

    punchSql += ' ORDER BY punch_time ASC FOR UPDATE SKIP LOCKED';

    const punchRes = await tx.query(punchSql, punchParams);
    const rawRows = punchRes.rows || [];

    if (rawRows.length === 0) {
      return {
        ok: true,
        orgKey,
        reconciledPunches: 0,
        employeesUpdated: 0,
        lockedDaysSkipped: 0,
        processedPunchIds: [],
        affectedMonths: []
      };
    }

    // 2. Identify the employee keys and date ranges involved
    const affectedEmpKeys = new Set();
    const affectedDates = new Set();
    const processedPunchIds = [];
    const empMonthMap = new Map(); // key: `${empKey}::${year}::${monthIdx}`

    for (const row of rawRows) {
      processedPunchIds.push(row.id);
      affectedEmpKeys.add(row.matched_emp_key);
      const ist = toIstComponents(row.punch_time);
      affectedDates.add(ist.dateStr);

      const groupKey = `${row.matched_emp_key}::${ist.year}::${ist.monthIdx}`;
      if (!empMonthMap.has(groupKey)) {
        empMonthMap.set(groupKey, {
          empKey: row.matched_emp_key,
          year: ist.year,
          monthIdx: ist.monthIdx,
          days: new Map() // dayNum -> array of punches
        });
      }

      const monthBucket = empMonthMap.get(groupKey);
      if (!monthBucket.days.has(ist.dayNum)) {
        monthBucket.days.set(ist.dayNum, []);
      }

      monthBucket.days.get(ist.dayNum).push({
        id: row.id,
        punchTime: row.punch_time,
        timeStr: ist.timeStr,
        punchType: row.punch_type,
        deviceStatusCode: row.device_status_code
      });
    }

    // 3. Same-Day Multi-Punch Resolution:
    // Gather any previously processed punches for the same employees on the affected dates.
    // If an IN punch was processed at 09:30, an OUT punch at 18:30 will pair correctly into IN/OUT.
    const empKeysArray = Array.from(affectedEmpKeys);
    const datesArray = Array.from(affectedDates);

    if (empKeysArray.length > 0 && datesArray.length > 0) {
      const existingPunchesRes = await tx.query(
        `SELECT id, matched_emp_key, punch_time, punch_type, device_status_code
         FROM raw_biometric_punches
         WHERE org_key = $1
           AND matched_emp_key = ANY($2::text[])
           AND (punch_time AT TIME ZONE 'Asia/Kolkata')::date = ANY($3::date[])
           AND processing_status = 'processed'
         ORDER BY punch_time ASC`,
        [orgKey, empKeysArray, datesArray]
      );

      for (const row of existingPunchesRes.rows || []) {
        const ist = toIstComponents(row.punch_time);
        const groupKey = `${row.matched_emp_key}::${ist.year}::${ist.monthIdx}`;
        if (empMonthMap.has(groupKey)) {
          const monthBucket = empMonthMap.get(groupKey);
          if (monthBucket.days.has(ist.dayNum)) {
            const existingDayPunches = monthBucket.days.get(ist.dayNum);
            const alreadyPresent = existingDayPunches.some(p => String(p.id) === String(row.id));
            if (!alreadyPresent) {
              existingDayPunches.push({
                id: row.id,
                punchTime: row.punch_time,
                timeStr: ist.timeStr,
                punchType: row.punch_type,
                deviceStatusCode: row.device_status_code
              });
              existingDayPunches.sort((a, b) => new Date(a.punchTime) - new Date(b.punchTime));
            }
          }
        }
      }
    }

    // 4. Pre-load employee department names and shifts
    const empRowsRes = await tx.query(
      'SELECT emp_key, dept_name, shift FROM org_employees WHERE org_key = $1',
      [orgKey]
    );
    const empMetaMap = new Map();
    for (const er of (empRowsRes.rows || [])) {
      empMetaMap.set(er.emp_key, er);
    }

    let totalLockedDaysSkipped = 0;
    let employeesUpdatedCount = 0;
    const affectedMonths = [];

    // 5. Process each employee month bucket
    for (const monthBucket of empMonthMap.values()) {
      const { empKey, year: bYear, monthIdx: bMonthIdx, days: daysMap } = monthBucket;
      const empMeta = empMetaMap.get(empKey) || {};
      const deptName = empMeta.dept_name || '';

      // Lock & fetch existing attendance_monthly record
      const existingAttRes = await tx.query(
        `SELECT days, day_details, stats, is_locked
         FROM attendance_monthly
         WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4
         FOR UPDATE`,
        [orgKey, empKey, bYear, bMonthIdx]
      );

      const existingRow = existingAttRes.rows[0] || null;
      const existingDays = (existingRow && existingRow.days) || {};
      const existingDetails = (existingRow && existingRow.day_details) || {};

      const incomingDays = {};
      const incomingDetails = {};

      const daysInMonth = new Date(Date.UTC(bYear, bMonthIdx + 1, 0)).getUTCDate();

      // Process each day with punches
      for (const [dayNum, dayPunches] of daysMap.entries()) {
        const dStr = String(dayNum);
        const isSunday = new Date(Date.UTC(bYear, bMonthIdx, dayNum)).getUTCDay() === 0;

        const existingDayCode = existingDays[dStr] || '';
        const existingDetail = existingDetails[dStr] || null;

        const result = reconcileDayPunches({
          punches: dayPunches,
          rules,
          deptName,
          existingDayCode,
          existingDetail,
          isSunday,
          isHoliday: false
        });

        incomingDays[dStr] = result.code;
        incomingDetails[dStr] = result.detail;
      }

      // Apply 14-day lock retention merge (preserves locked days verbatim)
      const mergeResult = mergeMonthlyAttendanceWithLocks({
        year: bYear,
        monthIdx: bMonthIdx,
        incomingDays,
        incomingDetails,
        existingRow
      });

      totalLockedDaysSkipped += mergeResult.lockedDaysSkipped;

      // Recompute final monthly stats with authoritative rules
      const updatedStats = recomputeMonthlyStats(
        mergeResult.days,
        mergeResult.dayDetails,
        rules,
        daysInMonth
      );

      // Upsert into attendance_monthly
      await tx.query(
        `INSERT INTO attendance_monthly (
           org_key, emp_key, year, month_idx, days, day_details, stats, is_locked, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, NOW()
         )
         ON CONFLICT (org_key, emp_key, year, month_idx)
         DO UPDATE SET
           days = EXCLUDED.days,
           day_details = EXCLUDED.day_details,
           stats = EXCLUDED.stats,
           is_locked = EXCLUDED.is_locked,
           updated_at = NOW()`,
        [
          orgKey,
          empKey,
          bYear,
          bMonthIdx,
          JSON.stringify(mergeResult.days),
          JSON.stringify(mergeResult.dayDetails),
          JSON.stringify(updatedStats),
          mergeResult.isLocked
        ]
      );

      employeesUpdatedCount++;
      affectedMonths.push({ year: bYear, monthIdx: bMonthIdx, empKey });
    }

    // 6. Mark all processed punches in raw ledger
    if (processedPunchIds.length > 0) {
      await tx.query(
        `UPDATE raw_biometric_punches
         SET processing_status = 'processed',
             processed_at = NOW()
         WHERE id = ANY($1::bigint[])`,
        [processedPunchIds]
      );
    }

    // 7. Enterprise Audit Trail
    const cleanActor = String(actor || 'System').slice(0, 100);
    await tx.query(
      `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
       VALUES ($1, 'BIOMETRIC_RECONCILIATION_COMPLETED', $2, 'attendance_monthly', $3::jsonb, NOW())`,
      [
        orgKey,
        cleanActor,
        JSON.stringify({
          contextYear: contextYear || (affectedMonths[0] && affectedMonths[0].year) || 2026,
          contextMonthIdx: contextMonthIdx !== null ? contextMonthIdx : ((affectedMonths[0] && affectedMonths[0].monthIdx) || 0),
          reconciledPunches: processedPunchIds.length,
          employeesUpdated: employeesUpdatedCount,
          lockedDaysSkipped: totalLockedDaysSkipped,
          affectedMonths
        })
      ]
    ).catch(() => {});

    return {
      ok: true,
      orgKey,
      reconciledPunches: processedPunchIds.length,
      employeesUpdated: employeesUpdatedCount,
      lockedDaysSkipped: totalLockedDaysSkipped,
      processedPunchIds,
      affectedMonths
    };
  };

  let result;
  if (externalTx) {
    result = await runner(externalTx);
  } else {
    result = await pgTransaction(runner);
  }

  // Master Step 5.9: Real-time WebSocket Attendance Notification
  // Broadcast ATTENDANCE_UPDATED only after the PostgreSQL transaction successfully commits
  if (result && result.ok && result.reconciledPunches > 0) {
    try {
      broadcastToOrg(result.orgKey, {
        type: 'ATTENDANCE_UPDATED',
        orgKey: result.orgKey,
        timestamp: Date.now()
      });
    } catch (wsErr) {
      console.error('[reconciliation-service] Real-time broadcast notification error:', wsErr);
    }
  }

  return result;
}

module.exports = {
  executeReconciliation
};
