/**
 * Centralized Shift Division & Multi-Shift Resolution Engine
 *
 * Single source of truth for:
 * - Validating up to 3 unique shift assignments per employee
 * - Syncing employee_shifts + org_employees legacy columns atomically
 * - Deterministically resolving which shift applies to an employee on a specific date
 */

const { resolveHolidayAndExceptionForDate } = require('./holiday-resolver');

const MAX_SHIFTS_PER_EMPLOYEE = 3;
const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

function normalizeApplicableDays(days) {
  if (!Array.isArray(days) || days.length === 0) return [...ALL_WEEKDAYS];
  const valid = Array.from(
    new Set(
      days
        .map(d => parseInt(d, 10))
        .filter(d => !isNaN(d) && d >= 0 && d <= 6)
    )
  ).sort((a, b) => a - b);
  return valid.length > 0 ? valid : [...ALL_WEEKDAYS];
}

/**
 * Validate and normalize an array of shift assignments for an employee.
 * Rejects duplicates and > 3 shifts.
 *
 * @param {Array} rawAssignments
 * @returns {{ ok: boolean, error?: string, items?: Array<{ shiftId: string, isPrimary: boolean, applicableDays: number[] }> }}
 */
function validateShiftAssignments(rawAssignments) {
  if (!Array.isArray(rawAssignments)) {
    return { ok: false, error: 'assignedShifts must be an array.' };
  }
  if (rawAssignments.length > MAX_SHIFTS_PER_EMPLOYEE) {
    return { ok: false, error: `Maximum ${MAX_SHIFTS_PER_EMPLOYEE} shifts can be assigned to one employee.` };
  }

  const seen = new Set();
  const items = [];

  for (let i = 0; i < rawAssignments.length; i++) {
    const raw = rawAssignments[i];
    const shiftId = typeof raw === 'string'
      ? raw.trim()
      : String(raw?.shiftId || raw?.shift_id || '').trim();

    if (!shiftId) {
      return { ok: false, error: `Shift assignment at position ${i + 1} is missing shiftId.` };
    }
    if (seen.has(shiftId)) {
      return { ok: false, error: `Duplicate shift assignment "${shiftId}" is not allowed.` };
    }
    seen.add(shiftId);

    const applicableDays = typeof raw === 'object' && raw !== null
      ? normalizeApplicableDays(raw.applicableDays || raw.applicable_days)
      : [...ALL_WEEKDAYS];

    const isPrimary = typeof raw === 'object' && raw !== null
      ? Boolean(raw.isPrimary ?? raw.is_primary)
      : (i === 0);

    items.push({ shiftId, isPrimary, applicableDays });
  }

  // Ensure exactly one primary if items exist
  if (items.length > 0 && !items.some(it => it.isPrimary)) {
    items[0].isPrimary = true;
  } else if (items.filter(it => it.isPrimary).length > 1) {
    let foundFirst = false;
    items.forEach(it => {
      if (it.isPrimary) {
        if (!foundFirst) foundFirst = true;
        else it.isPrimary = false;
      }
    });
  }

  return { ok: true, items };
}

/**
 * Atomically sync employee_shifts and org_employees.assigned_shift_id / shift / is_dynamic_shift.
 *
 * @param {Object} tx - PostgreSQL transaction client (or pool query wrapper)
 * @param {Object} params
 * @param {string} params.orgKey
 * @param {string} params.empKey
 * @param {Array<{ shiftId: string, isPrimary: boolean, applicableDays: number[] }>} params.items
 * @param {boolean} [params.allowInactiveExisting=true]
 */
