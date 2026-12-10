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

const { getDatabaseMode, getSanitizedDbInfo, transaction: pgTransaction, queryOne: pgQueryOne } = require('./db');
const { getOrgAttendanceRules } = require('./rules');
const { mergeMonthlyAttendanceWithLocks, isDateOlderThanLockWindow, getIstToday, formatDateIso } = require('./locks');
const { toIstComponents, parseTimeToMinutes, reconcileDayPunches, recomputeMonthlyStats } = require('./biometric-reconciler');
const { resolveEmployeeShiftForDate } = require('./shift-resolver');
const { resolveHolidayAndExceptionForDate } = require('./holiday-resolver');
const { notifyEmployeePunchEvents } = require('./push-notifications');
const { triggerAutoCriteriaAfterReconcile } = require('./notification-centre');
const { triggerWhatsAppAutoCriteriaAfterReconcile } = require('./whatsapp-bridge');
const { broadcastToOrg } = require('./ws-server');
const {
  normalizeDateIso,
  isEmployeeInactive,
  getEmployeeLeftDateIso,
  isDateAfterExit
} = require('./employee-status');
const { PROTECTED_CODES } = require('./biometric-reconciler');

const normalizeDojIso = normalizeDateIso;

function isDateBeforeDoj(dateStr, dojRaw) {
  const dojIso = normalizeDojIso(dojRaw);
  if (!dojIso || !dateStr) return false;
  return dateStr < dojIso;
}

/**
 * Normalize an employee's unlocked attendance_monthly cells around their Active/Exit state:
 * - Post-exit unlocked days (>= Left Date, not manually protected) become 'LEFT'.
 * - If reinstated (active again) or Left Date moves later, unlocked 'LEFT' markers before exit are cleared for re-evaluation.
 */
function applyExitBoundaryToMonthRow({ year, monthIdx, daysInMonth, existingRow, empMeta }) {
  const locked = Boolean(existingRow && existingRow.is_locked);
  const days = { ...((existingRow && existingRow.days) || {}) };
  const dayDetails = { ...((existingRow && existingRow.day_details) || {}) };
  if (locked) {
    return { changed: false, days, dayDetails };
  }

  const inactive = isEmployeeInactive(empMeta);
  const leftIso = getEmployeeLeftDateIso(empMeta);
  let changed = false;

  for (let d = 1; d <= daysInMonth; d++) {
    if (isDateOlderThanLockWindow(year, monthIdx, d)) continue;
    const dStr = String(d);
    const dIso = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const rawCode = String(days[dStr] || '').trim().toUpperCase();
    const detail = dayDetails[dStr] || null;
    const isManualProtected = Boolean(detail?.is_manual || detail?.approved_cr) || PROTECTED_CODES.has(rawCode);

    if (isDateAfterExit(dIso, empMeta)) {
      if (!isManualProtected && rawCode !== 'LEFT') {
        days[dStr] = 'LEFT';
        dayDetails[dStr] = { status: 'LEFT', inTime: '', outTime: '', duration: '', shortfallMin: 0, leftDate: leftIso || '' };
        changed = true;
      }
    } else if ((!inactive || (leftIso && dIso < leftIso)) && rawCode === 'LEFT') {
      delete days[dStr];
      if (dayDetails[dStr]) delete dayDetails[dStr];
      changed = true;
    } else if (inactive && !leftIso && rawCode === 'A' && !isManualProtected) {
      delete days[dStr];
      if (dayDetails[dStr]) delete dayDetails[dStr];
      changed = true;
    }
  }

  return { changed, days, dayDetails };
}

