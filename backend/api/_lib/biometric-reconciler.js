/**
 * Biometric Punch Reconciler Engine
 *
 * Implements Master Step 5.3:
 * - Pairs raw biometric punch events into daily attendance records.
 * - Earliest punch of the day = IN time; Latest punch = OUT time.
 * - Single punch = 'MP' (Missing Punch).
 * - Multi-punch collapsing: preserves intermediate punches in immutable raw ledger.
 * - Evaluates late arrival and early departure with configurable grace waiving.
 * - Evaluates working hour duration against full-day (7.5h) and half-day (4.0h) thresholds.
 * - Evaluates overtime buffer (60m) and 30-minute block rounding.
 * - Protects manual overrides (FILD, FLEX, SL, CL, approved CRs) and 14-day locked records.
 * - Protects Sundays (WO) and Gazetted Holidays (H).
 * - Full parity with frontend attendanceCalculations.js and payslipEngine.js.
 */

const PROTECTED_CODES = new Set(['FILD', 'FLEX', 'SL', 'CL', 'PL', 'EL', 'L', 'LEAVE', 'HDL', 'CO', 'OD', 'ML', 'HL']);

/**
 * Convert a Date or TIMESTAMPTZ to India Standard Time (IST, UTC+05:30) components.
 *
 * @param {Date|string} dateInput
 * @returns {{ dateStr: string, timeStr: string, year: number, monthIdx: number, dayNum: number, hours: number, minutes: number, seconds: number }}
 */
function toIstComponents(dateInput) {
  const d = new Date(dateInput);
  // Add 5 hours 30 minutes to UTC epoch
  const istMs = d.getTime() + (330 * 60 * 1000);
  const istDate = new Date(istMs);

  const year = istDate.getUTCFullYear();
  const monthIdx = istDate.getUTCMonth(); // 0-indexed
  const dayNum = istDate.getUTCDate();
  const hours = istDate.getUTCHours();
  const minutes = istDate.getUTCMinutes();
  const seconds = istDate.getUTCSeconds();

  const mm = String(monthIdx + 1).padStart(2, '0');
  const dd = String(dayNum).padStart(2, '0');
  const hh = String(hours).padStart(2, '0');
  const mi = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  const dateStr = `${year}-${mm}-${dd}`;
  const timeStr = `${hh}:${mi}`;

  return {
    dateStr,
    timeStr,
    year,
    monthIdx,
    dayNum,
    hours,
    minutes,
    seconds
  };
}

/**
 * Parse "HH:MM" string into total minutes from midnight.
 *
 * @param {string} timeStr
 * @returns {number}
 */
function parseTimeToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return 0;
  const parts = timeStr.trim().split(':').map(Number);
  const h = isNaN(parts[0]) ? 0 : parts[0];
  const m = isNaN(parts[1]) ? 0 : parts[1];
  return h * 60 + m;
}

/**
 * Format total minutes into "HH:MM" duration string.
 *
 * @param {number} totalMinutes
 * @returns {string}
 */
