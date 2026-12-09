// Shared helpers for computing shift durations and detecting Special Shifts
// Rule: any shift whose duration is not 9 hours is marked as a Special Shift.

/**
 * Computes numeric shift duration in hours using required_hours/requiredHours first,
 * falling back to start_time/end_time span (e.g., "10:00" -> "18:00" = 8).
 */
export function getShiftDurationHours(shiftOrObj) {
  if (!shiftOrObj || typeof shiftOrObj !== 'object') return null;
  const reqRaw = shiftOrObj.required_hours ?? shiftOrObj.requiredHours;
  const reqNum = Number(reqRaw);
  if (Number.isFinite(reqNum) && reqNum > 0) return reqNum;

  const st = String(shiftOrObj.start_time ?? shiftOrObj.startTime ?? shiftOrObj.start ?? '').trim();
  const en = String(shiftOrObj.end_time ?? shiftOrObj.endTime ?? shiftOrObj.end ?? '').trim();
  const [sh, sm] = st.split(':').map(Number);
  const [eh, em] = en.split(':').map(Number);
  if (!isNaN(sh) && !isNaN(sm) && !isNaN(eh) && !isNaN(em)) {
    let mins = (eh * 60 + em) - (sh * 60 + sm);
    if (mins <= 0) mins += 1440;
    if (mins > 0) return Number((mins / 60).toFixed(2));
  }
  return null;
}

/**
 * Parses a shift string like "10:00 - 18:00" or "10 TO 6" into numeric hours.
 */
export function parseShiftStringHours(shiftStr) {
  if (!shiftStr || typeof shiftStr !== 'string') return null;
  const parts = shiftStr.split(/\s*(?:-|–|TO)\s*/i).map((s) => s.trim());
  if (parts.length !== 2) return null;

  const parseToken = (tok) => {
    const m = tok.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
    if (!m) return null;
    let h = parseInt(m[1], 10);
    const min = m[2] ? parseInt(m[2], 10) : 0;
    const ap = m[3] ? m[3].toUpperCase() : null;
    if (ap === 'PM' && h < 12) h += 12;
    if (ap === 'AM' && h === 12) h = 0;
    return { h, min, ap, hasColon: Boolean(m[2]) };
  };

  const s = parseToken(parts[0]);
  const e = parseToken(parts[1]);
  if (!s || !e) return null;

  let sMin = s.h * 60 + s.min;
  let eMin = e.h * 60 + e.min;
  if (!e.ap && e.h >= 1 && e.h < 8 && (!e.hasColon || eMin <= sMin)) {
    eMin = (e.h + 12) * 60 + e.min;
  }
  let span = eMin - sMin;
  if (span <= 0) span += 1440;
  return span > 0 ? Number((span / 60).toFixed(2)) : null;
}

/**
 * Returns true if the shift duration differs from the standard 9-hour shift.
 */
export function isSpecialShiftObj(shiftOrObj) {
  const hrs = getShiftDurationHours(shiftOrObj);
  if (hrs === null) return false;
  return Math.abs(hrs - 9) > 0.01;
}

/**
 * Resolves an employee's shift duration label and Special Shift flag across
 * assignedShifts, assignedShiftId, resolvedShift, and legacy emp.shift strings.
 */
export function getEmployeeShiftMeta(emp, shifts = [], resolvedShift = null) {
  const shiftMap = new Map();
  (Array.isArray(shifts) ? shifts : []).forEach((s) => {
    const sid = s?.shift_id || s?.shiftId;
    if (sid) shiftMap.set(sid, s);
  });

  const assigned = Array.isArray(emp?.assignedShifts) ? emp.assignedShifts : [];
  let primaryShift = resolvedShift || null;
  let hasAnySpecial = false;

  if (assigned.length > 0) {
    for (const a of assigned) {
      const sid = typeof a === 'string' ? a : (a?.shiftId || a?.shift_id || '');
      const def = sid ? shiftMap.get(sid) : null;
      if (def) {
        if (isSpecialShiftObj(def)) hasAnySpecial = true;
        if (!primaryShift && a?.isPrimary) primaryShift = def;
      }
    }
    if (!primaryShift) {
      const firstSid = typeof assigned[0] === 'string'
        ? assigned[0]
        : (assigned[0]?.shiftId || assigned[0]?.shift_id || '');
      if (firstSid && shiftMap.has(firstSid)) primaryShift = shiftMap.get(firstSid);
    }
  }

  if (!primaryShift) {
    const singleId = emp?.assignedShiftId || emp?.assigned_shift_id || '';
    if (singleId && shiftMap.has(singleId)) {
      primaryShift = shiftMap.get(singleId);
    }
  }

  let hours = primaryShift ? getShiftDurationHours(primaryShift) : null;
  if (hours === null && emp?.shift) {
    hours = parseShiftStringHours(String(emp.shift));
  }
  if (hours === null) hours = 9;

  const isPrimarySpecial = primaryShift
    ? isSpecialShiftObj(primaryShift)
    : (Math.abs(hours - 9) > 0.01);

  return {
    hours,
    hoursLabel: `${Number.isInteger(hours) ? hours : Number(hours.toFixed(1))}h`,
    isSpecial: Boolean(isPrimarySpecial || hasAnySpecial),
    primaryShift
  };
}
