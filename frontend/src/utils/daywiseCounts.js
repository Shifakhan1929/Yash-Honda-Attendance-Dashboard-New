import {
  getIstCurrentDate,
  isFutureDate,
  isPreJoiningDate,
  isEmployeeInactive,
  normalizeLeftDateIso,
  normalizeDojIso,
  isPostExitDate,
  isEmployeeHiddenInMonth,
  applyThresholdGrace
} from './dateHelpers.js';

export const DAYWISE_METRIC_KEYS = [
  'PRESENT',
  'ABSENT',
  'LATE',
  'MISSING',
  'EARLY',
  'HALF_DAY',
  'LEAVE',
  'NEWLY',
  'OT',
  'TERMINATED'
];

const EMPTY_METRIC_SET = new Set();

function formatYearMonth(year, monthIdx) {
  return `${Number(year)}-${String(Number(monthIdx) + 1).padStart(2, '0')}`;
}

function isDateAfterToday(year, monthIdx, dayNum, istToday) {
  if (!istToday) return isFutureDate(year, monthIdx, dayNum);
  const y = Number(year);
  const m = Number(monthIdx);
  const d = Number(dayNum);
  if (y > istToday.year) return true;
  if (y < istToday.year) return false;
  if (m > istToday.monthIdx) return true;
  if (m < istToday.monthIdx) return false;
  return d > istToday.day;
}

/**
 * Resolve an employee's exit ISO date (`YYYY-MM-DD`) from leftDate/terminationDate
 * or deactivation metadata fallback.
 */
export function getEmployeeExitDateIso(emp) {
  if (!emp || typeof emp !== 'object') return null;
  const leftIso = normalizeLeftDateIso(emp);
  if (leftIso) return leftIso;
  const meta = emp.extraMeta || emp.extra_meta || {};
  return normalizeDojIso(emp.deactivatedAt || meta.deactivatedAt || emp.updatedAt || meta.updatedAt || emp.updated_at);
}

/**
 * Determine whether an employee belongs in the Day-Wise roster for a given month.
 * Excludes employees who exited in an earlier month (ignoring passive H/WO/LEFT codes)
 * and employees whose joining date is strictly after the viewed month.
 */