function formatMinutesToDuration(totalMinutes) {
  const positive = Math.max(0, totalMinutes);
  const h = String(Math.floor(positive / 60)).padStart(2, '0');
  const m = String(positive % 60).padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * Resolve Absent / Half-Day / Full-Day minute thresholds for a shift length,
 * honoring per-shift-duration overrides in rules.shiftHourThresholds first
 * and falling back dynamically to global rules. Unifies Absent & Half-Day
 * cutoffs so no gap exists if halfDayMinHours > absentCeilingHours.
 */
function resolveDurationThresholdsMin(rules = {}, requiredMinutes = 0) {
  const toPosNum = (v) => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return (Number.isFinite(n) && n > 0) ? n : null;
  };

  let override = null;
  const map = rules && rules.shiftHourThresholds && typeof rules.shiftHourThresholds === 'object'
    ? rules.shiftHourThresholds
    : null;
  if (map && requiredMinutes > 0) {
    const hrs = Math.round((requiredMinutes / 60) * 100) / 100;
    for (const k of [String(hrs), `${hrs}h`]) {
      if (map[k] && typeof map[k] === 'object') {
        override = map[k];
        break;
      }
    }
  }

  const absentCeilingHours = toPosNum(override?.absentCeilingHours) ?? toPosNum(rules?.absentCeilingHours) ?? 4.0;
  const halfDayMinHours = toPosNum(override?.halfDayMinHours) ?? toPosNum(rules?.halfDayMinHours) ?? absentCeilingHours;
  const fullDayMinHours = toPosNum(override?.fullDayMinHours) ?? toPosNum(rules?.fullDayMinHours ?? rules?.fullDayHours) ?? 7.5;

  const rawAbsentMin = Math.round(absentCeilingHours * 60);
  const rawHalfMin = Math.round(halfDayMinHours * 60);
  const rawFullMin = Math.round(fullDayMinHours * 60);

  const fullDayMin = requiredMinutes > 0 ? Math.min(rawFullMin, requiredMinutes) : rawFullMin;
  const effectiveHalfStartMin = Math.max(rawAbsentMin, rawHalfMin);
  const absentCeilingMin = Math.min(effectiveHalfStartMin, fullDayMin);

  return {
    absentCeilingHours,
    halfDayMinHours,
    fullDayMinHours,
    absentCeilingMin,
    halfDayMin: absentCeilingMin,
    fullDayMin
  };
}

/**
 * Apply threshold-based punctuality grace without deducting grace from totals.
 * Within grace (1..graceMinutes): waived to 0 (Present).
 * Past grace (> graceMinutes): full rawMinutes retained.
 */
function applyThresholdGrace(rawMinutes, graceMinutes, waiveUnder = true) {
  const raw = Math.max(0, Number(rawMinutes) || 0);
  if (raw === 0) return { effectiveMinutes: 0, waived: false };
  const grace = Math.max(0, Number(graceMinutes) || 0);
  if (waiveUnder && raw <= grace) {
    return { effectiveMinutes: 0, waived: true };
  }
  return { effectiveMinutes: raw, waived: false };
}

/**
 * Reconcile a day's raw punches for an employee against organizational rules.
 *
 * @param {Object} params
 * @param {Array<Object>} params.punches - Chronologically sorted punches for the day
 * @param {Object} params.rules - Active organizational attendance rules
 * @param {string} [params.deptName] - Employee department name (for shift overrides)
 * @param {string} [params.existingDayCode] - Existing attendance code in database
 * @param {Object} [params.existingDetail] - Existing day details in database
 * @param {boolean} [params.isSunday=false] - Whether the day is a Sunday
 * @param {boolean} [params.isHoliday=false] - Whether the day is a gazetted holiday
 * @returns {{ code: string, detail: Object }}
 */
