// Attendance Calculation & Rules Engine matching dashboard-v1.html verbatim

import {
  isEmployeeNewJoiner,
  isPreJoiningDate,
  isEmployeeInactive,
  normalizeLeftDateIso,
  isPostExitDate,
  applyThresholdGrace
} from './dateHelpers.js';
export { applyThresholdGrace };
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

    const effectiveLateGrace = (typeof rules.lateGraceMinutes === 'number') ? rules.lateGraceMinutes : (detail.shiftInfo?.graceMinutes ?? 5);
    const effectiveEarlyGrace = (typeof rules.earlyGraceMinutes === 'number') ? rules.earlyGraceMinutes : (detail.shiftInfo?.earlyGraceMinutes ?? detail.shiftInfo?.graceMinutes ?? 5);

    let lateM = detail.lateMin || 0;
    let earlyM = detail.earlyMin || 0;
    const otM = detail.otMin || 0;
    let isLateWaived = Boolean(detail.isLateWaived);
    let isEarlyWaived = Boolean(detail.isEarlyWaived);
    let status = detail.status || code || (inT && outT ? 'P' : (inT || outT ? 'MP' : defaultStatus));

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
  const cfgLateGrace = (typeof rules.lateGraceMinutes === 'number') ? rules.lateGraceMinutes : 5;
  const cfgEarlyGrace = (typeof rules.earlyGraceMinutes === 'number') ? rules.earlyGraceMinutes : 5;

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

export function recalculateEmployeeWithRules(emp, rules, selectedMonthIdx = 9, daysInMonth = 31, orgShifts = [], shiftSchedules = []) {
  if (!emp) return emp;
  if (!emp._rawDays) {
    emp._rawDays = JSON.parse(JSON.stringify(emp.days || {}));
  }

  const enableAtoWo = (rules && rules.enableAbsentToWo === true);
  const maxAtoWo = (rules && typeof rules.absentToWoCount === 'number') ? Math.max(0, rules.absentToWoCount) : 0;

  let effectiveLateCount = 0;
  let effectiveLateMin = 0;
  let effectiveEarlyCount = 0;
  let effectiveEarlyMin = 0;
  let presentCount = 0;
  let seCount = 0;
  let abCount = 0;
  let woCount = 0;
  let missingCount = 0;
  let convertedAbsentCount = 0;
  emp.autoWoDays = {};

  const yr = emp._year || CURRENT_YEAR;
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
    } else if (!inactiveEmp && cleanRaw === 'LEFT') {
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

    if (detail && (detail.singlePunch || (inMin !== null && outMin === null)) && !isProtectedCode) {
      const shiftId = detail.shiftInfo?.shiftId || emp.assignedShiftId || '';
      const loc = detail.inLocation || emp.loc || '';
      const byShift = rules?.singlePunchPolicyByShift && shiftId ? rules.singlePunchPolicyByShift[shiftId] : null;
      const byBranch = rules?.singlePunchPolicyByBranch && loc ? rules.singlePunchPolicyByBranch[loc] : null;
      const cfgPolicy = String(byShift || byBranch || rules?.singlePunchPolicy || 'MP').trim().toUpperCase();
      curCode = ['P', 'HD', 'A', 'MP'].includes(cfgPolicy) ? cfgPolicy : 'MP';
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
    if (enableAtoWo && isRawAbsent && convertedAbsentCount < maxAtoWo) {
      convertedAbsentCount++;
      curCode = 'WO';
      emp.autoWoDays[dStr] = true;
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

    if (/(?:^|[\/\s])(P\b|LT\b|EG\b|NJ\b|FILD|FLEX)/i.test(curCode) || isLeave) presentCount++;
    if (/(?:^|[\/\s])(SE\b|SHORT|HD\b)/i.test(curCode) || isHalfDayLeave) seCount++;
    if (/(?:^|[\/\s])(A\b|^\d{1,2}A\b|^DA\b|LOP)/i.test(curCode) && !isLeave && !isHalfDayLeave) abCount++;
    if (/(?:^|[\/\s])(WO\b|SWO\b|SUN\b|OFF\b)/i.test(curCode)) woCount++;
    if (/MP|MISS/i.test(curCode)) missingCount++;
  }

  let latCut = 0;
  if (rules.enableLateDeduction) {
    if (effectiveLateCount >= (rules.tier2LateCount || 6)) {
      latCut = rules.tier2DeductionDays || 1.0;
    } else if (effectiveLateCount >= (rules.tier1LateCount || 3)) {
      latCut = rules.tier1DeductionDays || 0.5;
    }
  }

  emp.late = effectiveLateCount;
  emp.lateMin = effectiveLateMin;
  emp.early = effectiveEarlyCount;
  emp.earlyMin = effectiveEarlyMin;
  emp.latCut = latCut;
  emp.tpd = presentCount;
  emp.se = seCount;
  emp.ab = abCount;
  emp.wo = woCount;
  emp.convertedWo = convertedAbsentCount;
  emp.missing = missingCount;
  emp.tot = Math.max(0, presentCount + 0.5 * seCount - latCut);
  emp.newJoiner = isEmployeeNewJoiner(emp, selectedMonthIdx, rules);

  return emp;
}
