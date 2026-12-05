// Attendance Calculation & Rules Engine matching dashboard-v1.html verbatim

import { isEmployeeNewJoiner, isPreJoiningDate } from './dateHelpers.js';
import { CURRENT_YEAR } from './constants.js';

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
    let lateM = detail.lateMin || 0;
    let earlyM = detail.earlyMin || 0;
    const otM = detail.otMin || 0;

    const effectiveLateGrace = detail.shiftInfo?.graceMinutes ?? rules.lateGraceMinutes ?? 5;
    const effectiveEarlyGrace = detail.shiftInfo?.earlyGraceMinutes ?? detail.shiftInfo?.graceMinutes ?? rules.earlyGraceMinutes ?? 5;

    let isLateWaived = false;
    if (lateM > 0 && lateM <= effectiveLateGrace && rules.waiveGraceUnderThreshold !== false) {
      lateM = 0;
      isLateWaived = true;
    }

    let isEarlyWaived = false;
    if (earlyM > 0 && earlyM <= effectiveEarlyGrace && rules.waiveGraceUnderThreshold !== false) {
      earlyM = 0;
      isEarlyWaived = true;
    }

    let status = detail.status || code || (inT && outT ? 'P' : (inT || outT ? 'MP' : defaultStatus));
    if (isLateWaived && isEarlyWaived && (/LT|EG/i.test(status))) status = 'P';
    else if (isLateWaived && (/LT/i.test(status))) status = earlyM > 0 ? `EG-${earlyM}` : 'P';
    else if (isEarlyWaived && (/EG/i.test(status))) status = lateM > 0 ? `LT-${lateM}` : 'P';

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

  let isLateWaived = false;
  if (lateM > 0 && lateM <= (rules.lateGraceMinutes || 5) && rules.waiveGraceUnderThreshold) {
    lateM = 0;
    isLateWaived = true;
  }
  let isEarlyWaived = false;
  if (earlyM > 0 && earlyM <= (rules.earlyGraceMinutes || 5) && rules.waiveGraceUnderThreshold) {
    earlyM = 0;
    isEarlyWaived = true;
  }

  let status = code || defaultStatus;
  if (isLateWaived && isEarlyWaived && (/LT|EG/i.test(status))) status = 'P';
  else if (isLateWaived && (/LT/i.test(status))) status = earlyM > 0 ? `EG-${earlyM}` : 'P';
  else if (isEarlyWaived && (/EG/i.test(status))) status = lateM > 0 ? `LT-${lateM}` : 'P';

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

function normalizeShiftObj(s) {
  if (!s) return null;
  const startTime = s.start_time || s.startTime || '09:30';
  const endTime = s.end_time || s.endTime || '18:30';
  const requiredHours = Number(s.required_hours ?? s.requiredHours ?? 9.0) || 9.0;
  const breakMinutes = Number(s.break_minutes ?? s.breakMinutes ?? 60) || 0;
  const breakPolicy = s.break_policy || s.breakPolicy || 'inclusive';
  const graceMinutes = Number(s.grace_minutes ?? s.graceMinutes ?? 5);
  const earlyGraceMinutes = Number(s.early_grace_minutes ?? s.earlyGraceMinutes ?? graceMinutes);
  return {
    shiftId: s.shift_id || s.shiftId || 'shift_general',
    name: s.name || 'General Shift',
    startTime,
    endTime,
    requiredHours,
    breakMinutes,
    breakPolicy,
    graceMinutes: isNaN(graceMinutes) ? 5 : graceMinutes,
    earlyGraceMinutes: isNaN(earlyGraceMinutes) ? (isNaN(graceMinutes) ? 5 : graceMinutes) : earlyGraceMinutes
  };
}

