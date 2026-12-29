// Attendance Calculation & Rules Engine matching dashboard-v1.html verbatim

import {
  isEmployeeNewJoiner,
  isPreJoiningDate,
  isEmployeeInactive,
  normalizeLeftDateIso,
  isPostExitDate,
  applyThresholdGrace,
  getIstCurrentDate,
  getIstCurrentTime,
  resolveConfiguredSinglePunchStatus
} from './dateHelpers.js';
export { applyThresholdGrace, resolveConfiguredSinglePunchStatus };
import { CURRENT_YEAR } from './constants.js';

/**
 * Resolve Absent / Half-Day / Full-Day minute thresholds for a shift length,
 * honoring per-shift-duration overrides in rules.shiftHourThresholds first
 * and falling back dynamically to global rules. Unifies Absent & Half-Day
 * cutoffs so no gap exists if halfDayMinHours > absentCeilingHours.
 */
export function resolveDurationThresholdsMin(rules = {}, requiredMinutes = 0) {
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

export function getEmployeeDayBiometric(emp, dayNum, rules = {}, calendarContext = null) {
  const dStr = String(dayNum);
  const dNum = parseInt(dayNum, 10);
  const code = (emp && emp.days && emp.days[dStr]) ? String(emp.days[dStr]).trim() : '';
  const detail = (emp && emp.dayDetails && emp.dayDetails[dStr]) ? emp.dayDetails[dStr] : null;

  // Resolve whether this day is a Sunday (calendar-aware)
  let isSunday = false;
  if (typeof calendarContext === 'boolean') {
    isSunday = calendarContext;
  } else if (calendarContext && typeof calendarContext === 'object') {
    if (typeof calendarContext.isSunday === 'boolean') {
      isSunday = calendarContext.isSunday;
    } else if (Array.isArray(calendarContext.sundays)) {
      isSunday = calendarContext.sundays.includes(dNum);
    } else if (typeof calendarContext.monthIdx === 'number') {
      const yr = calendarContext.year || CURRENT_YEAR;
      isSunday = new Date(yr, calendarContext.monthIdx, dNum).getDay() === 0;
    }
  } else if (emp && typeof emp._monthIdx === 'number') {
    const yr = emp._year || CURRENT_YEAR;
  const istToday = getIstCurrentDate();
  const istTodayIso = `${istToday.year}-${String(istToday.monthIdx + 1).padStart(2, '0')}-${String(istToday.day).padStart(2, '0')}`;
    isSunday = new Date(yr, emp._monthIdx, dNum).getDay() === 0;
  } else if (rules && typeof rules.monthIdx === 'number') {
    const yr = rules.year || CURRENT_YEAR;
    isSunday = new Date(yr, rules.monthIdx, dNum).getDay() === 0;
  }

  // Sunday is a normal working day at Yash Honda showrooms.
  // Weekly off is honored only when explicitly recorded as 'WO' or 'SWO'.
  const defaultStatus = '';

  if (detail && (detail.inTime || detail.outTime || detail.lateMin || detail.earlyMin || detail.status)) {
    const inT = detail.inTime || '';
    const outT = detail.outTime || '';
    const alreadyReconciled = (
      typeof detail.isLateWaived === 'boolean' ||
      typeof detail.isEarlyWaived === 'boolean' ||
      typeof detail.rawLateMin === 'number' ||
      typeof detail.rawEarlyMin === 'number'
    );

    const parsedRuleLateGrace = Number(rules.lateGraceMinutes);
    const parsedRuleEarlyGrace = Number(rules.earlyGraceMinutes);
    const effectiveLateGrace = (rules.lateGraceMinutes !== undefined && rules.lateGraceMinutes !== '' && Number.isFinite(parsedRuleLateGrace))
      ? parsedRuleLateGrace
      : (detail.shiftInfo?.graceMinutes ?? 5);
    const effectiveEarlyGrace = (rules.earlyGraceMinutes !== undefined && rules.earlyGraceMinutes !== '' && Number.isFinite(parsedRuleEarlyGrace))
      ? parsedRuleEarlyGrace
      : (detail.shiftInfo?.earlyGraceMinutes ?? detail.shiftInfo?.graceMinutes ?? 5);

    let lateM = detail.lateMin || 0;
    let earlyM = detail.earlyMin || 0;
    const otM = detail.otMin || 0;
    let isLateWaived = Boolean(detail.isLateWaived);
    let isEarlyWaived = Boolean(detail.isEarlyWaived);
    let status = code || detail.status || (inT && outT ? 'P' : (inT || outT ? resolveConfiguredSinglePunchStatus(emp, detail, rules) : defaultStatus));

    if (!alreadyReconciled && rules.waiveGraceUnderThreshold !== false) {
      if (lateM > 0) {
        const res = applyThresholdGrace(lateM, effectiveLateGrace, true);
        lateM = res.effectiveMinutes;
        isLateWaived = res.waived;
      }
      if (earlyM > 0) {
        const res = applyThresholdGrace(earlyM, effectiveEarlyGrace, true);
        earlyM = res.effectiveMinutes;
        isEarlyWaived = res.waived;
      }
      if (isLateWaived && isEarlyWaived && (/LT|EG/i.test(status))) status = 'P';
      else if (isLateWaived && (/LT/i.test(status))) status = earlyM > 0 ? `EG-${earlyM}` : 'P';
      else if (isEarlyWaived && (/EG/i.test(status))) status = lateM > 0 ? `LT-${lateM}` : 'P';
      else if (lateM > 0 && (/LT/i.test(status))) status = `LT-${lateM}`;
      else if (earlyM > 0 && (/EG/i.test(status))) status = `EG-${earlyM}`;
    } else if (alreadyReconciled && !detail.is_manual && rules.waiveGraceUnderThreshold !== false) {
      // Defensive guard: if rules grace was raised (e.g. 5m -> 10m) before client state refreshed,
      // never show stale LT/EG when late/early minutes fall within the active org grace threshold.
      if (lateM > 0 && lateM <= effectiveLateGrace) {
        lateM = 0;
        isLateWaived = true;
        if (/LT/i.test(status)) status = earlyM > 0 ? `EG-${earlyM}` : 'P';
      }
      if (earlyM > 0 && earlyM <= effectiveEarlyGrace) {
        earlyM = 0;
        isEarlyWaived = true;
        if (/EG/i.test(status)) status = lateM > 0 ? `LT-${lateM}` : 'P';
      }
    }

    // Compute duration in minutes if string formatted
    let durMinutes = 0;
    const durStr = detail.duration || detail.totDuration || '';
    if (durStr && durStr.includes(':')) {
      const parts = durStr.split(':').map(Number);
      durMinutes = (parts[0] || 0) * 60 + (parts[1] || 0);
    }
    const requiredMin = detail.requiredMinutes || 540; // 9.0h default
    const computedShortfall = detail.shortfallMin !== undefined
      ? detail.shortfallMin
      : (inT && outT && durMinutes > 0 ? Math.max(0, requiredMin - durMinutes) : 0);

    return {
      inTime: inT,
      outTime: outT,
      inLocation: detail.inLocation || emp?.loc || 'HQ',
      outLocation: detail.outLocation || emp?.loc || 'HQ',
      isCrossLocation: Boolean(detail.isCrossLocation),
      punchLocations: detail.punchLocations || [],
      duration: durStr,
      totDuration: durStr,
      shortfallMin: computedShortfall,
      requiredMinutes: requiredMin,
      status: status,
      lateMin: lateM,
      earlyMin: earlyM,
      otMin: otM,
      isLateWaived,
      isEarlyWaived,
      isSynthesized: false,
      shiftInfo: detail.shiftInfo || {
        name: emp?.shift || 'General Shift',
        requiredHours: (requiredMin / 60)
      }
    };
  }

  if (!code) {
    return {
      inTime: '',
      outTime: '',
      duration: '',
      totDuration: '',
      status: defaultStatus,
      lateMin: 0,
      earlyMin: 0,
      otMin: 0,
      isLateWaived: false,
      isEarlyWaived: false,
      isSynthesized: true
    };
  }

  // Synthesize from raw code (e.g. LT-15, EG-20, HD, P, A, WO)
  let lateM = 0;
  let earlyM = 0;
  const m1 = code.match(/LT[^\d]*(\d+)/i) || (/\bLT\b|LATE/i.test(code) ? code.match(/(\d+)/) : null);
  if (m1) lateM = parseInt(m1[1], 10) || 0;
  const m2 = code.match(/EG[^\d]*(\d+)/i) || (/\bEG\b|EARLY/i.test(code) ? code.match(/(\d+)/) : null);
  if (m2) earlyM = parseInt(m2[1], 10) || 0;

  const waiveUnder = rules.waiveGraceUnderThreshold !== false;
  const parsedCfgLate = Number(rules.lateGraceMinutes);
  const parsedCfgEarly = Number(rules.earlyGraceMinutes);
  const cfgLateGrace = (rules.lateGraceMinutes !== undefined && rules.lateGraceMinutes !== '' && Number.isFinite(parsedCfgLate)) ? parsedCfgLate : 5;
  const cfgEarlyGrace = (rules.earlyGraceMinutes !== undefined && rules.earlyGraceMinutes !== '' && Number.isFinite(parsedCfgEarly)) ? parsedCfgEarly : 5;

  const lateEval = applyThresholdGrace(lateM, cfgLateGrace, waiveUnder);
  lateM = lateEval.effectiveMinutes;
  const isLateWaived = lateEval.waived;

  const earlyEval = applyThresholdGrace(earlyM, cfgEarlyGrace, waiveUnder);
  earlyM = earlyEval.effectiveMinutes;
  const isEarlyWaived = earlyEval.waived;

  let status = code || defaultStatus;
  if (isLateWaived && isEarlyWaived && (/LT|EG/i.test(status))) status = 'P';
  else if (isLateWaived && (/LT/i.test(status))) status = earlyM > 0 ? `EG-${earlyM}` : 'P';
  else if (isEarlyWaived && (/EG/i.test(status))) status = lateM > 0 ? `LT-${lateM}` : 'P';
  else if (lateM > 0 && (/LT/i.test(status))) status = `LT-${lateM}`;
  else if (earlyM > 0 && (/EG/i.test(status))) status = `EG-${earlyM}`;

  return {
    inTime: '',
    outTime: '',
    duration: '',
    totDuration: '',
    status: status,
    lateMin: lateM,
    earlyMin: earlyM,
    otMin: 0,
    isLateWaived,
    isEarlyWaived,
    isSynthesized: true
  };
}

function parseClockMinutes(timeStr) {
  if (!timeStr) return null;
  const s = String(timeStr).trim();
  const ampmMatch = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (ampmMatch) {
    let h = parseInt(ampmMatch[1], 10);
    const m = parseInt(ampmMatch[2], 10);
    const mer = ampmMatch[3].toUpperCase();
    if (mer === 'PM' && h < 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;
    return h * 60 + m;
  }
  const parts = s.split(':').map(Number);
  if (parts.length < 2 || isNaN(parts[0]) || isNaN(parts[1])) return null;
  return parts[0] * 60 + parts[1];
}

function computeSpanMinutes(startStr, endStr) {
  const sMin = parseClockMinutes(startStr);
  const eMin = parseClockMinutes(endStr);
  if (sMin === null || eMin === null) return 0;
  return eMin > sMin ? (eMin - sMin) : ((1440 - sMin) + eMin);
}

export const NO_PUNCH_ABSENT_GRACE_MINUTES = 60;

function branchMatchesClient(entryBranch, empBranch) {
  const b = String(entryBranch || 'ALL').trim().toLowerCase();
  if (b === 'all') return true;
  const eb = String(empBranch || '').trim().toLowerCase();
  return Boolean(eb && b === eb);
}

function pickBestBranchMatchClient(entries = [], empBranch = '') {
  if (!entries || entries.length === 0) return null;
  const eb = String(empBranch || '').trim().toLowerCase();
  const specific = entries.find(e => String(e.branch || '').trim().toLowerCase() === eb && eb !== '');
  if (specific) return specific;
  return entries.find(e => String(e.branch || 'ALL').trim().toLowerCase() === 'all') || null;
}

export function resolveHolidayAndExceptionClient({
  dateStr,
  empBranch = '',
  holidays = [],
  exceptions = []
}) {
  const matchingExceptions = (exceptions || []).filter(ex => {
    if (!ex || ex.is_active === false || ex.isActive === false) return false;
    const exDate = String(ex.exception_date || ex.exceptionDate || '').slice(0, 10);
    return exDate === dateStr && branchMatchesClient(ex.branch, empBranch);
  });
  const activeException = pickBestBranchMatchClient(matchingExceptions, empBranch);

  if (activeException) {
    const exType = activeException.exception_type || activeException.exceptionType;
    if (exType === 'special_holiday') {
      return { isHoliday: true, isSpecialWorkingDay: false, modifiedStartTime: null };
    }
    if (exType === 'special_working_day') {
      return { isHoliday: false, isSpecialWorkingDay: true, modifiedStartTime: null };
    }
    if (exType === 'modified_working_hours') {
      return {
        isHoliday: false,
        isSpecialWorkingDay: false,
        modifiedStartTime: activeException.custom_start_time || activeException.customStartTime || null
      };
    }
  }

  const matchingHolidays = (holidays || []).filter(h => {
    if (!h || h.is_active === false || h.isActive === false) return false;
    const hDate = String(h.holiday_date || h.holidayDate || '').slice(0, 10);
    return hDate === dateStr && branchMatchesClient(h.branch, empBranch);
  });
  const activeHoliday = pickBestBranchMatchClient(matchingHolidays, empBranch);

  if (activeHoliday) {
    return { isHoliday: true, isSpecialWorkingDay: false, modifiedStartTime: null };
  }

  return { isHoliday: false, isSpecialWorkingDay: false, modifiedStartTime: null };
}

/**
 * Resolve the shift start cutoff (shiftStart + graceMinutes) for an employee on a date.
 * For multi-shift pools on the same day, waits until 60 mins past the latest applicable shift start.
 */
export function resolveShiftCutoffMinutesForDay({
  emp,
  yr,
  monthIdx,
  dayNum,
  orgShifts = [],
  holidays = [],
  exceptions = [],
  graceMinutes = NO_PUNCH_ABSENT_GRACE_MINUTES
}) {
  if (!emp || !yr || monthIdx === undefined || !dayNum) {
    return { isHoliday: false, hasAssignedShift: false, shiftStartMin: null, shiftStart: '', absentAfterMin: null, source: 'none' };
  }

  const y = Number(yr);
  const m = Number(monthIdx);
  const d = Number(dayNum);
  const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dayOfWeek = new Date(y, m, d).getDay();

  const holEx = resolveHolidayAndExceptionClient({
    dateStr,
    empBranch: emp.loc || '',
    holidays,
    exceptions
  });

  if (holEx.isHoliday) {
    return { isHoliday: true, hasAssignedShift: false, shiftStartMin: null, shiftStart: '', absentAfterMin: null, source: 'holiday' };
  }

  if (holEx.modifiedStartTime) {
    const modMin = parseClockMinutes(holEx.modifiedStartTime);
    if (modMin !== null) {
      return {
        isHoliday: false,
        hasAssignedShift: true,
        shiftStartMin: modMin,
        shiftStart: String(holEx.modifiedStartTime).trim(),
        absentAfterMin: modMin + graceMinutes,
        source: 'modified_working_hours'
      };
    }
  }

  const shiftsMap = new Map();
  for (const s of (Array.isArray(orgShifts) ? orgShifts : [])) {
    const sid = s && (s.shift_id || s.shiftId);
    if (sid) shiftsMap.set(String(sid).trim(), s);
  }

  // 1. Explicit date schedule override
  const schedShiftId = emp.shiftSchedules && typeof emp.shiftSchedules === 'object' ? emp.shiftSchedules[dateStr] : null;
  if (schedShiftId && shiftsMap.has(String(schedShiftId).trim())) {
    const rawShift = shiftsMap.get(String(schedShiftId).trim());
    const startStr = rawShift.start_time || rawShift.startTime || '';
    const startMin = parseClockMinutes(startStr);
    if (startMin !== null) {
      return {
        isHoliday: false,
        hasAssignedShift: true,
        shiftStartMin: startMin,
        shiftStart: String(startStr).trim(),
        absentAfterMin: startMin + graceMinutes,
        source: 'shift_schedule'
      };
    }
  }

  // 2. Multi-shift / weekday-scoped assignments (Wait for latest applicable shift start + grace)
  let hadMappedAssignments = false;
  if (Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 0 && shiftsMap.size > 0) {
    const mapped = emp.assignedShifts.filter(as => as && shiftsMap.has(String(as.shiftId || as.shift_id || '').trim()));
    if (mapped.length > 0) {
      hadMappedAssignments = true;
      const applicable = mapped.filter(as => {
        const days = Array.isArray(as.applicableDays) && as.applicableDays.length > 0
          ? as.applicableDays
          : (Array.isArray(as.applicable_days) && as.applicable_days.length > 0 ? as.applicable_days : [0, 1, 2, 3, 4, 5, 6]);
        return days.includes(dayOfWeek);
      });

      if (applicable.length === 0) {
        return { isHoliday: false, hasAssignedShift: false, shiftStartMin: null, shiftStart: '', absentAfterMin: null, source: 'no_shift_today' };
      }

      const starts = [];
      for (const as of applicable) {
        const rawShift = shiftsMap.get(String(as.shiftId || as.shift_id || '').trim());
        const startStr = rawShift?.start_time || rawShift?.startTime || '';
        const startMin = parseClockMinutes(startStr);
        if (startMin !== null) {
          starts.push({ startMin, startTime: String(startStr).trim() });
        }
      }

      if (starts.length > 0) {
        starts.sort((a, b) => b.startMin - a.startMin);
        const latest = starts[0];
        return {
          isHoliday: false,
          hasAssignedShift: true,
          shiftStartMin: latest.startMin,
          shiftStart: latest.startTime,
          absentAfterMin: latest.startMin + graceMinutes,
          shiftCount: starts.length,
          source: starts.length > 1 ? 'multi_shift' : 'assigned_shift'
        };
      }
    }
  }

  // 3. Single assignedShiftId
  if (!hadMappedAssignments && emp.assignedShiftId && shiftsMap.has(String(emp.assignedShiftId).trim())) {
    const rawShift = shiftsMap.get(String(emp.assignedShiftId).trim());
    const startStr = rawShift?.start_time || rawShift?.startTime || '';
    const startMin = parseClockMinutes(startStr);
    if (startMin !== null) {
      return {
        isHoliday: false,
        hasAssignedShift: true,
        shiftStartMin: startMin,
        shiftStart: String(startStr).trim(),
        absentAfterMin: startMin + graceMinutes,
        source: 'assigned_shift_id'
      };
    }
  }

  // 4. Explicit employee shift string fallback (only when catalog/assignments didn't resolve)
  if (!hadMappedAssignments && !emp.assignedShiftId && emp.shift) {
    const firstPart = String(emp.shift).split(/\s*(?:-|–|TO)\s*/i)[0].trim();
    const startMin = parseClockMinutes(firstPart);
    if (startMin !== null) {
      return {
        isHoliday: false,
        hasAssignedShift: true,
        shiftStartMin: startMin,
        shiftStart: firstPart,
        absentAfterMin: startMin + graceMinutes,
        source: 'shift_string'
      };
    }
  }

  return { isHoliday: false, hasAssignedShift: false, shiftStartMin: null, shiftStart: '', absentAfterMin: null, source: 'none' };
}

export function shouldAutoMarkAbsentAfterShift({
  emp,
  year,
  monthIdx,
  dayNum,
  rawCode = '',
  dayDetail = null,
  orgShifts = [],
  holidays = [],
  exceptions = [],
  istToday = null,
  istTime = null,
  graceMinutes = NO_PUNCH_ABSENT_GRACE_MINUTES
}) {
  if (!emp || year === undefined || monthIdx === undefined || dayNum === undefined) {
    return { markAbsent: false, cutoffInfo: null };
  }

  const today = istToday || getIstCurrentDate();
  const time = istTime || getIstCurrentTime();
  const y = Number(year);
  const m = Number(monthIdx);
  const d = Number(dayNum);

  if (y !== Number(today.year) || m !== Number(today.monthIdx) || d !== Number(today.day)) {
    return { markAbsent: false, cutoffInfo: null };
  }

  if (isPreJoiningDate(emp.doj, y, m, d) || isPostExitDate(emp, y, m, d)) {
    return { markAbsent: false, cutoffInfo: null };
  }

  const cleanCode = String(rawCode || '').trim();
  if (cleanCode && cleanCode !== '-') {
    return { markAbsent: false, cutoffInfo: null };
  }

  const cleanDetailStatus = String(dayDetail?.status || '').trim();
  if (cleanDetailStatus && cleanDetailStatus !== '-') {
    return { markAbsent: false, cutoffInfo: null };
  }

  if (dayDetail && (
    dayDetail.is_manual ||
    dayDetail.approved_cr ||
    dayDetail.cleared ||
    dayDetail.inTime ||
    dayDetail.outTime ||
    dayDetail.singlePunch ||
    Number(dayDetail.punchCount || 0) > 0
  )) {
    return { markAbsent: false, cutoffInfo: null };
  }

  const cutoffInfo = resolveShiftCutoffMinutesForDay({
    emp,
    yr: y,
    monthIdx: m,
    dayNum: d,
    orgShifts,
    holidays,
    exceptions,
    graceMinutes
  });

  if (!cutoffInfo.hasAssignedShift || cutoffInfo.isHoliday || cutoffInfo.absentAfterMin === null) {
    return { markAbsent: false, cutoffInfo };
  }

  return {
    markAbsent: Number(time.totalMinutes) >= Number(cutoffInfo.absentAfterMin),
    cutoffInfo
  };
}

export function applyAutoAbsentAfterShift(emp, {
  yr,
  monthIdx,
  daysInMonth = 31,
  orgShifts = [],
  holidays = [],
  exceptions = [],
  istToday = null,
  istTime = null,
  graceMinutes = NO_PUNCH_ABSENT_GRACE_MINUTES
} = {}) {
  if (!emp) return emp;
  const today = istToday || getIstCurrentDate();
  const time = istTime || getIstCurrentTime();
  const targetYear = Number(yr || emp._year || CURRENT_YEAR);

  if (targetYear !== Number(today.year) || Number(monthIdx) !== Number(today.monthIdx)) {
    return emp;
  }
  if (today.day < 1 || today.day > Number(daysInMonth || 31)) {
    return emp;
  }

  const dStr = String(today.day);
  const rawCode = emp.days ? emp.days[dStr] : '';
  const detail = emp.dayDetails ? emp.dayDetails[dStr] : null;

  const { markAbsent, cutoffInfo } = shouldAutoMarkAbsentAfterShift({
    emp,
    year: targetYear,
    monthIdx: Number(monthIdx),
    dayNum: today.day,
    rawCode,
    dayDetail: detail,
    orgShifts,
    holidays,
    exceptions,
    istToday: today,
    istTime: time,
    graceMinutes
  });

  if (!markAbsent) return emp;

  if (!emp.days || typeof emp.days !== 'object') emp.days = {};
  if (!emp.dayDetails || typeof emp.dayDetails !== 'object') emp.dayDetails = {};

  emp.days[dStr] = 'A';
  emp.dayDetails[dStr] = {
    ...(detail && typeof detail === 'object' ? detail : {}),
    status: 'A',
    inTime: '',
    outTime: '',
    duration: '',
    autoAbsentShiftMissed: true,
    shiftStart: cutoffInfo.shiftStart || '',
    cutoffMinutes: graceMinutes
  };
  emp.ab = (Number(emp.ab) || 0) + 1;
  return emp;
}

function normalizeShiftObj(s) {
  if (!s) return null;
  const startTime = s.start_time || s.startTime || '';
  const endTime = s.end_time || s.endTime || '';
  if (!startTime || !endTime) return null;
  const spanMin = computeSpanMinutes(startTime, endTime);
  const requiredHours = spanMin > 0 ? (Math.round((spanMin / 60) * 100) / 100) : (Number(s.required_hours ?? s.requiredHours ?? 0) || 0);
  const breakMinutes = Number(s.break_minutes ?? s.breakMinutes ?? 60) || 0;
  const breakPolicy = s.break_policy || s.breakPolicy || 'inclusive';
  const graceMinutes = Number(s.grace_minutes ?? s.graceMinutes ?? 5);
  const earlyGraceMinutes = Number(s.early_grace_minutes ?? s.earlyGraceMinutes ?? graceMinutes);
  return {
    shiftId: s.shift_id || s.shiftId,
    name: s.name || 'Assigned Shift',
    startTime,
    endTime,
    requiredHours,
    breakMinutes,
    breakPolicy,
    graceMinutes: isNaN(graceMinutes) ? 5 : graceMinutes,
    earlyGraceMinutes: isNaN(earlyGraceMinutes) ? (isNaN(graceMinutes) ? 5 : graceMinutes) : earlyGraceMinutes
  };
}

function resolveEmployeeShiftForDay({ emp, yr, monthIdx, dayNum, orgShifts = [], inMinutes = null }) {
  const shiftsMap = new Map();
  for (const s of orgShifts || []) {
    const id = s.shift_id || s.shiftId;
    if (id) shiftsMap.set(id, s);
  }

  const dayOfWeek = new Date(yr, monthIdx, dayNum).getDay();

  // 1. Assigned shift(s) only (emp.assignedShifts)
  if (Array.isArray(emp?.assignedShifts) && emp.assignedShifts.length > 0) {
    let candidates = emp.assignedShifts
      .map(as => {
        const sid = typeof as === 'string' ? as : (as.shiftId || as.shift_id);
        const shiftObj = shiftsMap.get(sid);
        if (!shiftObj) return null;
        const days = Array.isArray(as?.applicableDays)
          ? as.applicableDays
          : (Array.isArray(as?.applicable_days) ? as.applicable_days : [0, 1, 2, 3, 4, 5, 6]);
        return {
          shift: shiftObj,
          isPrimary: Boolean(as?.isPrimary ?? as?.is_primary),
          applicableDays: days
        };
      })
      .filter(Boolean);

    if (candidates.length > 0) {
      const weekdayMatches = candidates.filter(c => c.applicableDays.includes(dayOfWeek));
      if (weekdayMatches.length > 0) candidates = weekdayMatches;

      if (candidates.length === 1) {
        return normalizeShiftObj(candidates[0].shift);
      }

      let multiShiftWindow = null;
      if (candidates.length > 1) {
        let earliestStartMin = Infinity;
        let latestStartMin = -Infinity;
        for (const c of candidates) {
          const sMin = parseClockMinutes(c.shift.start_time || c.shift.startTime);
          if (sMin !== null) {
            if (sMin < earliestStartMin) earliestStartMin = sMin;
            if (sMin > latestStartMin) latestStartMin = sMin;
          }
        }
        if (earliestStartMin !== Infinity && latestStartMin !== -Infinity) {
          multiShiftWindow = { count: candidates.length, earliestStartMin, latestStartMin };
        }
      }

      if (candidates.length > 1 && typeof inMinutes === 'number' && !isNaN(inMinutes)) {
        let best = null;
        let bestDist = Infinity;
        for (const c of candidates) {
          const sMin = parseClockMinutes(c.shift.start_time || c.shift.startTime);
          if (sMin === null) continue;
          const diff = Math.abs(inMinutes - sMin);
          const wrapDist = Math.min(diff, 1440 - diff);
          if (wrapDist < bestDist || (wrapDist === bestDist && c.isPrimary && !best?.isPrimary)) {
            bestDist = wrapDist;
            best = c;
          }
        }
        if (best) {
          const norm = normalizeShiftObj(best.shift);
          if (norm && multiShiftWindow) norm._multiShiftWindow = multiShiftWindow;
          return norm;
        }
      }

      const primary = candidates.find(c => c.isPrimary) || candidates[0];
      if (primary) {
        const norm = normalizeShiftObj(primary.shift);
        if (norm && multiShiftWindow) norm._multiShiftWindow = multiShiftWindow;
        return norm;
      }
    }
  }

  // 2. Single assignedShiftId (only if explicitly defined in orgShifts)
  const singleId = emp?.assignedShiftId || emp?.assigned_shift_id;
  if (singleId && shiftsMap.has(singleId)) {
    return normalizeShiftObj(shiftsMap.get(singleId));
  }

  // 3. No shift explicitly assigned -> return null (no default or fallback shift)
  return null;
}

export function countSundaysInMonth(year, monthIdx) {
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

export function resolveMonthlyWoCap(rules, year, monthIdx) {
  if (!rules) return 4;
  if (rules.woCapMode === 'matchSundays') {
    return countSundaysInMonth(year, monthIdx);
  }
  return typeof rules.absentToWoCount === 'number'
    ? Math.max(0, rules.absentToWoCount)
    : Math.max(0, parseInt(rules.absentToWoCount, 10) || 4);
}

/**
 * Checks whether an employee has completed `tenureMonths` + month-end roundup.
 * Example: Joined 15 Oct -> +3mo = 15 Jan -> rounded up to end of Jan -> eligible from Feb.
 */
export function isEligibleForLeaveAdjustment(doj, attYear, attMonthIdx, tenureMonths = 3) {
  if (!doj) return false;
  const raw = String(doj).trim();
  if (!raw) return false;
  let y = null;
  let mIdx = null;
  let d = null;
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const dmy = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (iso) {
    y = parseInt(iso[1], 10);
    mIdx = parseInt(iso[2], 10) - 1;
    d = parseInt(iso[3], 10);
  } else if (dmy) {
    d = parseInt(dmy[1], 10);
    mIdx = parseInt(dmy[2], 10) - 1;
    y = parseInt(dmy[3], 10);
  } else {
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return false;
    y = parsed.getFullYear();
    mIdx = parsed.getMonth();
    d = parsed.getDate();
  }
  if (!Number.isFinite(y) || !Number.isFinite(mIdx) || !Number.isFinite(d)) return false;
  const extraMonth = d > 1 ? 1 : 0; // Round up partial month to end of that month
  const eligibleAbsMonth = y * 12 + mIdx + Number(tenureMonths || 3) + extraMonth;
  const currentAbsMonth = Number(attYear) * 12 + Number(attMonthIdx);
  return currentAbsMonth >= eligibleAbsMonth;
}

export function recalculateEmployeeWithRules(emp, rules, selectedMonthIdx = 9, daysInMonth = 31, orgShifts = [], shiftSchedules = []) {
  if (!emp) return emp;
  if (!emp._rawDays) {
    emp._rawDays = JSON.parse(JSON.stringify(emp.days || {}));
  }

  const yr = emp._year || CURRENT_YEAR;
  const enableAtoWo = (rules && rules.enableAbsentToWo === true);
  const maxAtoWo = resolveMonthlyWoCap(rules, yr, selectedMonthIdx);
  const enableLa = (rules && rules.enableLeaveAdjustment !== false);
  const laTenureMonths = Number(rules?.leaveAdjustmentTenureMonths ?? 3);
  const eligibleForLa = enableLa && isEligibleForLeaveAdjustment(emp.doj || emp.dateOfJoining, yr, selectedMonthIdx, laTenureMonths);

  let effectiveLateCount = 0;
  let effectiveLateMin = 0;
  let effectiveEarlyCount = 0;
  let effectiveEarlyMin = 0;
  let presentCount = 0;
  let seCount = 0;
  let abCount = 0;
  let woCount = 0;
  let laCount = 0;
  let missingCount = 0;
  let combinedPenaltyDays = 0;
  let convertedAbsentCount = 0;
  emp.autoWoDays = {};
  emp.laDays = {};

  // Count existing explicit WO/SWO/HWO and LA days in the month so Auto-WO never pushes total WOs above maxAtoWo
  let existingWoCount = 0;
  let existingLaCount = 0;
  for (let dd = 1; dd <= daysInMonth; dd++) {
    const rawCheck = String((emp._rawDays && emp._rawDays[String(dd)]) ?? (emp.days && emp.days[String(dd)]) ?? '').trim().toUpperCase();
    if (/^HWO\b/.test(rawCheck)) existingWoCount += 0.5;
    else if (/^(WO|SWO|SUN|OFF)\b/.test(rawCheck)) existingWoCount += 1;
    if (/^LA\b/.test(rawCheck)) existingLaCount++;
  }

  const istToday = getIstCurrentDate();
  const istTodayIso = `${istToday.year}-${String(istToday.monthIdx + 1).padStart(2, '0')}-${String(istToday.day).padStart(2, '0')}`;
  const inactiveEmp = isEmployeeInactive(emp);
  const normLeftIso = normalizeLeftDateIso(emp);
  emp.terminated = inactiveEmp;
  emp.isActive = !inactiveEmp;
  if (normLeftIso) {
    emp.terminationDate = normLeftIso;
    emp.leftDate = normLeftIso;
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dStr = String(d);

    // Joining Date (DOJ) protection: pre-joining dates stay blank and do not affect totals
    if (isPreJoiningDate(emp.doj, yr, selectedMonthIdx, d)) {
      if (emp.days) {
        emp.days[dStr] = '';
      }
      continue;
    }

    const rawCode = emp._rawDays[dStr] || '';
    const detail = (emp.dayDetails && emp.dayDetails[dStr]) ? emp.dayDetails[dStr] : null;
    const cleanRaw = String(rawCode || '').trim().toUpperCase();
    const isProtectedCode = Boolean(detail?.is_manual || detail?.approved_cr) || /^(WO|SWO|H|HMS|PL|CL|SL|EL|L|HDL|NJ|FILD|FLEX)$/.test(cleanRaw);

    if (isPostExitDate(emp, yr, selectedMonthIdx, d)) {
      if (!isProtectedCode) {
        if (emp.days) {
          emp.days[dStr] = 'LEFT';
        }
        continue;
      }
    } else if (cleanRaw === 'LEFT') {
      if (emp.days) {
        emp.days[dStr] = '';
      }
      continue;
    }

    let curCode = rawCode;
    let lateM = 0;
    let earlyM = 0;

    const waiveUnder = rules.waiveGraceUnderThreshold !== false;

    const inMin = detail?.inTime ? parseClockMinutes(detail.inTime) : null;
    const outMin = detail?.outTime ? parseClockMinutes(detail.outTime) : null;

    const dIso = `${yr}-${String(selectedMonthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const isPastDay = dIso < istTodayIso;

    if (detail && (detail.singlePunch || ((inMin !== null) !== (outMin !== null))) && !isProtectedCode) {
      if (isPastDay) {
        const pastPolicy = String(rules?.singlePunchPastDayPolicy || 'MP').trim().toUpperCase();
        curCode = ['P', 'HD', 'A', 'MP'].includes(pastPolicy) ? pastPolicy : 'MP';
      } else {
        curCode = resolveConfiguredSinglePunchStatus(emp, detail, rules);
      }
      detail.status = curCode;
    } else if (detail && inMin !== null && outMin !== null && !isProtectedCode) {
      // Dynamic Historical Recalculation (No Snapshots): always resolve current assigned shift(s)
      const resolvedShift = resolveEmployeeShiftForDay({
        emp,
        yr,
        monthIdx: selectedMonthIdx,
        dayNum: d,
        orgShifts,
        inMinutes: inMin
      });

      if (!resolvedShift) {
        if (!Array.isArray(orgShifts) || orgShifts.length === 0) {
          // Shifts catalog not loaded yet; preserve authoritative backend status
          curCode = rawCode || 'P';
        } else {
          // No shift assigned by admin -> do not apply any default shift or LT/EG penalties
          curCode = 'P';
          lateM = 0;
          earlyM = 0;
          detail.lateMin = 0;
          detail.earlyMin = 0;
          detail.shortfallMin = 0;
          detail.requiredMinutes = 0;
          detail.status = 'P';
          detail.shiftInfo = null;
        }
      } else {
        const shiftStartMin = parseClockMinutes(resolvedShift.startTime);
        const shiftEndMin = parseClockMinutes(resolvedShift.endTime);
        const effectiveLateGrace = (typeof rules.lateGraceMinutes === 'number') ? rules.lateGraceMinutes : (resolvedShift.graceMinutes ?? 5);
        const effectiveEarlyGrace = (typeof rules.earlyGraceMinutes === 'number') ? rules.earlyGraceMinutes : (resolvedShift.earlyGraceMinutes ?? resolvedShift.graceMinutes ?? 5);

        let elapsedMinutes = outMin - inMin;
        if (elapsedMinutes < 0 || (shiftEndMin < shiftStartMin && outMin < shiftStartMin)) {
          elapsedMinutes = (outMin + 1440) - inMin;
        }
        elapsedMinutes = Math.max(0, elapsedMinutes);

        const netWorkingMinutes = resolvedShift.breakPolicy === 'exclusive'
          ? Math.max(0, elapsedMinutes - (resolvedShift.breakMinutes || 0))
          : elapsedMinutes;

        // Dynamic Total Required Hours = (Shift End Time - Shift Start Time)
        // Dynamic thresholds from Rules (per-shift-length overrides first, else global rules)
        const requiredMin = computeSpanMinutes(resolvedShift.startTime, resolvedShift.endTime);
        const { absentCeilingMin, fullDayMin } = resolveDurationThresholdsMin(rules, requiredMin);

        const lateAnchorMin = shiftStartMin;

        const rawLate = Math.max(0, inMin - lateAnchorMin);
        const lateEval = applyThresholdGrace(rawLate, effectiveLateGrace, waiveUnder);
        const isLateWaived = lateEval.waived;
        lateM = lateEval.effectiveMinutes;

        const effectiveShiftEndMin = (shiftEndMin < shiftStartMin) ? (shiftEndMin + 1440) : shiftEndMin;
        const effectiveOutMin = (outMin < inMin || (shiftEndMin < shiftStartMin && outMin < shiftStartMin))
          ? (outMin + 1440)
          : outMin;
        const rawEarly = Math.max(0, effectiveShiftEndMin - effectiveOutMin);
        const earlyEval = applyThresholdGrace(rawEarly, effectiveEarlyGrace, waiveUnder);
        const isEarlyWaived = earlyEval.waived;
        earlyM = earlyEval.effectiveMinutes;

        if (netWorkingMinutes < absentCeilingMin) {
          curCode = 'A';
        } else if (netWorkingMinutes < fullDayMin) {
          curCode = 'HD';
        } else if (netWorkingMinutes < requiredMin) {
          const waivedGraceMinutes = (isLateWaived ? rawLate : 0) + (isEarlyWaived ? rawEarly : 0);
          if (lateM > 0) {
            curCode = `LT-${lateM}`;
          } else if (earlyM > 0) {
            curCode = `EG-${earlyM}`;
          } else if ((isLateWaived || isEarlyWaived) && (netWorkingMinutes + waivedGraceMinutes) >= requiredMin) {
            lateM = 0;
            earlyM = 0;
            curCode = 'P';
          } else if (rawLate >= rawEarly) {
            const ltVal = rawLate > 0 ? rawLate : Math.max(1, requiredMin - netWorkingMinutes);
            lateM = ltVal;
            curCode = `LT-${ltVal}`;
          } else {
            const egVal = rawEarly > 0 ? rawEarly : Math.max(1, requiredMin - netWorkingMinutes);
            earlyM = egVal;
            curCode = `EG-${egVal}`;
          }
        } else {
          // Net Working Hours >= Total Required Hours -> Present (P)
          lateM = 0;
          earlyM = 0;
          curCode = 'P';
        }

        detail.rawLateMin = rawLate;
        detail.rawEarlyMin = rawEarly;
        detail.lateMin = lateM;
        detail.earlyMin = earlyM;
        detail.isLateWaived = Boolean(isLateWaived && curCode !== `LT-${lateM}`);
        detail.isEarlyWaived = Boolean(isEarlyWaived && curCode !== `EG-${earlyM}`);
        detail.shortfallMin = Math.max(0, requiredMin - netWorkingMinutes);
        detail.requiredMinutes = requiredMin;
        detail.status = curCode;
        detail.shiftInfo = {
          shiftId: resolvedShift.shiftId,
          name: resolvedShift.name,
          start: resolvedShift.startTime,
          end: resolvedShift.endTime,
          requiredHours: Math.round((requiredMin / 60) * 100) / 100,
          graceMinutes: effectiveLateGrace,
          earlyGraceMinutes: effectiveEarlyGrace,
          breakMinutes: resolvedShift.breakMinutes,
          breakPolicy: resolvedShift.breakPolicy
        };
      }
    } else {
      const effectiveLateGrace = (typeof rules.lateGraceMinutes === 'number') ? rules.lateGraceMinutes : (detail?.shiftInfo?.graceMinutes ?? 5);
      const effectiveEarlyGrace = (typeof rules.earlyGraceMinutes === 'number') ? rules.earlyGraceMinutes : (detail?.shiftInfo?.earlyGraceMinutes ?? detail?.shiftInfo?.graceMinutes ?? 5);
      const hasRawBreakdown = Boolean(detail && (typeof detail.rawLateMin === 'number' || typeof detail.rawEarlyMin === 'number'));
      const alreadyReconciled = Boolean(detail && (typeof detail.isLateWaived === 'boolean' || typeof detail.isEarlyWaived === 'boolean'));

      if (hasRawBreakdown) {
        const rawLate = detail.rawLateMin ?? 0;
        const rawEarly = detail.rawEarlyMin ?? 0;
        lateM = applyThresholdGrace(rawLate, effectiveLateGrace, waiveUnder).effectiveMinutes;
        earlyM = applyThresholdGrace(rawEarly, effectiveEarlyGrace, waiveUnder).effectiveMinutes;
        if (!isProtectedCode) {
          if (lateM > 0) curCode = `LT-${lateM}`;
          else if (earlyM > 0) curCode = `EG-${earlyM}`;
          else if (/LT|EG/i.test(rawCode)) curCode = 'P';
        }
      } else {
        if (detail && typeof detail.lateMin === 'number') {
          lateM = detail.lateMin;
        } else {
          const m = rawCode.match(/LT[^\d]*(\d+)/i) || (/\bLT\b|LATE/i.test(rawCode) ? rawCode.match(/(\d+)/) : null);
          if (m) lateM = parseInt(m[1], 10);
        }

        if (detail && typeof detail.earlyMin === 'number') {
          earlyM = detail.earlyMin;
        } else {
          const m = rawCode.match(/EG[^\d]*(\d+)/i) || (/\bEG\b|EARLY/i.test(rawCode) ? rawCode.match(/(\d+)/) : null);
          if (m) earlyM = parseInt(m[1], 10);
        }

        if (!alreadyReconciled && waiveUnder && !isProtectedCode) {
          if (lateM > 0) lateM = applyThresholdGrace(lateM, effectiveLateGrace, true).effectiveMinutes;
          if (earlyM > 0) earlyM = applyThresholdGrace(earlyM, effectiveEarlyGrace, true).effectiveMinutes;
          if (lateM === 0 && earlyM === 0 && /LT|EG/i.test(rawCode)) curCode = 'P';
          else if (lateM > 0 && /LT/i.test(rawCode)) curCode = `LT-${lateM}`;
          else if (earlyM > 0 && /EG/i.test(rawCode)) curCode = `EG-${earlyM}`;
        }
      }
    }

    const isRawAbsent = /(?:^|[\/\s])(A\b|^\d{1,2}A\b|^DA\b|LOP|ABSENT)/i.test(curCode);
    if (enableAtoWo && isRawAbsent && (existingWoCount + convertedAbsentCount) < maxAtoWo) {
      convertedAbsentCount++;
      curCode = 'WO';
      emp.autoWoDays[dStr] = true;
    } else if (
      eligibleForLa &&
      isRawAbsent &&
      (existingLaCount + laCount) < 1 &&
      (existingWoCount + convertedAbsentCount) >= maxAtoWo
    ) {
      // LA (1 day max) unlocks only after 3 months + roundup AND once all monthly WOs are exhausted
      laCount++;
      curCode = 'LA';
      emp.laDays[dStr] = true;
    }

    if (lateM > 0) {
      effectiveLateCount++;
      effectiveLateMin += lateM;
    }
    if (earlyM > 0) {
      effectiveEarlyCount++;
      effectiveEarlyMin += earlyM;
    }

    if (emp.days) {
      emp.days[dStr] = curCode;
    }

    const isLeave = /(?:^|[\/\s])(PL\b|CL\b|SL\b|EL\b|L\b|LEAVE\b)/i.test(curCode);
    const isHalfDayLeave = /(?:^|[\/\s])(HDL\b)/i.test(curCode);
    const isMp = /MP|MISS/i.test(curCode);
    const isLa = /^LA\b/i.test(curCode);
    const isHalfWo = /^HWO\b/i.test(curCode);

    // MP counts as Present in NET DAYS (employee came to work and forgot one punch) while still counting in LT/EG/MP penalty
    if (/(?:^|[\/\s])(P\b|LT\b|EG\b|NJ\b|FILD|FLEX)/i.test(curCode) || isLeave || isMp) presentCount++;
    // HWO = 0.5 Weekly Off + 0.5 worked day (adds 0.5 to WO count and 0.5 to paid work via seCount * 0.5)
    if (/(?:^|[\/\s])(SE\b|SHORT|HD\b)/i.test(curCode) || isHalfDayLeave || isHalfWo) seCount++;
    if (/(?:^|[\/\s])(A\b|^\d{1,2}A\b|^DA\b|LOP)/i.test(curCode) && !isLeave && !isHalfDayLeave && !isLa && !isHalfWo) abCount++;
    if (isHalfWo) woCount += 0.5;
    else if (/(?:^|[\/\s])(WO\b|SWO\b|SUN\b|OFF\b)/i.test(curCode)) woCount += 1;
    if (isMp) missingCount++;

    const isSinglePunchViolation = Boolean(
      /MP|MISS/i.test(curCode) ||
      (detail && (detail.singlePunch || (inMin !== null && outMin === null)) && !isProtectedCode && !detail.is_manual && !detail.approved_cr && !isRawAbsent)
    );
    if (lateM > 0) combinedPenaltyDays++;
    if (earlyM > 0) combinedPenaltyDays++;
    if (isSinglePunchViolation) combinedPenaltyDays++;
  }

  let latCut = 0;
  if (rules.enableLateDeduction) {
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

  emp.late = effectiveLateCount;
  emp.lateMin = effectiveLateMin;
  emp.early = effectiveEarlyCount;
  emp.earlyMin = effectiveEarlyMin;
  emp.penaltyCount = combinedPenaltyDays;
  emp.latCut = latCut;
  emp.tpd = presentCount;
  emp.se = seCount;
  emp.ab = abCount;
  // SE (Sunday Extra) = unused monthly WOs earned as bonus extra days for working on Sundays
  const sundayExtra = rules?.enableAbsentToWo
    ? Math.max(0, Math.round((maxAtoWo - woCount) * 10) / 10)
    : 0;

  emp.wo = woCount;
  emp.la = existingLaCount + laCount;
  emp.sundayExtra = sundayExtra;
  emp.woCap = maxAtoWo;
  emp.convertedWo = convertedAbsentCount;
  emp.missing = missingCount;
  emp.tot = Math.max(0, Math.round((presentCount + woCount + sundayExtra + emp.la + 0.5 * seCount - latCut) * 10) / 10);
  emp.newJoiner = isEmployeeNewJoiner(emp, selectedMonthIdx, rules);

  return emp;
}
