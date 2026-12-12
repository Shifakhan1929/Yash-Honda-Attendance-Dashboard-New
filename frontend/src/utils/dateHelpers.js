// Date and Calendar helper utilities matching dashboard-v1.html logic verbatim

import { CURRENT_YEAR, MONTHS, CALENDAR_WEEKDAYS } from './constants.js';

// Constructing `Intl.DateTimeFormat` costs ~1-2ms in Chrome, and
// resolveCellAttendanceStatus() runs once per attendance cell (hundreds of calls per
// render). Build each formatter once, then reuse the converted value for one second so
// an entire render pass pays for the conversion a single time.
const IST_CACHE_TTL_MS = 1000;
let istDateFormatter = null;
let istTimeFormatter = null;
let istDateCache = { at: 0, value: null };
let istTimeCache = { at: 0, value: null };

export function getCalendarDaysInfo(monthIdx = 9, year = CURRENT_YEAR) {
  const m = MONTHS[monthIdx] || { year, days: 30 };
  const yr = year || m.year || CURRENT_YEAR;
  const firstDow = new Date(yr, monthIdx, 1).getDay(); // 0=Sun .. 6=Sat
  const daysOfWeek = [];
  for (let i = 0; i < 7; i++) {
    daysOfWeek.push(CALENDAR_WEEKDAYS[(firstDow + i) % 7]);
  }
  const sundays = [];
  const dim = (monthIdx === 1) ? ((yr % 4 === 0 && (yr % 100 !== 0 || yr % 400 === 0)) ? 29 : 28) : (m.days || 31);
  for (let d = 1; d <= dim; d++) {
    if (daysOfWeek[(d - 1) % 7] === 'Sun') sundays.push(d);
  }
  return { daysOfWeek, sundays, totalDays: dim };
}