function resolveEmployeeShiftForDay({ emp, yr, monthIdx, dayNum, orgShifts = [], shiftSchedules = [], rules = {}, inMinutes = null }) {
  const shiftsMap = new Map();
  let defaultShift = null;
  for (const s of orgShifts || []) {
    const id = s.shift_id || s.shiftId;
    if (id) shiftsMap.set(id, s);
    if (s.is_default || s.isDefault) defaultShift = s;
  }

  const dateStr = `${yr}-${String(monthIdx + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
  const dayOfWeek = new Date(yr, monthIdx, dayNum).getDay();
  const empKey = emp?.empKey || emp?.emp_key || (emp?.punc ? `punc_${emp.punc}` : '');

  // 1. Date-specific override in shiftSchedules
  if (empKey && Array.isArray(shiftSchedules) && shiftSchedules.length > 0) {
    const sched = shiftSchedules.find(sc => sc.emp_key === empKey && sc.schedule_date === dateStr);
    const schedShiftId = sched?.shift_id || sched?.shiftId;
    if (schedShiftId && shiftsMap.has(schedShiftId)) {
      return normalizeShiftObj(shiftsMap.get(schedShiftId));
    }
  }

  // 2. Multi-shift assignments (emp.assignedShifts)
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

      // Smart Multi-Shift Matching: pick the applicable shift closest to actual punch-in time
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
          if (multiShiftWindow) norm._multiShiftWindow = multiShiftWindow;
          return norm;
        }
      }

      const primary = candidates.find(c => c.isPrimary) || candidates[0];
      if (primary) {
        if (candidates.length === 1 && primary.shift?.is_default) {
          const dName = String(emp?._deptName || emp?.deptName || emp?.dept || '').trim();
          if (dName) {
            const deptSpecial = (orgShifts || []).find(s => {
              const cfg = s?.config && typeof s.config === 'object' ? s.config : {};
              return (String(s?.shift_id || '').startsWith('dept_special_') || cfg.isDepartmentSpecial) &&
                String(cfg.targetDepartment || '').trim().toLowerCase() === dName.toLowerCase();
            });
            if (deptSpecial) return normalizeShiftObj(deptSpecial);
            const deptOv = (rules?.departmentShifts && rules.departmentShifts[dName]) || null;
            if (deptOv && deptOv.shiftStartTime && deptOv.shiftEndTime) {
              const dStart = parseClockMinutes(deptOv.shiftStartTime);
              const dEnd = parseClockMinutes(deptOv.shiftEndTime);
              let computedReqHours = Number(deptOv.requiredHours) || 0;
              if (!computedReqHours && dStart !== null && dEnd !== null) {
                const spanMin = dEnd > dStart ? (dEnd - dStart) : ((1440 - dStart) + dEnd);
                computedReqHours = Math.round((spanMin / 60) * 100) / 100;
              }
              return normalizeShiftObj({
                shift_id: `dept_${dName}`,
                name: `${dName} Special Shift`,
                start_time: deptOv.shiftStartTime,
                end_time: deptOv.shiftEndTime,
                required_hours: computedReqHours || rules?.scheduledHours || 9.0,
                break_minutes: rules?.lunchBreakMinutes || 60,
                grace_minutes: rules?.lateGraceMinutes ?? 5,
                early_grace_minutes: rules?.earlyGraceMinutes ?? 5
              });
            }
          }
        }
        const norm = normalizeShiftObj(primary.shift);
        if (multiShiftWindow) norm._multiShiftWindow = multiShiftWindow;
        return norm;
      }
    }
  }

  // 3. Single assignedShiftId
  const singleId = emp?.assignedShiftId || emp?.assigned_shift_id;
  if (singleId && shiftsMap.has(singleId)) {
    return normalizeShiftObj(shiftsMap.get(singleId));
  }

  // 4. Match by emp.shift string name or embedded HH:MM - HH:MM
  if (emp?.shift) {
    const rawShiftName = String(emp.shift).trim();
    const byName = (orgShifts || []).find(s => String(s.name || '').trim().toLowerCase() === rawShiftName.toLowerCase());
    if (byName) return normalizeShiftObj(byName);
    const timeRange = rawShiftName.match(/(\d{1,2}:\d{2})\s*[-–to]+\s*(\d{1,2}:\d{2})/i);
    if (timeRange) {
      return normalizeShiftObj({
        shift_id: singleId || 'emp_custom_shift',
        name: rawShiftName,
        start_time: timeRange[1],
        end_time: timeRange[2],
        grace_minutes: rules?.lateGraceMinutes ?? 5,
        early_grace_minutes: rules?.earlyGraceMinutes ?? 5
      });
    }
  }

  // 5. Department shift override
  const deptName = emp?._deptName || emp?.deptName || emp?.dept || '';
  const deptOverride = (rules?.departmentShifts && deptName && rules.departmentShifts[deptName]) || null;
  if (deptOverride && deptOverride.shiftStartTime && deptOverride.shiftEndTime) {
    const dStart = parseClockMinutes(deptOverride.shiftStartTime);
    const dEnd = parseClockMinutes(deptOverride.shiftEndTime);
    let computedReqHours = Number(deptOverride.requiredHours) || 0;
    if (!computedReqHours && dStart !== null && dEnd !== null) {
      const spanMin = dEnd > dStart ? (dEnd - dStart) : ((1440 - dStart) + dEnd);
      computedReqHours = Math.round((spanMin / 60) * 100) / 100;
    }
    return normalizeShiftObj({
      shift_id: `dept_${deptName}`,
      name: `${deptName} Shift`,
      start_time: deptOverride.shiftStartTime,
      end_time: deptOverride.shiftEndTime,
      required_hours: computedReqHours || rules?.scheduledHours || 9.0,
      break_minutes: rules?.lunchBreakMinutes || 60,
      grace_minutes: rules?.lateGraceMinutes ?? 5,
      early_grace_minutes: rules?.earlyGraceMinutes ?? 5
    });
  }

  // 6. Org default shift
  if (defaultShift) return normalizeShiftObj(defaultShift);

  // 7. Rules fallback
  return normalizeShiftObj({
    shift_id: 'shift_general',
    name: 'General Shift',
    start_time: rules?.shiftStartTime || '09:30',
    end_time: rules?.shiftEndTime || '18:30',
    required_hours: rules?.scheduledHours || 9.0,
    break_minutes: rules?.lunchBreakMinutes || 60,
    grace_minutes: rules?.lateGraceMinutes ?? 5,
    early_grace_minutes: rules?.earlyGraceMinutes ?? 5
  });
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

    let curCode = rawCode;
    let lateM = 0;
    let earlyM = 0;

    const cleanRaw = String(rawCode || '').trim().toUpperCase();
    const isProtectedCode = /^(WO|SWO|H|HMS|PL|CL|SL|EL|L|HDL|NJ|FILD|FLEX|MP)$/.test(cleanRaw);
    const waiveUnder = rules.waiveGraceUnderThreshold !== false;

    const inMin = detail?.inTime ? parseClockMinutes(detail.inTime) : null;
    const outMin = detail?.outTime ? parseClockMinutes(detail.outTime) : null;

    const nowIst = new Date(Date.now() + 330 * 60000);
    const todayIso = `${nowIst.getUTCFullYear()}-${String(nowIst.getUTCMonth() + 1).padStart(2, '0')}-${String(nowIst.getUTCDate()).padStart(2, '0')}`;
    const cellIso = `${yr}-${String(selectedMonthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const isPastDay = cellIso < todayIso;

    if (detail && inMin !== null && outMin !== null && !isProtectedCode) {
      // Today-onward protection: if a past day already has a snapshotted shiftInfo, keep it
      // so editing an employee's shift today never rewrites historical LT/EG values.
      const hasHistoricalShift = isPastDay && detail.shiftInfo && detail.shiftInfo.start && detail.shiftInfo.end;
      const resolvedShift = hasHistoricalShift
        ? normalizeShiftObj({
            shift_id: detail.shiftInfo.shiftId || 'historical_shift',
            name: detail.shiftInfo.name || 'Shift',
            start_time: detail.shiftInfo.start,
            end_time: detail.shiftInfo.end,
            required_hours: detail.shiftInfo.requiredHours || 9.0,
            break_minutes: detail.shiftInfo.breakMinutes ?? 60,
            break_policy: detail.shiftInfo.breakPolicy || 'inclusive',
            grace_minutes: detail.shiftInfo.graceMinutes ?? rules.lateGraceMinutes ?? 5,
            early_grace_minutes: detail.shiftInfo.earlyGraceMinutes ?? detail.shiftInfo.graceMinutes ?? rules.earlyGraceMinutes ?? 5
          })
        : resolveEmployeeShiftForDay({
            emp,
            yr,
            monthIdx: selectedMonthIdx,
            dayNum: d,
            orgShifts,
            shiftSchedules,
            rules,
            inMinutes: inMin
          });

      const shiftStartMin = parseClockMinutes(resolvedShift.startTime) ?? 570;
      const shiftEndMin = parseClockMinutes(resolvedShift.endTime) ?? 1110;
      const effectiveLateGrace = resolvedShift.graceMinutes ?? rules.lateGraceMinutes ?? 5;
      const effectiveEarlyGrace = resolvedShift.earlyGraceMinutes ?? resolvedShift.graceMinutes ?? rules.earlyGraceMinutes ?? 5;

      let elapsedMinutes = outMin - inMin;
      if (elapsedMinutes < 0 || (shiftEndMin < shiftStartMin && outMin < shiftStartMin)) {
        elapsedMinutes = (outMin + 1440) - inMin;
      }
      elapsedMinutes = Math.max(0, elapsedMinutes);

      const netWorkingMinutes = resolvedShift.breakPolicy === 'exclusive'
        ? Math.max(0, elapsedMinutes - (resolvedShift.breakMinutes || 0))
        : elapsedMinutes;

      const requiredMin = Math.round((resolvedShift.requiredHours || 9.0) * 60);
      const rawAbsentCeilingMin = Math.round((rules.absentCeilingHours || 4.0) * 60);
      const rawFullDayMin = Math.round((rules.fullDayHours || 7.5) * 60);
      const absentCeilingMin = Math.min(rawAbsentCeilingMin, Math.round(requiredMin * 0.45));
      const fullDayMin = Math.min(rawFullDayMin, Math.round(requiredMin * 0.85));

      const multiWin = resolvedShift._multiShiftWindow || null;
      const lateAnchorMin = (multiWin && typeof multiWin.latestStartMin === 'number')
        ? multiWin.latestStartMin
        : shiftStartMin;

      const rawLate = Math.max(0, inMin - lateAnchorMin);
      lateM = (rawLate > 0 && rawLate <= effectiveLateGrace && waiveUnder) ? 0 : rawLate;

      const effectiveShiftEndMin = (shiftEndMin < shiftStartMin) ? (shiftEndMin + 1440) : shiftEndMin;
      const effectiveOutMin = (outMin < inMin || (shiftEndMin < shiftStartMin && outMin < shiftStartMin))
        ? (outMin + 1440)
        : outMin;
      const rawEarly = Math.max(0, effectiveShiftEndMin - effectiveOutMin);
      earlyM = (rawEarly > 0 && rawEarly <= effectiveEarlyGrace && waiveUnder) ? 0 : rawEarly;

      if (netWorkingMinutes < absentCeilingMin) {
        curCode = 'A';
      } else if (netWorkingMinutes < fullDayMin) {
        curCode = 'HD';
      } else if (multiWin) {
        if (lateM > 0) {
          curCode = `LT-${lateM}`;
        } else if (netWorkingMinutes >= requiredMin) {
          earlyM = 0;
          curCode = 'P';
        } else {
          const egVal = earlyM > 0 ? earlyM : Math.max(1, requiredMin - netWorkingMinutes);
          earlyM = egVal;
          curCode = `EG-${egVal}`;
        }
      } else if (lateM > 0) {
        curCode = `LT-${lateM}`;
      } else if (earlyM > 0) {
        curCode = `EG-${earlyM}`;
      } else {
        curCode = 'P';
      }

      detail.lateMin = lateM;
      detail.earlyMin = earlyM;
      detail.shortfallMin = Math.max(0, requiredMin - netWorkingMinutes);
      detail.requiredMinutes = requiredMin;
      detail.status = curCode;
      detail.shiftInfo = {
        shiftId: resolvedShift.shiftId,
        name: resolvedShift.name,
        start: resolvedShift.startTime,
        end: resolvedShift.endTime,
        requiredHours: resolvedShift.requiredHours,
        graceMinutes: effectiveLateGrace,
        earlyGraceMinutes: effectiveEarlyGrace,
        breakMinutes: resolvedShift.breakMinutes,
        breakPolicy: resolvedShift.breakPolicy
      };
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

      const effectiveLateGrace = detail?.shiftInfo?.graceMinutes ?? rules.lateGraceMinutes ?? 5;
      const effectiveEarlyGrace = detail?.shiftInfo?.earlyGraceMinutes ?? detail?.shiftInfo?.graceMinutes ?? rules.earlyGraceMinutes ?? 5;

      const waiveLate = (lateM > 0 && lateM <= effectiveLateGrace && waiveUnder);
      const waiveEarly = (earlyM > 0 && earlyM <= effectiveEarlyGrace && waiveUnder);

      if (waiveLate && waiveEarly) {
        curCode = (rawCode && /LT|EG/i.test(rawCode)) ? 'P' : rawCode;
      } else if (waiveLate) {
        if (earlyM > 0) curCode = `EG-${earlyM}`;
        else if (/LT/i.test(rawCode)) curCode = 'P';
      } else if (waiveEarly) {
        if (lateM > 0) curCode = `LT-${lateM}`;
        else if (/EG/i.test(rawCode)) curCode = 'P';
      } else {
        curCode = rawCode;
      }

      if (waiveLate) lateM = 0;
      if (waiveEarly) earlyM = 0;
    }

    const effectiveLateGraceFinal = detail?.shiftInfo?.graceMinutes ?? rules.lateGraceMinutes ?? 5;
    const effectiveEarlyGraceFinal = detail?.shiftInfo?.earlyGraceMinutes ?? detail?.shiftInfo?.graceMinutes ?? rules.earlyGraceMinutes ?? 5;
    const waiveLate = (lateM === 0 && (detail?.lateMin === 0));
    const waiveEarly = (earlyM === 0 && (detail?.earlyMin === 0));

    const isRawAbsent = /(?:^|[\/\s])(A\b|^\d{1,2}A\b|^DA\b|LOP|ABSENT)/i.test(curCode);
    if (enableAtoWo && isRawAbsent && convertedAbsentCount < maxAtoWo) {
      convertedAbsentCount++;
      curCode = 'WO';
      emp.autoWoDays[dStr] = true;
    }

    if (lateM > 0 && !(lateM <= effectiveLateGraceFinal && waiveUnder)) {
      effectiveLateCount++;
      effectiveLateMin += lateM;
    }
    if (earlyM > 0 && !(earlyM <= effectiveEarlyGraceFinal && waiveUnder)) {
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