function resolveTodayAbsentCutoff({
  dateStr,
  dayOfWeek,
  empMeta,
  empShiftsList,
  shiftsMap,
  orgHolidays,
  orgExceptions,
  graceMinutes = 60
}) {
  const baseShift = resolveEmployeeShiftForDate({
    dayOfWeek,
    empMeta,
    empShiftsList,
    shiftsMap,
    inMinutes: null
  });
  const holEx = resolveHolidayAndExceptionForDate({
    dateStr,
    empBranch: empMeta.loc || '',
    holidays: orgHolidays,
    exceptions: orgExceptions,
    baseShift
  });
  if (holEx.isHoliday) {
    return { shouldCheckCutoff: false, isHoliday: true, shiftStart: '', absentAfterMin: null };
  }
  const eff = holEx.effectiveShift;
  if (!eff) {
    return { shouldCheckCutoff: false, isHoliday: false, shiftStart: '', absentAfterMin: null };
  }
  const isModifiedHours = Boolean(holEx.exception && holEx.exception.exception_type === 'modified_working_hours' && holEx.exception.custom_start_time);
  const latestStartMin = (!isModifiedHours && eff._multiShiftWindow && typeof eff._multiShiftWindow.latestStartMin === 'number')
    ? eff._multiShiftWindow.latestStartMin
    : parseTimeToMinutes(eff.start_time || eff.startTime || '');
  if (latestStartMin === null || isNaN(latestStartMin)) {
    return { shouldCheckCutoff: false, isHoliday: false, shiftStart: '', absentAfterMin: null };
  }
  const hh = String(Math.floor(latestStartMin / 60) % 24).padStart(2, '0');
  const mm = String(latestStartMin % 60).padStart(2, '0');
  return {
    shouldCheckCutoff: true,
    isHoliday: false,
    shiftStart: `${hh}:${mm}`,
    absentAfterMin: latestStartMin + graceMinutes
  };
}