export function formatMasterDate(raw) {
  if (!raw || raw === '-' || raw === '—') return '—';
  const iso = normalizeDojIso(raw);
  if (iso) {
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
  return String(raw).trim();
}

export function parseDateRobust(val) {
  if (!val) return null;
  if (val instanceof Date) return val;
  let s = String(val).trim();
  if (!s || s === '-' || s.toUpperCase() === 'DONE') return null;
  s = s.replace(/(\d+)(st|nd|rd|th)/i, '$1');
  s = s.replace(/-/g, ' ');
  const d = new Date(s);
  if (!isNaN(d.getTime())) return d;
  return null;
}

export function normalizeDojIso(dojRaw) {
  if (!dojRaw || dojRaw === '-' || dojRaw === '—') return null;
  const s = String(dojRaw).trim().replace(/[\sT].*$/, '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const d = parseDateRobust(dojRaw);
  if (d && !isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return null;
}

export function isPreJoiningDate(dojRaw, year, monthIdx, dayNum) {
  const dojIso = normalizeDojIso(dojRaw);
  if (!dojIso || !year || monthIdx === undefined || !dayNum) return false;
  const cellIso = `${year}-${String(Number(monthIdx) + 1).padStart(2, '0')}-${String(Number(dayNum)).padStart(2, '0')}`;
  return cellIso < dojIso;
}

export function isEmployeeInactive(emp) {
  if (!emp || typeof emp !== 'object') return false;
  const meta = emp.extraMeta || emp.extra_meta || {};
  if (Boolean(emp.terminated || emp.isTerminated || meta.terminated)) return true;
  if (emp.active === false || emp.isActive === false || meta.isActive === false) return true;
  const topStatus = String(emp.status || '').trim().toLowerCase();
  const metaStatus = String(meta.status || '').trim().toLowerCase();
  return topStatus === 'inactive' || metaStatus === 'inactive';
}

export function normalizeLeftDateIso(emp) {
  if (!emp || typeof emp !== 'object') return null;
  const meta = emp.extraMeta || emp.extra_meta || {};
  const raw = emp.terminationDate || emp.leftDate || meta.terminationDate || meta.leftDate || '';
  return normalizeDojIso(raw);
}

export function getEmployeeTerminationType(emp) {
  if (!isEmployeeInactive(emp)) return 'active';
  const meta = emp.extraMeta || emp.extra_meta || {};
  const rawType = String(emp.terminationType || meta.terminationType || '').trim().toLowerCase();
  if (rawType === 'specific_date' || rawType === 'full_month') return rawType;
  return normalizeLeftDateIso(emp) ? 'specific_date' : 'full_month';
}

export function isPostExitDate(emp, year, monthIdx, dayNum) {
  if (!isEmployeeInactive(emp) || !year || monthIdx === undefined || !dayNum) return false;
  const leftIso = normalizeLeftDateIso(emp);
  if (leftIso) {
    const cellIso = `${year}-${String(Number(monthIdx) + 1).padStart(2, '0')}-${String(Number(dayNum)).padStart(2, '0')}`;
    return cellIso >= leftIso;
  }
  return getEmployeeTerminationType(emp) === 'full_month';
}

/**
 * Hide inactive employees from future monthly views strictly after their exit month
 * unless that month already holds non-LEFT recorded attendance.
 */
export function isEmployeeHiddenInMonth(emp, year, monthIdx) {
  if (!isEmployeeInactive(emp)) return false;
  const yr = Number(year || CURRENT_YEAR);
  const m = Number(monthIdx);
  if (isNaN(yr) || isNaN(m)) return false;

  const meta = emp.extraMeta || emp.extra_meta || {};
  const exitIso =
    normalizeLeftDateIso(emp) ||
    normalizeDojIso(emp.deactivatedAt || meta.deactivatedAt || emp.updatedAt || emp.updated_at);
  if (!exitIso) return false;

  const viewYm = `${yr}-${String(m + 1).padStart(2, '0')}`;
  const exitYm = exitIso.slice(0, 7);
  if (viewYm <= exitYm) return false;

  const hasNonExitData = Object.values(emp.days || {}).some((v) => {
    const c = String(v || '').trim().toUpperCase();
    return Boolean(c && c !== 'LEFT' && c !== '-');
  });
  return !hasNonExitData;
}

export function isEmployeeNewJoiner(emp, monthIdx = 9, rules = {}, year = null) {
  if (!emp || !emp.doj) return false;
  const maxDays = (rules && rules.newJoinerDays !== undefined && rules.newJoinerDays !== null)
    ? Number(rules.newJoinerDays)
    : 60;
  if (!Number.isFinite(maxDays) || maxDays <= 0) return false;

  const dojIso = normalizeDojIso(emp.doj);
  let dojUtcMs = null;
  if (dojIso) {
    const [dy, dm, dd] = dojIso.split('-').map(Number);
    dojUtcMs = Date.UTC(dy, dm - 1, dd);
  } else {
    const parsed = parseDateRobust(emp.doj);
    if (parsed) {
      dojUtcMs = Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
    }
  }
  if (dojUtcMs === null) return false;

  const ist = getIstCurrentDate();
  const yr = Number(year || emp._year || (MONTHS[monthIdx] && MONTHS[monthIdx].year) || CURRENT_YEAR);
  const isLeap = (yr % 4 === 0 && (yr % 100 !== 0 || yr % 400 === 0));
  const mDays = monthIdx === 1 ? (isLeap ? 29 : 28) : ((MONTHS[monthIdx] && MONTHS[monthIdx].days) || 30);
  const isCurrentMonth = Number(monthIdx) === Number(ist.monthIdx) && yr === Number(ist.year);
  const refUtcMs = isCurrentMonth
    ? Date.UTC(ist.year, ist.monthIdx, ist.day)
    : Date.UTC(yr, Number(monthIdx), mDays);

  const diffDays = Math.floor((refUtcMs - dojUtcMs) / 86400000);
  return diffDays >= 0 && diffDays <= maxDays;
}

export function getIstCurrentDate() {
  const now = Date.now();
  if (istDateCache.value && now - istDateCache.at < IST_CACHE_TTL_MS) {
    return istDateCache.value;
  }

  let result;
  try {
    if (!istDateFormatter) {
      istDateFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric'
      });
    }
    const date = new Date(now);
    const parts = istDateFormatter.formatToParts(date);
    let year = date.getFullYear();
    let month = date.getMonth() + 1;
    let day = date.getDate();
    for (const p of parts) {
      if (p.type === 'year') year = parseInt(p.value, 10);
      if (p.type === 'month') month = parseInt(p.value, 10);
      if (p.type === 'day') day = parseInt(p.value, 10);
    }
    result = Object.freeze({
      year,
      monthIdx: month - 1, // 0-indexed: 0 = Jan, 10 = Nov
      day
    });
  } catch {
    const dt = new Date(now + (330 * 60 * 1000));
    result = Object.freeze({
      year: dt.getUTCFullYear(),
      monthIdx: dt.getUTCMonth(),
      day: dt.getUTCDate()
    });
  }

  istDateCache = { at: now, value: result };
  return result;
}

export function getIstCurrentTime() {
  const now = Date.now();
  if (istTimeCache.value && now - istTimeCache.at < IST_CACHE_TTL_MS) {
    return istTimeCache.value;
  }

  let result;
  try {
    if (!istTimeFormatter) {
      istTimeFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        hour: 'numeric',
        minute: 'numeric',
        hour12: false
      });
    }
    const date = new Date(now);
    const parts = istTimeFormatter.formatToParts(date);
    let hours = date.getHours();
    let minutes = date.getMinutes();
    for (const p of parts) {
      if (p.type === 'hour') hours = parseInt(p.value, 10) % 24;
      if (p.type === 'minute') minutes = parseInt(p.value, 10);
    }
    result = Object.freeze({
      hours,
      minutes,
      totalMinutes: hours * 60 + minutes
    });
  } catch {
    const dt = new Date(now + (330 * 60 * 1000));
    const hours = dt.getUTCHours();
    const minutes = dt.getUTCMinutes();
    result = Object.freeze({
      hours,
      minutes,
      totalMinutes: hours * 60 + minutes
    });
  }

  istTimeCache = { at: now, value: result };
  return result;
}