function reconcileDayPunches({
  punches = [],
  rules = {},
  deptName = '',
  empShift = null,
  existingDayCode = '',
  existingDetail = null,
  isSunday = false,
  isHoliday = false,
  isPastDay = false
}) {
  const cleanExistingCode = String(existingDayCode || '').trim().toUpperCase();

  // 1. Manual Override Protection: If supervisor/admin manually marked FILD, FLEX, SL, CL etc.
  const isProtectedCode = PROTECTED_CODES.has(cleanExistingCode) ||
    cleanExistingCode.startsWith('FILD') ||
    cleanExistingCode.startsWith('FLEX') ||
    Boolean(existingDetail && (existingDetail.is_manual || existingDetail.approved_cr));

  // Determine shift timings strictly from the employee's explicitly assigned shift (no dept/default/fallback shift).
  const shiftStartStr = (empShift && (empShift.start_time || empShift.startTime)) || '';
  const shiftEndStr = (empShift && (empShift.end_time || empShift.endTime)) || '';
  const hasAssignedShift = Boolean(shiftStartStr && shiftEndStr);

  const shiftStartMin = hasAssignedShift ? parseTimeToMinutes(shiftStartStr) : null;
  const shiftEndMin = hasAssignedShift ? parseTimeToMinutes(shiftEndStr) : null;

  // Dynamic Total Required Hours = (Shift End Time - Shift Start Time)
  const requiredMinutes = (shiftStartMin !== null && shiftEndMin !== null)
    ? (shiftEndMin > shiftStartMin ? (shiftEndMin - shiftStartMin) : ((1440 - shiftStartMin) + shiftEndMin))
    : 0;
  const requiredHours = Math.round((requiredMinutes / 60) * 100) / 100;

  const breakMinutes = parseInt((empShift && (empShift.break_minutes ?? empShift.breakMinutes)) ?? rules.lunchBreakMinutes ?? 60, 10);
  const breakPolicy = String((empShift && (empShift.break_policy || empShift.breakPolicy)) || 'inclusive').toLowerCase().trim();

  const lateGrace = (typeof rules.lateGraceMinutes === 'number')
    ? rules.lateGraceMinutes
    : ((empShift && (empShift.grace_minutes !== undefined || empShift.graceMinutes !== undefined))
        ? parseInt(empShift.grace_minutes ?? empShift.graceMinutes, 10)
        : 5);
  const earlyGrace = (typeof rules.earlyGraceMinutes === 'number')
    ? rules.earlyGraceMinutes
    : ((empShift && (empShift.early_grace_minutes !== undefined || empShift.earlyGraceMinutes !== undefined || empShift.grace_minutes !== undefined))
        ? parseInt(empShift.early_grace_minutes ?? empShift.earlyGraceMinutes ?? empShift.grace_minutes, 10)
        : 5);
  const waiveUnder = rules.waiveGraceUnderThreshold !== false;

  // Dynamic thresholds from Rules (per-shift-length overrides first, else global rules)
  const { absentCeilingMin, fullDayMin } = resolveDurationThresholdsMin(rules, requiredMinutes);
  const otBuffer = (typeof rules.overtimeBufferMinutes === 'number') ? rules.overtimeBufferMinutes : 60;
  const otRounding = (typeof rules.otRoundingMinutes === 'number') ? rules.otRoundingMinutes : 30;

  // 2. Zero-Punch Case
  if (!punches || punches.length === 0) {
    if (isProtectedCode) {
      return { code: cleanExistingCode, detail: existingDetail || { status: cleanExistingCode } };
    }
    if (isHoliday || cleanExistingCode === 'H' || cleanExistingCode === 'HMS') {
      return { code: 'H', detail: { status: 'H' } };
    }
    // Weekly off is honored only when explicitly marked as WO/SWO (Sunday is a working day)
    if (cleanExistingCode === 'WO' || cleanExistingCode === 'SWO') {
      return { code: cleanExistingCode, detail: { status: cleanExistingCode } };
    }
    // Return existing code if set, else 'A'
    const finalCode = cleanExistingCode || 'A';
    return { code: finalCode, detail: { status: finalCode, inTime: '', outTime: '', duration: '', shortfallMin: requiredMinutes } };
  }

  // 3. Extract First Punch (IN) and Last Punch (OUT)
  const firstPunch = punches[0];
  const lastPunch = punches[punches.length - 1];

  const inTime = firstPunch.timeStr;
  const inMinutes = parseTimeToMinutes(inTime);

  const inLocation = firstPunch.location || firstPunch.locationName || 'HQ';
  const inDeviceSn = firstPunch.deviceSn || 'DEFAULT_DEVICE';

  // 4. Single Punch Case (or repeated double-tap within configured duplicate window with no separate OUT punch)
  const dupWindowMin = Math.max(1, Math.min(60, Number(rules?.duplicatePunchMinutes ?? 15) || 15));
  const firstMs = firstPunch.punchTime ? new Date(firstPunch.punchTime).getTime() : null;
  const lastMs = lastPunch.punchTime ? new Date(lastPunch.punchTime).getTime() : null;
  const punchSpanMin = (firstMs && lastMs && !isNaN(firstMs) && !isNaN(lastMs))
    ? Math.abs(lastMs - firstMs) / 60000
    : Math.abs(parseTimeToMinutes(lastPunch.timeStr) - inMinutes);
  const isSinglePunch = punches.length === 1 || (firstPunch.timeStr === lastPunch.timeStr) || (punchSpanMin < dupWindowMin);

  if (isSinglePunch) {
    // During today's active day, apply the temporary Single Punch Policy (e.g. 'P') until punch-out arrives.
    // Once the day is over (past day with still only 1 punch), apply singlePunchPastDayPolicy (default 'MP').
    let resolvedSingleCode = 'MP';
    if (isPastDay) {
      const pastPolicy = String(rules?.singlePunchPastDayPolicy || 'MP').trim().toUpperCase();
      resolvedSingleCode = ['P', 'HD', 'A', 'MP'].includes(pastPolicy) ? pastPolicy : 'MP';
    } else {
      const shiftId = empShift?.shift_id || empShift?.shiftId || '';
      const byShift = rules?.singlePunchPolicyByShift && shiftId ? rules.singlePunchPolicyByShift[shiftId] : null;
      const byBranch = rules?.singlePunchPolicyByBranch && inLocation ? rules.singlePunchPolicyByBranch[inLocation] : null;
      const configuredPolicy = String(byShift || byBranch || rules?.singlePunchPolicy || 'MP').trim().toUpperCase();
      resolvedSingleCode = ['P', 'HD', 'A', 'MP'].includes(configuredPolicy) ? configuredPolicy : 'MP';
    }

    let dayCode = resolvedSingleCode;
    if (isProtectedCode) {
      dayCode = cleanExistingCode;
    } else if (isHoliday) {
      dayCode = 'H';
    }

    const detail = {
      inTime,
      outTime: null,
      inLocation,
      outLocation: null,
      inDeviceSn,
      outDeviceSn: null,
      isCrossLocation: false,
      punchLocations: punches.map(p => ({ time: p.timeStr, loc: p.location || 'HQ', sn: p.deviceSn || '' })),
      duration: '',
      totDuration: '',
      elapsedMinutes: 0,
      netWorkingMinutes: 0,
      requiredMinutes,
      shortfallMin: requiredMinutes,
      lateMin: 0,
      earlyMin: 0,
      otMin: 0,
      status: dayCode,
      isLateWaived: false,
      isEarlyWaived: false,
      singlePunch: true,
      punchCount: punches.length,
      shiftInfo: {
        shiftId: empShift?.shift_id || empShift?.shiftId || 'shift_general',
        name: empShift?.name || 'Standard',
        start: shiftStartStr,
        end: shiftEndStr,
        requiredHours,
        graceMinutes: lateGrace,
        earlyGraceMinutes: earlyGrace,
        breakMinutes,
        breakPolicy
      }
    };

    return { code: dayCode, detail };
  }

  // 5. Normal Dual/Multi-Punch Case (2+ distinct punches)
  const outTime = lastPunch.timeStr;
  const outMinutes = parseTimeToMinutes(outTime);
  const outLocation = lastPunch.location || lastPunch.locationName || 'HQ';
  const outDeviceSn = lastPunch.deviceSn || 'DEFAULT_DEVICE';

  // Support overnight shifts if shift ends past midnight or outMinutes < inMinutes
  let elapsedMinutes = outMinutes - inMinutes;
  if (elapsedMinutes < 0 || (hasAssignedShift && shiftEndMin < shiftStartMin && outMinutes < shiftStartMin)) {
    elapsedMinutes = (outMinutes + 1440) - inMinutes;
  }
  elapsedMinutes = Math.max(0, elapsedMinutes);
  const duration = formatMinutesToDuration(elapsedMinutes);

  // Compute Net Working Duration based on Shift Break Policy
  const netWorkingMinutes = breakPolicy === 'exclusive'
    ? Math.max(0, elapsedMinutes - breakMinutes)
    : elapsedMinutes;

  // Working Duration Shortfall against assigned shift required duration (0 if no shift assigned)
  const durationDiff = hasAssignedShift ? (netWorkingMinutes - requiredMinutes) : 0;
  const shortfallMin = (hasAssignedShift && durationDiff < 0) ? Math.abs(durationDiff) : 0;

  // If no shift is assigned by admin, do not apply any default shift or LT/EG penalties
  if (!hasAssignedShift) {
    let dayCode = 'P';
    if (isProtectedCode) dayCode = cleanExistingCode;
    else if (isHoliday) dayCode = 'H';
    const isCrossLocation = Boolean(inLocation && outLocation && inLocation.toLowerCase() !== outLocation.toLowerCase());
    return {
      code: dayCode,
      detail: {
        inTime,
        outTime,
        inLocation,
        outLocation,
        inDeviceSn,
        outDeviceSn,
        isCrossLocation,
        punchLocations: punches.map(p => ({ time: p.timeStr, loc: p.location || 'HQ', sn: p.deviceSn || '' })),
        duration,
        totDuration: duration,
        elapsedMinutes,
        netWorkingMinutes,
        requiredMinutes: 0,
        shortfallMin: 0,
        lateMin: 0,
        earlyMin: 0,
        otMin: 0,
        status: dayCode,
        isLateWaived: false,
        isEarlyWaived: false,
        singlePunch: false,
        punchCount: punches.length,
        shiftInfo: null
      }
    };
  }

  // Evaluate Late Arrival using threshold-based grace (waive <= grace; retain full total > grace)
  const effectiveLateAnchorMin = shiftStartMin;

  const rawLateMin = Math.max(0, inMinutes - effectiveLateAnchorMin);
  const lateEval = applyThresholdGrace(rawLateMin, lateGrace, waiveUnder);
  let lateMin = lateEval.effectiveMinutes;
  let isLateWaived = lateEval.waived;

  // Evaluate Early Departure using threshold-based grace (overnight-safe)
  const effectiveShiftEndMin = (shiftEndMin < shiftStartMin) ? (shiftEndMin + 1440) : shiftEndMin;
  const effectiveOutMin = (outMinutes < inMinutes || (shiftEndMin < shiftStartMin && outMinutes < shiftStartMin))
    ? (outMinutes + 1440)
    : outMinutes;

  const rawEarlyMin = Math.max(0, effectiveShiftEndMin - effectiveOutMin);
  const earlyEval = applyThresholdGrace(rawEarlyMin, earlyGrace, waiveUnder);
  let earlyMin = earlyEval.effectiveMinutes;
  let isEarlyWaived = earlyEval.waived;

  // Evaluate Overtime:
  // Requires meeting or exceeding shift end and/or required working hours
  let otMin = 0;
  const rawOtFromShiftEnd = effectiveOutMin - effectiveShiftEndMin;
  const rawOtCandidate = Math.max(0, Math.min(rawOtFromShiftEnd, durationDiff));
  if (rawOtCandidate >= otBuffer && otRounding > 0) {
    otMin = Math.floor(rawOtCandidate / otRounding) * otRounding;
  }

  // Determine Daily Attendance Code (Phase 2: Strict Evaluation Order)
  let dayCode = 'P';

  if (isProtectedCode) {
    dayCode = cleanExistingCode;
  } else if (isHoliday) {
    dayCode = 'H';
  } else if (netWorkingMinutes < absentCeilingMin) {
    dayCode = 'A'; // 1. Net Working Hours < 4 hours -> Absent
  } else if (netWorkingMinutes < fullDayMin) {
    dayCode = 'HD'; // 2. 4 hours <= Net Working Hours < 7.5 hours -> Half Day
  } else if (netWorkingMinutes < requiredMinutes) {
    // 3. 7.5 hours <= Net Working Hours < Total Required Hours:
    // If arrival/departure crossed grace -> LT / EG.
    // If strictly within waived grace threshold and waived mins cover the shortfall -> Present (P).
    // Otherwise (e.g. break shortfall not covered by grace) -> LT or EG based on larger missed side.
    const waivedGraceMinutes = (isLateWaived ? rawLateMin : 0) + (isEarlyWaived ? rawEarlyMin : 0);
    if (lateMin > 0) {
      dayCode = `LT-${lateMin}`;
    } else if (earlyMin > 0) {
      dayCode = `EG-${earlyMin}`;
    } else if ((isLateWaived || isEarlyWaived) && (netWorkingMinutes + waivedGraceMinutes) >= requiredMinutes) {
      lateMin = 0;
      earlyMin = 0;
      dayCode = 'P';
    } else if (rawLateMin >= rawEarlyMin) {
      const ltVal = rawLateMin > 0 ? rawLateMin : Math.max(1, requiredMinutes - netWorkingMinutes);
      lateMin = ltVal;
      isLateWaived = false;
      dayCode = `LT-${ltVal}`;
    } else {
      const egVal = rawEarlyMin > 0 ? rawEarlyMin : Math.max(1, requiredMinutes - netWorkingMinutes);
      earlyMin = egVal;
      isEarlyWaived = false;
      dayCode = `EG-${egVal}`;
    }
  } else {
    // 4. Net Working Hours >= Total Required Hours -> Present (P)
    lateMin = 0;
    earlyMin = 0;
    dayCode = 'P';
  }

  const isCrossLocation = Boolean(inLocation && outLocation && inLocation.toLowerCase() !== outLocation.toLowerCase());

  const detail = {
    inTime,
    outTime,
    inLocation,
    outLocation,
    inDeviceSn,
    outDeviceSn,
    isCrossLocation,
    punchLocations: punches.map(p => ({ time: p.timeStr, loc: p.location || 'HQ', sn: p.deviceSn || '' })),
    duration,
    totDuration: duration,
    elapsedMinutes,
    netWorkingMinutes,
    requiredMinutes,
    shortfallMin,
    rawLateMin,
    rawEarlyMin,
    lateMin,
    earlyMin,
    otMin,
    status: dayCode,
    isLateWaived,
    isEarlyWaived,
    singlePunch: false,
    punchCount: punches.length,
    shiftInfo: {
      shiftId: empShift?.shift_id || empShift?.shiftId || 'shift_general',
      name: empShift?.name || 'Standard',
      start: shiftStartStr,
      end: shiftEndStr,
      requiredHours,
      graceMinutes: lateGrace,
      earlyGraceMinutes: earlyGrace,
      breakMinutes,
      breakPolicy
    }
  };

  return { code: dayCode, detail };
}

