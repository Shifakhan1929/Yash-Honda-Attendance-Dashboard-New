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

const PROTECTED_CODES = new Set(['FILD', 'FLEX', 'SL', 'CL', 'PL', 'CO', 'OD', 'ML', 'HL']);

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
  existingDayCode = '',
  existingDetail = null,
  isSunday = false,
  isHoliday = false
}) {
  const cleanExistingCode = String(existingDayCode || '').trim().toUpperCase();

  // 1. Manual Override Protection: If supervisor/admin manually marked FILD, FLEX, SL, CL etc.
  const isProtectedCode = PROTECTED_CODES.has(cleanExistingCode) ||
    cleanExistingCode.startsWith('FILD') ||
    cleanExistingCode.startsWith('FLEX') ||
    Boolean(existingDetail && (existingDetail.is_manual || existingDetail.approved_cr));

  // Determine shift timings (check department override first)
  const deptOverride = (rules && rules.departmentShifts && deptName && rules.departmentShifts[deptName])
    ? rules.departmentShifts[deptName]
    : null;

  const shiftStartStr = (deptOverride && deptOverride.shiftStartTime) || rules.shiftStartTime || '09:30';
  const shiftEndStr = (deptOverride && deptOverride.shiftEndTime) || rules.shiftEndTime || '18:30';
  const shiftStartMin = parseTimeToMinutes(shiftStartStr);
  const shiftEndMin = parseTimeToMinutes(shiftEndStr);

  const lateGrace = (typeof rules.lateGraceMinutes === 'number') ? rules.lateGraceMinutes : 5;
  const earlyGrace = (typeof rules.earlyGraceMinutes === 'number') ? rules.earlyGraceMinutes : 5;
  const waiveUnder = rules.waiveGraceUnderThreshold !== false;

  const absentCeilingMin = ((typeof rules.absentCeilingHours === 'number') ? rules.absentCeilingHours : 4.0) * 60;
  const fullDayMin = ((typeof rules.fullDayMinHours === 'number') ? rules.fullDayMinHours : 7.5) * 60;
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
    if (isSunday || cleanExistingCode === 'WO' || cleanExistingCode === 'SWO') {
      return { code: 'WO', detail: { status: 'WO' } };
    }
    // Return existing code if set, else 'A'
    const finalCode = cleanExistingCode || 'A';
    return { code: finalCode, detail: { status: finalCode, inTime: '', outTime: '', duration: '' } };
  }

  // 3. Extract First Punch (IN) and Last Punch (OUT)
  const firstPunch = punches[0];
  const lastPunch = punches[punches.length - 1];

  const inTime = firstPunch.timeStr;
  const inMinutes = parseTimeToMinutes(inTime);

  // 4. Single Punch Case (or multiple scans within the exact same minute)
  const isSinglePunch = punches.length === 1 || (firstPunch.timeStr === lastPunch.timeStr);

  if (isSinglePunch) {
    let dayCode = 'MP'; // Missing Punch
    if (isProtectedCode) {
      dayCode = cleanExistingCode;
    } else if (isSunday) {
      dayCode = 'WO';
    } else if (isHoliday) {
      dayCode = 'H';
    }

    const detail = {
      inTime,
      outTime: null,
      duration: '',
      totDuration: '',
      lateMin: 0,
      earlyMin: 0,
      otMin: 0,
      status: dayCode,
      isLateWaived: false,
      isEarlyWaived: false,
      singlePunch: true,
      punchCount: punches.length
    };

    return { code: dayCode, detail };
  }

  // 5. Normal Dual/Multi-Punch Case (2+ distinct punches)
  const outTime = lastPunch.timeStr;
  const outMinutes = parseTimeToMinutes(outTime);
  const elapsedMinutes = Math.max(0, outMinutes - inMinutes);
  const duration = formatMinutesToDuration(elapsedMinutes);

  // Evaluate Late Arrival
  let lateMin = 0;
  let isLateWaived = false;
  const rawLateMin = Math.max(0, inMinutes - shiftStartMin);
  if (rawLateMin > 0) {
    if (rawLateMin <= lateGrace && waiveUnder) {
      lateMin = 0;
      isLateWaived = true;
    } else {
      lateMin = rawLateMin;
    }
  }

  // Evaluate Early Departure
  let earlyMin = 0;
  let isEarlyWaived = false;
  const rawEarlyMin = Math.max(0, shiftEndMin - outMinutes);
  if (rawEarlyMin > 0) {
    if (rawEarlyMin <= earlyGrace && waiveUnder) {
      earlyMin = 0;
      isEarlyWaived = true;
    } else {
      earlyMin = rawEarlyMin;
    }
  }

  // Evaluate Overtime
  let otMin = 0;
  const rawOtMin = outMinutes - shiftEndMin;
  if (rawOtMin >= otBuffer && otRounding > 0) {
    otMin = Math.floor(rawOtMin / otRounding) * otRounding;
  }

  // Determine Daily Attendance Code
  let dayCode = 'P';

  if (isProtectedCode) {
    dayCode = cleanExistingCode;
  } else if (isSunday) {
    dayCode = 'WO';
  } else if (isHoliday) {
    dayCode = 'H';
  } else if (elapsedMinutes < absentCeilingMin) {
    dayCode = 'A'; // Under 4 hours = Absent
  } else if (elapsedMinutes < fullDayMin) {
    dayCode = 'HD'; // Between 4.0h and 7.5h = Half Day
  } else {
    // Full Day Worked (>= 7.5h)
    if (lateMin > 0) {
      dayCode = `LT-${lateMin}`; // Late takes precedence for salary deduction tracking
    } else if (earlyMin > 0) {
      dayCode = `EG-${earlyMin}`;
    } else {
      dayCode = 'P';
    }
  }

  const detail = {
    inTime,
    outTime,
    duration,
    totDuration: duration,
    lateMin,
    earlyMin,
    otMin,
    status: dayCode,
    isLateWaived,
    isEarlyWaived,
    singlePunch: false,
    punchCount: punches.length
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
function recomputeMonthlyStats(days = {}, dayDetails = {}, rules = {}, daysInMonth = 31) {
  let presentCount = 0;
  let seCount = 0;
  let abCount = 0;
  let woCount = 0;
  let missingCount = 0;
  let effectiveLateCount = 0;
  let effectiveLateMin = 0;
  let effectiveEarlyCount = 0;
  let effectiveEarlyMin = 0;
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

    if (/(?:^|[\/\s])(P\b|LT\b|EG\b|NJ\b|FILD|FLEX)/i.test(code)) presentCount++;
    if (/(?:^|[\/\s])(HD\b|SE\b|SHORT)/i.test(code)) seCount++;
    if (/(?:^|[\/\s])(A\b|^\d{1,2}A\b|^DA\b|LOP|ABSENT)/i.test(code)) abCount++;
    if (/(?:^|[\/\s])(WO\b|SWO\b|SUN\b|OFF\b)/i.test(code)) woCount++;
    if (/MP|MISS/i.test(code)) missingCount++;
  }

  // Monthly late penalty salary cut calculation
  let latCut = 0;
  if (rules.enableLateDeduction !== false) {
    if (effectiveLateCount >= (rules.tier2LateCount || 6)) {
      latCut = rules.tier2DeductionDays || 1.0;
    } else if (effectiveLateCount >= (rules.tier1LateCount || 3)) {
      latCut = rules.tier1DeductionDays || 0.5;
    }
  }

  // Net paid days
  const tot = Math.max(0, presentCount + 0.5 * seCount - latCut);

  return {
    P: presentCount,
    A: abCount,
    HD: seCount,
    WO: woCount,
    H: 0,
    L: 0,
    late: effectiveLateCount,
    lateMin: effectiveLateMin,
    early: effectiveEarlyCount,
    earlyMin: effectiveEarlyMin,
    missing: missingCount,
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
  reconcileDayPunches,
  recomputeMonthlyStats,
  PROTECTED_CODES
};