export function isEmployeeVisibleInMonth(emp, year, monthIdx) {
  if (!emp || typeof emp !== 'object') return false;
  const yr = Number(year);
  const m = Number(monthIdx);
  if (isNaN(yr) || isNaN(m)) return true;

  const viewYm = formatYearMonth(yr, m);

  const dojIso = normalizeDojIso(emp.doj);
  if (dojIso && dojIso.slice(0, 7) > viewYm) {
    return false;
  }

  if (isEmployeeHiddenInMonth(emp, yr, m)) {
    return false;
  }

  if (isEmployeeInactive(emp)) {
    const exitIso = getEmployeeExitDateIso(emp);
    if (exitIso && viewYm > exitIso.slice(0, 7)) {
      const hasActiveWorkOrLeaveData = Object.values(emp.days || {}).some((v) => {
        const c = String(v || '').trim().toUpperCase();
        return Boolean(c && c !== 'LEFT' && c !== '-' && !/^(WO|SWO|H|HMS)\b/.test(c));
      });
      if (!hasActiveWorkOrLeaveData) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Find an employee's effective exit day within the viewed month when an explicit
 * LEFT day code exists without master termination metadata and no subsequent
 * active/leave/absent attendance occurs after that day.
 */
function getManualLeftStartDayInMonth(emp, totalDays = 31) {
  const days = emp && emp.days;
  if (!days || typeof days !== 'object') return null;
  let firstLeftDay = null;
  let lastNonLeftDay = 0;

  for (let d = 1; d <= totalDays; d++) {
    const raw = days[String(d)] !== undefined ? days[String(d)] : days[d];
    const c = String(raw || '').trim().toUpperCase();
    if (!c || c === '-') continue;
    if (/^LEFT/.test(c)) {
      if (firstLeftDay === null) firstLeftDay = d;
    } else {
      lastNonLeftDay = d;
    }
  }

  if (firstLeftDay !== null && firstLeftDay > lastNonLeftDay) {
    return firstLeftDay;
  }
  return null;
}

/**
 * Determine whether an employee is terminated/left on a specific calendar date.
 * - Pre-joining dates return false.
 * - Specific-date exits check `cellIso >= leftIso`.
 * - Full-month exits without leftDate respect deactivation month so earlier
 *   historical months are not marked terminated retroactively.
 */
export function isEmployeeTerminatedOnDay(emp, d, year, monthIdx, totalDays = 31) {
  if (!emp || typeof emp !== 'object' || !year || monthIdx === undefined || !d) return false;
  if (isPreJoiningDate(emp.doj, year, monthIdx, d)) return false;

  const viewYm = formatYearMonth(year, monthIdx);

  if (isEmployeeInactive(emp)) {
    const leftIso = normalizeLeftDateIso(emp);
    if (leftIso) {
      return isPostExitDate(emp, year, monthIdx, d);
    }
    const fallbackExitIso = getEmployeeExitDateIso(emp);
    if (fallbackExitIso && viewYm < fallbackExitIso.slice(0, 7)) {
      return false;
    }
    return isPostExitDate(emp, year, monthIdx, d);
  }

  const rawDayVal = (emp.days || {})[String(d)] !== undefined ? (emp.days || {})[String(d)] : (emp.days || {})[d];
  const code = String(rawDayVal || '').trim().toUpperCase();
  if (/^LEFT/.test(code)) return true;

  const manualLeftStart = getManualLeftStartDayInMonth(emp, totalDays);
  if (manualLeftStart !== null && d >= manualLeftStart) return true;

  return false;
}

/**
 * Determine whether an employee has a termination effective within the viewed month.
 */
export function isEmployeeTerminatedInMonth(emp, year, monthIdx, totalDays = 31) {
  if (!emp || typeof emp !== 'object') return false;
  const viewYm = formatYearMonth(year, monthIdx);
  if (isEmployeeInactive(emp)) {
    const exitIso = getEmployeeExitDateIso(emp);
    if (!exitIso) return true;
    return exitIso.slice(0, 7) === viewYm;
  }
  return getManualLeftStartDayInMonth(emp, totalDays) !== null;
}

/**
 * Determine whether an employee is ACTIVE on date `d` (independent of Sunday, WO,
 * holiday, or whether a punch was recorded).
 */
export function isEmployeeActiveOnDay(emp, d, year, monthIdx, { totalDays = 31, istToday = null, dayMetricsSet = null } = {}) {
  if (!emp || isDateAfterToday(year, monthIdx, d, istToday)) return false;
  if (isPreJoiningDate(emp.doj, year, monthIdx, d)) return false;
  if (isEmployeeTerminatedOnDay(emp, d, year, monthIdx, totalDays)) return false;
  if (dayMetricsSet && dayMetricsSet.has('TERMINATED')) return false;
  return true;
}

/**
 * Compute the last countable day in the selected month for MTD aggregation.
 */
export function computeEffectiveMaxDay(year, monthIdx, totalDays, istToday = getIstCurrentDate()) {
  const y = Number(year);
  const m = Number(monthIdx);
  if (y < istToday.year || (y === istToday.year && m < istToday.monthIdx)) {
    return totalDays;
  }
  if (y > istToday.year || (y === istToday.year && m > istToday.monthIdx)) {
    return 0;
  }
  return Math.min(istToday.day, totalDays);
}

function parseClockMinutesSafe(timeStr) {
  if (!timeStr) return null;
  const s = String(timeStr).trim();
  const ampmMatch = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (ampmMatch) {
    let h = parseInt(ampmMatch[1], 10);
    const m = parseInt(ampmMatch[2], 10);
    if (isNaN(h) || isNaN(m)) return null;
    const mer = ampmMatch[3].toUpperCase();
    if (mer === 'PM' && h < 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;
    return h * 60 + m;
  }
  const parts = s.split(':').map(Number);
  if (parts.length < 2 || isNaN(parts[0]) || isNaN(parts[1])) return null;
  return parts[0] * 60 + parts[1];
}

/**
 * Determine whether an employee is within the New Joiner onboarding window
 * (`0 <= (date - doj) <= rules.newJoinerDays`) on a specific calendar date `d`.
 */
export function isEmployeeNewJoinerOnDay(emp, d, year, monthIdx, rules = {}) {
  if (!emp || !emp.doj || !year || monthIdx === undefined || !d) return false;
  const maxDays = (rules && rules.newJoinerDays !== undefined && rules.newJoinerDays !== null)
    ? Number(rules.newJoinerDays)
    : 60;
  if (!Number.isFinite(maxDays) || maxDays <= 0) return false;

  const dojIso = normalizeDojIso(emp.doj);
  if (!dojIso) return false;
  const [dy, dm, dd] = dojIso.split('-').map(Number);
  const dojUtcMs = Date.UTC(dy, dm - 1, dd);
  const cellUtcMs = Date.UTC(Number(year), Number(monthIdx), Number(d));
  const diffDays = Math.floor((cellUtcMs - dojUtcMs) / 86400000);
  return diffDays >= 0 && diffDays <= maxDays;
}

/**
 * Classify operational attendance metrics for one employee on one day.
 * Preserves existing attendance code, shift override, and grace reconciliation rules,
 * while ensuring NEWLY JOINED and PRESENT (including half-day physical attendance,
 * late+early coexistence, and proper leave/hospital exclusion) are accurate.
 */
export function classifyDayMetrics(emp, d, { year, monthIdx, totalDays = 31, rules = {}, istToday = null } = {}) {
  const res = new Set();
  if (isDateAfterToday(year, monthIdx, d, istToday)) return res;
  if (isPreJoiningDate(emp.doj, year, monthIdx, d)) return res;

  if (isEmployeeTerminatedOnDay(emp, d, year, monthIdx, totalDays)) {
    res.add('TERMINATED');
    return res;
  }

  const rawDayVal = (emp.days || {})[String(d)] !== undefined ? (emp.days || {})[String(d)] : (emp.days || {})[d];
  const code = String(rawDayVal || '').trim().toUpperCase();
  const rawDetail = (emp.dayDetails && (emp.dayDetails[String(d)] || emp.dayDetails[d])) || null;

  if (/^LEFT/.test(code)) {
    res.add('TERMINATED');
    return res;
  }

  // Active employee on date `d`: check onboarding window & overtime regardless of WO/H/A/MP/blank
  if (isEmployeeNewJoinerOnDay(emp, d, year, monthIdx, rules) || /^NJ\b/.test(code)) {
    res.add('NEWLY');
  }
  const otM = (rawDetail && typeof rawDetail.otMin === 'number') ? rawDetail.otMin : 0;
  if (otM > 0 || /OT/.test(code)) {
    res.add('OT');
  }

  if ((!code || code === '-') && (!rawDetail || (!rawDetail.inTime && !rawDetail.outTime))) {
    return res;
  }

  // Day Wise treats all WO / SWO / SUN / OFF days as Absent (not on the floor today),
  // while Muster continues to display and calculate them as WO for payroll.
  if (/^WO\b/.test(code) || code === 'SWO' || code === 'SUN' || code === 'OFF') {
    res.add('ABSENT');
    return res;
  }

  // Half-day / medical half-leaves count as both HALF_DAY and PRESENT
  if (/^(HDL|HMS|HL)\b/.test(code)) {
    res.add('HALF_DAY');
    res.add('PRESENT');
    return res;
  }

  // Full-day leave / hospital / comp-off / on-duty are LEAVE, never PRESENT
  if (/^(PL|CL|SL|EL|L|LEAVE|ML|HOSP|CO|OD|RH)\b/.test(code)) {
    res.add('LEAVE');
    return res;
  }

  if (/^A\b|^\d{1,2}A\b|^DA\b|LOP|ABSENT/.test(code)) {
    res.add('ABSENT');
    return res;
  }

  if (/MP|MISS/.test(code)) {
    res.add('MISSING');
    res.add('PRESENT');
    return res;
  }

  if (/^H\b/.test(code)) return res;

  const isHalfDay = /^(HD|SE|SHORT)\b/.test(code);

  const lateGrace = rawDetail?.shiftInfo?.graceMinutes ?? ((rules && typeof rules.lateGraceMinutes === 'number') ? rules.lateGraceMinutes : 5);
  const earlyGrace = rawDetail?.shiftInfo?.earlyGraceMinutes ?? rawDetail?.shiftInfo?.graceMinutes ?? ((rules && typeof rules.earlyGraceMinutes === 'number') ? rules.earlyGraceMinutes : 5);
  const waiveUnder = (rules && rules.waiveGraceUnderThreshold !== false);

  let lateM = 0;
  let earlyM = 0;

  const deptName = (emp.department || emp.dept || emp._deptName || '').trim();
  const hasExplicitShift = Boolean(rawDetail?.shiftInfo) || (Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 0);
  const deptOverride = (!hasExplicitShift && rules && rules.departmentShifts && deptName && rules.departmentShifts[deptName])
    ? rules.departmentShifts[deptName]
    : null;

  if (deptOverride && rawDetail && rawDetail.inTime) {
    const inM = parseClockMinutesSafe(rawDetail.inTime);
    const shM = parseClockMinutesSafe(deptOverride.shiftStartTime || rules.shiftStartTime || '09:30');
    if (inM !== null && shM !== null) {
      lateM = Math.max(0, inM - shM);
    }
  } else if (rawDetail && typeof rawDetail.lateMin === 'number') {
    lateM = rawDetail.lateMin;
  } else {
    const m = code.match(/LT[^\d]*(\d+)/i) || (/\bLT\b|LATE/i.test(code) ? code.match(/(\d+)/) : null);
    if (m) lateM = parseInt(m[1], 10);
    else if (/\bLT\b|LATE/i.test(code)) lateM = 15;
  }

  if (deptOverride && rawDetail && rawDetail.outTime) {
    const outM = parseClockMinutesSafe(rawDetail.outTime);
    const endM = parseClockMinutesSafe(deptOverride.shiftEndTime || rules.shiftEndTime || '18:30');
    if (outM !== null && endM !== null) {
      earlyM = Math.max(0, endM - outM);
    }
  } else if (rawDetail && typeof rawDetail.earlyMin === 'number') {
    earlyM = rawDetail.earlyMin;
  } else {
    const m = code.match(/EG[^\d]*(\d+)/i) || (/\bEG\b|EARLY/i.test(code) ? code.match(/(\d+)/) : null);
    if (m) earlyM = parseInt(m[1], 10);
  }

  const alreadyReconciled = Boolean(
    rawDetail && (
      typeof rawDetail.isLateWaived === 'boolean' ||
      typeof rawDetail.isEarlyWaived === 'boolean' ||
      typeof rawDetail.rawLateMin === 'number' ||
      typeof rawDetail.rawEarlyMin === 'number'
    )
  );
  const effectiveLateM = (!alreadyReconciled && waiveUnder)
    ? applyThresholdGrace(lateM, lateGrace, true).effectiveMinutes
    : lateM;
  const effectiveEarlyM = (!alreadyReconciled && waiveUnder)
    ? applyThresholdGrace(earlyM, earlyGrace, true).effectiveMinutes
    : earlyM;

  if (isHalfDay) {
    res.add('HALF_DAY');
    res.add('PRESENT');
  } else {
    res.add('PRESENT');
    if (effectiveLateM > 0) res.add('LATE');
    if (effectiveEarlyM > 0) res.add('EARLY');
  }

  return res;
}

/**
 * Precompute per-day metric sets, active-headcount flags, and MTD aggregations
 * for all employees visible in the selected month.
 */
export function buildDaywiseIndex(employees, { year, monthIdx, totalDays, effectiveMaxDay, rules = {}, istToday = null } = {}) {
  const daySets = new Map();
  const dayActive = new Map();
  const activeMtdSet = new Set();
  const mtdSets = new Map();
  const mtdCounts = new Map();
  const maxDay = Math.min(Math.max(0, Number(effectiveMaxDay) || 0), totalDays);

  for (const e of (employees || [])) {
    const perDay = new Array(totalDays + 1).fill(EMPTY_METRIC_SET);
    const activeFlags = new Uint8Array(totalDays + 1);
    const union = new Set();
    const counts = new Map();
    let wasActiveMtd = false;

    for (let d = 1; d <= totalDays; d++) {
      const set = classifyDayMetrics(e, d, { year, monthIdx, totalDays, rules, istToday });
      perDay[d] = set;

      const isActive = isEmployeeActiveOnDay(e, d, year, monthIdx, {
        totalDays,
        istToday,
        dayMetricsSet: set
      });
      activeFlags[d] = isActive ? 1 : 0;

      if (d <= maxDay) {
        if (isActive) wasActiveMtd = true;
        for (const k of set) {
          counts.set(k, (counts.get(k) || 0) + 1);
          union.add(k);
        }
      }
    }

    daySets.set(e, perDay);
    dayActive.set(e, activeFlags);
    if (wasActiveMtd) activeMtdSet.add(e);
    mtdSets.set(e, union);
    mtdCounts.set(e, counts);
  }

  return { daySets, dayActive, activeMtdSet, mtdSets, mtdCounts };
}

/**
 * Aggregate per-day headcount per metric (plus TOTAL active headcount) for one table scope.
 */
export function computeScopeDayCounts(emps, index, totalDays) {
  const counts = { TOTAL: new Int32Array(totalDays + 1) };
  for (const k of DAYWISE_METRIC_KEYS) counts[k] = new Int32Array(totalDays + 1);

  for (const e of (emps || [])) {
    const perDay = index.daySets.get(e);
    const activeFlags = index.dayActive.get(e);
    for (let d = 1; d <= totalDays; d++) {
      if (activeFlags && activeFlags[d]) {
        counts.TOTAL[d]++;
      }
      const set = perDay && perDay[d];
      if (!set || !set.size) continue;
      for (const k of set) {
        const bucket = counts[k];
        if (bucket) bucket[d]++;
      }
    }
  }

  return counts;
}

/**
 * Read precomputed Day-Wise marks for one employee in either 'day' or 'mtd' mode
 * (used by Owner View / CeoBentoPage so it matches ExecutiveMusterPage identically).
 */
export function getMarksFromDaywiseIndex(emp, { mode = 'day', dayNum = 1, effectiveMaxDay = 0, daywiseIndex } = {}) {
  const marks = new Set();
  if (!emp || !daywiseIndex) return marks;

  if (mode === 'mtd') {
    if (effectiveMaxDay <= 0) return marks;
    if (daywiseIndex.activeMtdSet.has(emp)) marks.add('TOTAL');
    const union = daywiseIndex.mtdSets.get(emp);
    if (union) {
      union.forEach((k) => marks.add(k));
    }
    if (Number(emp.otMin) > 0 || Number(emp.otHours) > 0 || Number(emp.ot) > 0) {
      marks.add('OT');
    }
    return marks;
  }

  const daySet = daywiseIndex.daySets.get(emp)?.[dayNum];
  if (daySet) {
    daySet.forEach((k) => marks.add(k));
  }
  const isActive = Boolean(daywiseIndex.dayActive.get(emp)?.[dayNum]);
  if (isActive) {
    marks.add('TOTAL');
  }
  return marks;
}