async function syncEmployeeShifts(tx, { orgKey, empKey, items, allowInactiveExisting = true }) {
  if (!items || items.length === 0) {
    // Revert to org default shift
    const defRes = await tx.query(
      'SELECT shift_id, start_time, end_time FROM org_shifts WHERE org_key = $1 AND is_default = TRUE LIMIT 1',
      [orgKey]
    );
    const def = defRes.rows[0];
    const defId = def ? def.shift_id : 'shift_general';
    const defStr = def ? `${def.start_time} - ${def.end_time}` : '09:30 - 18:30';

    await tx.query('DELETE FROM employee_shifts WHERE org_key = $1 AND emp_key = $2', [orgKey, empKey]);
    if (def) {
      await tx.query(
        `INSERT INTO employee_shifts (org_key, emp_key, shift_id, slot_order, is_primary, applicable_days, created_at, updated_at)
         VALUES ($1, $2, $3, 1, TRUE, '[0,1,2,3,4,5,6]'::jsonb, NOW(), NOW())`,
        [orgKey, empKey, defId]
      );
    }
    await tx.query(
      `UPDATE org_employees
       SET assigned_shift_id = $1, shift = $2, is_dynamic_shift = FALSE, updated_at = NOW()
       WHERE org_key = $3 AND emp_key = $4`,
      [defId, defStr, orgKey, empKey]
    );
    return { primaryShiftId: defId, shiftStr: defStr, count: def ? 1 : 0 };
  }

  // Fetch existing employee_shifts to know which inactive shifts were already assigned
  const existingRes = await tx.query(
    'SELECT shift_id FROM employee_shifts WHERE org_key = $1 AND emp_key = $2',
    [orgKey, empKey]
  );
  const existingShiftIds = new Set((existingRes.rows || []).map(r => r.shift_id));

  // Fetch and validate all requested shifts from org_shifts
  const shiftIds = items.map(it => it.shiftId);
  const shiftsRes = await tx.query(
    'SELECT * FROM org_shifts WHERE org_key = $1 AND shift_id = ANY($2::text[])',
    [orgKey, shiftIds]
  );
  const shiftMap = new Map((shiftsRes.rows || []).map(r => [r.shift_id, r]));

  // Fallback for legacy 'shift_general' when org uses custom default shift IDs
  let fallbackDefaultShift = null;
  if (items.some(it => it.shiftId === 'shift_general' && !shiftMap.has('shift_general'))) {
    const defRes = await tx.query(
      'SELECT * FROM org_shifts WHERE org_key = $1 AND is_active = TRUE ORDER BY is_default DESC, created_at ASC LIMIT 1',
      [orgKey]
    );
    fallbackDefaultShift = defRes.rows[0] || null;
  }

  for (const it of items) {
    let sRow = shiftMap.get(it.shiftId);
    if (!sRow && it.shiftId === 'shift_general' && fallbackDefaultShift) {
      it.shiftId = fallbackDefaultShift.shift_id;
      sRow = fallbackDefaultShift;
      shiftMap.set(sRow.shift_id, sRow);
    }
    if (!sRow) {
      const err = new Error(`Shift "${it.shiftId}" not found for organization "${orgKey}".`);
      err.statusCode = 400;
      throw err;
    }
    if (!sRow.is_active && !(allowInactiveExisting && existingShiftIds.has(it.shiftId))) {
      const err = new Error(`Cannot assign inactive shift "${sRow.name}".`);
      err.statusCode = 400;
      throw err;
    }
  }

  // Replace employee_shifts rows
  await tx.query('DELETE FROM employee_shifts WHERE org_key = $1 AND emp_key = $2', [orgKey, empKey]);

  for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx];
    await tx.query(
      `INSERT INTO employee_shifts (
         org_key, emp_key, shift_id, slot_order, is_primary, applicable_days, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW(), NOW())`,
      [orgKey, empKey, it.shiftId, idx + 1, it.isPrimary, JSON.stringify(it.applicableDays)]
    );
  }

  const primaryItem = items.find(it => it.isPrimary) || items[0];
  const primaryShift = shiftMap.get(primaryItem.shiftId);
  const primaryStr = primaryShift ? `${primaryShift.start_time} - ${primaryShift.end_time}` : '09:30 - 18:30';

  await tx.query(
    `UPDATE org_employees
     SET assigned_shift_id = $1,
         shift = $2,
         is_dynamic_shift = TRUE,
         updated_at = NOW()
     WHERE org_key = $3 AND emp_key = $4`,
    [primaryItem.shiftId, primaryStr, orgKey, empKey]
  );

  return { primaryShiftId: primaryItem.shiftId, shiftStr: primaryStr, count: items.length };
}

/**
 * Deterministically resolve which shift applies to an employee on a given date.
 *
 * Strict Assigned-Shifts-Only Priority:
 *  1. Assigned shift(s) in employee_shifts (up to 3 shifts, filtered by applicable_days):
 *     - If 1 shift applies -> apply strictly
 *     - If >1 shifts apply -> pick the shift whose start_time is closest to IN punch
 *  2. Legacy org_employees.assigned_shift_id (only if explicitly defined in shiftsMap)
 *  3. Otherwise -> null (no default or fallback shift applied)
 */
function parseShiftTimeToMinutes(timeStr) {
  if (!timeStr) return null;
  const parts = String(timeStr).trim().split(':').map(Number);
  if (parts.length < 2 || isNaN(parts[0]) || isNaN(parts[1])) return null;
  return parts[0] * 60 + parts[1];
}

function computeShiftSpanHours(startStr, endStr) {
  const sMin = parseShiftTimeToMinutes(startStr);
  const eMin = parseShiftTimeToMinutes(endStr);
  if (sMin === null || eMin === null) return 0;
  const spanMin = eMin > sMin ? (eMin - sMin) : ((1440 - sMin) + eMin);
  return Math.round((spanMin / 60) * 100) / 100;
}