async function executeReconciliation(options = {}) {
  const {
    orgKey,
    empKey: targetEmpKey = null,
    empKeys: targetEmpKeys = null,
    batchId: targetBatchId = null,
    startDate = null,
    endDate = null,
    year: contextYear = null,
    monthIdx: contextMonthIdx = null,
    includeProcessed = false,
    actor = 'System',
    tx: externalTx = null,
    notifyPunchIds = null
  } = options;

  const notifyPunchIdSet = new Set(
    Array.isArray(notifyPunchIds) ? notifyPunchIds.map((id) => String(id)) : []
  );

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
      SELECT r.id, r.matched_emp_key, r.punch_time, r.punch_type, r.device_status_code,
             r.verify_mode, r.device_id, r.device_sn, r.import_batch_id,
             COALESCE(d.location_name, 'HQ') AS location_name
      FROM raw_biometric_punches r
      LEFT JOIN biometric_devices d ON d.device_id = r.device_id
      WHERE r.org_key = $1
        AND r.matched_emp_key IS NOT NULL
        AND ${includeProcessed ? "r.processing_status IN ('pending', 'processed')" : "r.processing_status = 'pending'"}
    `;
    const punchParams = [orgKey];
    let pIdx = 2;

    if (targetEmpKey) {
      punchSql += ` AND r.matched_emp_key = $${pIdx++}`;
      punchParams.push(targetEmpKey);
    }
    if (Array.isArray(targetEmpKeys) && targetEmpKeys.length > 0) {
      punchSql += ` AND r.matched_emp_key = ANY($${pIdx++}::text[])`;
      punchParams.push(targetEmpKeys.map(String));
    }
    if (targetBatchId) {
      punchSql += ` AND r.import_batch_id = $${pIdx++}`;
      punchParams.push(targetBatchId);
    }
    if (startDate) {
      punchSql += ` AND (r.punch_time AT TIME ZONE 'Asia/Kolkata')::date >= $${pIdx++}::date`;
      punchParams.push(startDate);
    }
    if (endDate) {
      punchSql += ` AND (r.punch_time AT TIME ZONE 'Asia/Kolkata')::date <= $${pIdx++}::date`;
      punchParams.push(endDate);
    }

    punchSql += ' ORDER BY r.punch_time ASC FOR UPDATE OF r SKIP LOCKED';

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

    // 2. Pre-load employee metadata, authoritative organization shifts & multi-shift assignments
    // (Executed sequentially on tx to avoid concurrent client.query() deprecation in pg)
    const empRowsRes = await tx.query('SELECT emp_key, name, dept_name, loc, shift, is_dynamic_shift, assigned_shift_id, doj, extra_meta FROM org_employees WHERE org_key = $1', [orgKey]);
    const shiftsRes = await tx.query('SELECT * FROM org_shifts WHERE org_key = $1', [orgKey]);
    const empShiftsRes = await tx.query('SELECT emp_key, shift_id, slot_order, is_primary, applicable_days FROM employee_shifts WHERE org_key = $1 ORDER BY slot_order ASC', [orgKey]).catch(() => ({ rows: [] }));
    const holidaysRes = await tx.query("SELECT id, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, branch, is_active FROM org_holidays WHERE org_key = $1 AND is_active = TRUE", [orgKey]).catch(() => ({ rows: [] }));
    const exceptionsRes = await tx.query("SELECT id, name, TO_CHAR(exception_date, 'YYYY-MM-DD') AS exception_date, branch, exception_type, custom_start_time, custom_end_time, custom_required_hours, is_active FROM org_exception_days WHERE org_key = $1 AND is_active = TRUE", [orgKey]).catch(() => ({ rows: [] }));
    const orgHolidays = holidaysRes.rows || [];
    const orgExceptions = exceptionsRes.rows || [];
    const empMetaMap = new Map();
    for (const er of (empRowsRes.rows || [])) {
      empMetaMap.set(er.emp_key, er);
    }
    const shiftsMap = new Map();
    for (const s of (shiftsRes.rows || [])) {
      shiftsMap.set(s.shift_id, s);
    }
    const empShiftsMap = new Map();
    for (const es of (empShiftsRes.rows || [])) {
      if (!empShiftsMap.has(es.emp_key)) empShiftsMap.set(es.emp_key, []);
      empShiftsMap.get(es.emp_key).push(es);
    }

    // Helper: Resolve intended attendance date (handles overnight shifts where morning OUT belongs to previous day)
    const resolveAttendanceDateForPunch = (empKey, ist) => {
      const prevUtc = new Date(Date.UTC(ist.year, ist.monthIdx, ist.dayNum - 1));
      const prevYear = prevUtc.getUTCFullYear();
      const prevMonthIdx = prevUtc.getUTCMonth();
      const prevDayNum = prevUtc.getUTCDate();
      const prevDateStr = `${prevYear}-${String(prevMonthIdx + 1).padStart(2, '0')}-${String(prevDayNum).padStart(2, '0')}`;
      const prevDow = prevUtc.getUTCDay();

      const prevShift = resolveEmployeeShiftForDate({
        dayOfWeek: prevDow,
        empMeta: empMetaMap.get(empKey) || {},
        empShiftsList: empShiftsMap.get(empKey) || [],
        shiftsMap
      });

      if (prevShift && prevShift.start_time && prevShift.end_time) {
        const sMin = parseTimeToMinutes(prevShift.start_time);
        const eMin = parseTimeToMinutes(prevShift.end_time);
        const pMin = ist.hours * 60 + ist.minutes;
        // Overnight shift: end < start; morning punch within 4h after shift end and before next shift's window
        if (eMin < sMin && pMin <= eMin + 240 && pMin < sMin - 120) {
          return { year: prevYear, monthIdx: prevMonthIdx, dayNum: prevDayNum, dateStr: prevDateStr };
        }
      }
      return { year: ist.year, monthIdx: ist.monthIdx, dayNum: ist.dayNum, dateStr: ist.dateStr };
    };

    // 3. Identify the employee keys and attendance date ranges involved
    const affectedEmpKeys = new Set();
    const affectedDates = new Set();
    const processedPunchIds = [];
    const empMonthMap = new Map(); // key: `${empKey}::${year}::${monthIdx}`

    for (const row of rawRows) {
      processedPunchIds.push(row.id);
      affectedEmpKeys.add(row.matched_emp_key);
      const ist = toIstComponents(row.punch_time);
      const attDate = resolveAttendanceDateForPunch(row.matched_emp_key, ist);
      affectedDates.add(ist.dateStr);
      affectedDates.add(attDate.dateStr);
      // Also include next calendar day in case an overnight shift's morning OUT was already processed
      const nextUtc = new Date(Date.UTC(attDate.year, attDate.monthIdx, attDate.dayNum + 1));
      const nextStr = `${nextUtc.getUTCFullYear()}-${String(nextUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(nextUtc.getUTCDate()).padStart(2, '0')}`;
      affectedDates.add(nextStr);

      const groupKey = `${row.matched_emp_key}::${attDate.year}::${attDate.monthIdx}`;
      if (!empMonthMap.has(groupKey)) {
        empMonthMap.set(groupKey, {
          empKey: row.matched_emp_key,
          year: attDate.year,
          monthIdx: attDate.monthIdx,
          days: new Map() // dayNum -> array of punches
        });
      }

      const monthBucket = empMonthMap.get(groupKey);
      if (!monthBucket.days.has(attDate.dayNum)) {
        monthBucket.days.set(attDate.dayNum, []);
      }

      monthBucket.days.get(attDate.dayNum).push({
        id: row.id,
        punchTime: row.punch_time,
        timeStr: ist.timeStr,
        punchType: row.punch_type,
        deviceStatusCode: row.device_status_code,
        deviceSn: row.device_sn || 'DEFAULT_DEVICE',
        location: row.location_name || 'HQ'
      });
    }

    // Ensure employees with 0 punches in the target current month still get blank past days evaluated
    const allZeroPunchTargetKeys = (Array.isArray(targetEmpKeys) && targetEmpKeys.length > 0)
      ? targetEmpKeys
      : Array.from(empMetaMap.keys());
    const refDateStr = endDate || formatDateIso(getIstToday());
    const [eY, eM] = String(refDateStr).split('-').map(Number);
    if (eY && eM && allZeroPunchTargetKeys.length > 0) {
      const targetMIdx = eM - 1;
      for (const ek of allZeroPunchTargetKeys) {
        const gKey = `${ek}::${eY}::${targetMIdx}`;
        if (!empMonthMap.has(gKey)) {
          empMonthMap.set(gKey, {
            empKey: ek,
            year: eY,
            monthIdx: targetMIdx,
            days: new Map()
          });
        }
      }
    }

    // 4. Same-Day & Overnight Multi-Punch Resolution:
    // Gather any previously processed punches for the same employees on the affected dates.
    const empKeysArray = Array.from(affectedEmpKeys);
    const datesArray = Array.from(affectedDates);

    if (empKeysArray.length > 0 && datesArray.length > 0) {
      const existingPunchesRes = await tx.query(
        `SELECT r.id, r.matched_emp_key, r.punch_time, r.punch_type, r.device_status_code,
                r.device_sn, COALESCE(d.location_name, 'HQ') AS location_name
         FROM raw_biometric_punches r
         LEFT JOIN biometric_devices d ON d.device_id = r.device_id
         WHERE r.org_key = $1
           AND r.matched_emp_key = ANY($2::text[])
           AND (r.punch_time AT TIME ZONE 'Asia/Kolkata')::date = ANY($3::date[])
           AND r.processing_status = 'processed'
         ORDER BY r.punch_time ASC`,
        [orgKey, empKeysArray, datesArray]
      );

      for (const row of existingPunchesRes.rows || []) {
        const ist = toIstComponents(row.punch_time);
        const attDate = resolveAttendanceDateForPunch(row.matched_emp_key, ist);
        const groupKey = `${row.matched_emp_key}::${attDate.year}::${attDate.monthIdx}`;
        if (empMonthMap.has(groupKey)) {
          const monthBucket = empMonthMap.get(groupKey);
          if (monthBucket.days.has(attDate.dayNum)) {
            const existingDayPunches = monthBucket.days.get(attDate.dayNum);
            const alreadyPresent = existingDayPunches.some(p => String(p.id) === String(row.id));
            if (!alreadyPresent) {
              existingDayPunches.push({
                id: row.id,
                punchTime: row.punch_time,
                timeStr: ist.timeStr,
                punchType: row.punch_type,
                deviceStatusCode: row.device_status_code,
                deviceSn: row.device_sn || 'DEFAULT_DEVICE',
                location: row.location_name || 'HQ'
              });
              existingDayPunches.sort((a, b) => new Date(a.punchTime) - new Date(b.punchTime));
            }
          }
        }
      }
    }

    let totalLockedDaysSkipped = 0;
    let employeesUpdatedCount = 0;
    const affectedMonths = [];
    const punchNotificationEvents = [];

    // 5. Process each employee month bucket
    for (const monthBucket of empMonthMap.values()) {
      const { empKey, year: bYear, monthIdx: bMonthIdx, days: daysMap } = monthBucket;
      const empMeta = empMetaMap.get(empKey) || {};
      const deptName = empMeta.dept_name || '';
      const empShiftsList = empShiftsMap.get(empKey) || [];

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
        const dayOfWeek = new Date(Date.UTC(bYear, bMonthIdx, dayNum)).getUTCDay();
        const isSunday = dayOfWeek === 0;
        const dateStr = `${bYear}-${String(bMonthIdx + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;

        // Joining Date (DOJ) protection: never mark attendance prior to employee joining date
        if (isDateBeforeDoj(dateStr, empMeta.doj)) {
          continue;
        }

        // Software Active/Exit control (Option 1): post-exit punches stay in raw ledger,
        // never mark Present/Late or emit notifications once Left Date has passed.
        if (isDateAfterExit(dateStr, empMeta)) {
          const existingDayCode = String(existingDays[dStr] || '').trim().toUpperCase();
          const existingDetail = existingDetails[dStr] || null;
          if (!existingDetail?.is_manual && !PROTECTED_CODES.has(existingDayCode)) {
            incomingDays[dStr] = 'LEFT';
            incomingDetails[dStr] = {
              status: 'LEFT',
              inTime: '',
              outTime: '',
              duration: '',
              shortfallMin: 0,
              leftDate: getEmployeeLeftDateIso(empMeta) || ''
            };
          }
          continue;
        }

        const firstInMin = (dayPunches && dayPunches.length > 0 && dayPunches[0].timeStr)
          ? parseTimeToMinutes(dayPunches[0].timeStr)
          : null;

        const baseShift = resolveEmployeeShiftForDate({
          dayOfWeek,
          empMeta,
          empShiftsList,
          shiftsMap,
          inMinutes: firstInMin
        });

        const holEx = resolveHolidayAndExceptionForDate({
          dateStr,
          empBranch: empMeta.loc || '',
          holidays: orgHolidays,
          exceptions: orgExceptions,
          baseShift
        });

        const existingDayCode = existingDays[dStr] || '';
        const existingDetail = existingDetails[dStr] || null;
        const effectiveExistingCode = (holEx.isSpecialWorkingDay && (existingDayCode === 'WO' || existingDayCode === 'H'))
          ? ''
          : existingDayCode;

        const result = reconcileDayPunches({
          punches: dayPunches,
          rules,
          deptName,
          empShift: holEx.effectiveShift,
          existingDayCode: effectiveExistingCode,
          existingDetail,
          isSunday: holEx.isSpecialWorkingDay ? false : isSunday,
          isHoliday: holEx.isHoliday
        });

        incomingDays[dStr] = result.code;
        incomingDetails[dStr] = result.detail;

        if (
          notifyPunchIdSet.size > 0 &&
          !(existingRow && existingRow.is_locked) &&
          !isDateOlderThanLockWindow(bYear, bMonthIdx, dayNum) &&
          Array.isArray(dayPunches) &&
          dayPunches.length > 0
        ) {
          const sortedPunches = [...dayPunches].sort((a, b) => new Date(a.punchTime) - new Date(b.punchTime));
          const firstPunch = sortedPunches[0];
          const lastPunch = sortedPunches[sortedPunches.length - 1];

          if (notifyPunchIdSet.has(String(firstPunch.id))) {
            punchNotificationEvents.push({
              rawPunchId: firstPunch.id,
              empKey,
              empName: empMeta.name || '',
              attendanceDate: dateStr,
              direction: 'in',
              punchTimeIso: firstPunch.punchTime,
              timeStr: firstPunch.timeStr || '',
              location: firstPunch.location || ''
            });
          }

          // Only emit OUT when reconciliation confirms a valid non-single-punch OUT (>= 15m span)
          // and only for the latest punch of the attendance day (ignoring intermediate 2nd/3rd punches in batches).
          const hasValidOut = Boolean(result && result.detail && !result.detail.singlePunch && result.detail.outTime);
          if (
            hasValidOut &&
            String(lastPunch.id) !== String(firstPunch.id) &&
            notifyPunchIdSet.has(String(lastPunch.id))
          ) {
            punchNotificationEvents.push({
              rawPunchId: lastPunch.id,
              empKey,
              empName: empMeta.name || '',
              attendanceDate: dateStr,
              direction: 'out',
              punchTimeIso: lastPunch.punchTime,
              timeStr: lastPunch.timeStr || '',
              location: lastPunch.location || ''
            });
          }
        }
      }

      // Fill blank past working days (0 punches, no existing status, on/after DOJ, on/before Left Date)
      const istTodayIso = formatDateIso(getIstToday());
      const empInactive = isEmployeeInactive(empMeta);
      const empLeftIso = getEmployeeLeftDateIso(empMeta);
      for (let d = 1; d <= daysInMonth; d++) {
        const dStr = String(d);
        if (daysMap.has(d)) continue;
        const dIso = `${bYear}-${String(bMonthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        if (isDateAfterExit(dIso, empMeta)) {
          if (!(existingRow && existingRow.is_locked) && !isDateOlderThanLockWindow(bYear, bMonthIdx, d)) {
            const exC = String(existingDays[dStr] || '').trim().toUpperCase();
            const exD = existingDetails[dStr] || null;
            if (!exD?.is_manual && !PROTECTED_CODES.has(exC)) {
              incomingDays[dStr] = 'LEFT';
              incomingDetails[dStr] = { status: 'LEFT', inTime: '', outTime: '', duration: '', shortfallMin: 0, leftDate: empLeftIso || '' };
            }
          }
          continue;
        }
        if (empInactive && !empLeftIso) {
          continue;
        }
        if (existingDays[dStr] && String(existingDays[dStr]).trim() !== '') continue;
        if (dIso < istTodayIso && !isDateBeforeDoj(dIso, empMeta.doj)) {
          incomingDays[dStr] = 'A';
          incomingDetails[dStr] = { status: 'A', inTime: '', outTime: '', duration: '', shortfallMin: 0 };
        } else if (
          dIso === istTodayIso &&
          !isDateBeforeDoj(dIso, empMeta.doj) &&
          !isDateAfterExit(dIso, empMeta) &&
          !(isEmployeeInactive(empMeta) && !getEmployeeLeftDateIso(empMeta))
        ) {
          const prevDetail = (existingDetails && existingDetails[dStr]) || null;
          const isSkipDetail = Boolean(
            prevDetail && (
              prevDetail.is_manual ||
              prevDetail.approved_cr ||
              prevDetail.cleared ||
              prevDetail.inTime ||
              prevDetail.outTime ||
              prevDetail.singlePunch ||
              Number(prevDetail.punchCount || 0) > 0
            )
          );
          if (!isSkipDetail) {
            const istNow = toIstComponents(new Date());
            const istNowMinutes = istNow.hours * 60 + istNow.minutes;
            const dayOfWeek = new Date(Date.UTC(bYear, bMonthIdx, parseInt(dStr, 10))).getUTCDay();
            const cutoff = resolveTodayAbsentCutoff({
              dateStr: dIso,
              dayOfWeek,
              empMeta,
              empShiftsList,
              shiftsMap,
              orgHolidays,
              orgExceptions,
              graceMinutes: 60
            });
            if (cutoff.shouldCheckCutoff && istNowMinutes >= cutoff.absentAfterMin) {
              incomingDays[dStr] = 'A';
              incomingDetails[dStr] = {
                status: 'A',
                autoAbsentShiftMissed: true,
                shiftStart: cutoff.shiftStart,
                cutoffMinutes: 60,
                inTime: '',
                outTime: '',
                duration: '',
                shortfallMin: 0
              };
            }
          }
        }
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

      // Clear stale unlocked pre-DOJ entries and enforce post-exit / reinstate cleanup
      if (!mergeResult.isLocked) {
        for (let d = 1; d <= daysInMonth; d++) {
          if (isDateOlderThanLockWindow(bYear, bMonthIdx, d)) continue;
          const dStr = String(d);
          const dIso = `${bYear}-${String(bMonthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
          if (empMeta.doj && isDateBeforeDoj(dIso, empMeta.doj)) {
            delete mergeResult.days[dStr];
            if (mergeResult.dayDetails) delete mergeResult.dayDetails[dStr];
            continue;
          }
          const rawCode = String(mergeResult.days[dStr] || '').trim().toUpperCase();
          const dDet = mergeResult.dayDetails ? mergeResult.dayDetails[dStr] : null;
          const isManualProt = Boolean(dDet?.is_manual || dDet?.approved_cr) || PROTECTED_CODES.has(rawCode);
          if (isDateAfterExit(dIso, empMeta) && !isManualProt) {
            mergeResult.days[dStr] = 'LEFT';
            if (mergeResult.dayDetails) {
              mergeResult.dayDetails[dStr] = { status: 'LEFT', inTime: '', outTime: '', duration: '', shortfallMin: 0, leftDate: empLeftIso || '' };
            }
          } else if ((!empInactive || (empLeftIso && dIso < empLeftIso)) && rawCode === 'LEFT') {
            delete mergeResult.days[dStr];
            if (mergeResult.dayDetails) delete mergeResult.dayDetails[dStr];
          }
        }
      }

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
      affectedMonths,
      punchNotificationEvents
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
        resource: 'attendance',
        orgKey: result.orgKey,
        timestamp: Date.now()
      });
    } catch (wsErr) {
      console.error('[reconciliation-service] Real-time broadcast notification error:', wsErr);
    }
  }

  // Asynchronous, isolated PWA Web Push punch notification (only when caller provided newly inserted push IDs)
  if (!externalTx && result && result.ok && Array.isArray(result.punchNotificationEvents) && result.punchNotificationEvents.length > 0) {
    setImmediate(() => {
      notifyEmployeePunchEvents({
        orgKey: result.orgKey,
        events: result.punchNotificationEvents
      }).catch((pushErr) => {
        console.error('[reconciliation-service] Async punch Web Push error:', pushErr);
      });
    });
  }

  // Asynchronous automatic criteria notifications (Delayed / Immediate / Scheduled)
  if (!externalTx && result && result.ok && result.reconciledPunches > 0) {
    setImmediate(() => {
      triggerAutoCriteriaAfterReconcile({ orgKey: result.orgKey }).catch((critErr) => {
        console.error('[reconciliation-service] Auto criteria trigger error:', critErr);
      });
      triggerWhatsAppAutoCriteriaAfterReconcile({ orgKey: result.orgKey }).catch((waErr) => {
        console.error('[reconciliation-service] Auto WhatsApp trigger error:', waErr);
      });
    });
  }

  return result;
}