/**
 * Recompute monthly summary statistics from daily codes and details.
 * Parity with frontend attendanceCalculations.js:101-198.
 *
 * @param {Object} days
 * @param {Object} dayDetails
 * @param {Object} rules
 * @param {number} [daysInMonth=31]
 * @returns {Object}
 */
function countSundaysInMonth(year, monthIdx) {
  const y = Number(year);
  const m = Number(monthIdx);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return 4;
  const days = new Date(y, m + 1, 0).getDate();
  let count = 0;
  for (let d = 1; d <= days; d++) {
    if (new Date(y, m, d).getDay() === 0) count++;
  }
  return count;
}

function resolveMonthlyWoCap(rules = {}, year = null, monthIdx = null) {
  if (rules.woCapMode === 'matchSundays' && year !== null && monthIdx !== null) {
    return countSundaysInMonth(year, monthIdx);
  }
  return typeof rules.absentToWoCount === 'number'
    ? Math.max(0, rules.absentToWoCount)
    : Math.max(0, parseInt(rules.absentToWoCount, 10) || 4);
}

function recomputeMonthlyStats(days = {}, dayDetails = {}, rules = {}, daysInMonth = 31, year = null, monthIdx = null) {
  let presentCount = 0;
  let seCount = 0;
  let abCount = 0;
  let woCount = 0;
  let laCount = 0;
  let missingCount = 0;
  let effectiveLateCount = 0;
  let effectiveLateMin = 0;
  let effectiveEarlyCount = 0;
  let effectiveEarlyMin = 0;
  let combinedPenaltyDays = 0;
  let otMinTotal = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const dStr = String(d);
    const code = String(days[dStr] || '').trim().toUpperCase();
    const detail = dayDetails[dStr] || null;

    let lateM = (detail && typeof detail.lateMin === 'number') ? detail.lateMin : 0;
    let earlyM = (detail && typeof detail.earlyMin === 'number') ? detail.earlyMin : 0;
    const otM = (detail && typeof detail.otMin === 'number') ? detail.otMin : 0;

    if (!lateM && code.startsWith('LT')) {
      const match = code.match(/LT[^\d]*(\d+)/i);
      if (match) lateM = parseInt(match[1], 10);
    }
    if (!earlyM && code.startsWith('EG')) {
      const match = code.match(/EG[^\d]*(\d+)/i);
      if (match) earlyM = parseInt(match[1], 10);
    }

    if (lateM > 0) {
      effectiveLateCount++;
      effectiveLateMin += lateM;
    }
    if (earlyM > 0) {
      effectiveEarlyCount++;
      effectiveEarlyMin += earlyM;
    }
    otMinTotal += otM;

    const isLeave = /(?:^|[\/\s])(PL\b|CL\b|SL\b|EL\b|L\b|LEAVE\b)/i.test(code);
    const isHalfDayLeave = /(?:^|[\/\s])(HDL\b)/i.test(code);
    const isAbsentDay = /(?:^|[\/\s])(A\b|^\d{1,2}A\b|^DA\b|LOP|ABSENT)/i.test(code) && !isLeave && !isHalfDayLeave;

    const isMpDay = /MP|MISS/i.test(code);
    const isLaDay = /^LA\b/i.test(code);
    const isHalfWo = /^HWO\b/i.test(code);
    if (/(?:^|[\/\s])(P\b|LT\b|EG\b|NJ\b|FILD|FLEX)/i.test(code) || isLeave || isMpDay) presentCount++;
    if (/(?:^|[\/\s])(HD\b|SE\b|SHORT)/i.test(code) || isHalfDayLeave || isHalfWo) seCount++;
    if (isAbsentDay && !isLaDay && !isHalfWo) abCount++;
    if (isHalfWo) woCount += 0.5;
    else if (/(?:^|[\/\s])(WO\b|SWO\b|SUN\b|OFF\b)/i.test(code)) woCount += 1;
    if (isLaDay) laCount++;
    if (isMpDay) missingCount++;

    const isProtectedDay = Boolean(detail && (detail.is_manual || detail.approved_cr)) || PROTECTED_CODES.has(code);
    const isSinglePunchDay = Boolean(
      /MP|MISS/i.test(code) ||
      (detail && !isProtectedDay && !isAbsentDay && (detail.singlePunch || (detail.inTime && !detail.outTime)))
    );
    if (lateM > 0) combinedPenaltyDays++;
    if (earlyM > 0) combinedPenaltyDays++;
    if (isSinglePunchDay) combinedPenaltyDays++;
  }

  // Monthly discipline penalty salary cut calculation (Late + Early Goer + Single Punch)
  let latCut = 0;
  if (rules.enableLateDeduction !== false) {
    const t1 = Number(rules.tier1LateCount) || 3;
    const t1d = Number(rules.tier1DeductionDays) || 0.5;
    const t2 = Number(rules.tier2LateCount) || 6;
    const t2d = Number(rules.tier2DeductionDays) || 1.0;
    const multStep = Math.max(0, parseInt(rules.lateMultiplierStep, 10) || 0);
    const multDays = Number(rules.lateMultiplierDeductionDays ?? 0.5);
    if (combinedPenaltyDays >= t2) {
      const extraSteps = multStep > 0 ? Math.floor((combinedPenaltyDays - t2) / multStep) : 0;
      latCut = t2d + extraSteps * multDays;
    } else if (combinedPenaltyDays >= t1) {
      latCut = t1d;
    }
  }

  // Net paid days (MP + WO + SE + LA included; Holidays excluded for this tenant)
  const woCap = resolveMonthlyWoCap(rules, year, monthIdx);
  const sundayExtra = rules.enableAbsentToWo
    ? Math.max(0, Math.round((woCap - woCount) * 10) / 10)
    : 0;
  const tot = Math.max(0, Math.round((presentCount + woCount + sundayExtra + laCount + 0.5 * seCount - latCut) * 10) / 10);

  return {
    P: presentCount,
    A: abCount,
    HD: seCount,
    WO: woCount,
    LA: laCount,
    SE: sundayExtra,
    H: 0,
    L: 0,
    late: effectiveLateCount,
    lateMin: effectiveLateMin,
    early: effectiveEarlyCount,
    earlyMin: effectiveEarlyMin,
    missing: missingCount,
    penaltyCount: combinedPenaltyDays,
    ot: Math.round(otMinTotal / 60 * 10) / 10,
    otMin: otMinTotal,
    latCut,
    tot
  };
}

module.exports = {
  toIstComponents,
  parseTimeToMinutes,
  formatMinutesToDuration,
  applyThresholdGrace,
  reconcileDayPunches,
  recomputeMonthlyStats,
  resolveDurationThresholdsMin,
  PROTECTED_CODES
};