/**
 * Deterministically resolve an employee's applicable shift for a specific date.
 * Preserves historical shiftInfo recorded on dayDetails[dayNum].
 */
export function resolveEmployeeShiftForDate(emp, { dayNum, monthIdx, year, shifts = [], rules = {} } = {}) {
  const dStr = dayNum != null ? String(dayNum) : '';
  const detail = (emp && dStr && emp.dayDetails && emp.dayDetails[dStr]) ? emp.dayDetails[dStr] : null;
  if (detail && detail.shiftInfo && (detail.shiftInfo.start || detail.shiftInfo.start_time)) {
    return {
      shift_id: detail.shiftInfo.shiftId || emp?.assignedShiftId || 'shift_general',
      name: detail.shiftInfo.name || 'Assigned Shift',
      start_time: detail.shiftInfo.start || detail.shiftInfo.start_time,
      end_time: detail.shiftInfo.end || detail.shiftInfo.end_time,
      required_hours: detail.shiftInfo.requiredHours || 9.0,
      grace_minutes: detail.shiftInfo.graceMinutes ?? rules.lateGraceMinutes ?? 5,
      early_grace_minutes: detail.shiftInfo.earlyGraceMinutes ?? rules.earlyGraceMinutes ?? 5,
      break_minutes: detail.shiftInfo.breakMinutes ?? rules.lunchBreakMinutes ?? 60,
      break_policy: detail.shiftInfo.breakPolicy || 'inclusive'
    };
  }

  const shiftsMap = new Map((shifts || []).map(s => [s.shift_id, s]));
  const y = Number(year || CURRENT_YEAR);
  const m = typeof monthIdx === 'number' ? monthIdx : ACTIVE_MONTH_IDX;
  const d = Number(dayNum || 1);
  const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dayOfWeek = new Date(y, m, d).getDay();

  // 1. Explicit date schedule override
  if (emp && emp.shiftSchedules && emp.shiftSchedules[dateStr]) {
    const scId = emp.shiftSchedules[dateStr];
    if (shiftsMap.has(scId)) return shiftsMap.get(scId);
  }

  // 2. Multi-shift weekday match (ordered by slotOrder)
  if (emp && Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 0) {
    const match = emp.assignedShifts.find(as => {
      const days = Array.isArray(as.applicableDays) ? as.applicableDays : [0, 1, 2, 3, 4, 5, 6];
      return days.includes(dayOfWeek) && shiftsMap.has(as.shiftId);
    });
    if (match) return shiftsMap.get(match.shiftId);

    const primary = emp.assignedShifts.find(as => as.isPrimary && shiftsMap.has(as.shiftId)) ||
                    emp.assignedShifts.find(as => shiftsMap.has(as.shiftId));
    if (primary) return shiftsMap.get(primary.shiftId);
  }

  // 3. Single assignedShiftId
  if (emp && emp.assignedShiftId && shiftsMap.has(emp.assignedShiftId)) {
    return shiftsMap.get(emp.assignedShiftId);
  }

  return null;
}