/**
 * Re-run reconciliation over an employee's persisted attendance history so every
 * Late / Early-Going / worked-hours code is judged against the shift that applies
 * to that date.
 *
 * Used whenever a shift is (re)assigned or a shift's timings/grace are edited:
 * without this, already-reconciled days keep codes computed from the previous
 * shift and the roster shows timings that do not match the assigned shift.
 *
 * @param {Object} options
 * @param {string} options.orgKey
 * @param {string[]} options.empKeys
 * @param {string} [options.actor='ShiftUpdate']
 * @param {number} [options.maxLookbackMonths=13] - Hard bound on how far back to replay
 * @returns {Promise<Object|null>}
 */
async function reconcileEmployeeAttendanceHistory({ orgKey, empKeys = [], actor = 'ShiftUpdate', maxLookbackMonths = 13, effectiveFromToday = false } = {}) {
  const keys = (Array.isArray(empKeys) ? empKeys : [empKeys]).map(String).filter(Boolean);
  if (!orgKey || keys.length === 0) return null;
  if (getDatabaseMode() !== 'postgres') return null;
  const dbInfo = getSanitizedDbInfo();
  if (!dbInfo.configured) return null;

  const ist = getIstToday();
  const todayIso = formatDateIso(ist);
  let startIso = null;

  if (effectiveFromToday) {
    startIso = todayIso;
  } else {
    try {
      const row = await pgQueryOne(
        `SELECT TO_CHAR(MIN(make_date(year, month_idx + 1, 1)), 'YYYY-MM-DD') AS start_date
           FROM attendance_monthly
          WHERE org_key = $1 AND emp_key = ANY($2::text[])`,
        [orgKey, keys]
      );
      startIso = row && row.start_date ? String(row.start_date) : null;
    } catch {
      startIso = null;
    }

    // Fall back to the current month when no attendance history exists yet.
    if (!startIso || startIso > todayIso) {
      startIso = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-01`;
    }

    // Bound the replay window: a shift change must not turn one request into years of
    // recomputation (serverless timeout), while still covering the periods the UI shows.
    const floor = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - Math.max(1, maxLookbackMonths) + 1, 1));
    const floorIso = `${floor.getUTCFullYear()}-${String(floor.getUTCMonth() + 1).padStart(2, '0')}-01`;
    if (startIso < floorIso) startIso = floorIso;
  }

  return executeReconciliation({
    orgKey,
    empKeys: keys,
    startDate: startIso,
    endDate: todayIso,
    includeProcessed: true,
    actor
  });
}

/**
 * Synchronize unlocked attendance_monthly rows when an employee's Active/Left status
 * changes, covering both employees with zero punches and those with historical punches.
 */
async function syncEmployeeExitAttendance({ orgKey, empKey, actor = 'EmployeeStatusUpdate' } = {}) {
  if (!orgKey || !empKey) return null;
  if (getDatabaseMode() !== 'postgres' || !getSanitizedDbInfo().configured) return null;

  await pgTransaction(async (tx) => {
    const empMeta = await tx.query(
      'SELECT emp_key, doj, extra_meta FROM org_employees WHERE org_key = $1 AND emp_key = $2 LIMIT 1',
      [orgKey, empKey]
    ).then(r => r.rows?.[0] || null);
    if (!empMeta) return;

    const rules = await getOrgAttendanceRules(orgKey);
    const monthsRes = await tx.query(
      `SELECT year, month_idx, days, day_details, is_locked
         FROM attendance_monthly
        WHERE org_key = $1 AND emp_key = $2 AND is_locked = FALSE
        FOR UPDATE`,
      [orgKey, empKey]
    );

    for (const row of (monthsRes.rows || [])) {
      const daysInMonth = new Date(Date.UTC(row.year, row.month_idx + 1, 0)).getUTCDate();
      const upd = applyExitBoundaryToMonthRow({
        year: row.year,
        monthIdx: row.month_idx,
        daysInMonth,
        existingRow: row,
        empMeta
      });
      if (!upd.changed) continue;
      const stats = recomputeMonthlyStats(upd.days, upd.dayDetails, rules, daysInMonth);
      await tx.query(
        `UPDATE attendance_monthly
            SET days = $1::jsonb, day_details = $2::jsonb, stats = $3::jsonb, updated_at = NOW()
          WHERE org_key = $4 AND emp_key = $5 AND year = $6 AND month_idx = $7`,
        [JSON.stringify(upd.days), JSON.stringify(upd.dayDetails), JSON.stringify(stats), orgKey, empKey, row.year, row.month_idx]
      );
    }
  });

  return reconcileEmployeeAttendanceHistory({
    orgKey,
    empKeys: [empKey],
    actor,
    effectiveFromToday: false
  });
}

module.exports = {
  executeReconciliation,
  reconcileEmployeeAttendanceHistory,
  syncEmployeeExitAttendance,
  isDateBeforeDoj,
  normalizeDojIso
};