function withDynamicRequiredHours(shiftObj, multiShiftWindow = null, dayOfWeek = null) {
  if (!shiftObj) return null;
  const cfg = shiftObj.config && typeof shiftObj.config === 'object' ? shiftObj.config : {};
  const shiftType = String(cfg.shiftType || 'single').toLowerCase();

  let startStr = shiftObj.start_time || shiftObj.startTime;
  let endStr = shiftObj.end_time || shiftObj.endTime;
  let breakMins = shiftObj.break_minutes;

  if (shiftType === 'daywise' && typeof dayOfWeek === 'number' && dayOfWeek >= 0 && dayOfWeek <= 6) {
    const dayCfg = cfg.daywiseSchedule && typeof cfg.daywiseSchedule === 'object'
      ? cfg.daywiseSchedule[String(dayOfWeek)]
      : null;
    if (dayCfg && dayCfg.enabled !== false && dayCfg.start && dayCfg.end) {
      startStr = dayCfg.start;
      endStr = dayCfg.end;
      if (dayCfg.breakMinutes !== undefined && dayCfg.breakMinutes !== '') {
        breakMins = Number(dayCfg.breakMinutes);
      }
    }
  }

  let dynamicHours = computeShiftSpanHours(startStr, endStr);
  if (shiftType === 'open' && Number(cfg.openWorkHours) > 0) {
    dynamicHours = Number(cfg.openWorkHours);
  }

  return {
    ...shiftObj,
    start_time: startStr,
    end_time: endStr,
    ...(breakMins !== undefined ? { break_minutes: breakMins } : {}),
    required_hours: dynamicHours > 0 ? dynamicHours : Number(shiftObj.required_hours || shiftObj.requiredHours || 0),
    ...(multiShiftWindow ? { _multiShiftWindow: multiShiftWindow } : {})
  };
}

function resolveEmployeeShiftForDate({
  dayOfWeek,
  empMeta = {},
  empShiftsList = [],
  shiftsMap = new Map(),
  inMinutes = null
}) {
  // 1. Assigned shifts in employee_shifts (up to 3 shifts, ordered by slot_order)
  if (Array.isArray(empShiftsList) && empShiftsList.length > 0) {
    let candidates = empShiftsList.filter(es => shiftsMap.has(es.shift_id));
    if (typeof dayOfWeek === 'number' && dayOfWeek >= 0 && dayOfWeek <= 6) {
      const weekdayMatches = candidates.filter(es => {
        const days = Array.isArray(es.applicable_days) ? es.applicable_days : ALL_WEEKDAYS;
        return days.includes(dayOfWeek);
      });
      if (weekdayMatches.length > 0) {
        candidates = weekdayMatches;
      }
    }

    if (candidates.length === 1) {
      return withDynamicRequiredHours(shiftsMap.get(candidates[0].shift_id), null, dayOfWeek);
    }

    if (candidates.length > 1) {
      let earliestStartMin = Infinity;
      let latestStartMin = -Infinity;
      for (const es of candidates) {
        const s = shiftsMap.get(es.shift_id);
        const sMin = parseShiftTimeToMinutes(s?.start_time || s?.startTime);
        if (sMin !== null) {
          if (sMin < earliestStartMin) earliestStartMin = sMin;
          if (sMin > latestStartMin) latestStartMin = sMin;
        }
      }
      const multiShiftWindow = (earliestStartMin !== Infinity && latestStartMin !== -Infinity)
        ? { count: candidates.length, earliestStartMin, latestStartMin }
        : null;

      if (typeof inMinutes === 'number' && !isNaN(inMinutes)) {
        let bestShift = null;
        let bestDist = Infinity;
        let bestIsPrimary = false;
        for (const es of candidates) {
          const s = shiftsMap.get(es.shift_id);
          const startMin = parseShiftTimeToMinutes(s?.start_time || s?.startTime);
          if (startMin === null) continue;
          const diff = Math.abs(inMinutes - startMin);
          const wrapDist = Math.min(diff, 1440 - diff);
          if (wrapDist < bestDist || (wrapDist === bestDist && es.is_primary && !bestIsPrimary)) {
            bestDist = wrapDist;
            bestShift = s;
            bestIsPrimary = Boolean(es.is_primary);
          }
        }
        if (bestShift) {
          return withDynamicRequiredHours(bestShift, multiShiftWindow, dayOfWeek);
        }
      }

      const primary = candidates.find(es => es.is_primary) || candidates[0];
      if (primary) {
        return withDynamicRequiredHours(shiftsMap.get(primary.shift_id), multiShiftWindow, dayOfWeek);
      }
    }
  }

  // 2. Legacy single assigned_shift_id (only if explicitly defined in shiftsMap)
  if (empMeta && empMeta.assigned_shift_id && shiftsMap.has(empMeta.assigned_shift_id)) {
    return withDynamicRequiredHours(shiftsMap.get(empMeta.assigned_shift_id), null, dayOfWeek);
  }

  // 3. No shift explicitly assigned -> do not apply any default or fallback shift
  return null;
}

/**
 * Resolve today's shift start cutoff (+ graceMinutes) to determine if an
 * active employee with no punch should be treated as Absent after shift grace.
 */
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
    empBranch: empMeta?.loc || '',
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
    : parseShiftTimeToMinutes(eff.start_time || eff.startTime || '');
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

module.exports = {
  MAX_SHIFTS_PER_EMPLOYEE,
  ALL_WEEKDAYS,
  normalizeApplicableDays,
  validateShiftAssignments,
  syncEmployeeShifts,
  resolveEmployeeShiftForDate,
  resolveTodayAbsentCutoff
};