export function resolveShiftEndMinutes(emp, rules = {}, dateCtx = null) {
  const resolved = dateCtx ? resolveEmployeeShiftForDate(emp, { ...dateCtx, rules }) : null;
  if (resolved && resolved.end_time) {
    const parts = String(resolved.end_time).split(':').map(Number);
    if (!isNaN(parts[0])) return parts[0] * 60 + (parts[1] || 0);
  }

  // Check assigned employee shift string first (e.g. "09:00 - 18:00" or "09:30 TO 18:30")
  if (emp && emp.shift) {
    const s = String(emp.shift);
    const parts = s.includes('TO') ? s.split('TO') : s.split('-');
    if (parts.length > 1) {
      const match = parts[1].trim().match(/(\d{1,2}):(\d{2})/);
      if (match) {
        return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
      }
    }
  }

  const deptName = (emp && (emp.dept || emp.deptName || emp.department || '')) || '';
  const deptOverride = (rules && rules.departmentShifts && deptName && rules.departmentShifts[deptName])
    ? rules.departmentShifts[deptName]
    : null;
  const shiftEndStr = (deptOverride && deptOverride.shiftEndTime) || (rules && rules.shiftEndTime) || '18:30';
  const parts = String(shiftEndStr).split(':').map(Number);
  const h = isNaN(parts[0]) ? 18 : parts[0];
  const m = isNaN(parts[1]) ? 30 : parts[1];
  return h * 60 + m;
}

/**
 * Resolve configured Single Punch policy ('MP' | 'A' | 'P' | 'HD') with
 * Shift override > Branch override > Global rule priority.
 */
export function resolveConfiguredSinglePunchStatus(emp = null, detail = null, rules = {}) {
  const shiftId = detail?.shiftInfo?.shiftId || emp?.assignedShiftId || '';
  const loc = detail?.inLocation || detail?.outLocation || emp?.loc || '';
  const byShift = rules?.singlePunchPolicyByShift && shiftId ? rules.singlePunchPolicyByShift[shiftId] : null;
  const byBranch = rules?.singlePunchPolicyByBranch && loc ? rules.singlePunchPolicyByBranch[loc] : null;
  const cfgPolicy = String(byShift || byBranch || rules?.singlePunchPolicy || 'MP').trim().toUpperCase();
  return ['P', 'HD', 'A', 'MP'].includes(cfgPolicy) ? cfgPolicy : 'MP';
}

/**
 * Resolves the accurate attendance status for an employee on a given day.
 * Implements strict business rules:
 * - Rule 1 (No punch yet, shift ongoing today): Cell is BLANK ('').
 * - Rule 2 (No punch, shift ended today or past working day): Marked 'A' (Absent).
 * - Rule 3 (Sunday / Weekly Off / Holiday): Marked 'WO' or existing non-working day code, NEVER 'A'.
 * - Rule 4 (Punch exists): Uses genuine punch status (P, LT-X, EG-X, MP, HD, etc.) and punch timings.
 * - Future dates: Strictly blank ('').
 */
export function resolveCellAttendanceStatus({
  rawPunch = '',
  dayDetail = null,
  dayNum,
  monthIdx,
  year,
  isSunday = false,
  emp = null,
  rules = {},
  istDate = null,
  istTime = null
}) {
  const ist = istDate || getIstCurrentDate();
  const y = Number(year);
  const m = Number(monthIdx);
  const d = Number(dayNum);

  // 1. Future Dates: Strictly Blank (unless post-exit LEFT marker applies)
  if (emp && isPostExitDate(emp, y, m, d)) {
    return { status: 'LEFT', isBlank: false, isFuture: false, isPostExit: true, reason: 'post_exit' };
  }
  if (y > ist.year || (y === ist.year && m > ist.monthIdx) || (y === ist.year && m === ist.monthIdx && d > ist.day)) {
    return { status: '', isBlank: true, isFuture: true, reason: 'future' };
  }

  const cleanRaw = String(rawPunch || '').trim();
  const detailStatus = String(dayDetail?.status || '').trim();
  const cleanStatus = cleanRaw || detailStatus;
  if (cleanStatus.toUpperCase() === 'LEFT') {
    return { status: 'LEFT', isBlank: false, isFuture: false, isPostExit: true, reason: 'post_exit' };
  }

  // 2. Explicit Recorded Punch / Status Evidence Exists
  if (cleanStatus) {
    return {
      status: cleanStatus,
      isBlank: false,
      isFuture: false,
      hasPunchEvidence: true,
      inTime: dayDetail?.inTime || '',
      outTime: dayDetail?.outTime || '',
      duration: dayDetail?.duration || ''
    };
  }

  // Also check if dayDetail has inTime or outTime even without cleanStatus
  if (dayDetail && (dayDetail.inTime || dayDetail.outTime)) {
    const singlePunchStatus = (dayDetail.inTime && dayDetail.outTime)
      ? 'P'
      : resolveConfiguredSinglePunchStatus(emp, dayDetail, rules);
    return {
      status: singlePunchStatus,
      isBlank: false,
      isFuture: false,
      hasPunchEvidence: true,
      inTime: dayDetail.inTime || '',
      outTime: dayDetail.outTime || '',
      duration: dayDetail.duration || ''
    };
  }

  // 3. NO Punch Evidence Exists:
  // 3a. Sunday / Weekly Off / Holiday Protection
  if (isSunday) {
    return {
      status: 'WO',
      isBlank: false,
      isFuture: false,
      isWeeklyOff: true,
      reason: 'sunday_wo'
    };
  }

  const isToday = (y === ist.year && m === ist.monthIdx && d === ist.day);

  // 3b. TODAY with NO punch yet:
  if (isToday) {
    const time = istTime || getIstCurrentTime();
    const shiftEndMin = resolveShiftEndMinutes(emp, rules);

    // Rule 1: Shift is ongoing or has not ended yet -> Cell must remain BLANK!
    if (time.totalMinutes < shiftEndMin) {
      return {
        status: '',
        isBlank: true,
        isFuture: false,
        isShiftOngoing: true,
        reason: 'shift_ongoing_no_punch'
      };
    }

    // Rule 2: Shift has completed today, but genuinely no valid punch exists -> Display 'A'!
    return {
      status: 'A',
      isBlank: false,
      isFuture: false,
      isAbsent: true,
      reason: 'shift_completed_no_punch'
    };
  }

  // 3c. PAST working day with NO punch -> Display 'A' (Absent)
  return {
    status: 'A',
    isBlank: false,
    isFuture: false,
    isAbsent: true,
    reason: 'past_day_no_punch'
  };
}

export function isFutureDate(year, monthIdx, dayNum) {
  const ist = getIstCurrentDate();
  const y = Number(year);
  const m = Number(monthIdx);
  const d = Number(dayNum);
  if (y > ist.year) return true;
  if (y < ist.year) return false;
  if (m > ist.monthIdx) return true;
  if (m < ist.monthIdx) return false;
  return d > ist.day;
}

export function getIstCutoffUtcMs(lockDays = 14) {
  const istMs = Date.now() + (330 * 60 * 1000); // UTC+5:30
  const dt = new Date(istMs);
  const todayIstUtc = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
  return todayIstUtc - (lockDays * 86400 * 1000);
}

export function isDatePastLockWindowClient() {
  return false;
}

export function isCellLockedForEdit() {
  return false;
}

export function calculateGraceTime(timeStr, deltaMins) {
  if (!timeStr || !timeStr.includes(':')) return '';
  const parts = timeStr.split(':');
  let totalM = (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0) + deltaMins;
  if (totalM < 0) totalM += 1440;
  totalM = totalM % 1440;
  const h = Math.floor(totalM / 60);
  const m = totalM % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const dispH = h % 12 === 0 ? 12 : h % 12;
  return `${String(dispH).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function formatHoursToHoursMins(valInHours) {
  if (valInHours == null || isNaN(valInHours)) return '0 hours : 00 mins';
  const num = Number(valInHours);
  const isNegative = num < 0;
  const totalMins = Math.round(Math.abs(num) * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  const prefix = isNegative ? '-' : '';
  return `${prefix}${h} hours : ${String(m).padStart(2, '0')} mins`;
}

export function formatMinToHHMM(mins) {
  if (!mins) return '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h > 0 ? h + 'h ' : ''}${m}m`;
}

export function getEmployeeDayBiometric(emp, dayNum, rules = {}) {
  const dStr = String(dayNum);
  const code = (emp && emp.days && emp.days[dStr]) ? String(emp.days[dStr]).trim() : '';
  const detail = (emp && emp.dayDetails && emp.dayDetails[dStr]) ? emp.dayDetails[dStr] : null;

  if (detail && (detail.inTime || detail.outTime || detail.lateMin || detail.earlyMin || detail.status)) {
    if (String(code || detail.status || '').trim().toUpperCase() === 'LEFT') {
      return { inTime: '', outTime: '', status: 'LEFT', duration: '', lateHour: '', earlyHour: '', otDuration: '', totDuration: '', lateMin: 0, earlyMin: 0, otMin: 0, isLateWaived: false, isEarlyWaived: false };
    }
    const inT = detail.inTime || '';
    const outT = detail.outTime || '';
    const alreadyReconciled = (
      typeof detail.isLateWaived === 'boolean' ||
      typeof detail.isEarlyWaived === 'boolean' ||
      typeof detail.rawLateMin === 'number' ||
      typeof detail.rawEarlyMin === 'number'
    );
    const waiveUnder = rules.waiveGraceUnderThreshold !== false;
    const cfgLateGrace = (typeof rules.lateGraceMinutes === 'number') ? rules.lateGraceMinutes : 5;
    const cfgEarlyGrace = (typeof rules.earlyGraceMinutes === 'number') ? rules.earlyGraceMinutes : 5;

    let lateM = detail.lateMin || 0;
    let earlyM = detail.earlyMin || 0;
    const otM = detail.otMin || 0;

    let isLateWaived = Boolean(detail.isLateWaived);
    let isEarlyWaived = Boolean(detail.isEarlyWaived);
    let st = code || detail.status || (inT || outT ? 'Present' : '-');

    if (!alreadyReconciled && waiveUnder) {
      if (lateM > 0) {
        const res = applyThresholdGrace(lateM, cfgLateGrace, true);
        lateM = res.effectiveMinutes;
        isLateWaived = res.waived;
      }
      if (earlyM > 0) {
        const res = applyThresholdGrace(earlyM, cfgEarlyGrace, true);
        earlyM = res.effectiveMinutes;
        isEarlyWaived = res.waived;
      }
      if (isLateWaived && /LT/i.test(st)) st = 'Present';
      else if (lateM > 0 && /LT/i.test(st)) st = `LT-${lateM}`;
      if (isEarlyWaived && /EG/i.test(st)) st = 'Present';
      else if (earlyM > 0 && /EG/i.test(st)) st = `EG-${earlyM}`;
    }

    let durStr = detail.duration || '';
    let totDurStr = detail.totDuration || '';
    if (!durStr && inT && outT) {
      durStr = '08:15';
      totDurStr = '09:15';
    }
    return {
      inTime: inT,
      outTime: outT,
      status: st,
      duration: durStr,
      lateHour: lateM > 0 ? formatMinToHHMM(lateM) : '',
      earlyHour: earlyM > 0 ? formatMinToHHMM(earlyM) : '',
      otDuration: otM > 0 ? formatMinToHHMM(otM) : '',
      totDuration: totDurStr || durStr,
      lateMin: lateM,
      earlyMin: earlyM,
      otMin: otM,
      isLateWaived,
      isEarlyWaived
    };
  }

  if (!code || code === '-') {
    return { inTime: '', outTime: '', status: '-', duration: '', lateHour: '', earlyHour: '', otDuration: '', totDuration: '', lateMin: 0, earlyMin: 0, otMin: 0 };
  }
  if (code.toUpperCase() === 'LEFT') {
    return { inTime: '', outTime: '', status: 'LEFT', duration: '', lateHour: '', earlyHour: '', otDuration: '', totDuration: '', lateMin: 0, earlyMin: 0, otMin: 0 };
  }

  const isLate = /\bLT\b|LATE/i.test(code);
  const isEarly = /\bEG\b|EARLY/i.test(code);
  const lateMatch = code.match(/LT[^\d]*(\d+)/i) || (isLate ? code.match(/(\d+)/) : null);
  const earlyMatch = code.match(/EG[^\d]*(\d+)/i) || (isEarly ? code.match(/(\d+)/) : null);
  let rawLateM = lateMatch ? parseInt(lateMatch[1], 10) : (isLate ? 25 : 0);
  let rawEarlyM = earlyMatch ? parseInt(earlyMatch[1], 10) : (isEarly ? 20 : 0);

  const waiveUnder = rules.waiveGraceUnderThreshold !== false;
  const cfgLateGrace = (typeof rules.lateGraceMinutes === 'number') ? rules.lateGraceMinutes : 5;
  const cfgEarlyGrace = (typeof rules.earlyGraceMinutes === 'number') ? rules.earlyGraceMinutes : 5;

  const lateEval = applyThresholdGrace(rawLateM, cfgLateGrace, waiveUnder);
  let lateM = lateEval.effectiveMinutes;
  let isLateWaived = lateEval.waived;

  const earlyEval = applyThresholdGrace(rawEarlyM, cfgEarlyGrace, waiveUnder);
  let earlyM = earlyEval.effectiveMinutes;
  let isEarlyWaived = earlyEval.waived;

  let finalStatus = code;
  if (isLateWaived && isLate && !isEarly) finalStatus = 'Present';
  else if (isEarlyWaived && isEarly && !isLate) finalStatus = 'Present';
  else if (isLateWaived && isLate && isEarly && !isEarlyWaived) finalStatus = `EG-${earlyM}`;
  else if (isEarlyWaived && isEarly && isLate && !isLateWaived) finalStatus = `LT-${lateM}`;
  else if (!isLateWaived && isLate && lateM > 0) finalStatus = `LT-${lateM}`;
  else if (!isEarlyWaived && isEarly && earlyM > 0) finalStatus = `EG-${earlyM}`;

  let inT = '';
  let outT = '';
  let dur = '';
  const sUpper = code.toUpperCase();
  if (/\b(P|PRESENT)\b/i.test(sUpper)) {
    inT = '09:30 am';
    outT = '06:30 pm';
    dur = '09:00';
  } else if (/\b(HD|HALF|H\b)\b/i.test(sUpper)) {
    inT = '09:30 am';
    outT = '01:30 pm';
    dur = '04:00';
  } else if (isLate || isEarly) {
    const inH = 9 + Math.floor((30 + rawLateM) / 60);
    const inM = (30 + rawLateM) % 60;
    const ampm = inH >= 12 ? 'pm' : 'am';
    const dispH = inH % 12 === 0 ? 12 : inH % 12;
    inT = `${String(dispH).padStart(2, '0')}:${String(inM).padStart(2, '0')} ${ampm}`;
    outT = isEarly ? '06:10 pm' : '06:40 pm';
    dur = '08:00';
  }

  return {
    inTime: inT,
    outTime: outT,
    status: finalStatus,
    duration: dur,
    lateHour: lateM > 0 ? formatMinToHHMM(lateM) : '',
    earlyHour: earlyM > 0 ? formatMinToHHMM(earlyM) : '',
    otDuration: '',
    totDuration: dur,
    lateMin: lateM,
    earlyMin: earlyM,
    otMin: 0,
    isLateWaived,
    isEarlyWaived
  };
}

export function applyThresholdGrace(rawMinutes, graceMinutes, waiveUnder = true) {
  const raw = Math.max(0, Number(rawMinutes) || 0);
  if (raw === 0) return { effectiveMinutes: 0, waived: false };
  const grace = Math.max(0, Number(graceMinutes) || 0);
  if (waiveUnder && raw <= grace) {
    return { effectiveMinutes: 0, waived: true };
  }
  return { effectiveMinutes: raw, waived: false };
}

export function getEmployeeKey(emp) {
  if (!emp) return '';
  if (emp.empKey) return String(emp.empKey).trim();
  if (emp.punc != null && String(emp.punc).trim() !== '') {
    return 'punc_' + String(emp.punc).trim();
  }
  if (emp.sl != null && String(emp.sl).trim() !== '') {
    return 'sl_' + String(emp.sl).trim();
  }
  return 'name_' + String(emp.name || '').trim().toLowerCase();
}
