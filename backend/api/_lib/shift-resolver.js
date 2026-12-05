/**
 * Centralized Shift Division & Multi-Shift Resolution Engine
 *
 * Single source of truth for:
 * - Validating up to 3 unique shift assignments per employee
 * - Syncing employee_shifts + org_employees legacy columns atomically
 * - Deterministically resolving which shift applies to an employee on a specific date
 */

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
 * Priority:
 *  1. Date-specific override in employee_shift_schedules (org_key, emp_key, schedule_date)
 *  2. Assigned shift in employee_shifts whose applicable_days includes dayOfWeek (ordered by slot_order)
 *  3. Employee's primary assigned shift (or first assigned shift)
 *  4. Legacy org_employees.assigned_shift_id (when is_dynamic_shift is true)
 *  5. Department shift override in rules.departmentShifts[deptName]
 *  6. Organization default shift (org_shifts WHERE is_default = TRUE)
 *  7. Attendance rules fallback (09:30 - 18:30)
 */
function parseShiftTimeToMinutes(timeStr) {
  if (!timeStr) return null;
  const parts = String(timeStr).trim().split(':').map(Number);
  if (parts.length < 2 || isNaN(parts[0]) || isNaN(parts[1])) return null;
  return parts[0] * 60 + parts[1];
}

function resolveEmployeeShiftForDate({
  empKey,
  dateStr,
  dayOfWeek,
  empMeta = {},
  empShiftsList = [],
  dateSchedulesMap = new Map(),
  shiftsMap = new Map(),
  defaultShift = null,
  rules = {},
  inMinutes = null
}) {
  // 1. Explicit date schedule override
  if (empKey && dateStr) {
    const schedShiftId = dateSchedulesMap.get(`${empKey}::${dateStr}`);
    if (schedShiftId && shiftsMap.has(schedShiftId)) {
      return shiftsMap.get(schedShiftId);
    }
  }

  // 2. Weekday match from assigned employee_shifts (up to 3 shifts, ordered by slot_order)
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

    // Smart Multi-Shift Matching: if multiple shifts apply on this day and we have an actual
    // punch-in time, pick the assigned shift whose start time is closest to the punch-in,
    // and attach _multiShiftWindow so late/early evaluation respects the full shift window.
    let multiShiftWindow = null;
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
      if (earliestStartMin !== Infinity && latestStartMin !== -Infinity) {
        multiShiftWindow = {
          count: candidates.length,
          earliestStartMin,
          latestStartMin
        };
      }
    }

    if (candidates.length > 1 && typeof inMinutes === 'number' && !isNaN(inMinutes)) {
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
        return multiShiftWindow ? { ...bestShift, _multiShiftWindow: multiShiftWindow } : bestShift;
      }
    }

    // 3. Primary assigned shift (or first matching candidate)
    // If the employee only has the org's generic default shift assigned and their department
    // has a Department Special Shift, let the Department Special Shift take precedence.
    const primary = candidates.find(es => es.is_primary) || candidates[0];
    if (primary) {
      const pShift = shiftsMap.get(primary.shift_id);
      if (candidates.length === 1 && pShift && pShift.is_default) {
        const dName = String(empMeta?.dept_name || '').trim();
        if (dName) {
          for (const s of shiftsMap.values()) {
            const cfg = s.config && typeof s.config === 'object' ? s.config : {};
            if ((String(s.shift_id || '').startsWith('dept_special_') || cfg.isDepartmentSpecial) &&
                String(cfg.targetDepartment || '').trim().toLowerCase() === dName.toLowerCase()) {
              return s;
            }
          }
          const deptOv = (rules && rules.departmentShifts && rules.departmentShifts[dName]) || null;
          if (deptOv && deptOv.shiftStartTime && deptOv.shiftEndTime) {
            const dStart = parseShiftTimeToMinutes(deptOv.shiftStartTime);
            const dEnd = parseShiftTimeToMinutes(deptOv.shiftEndTime);
            let computedReqHours = Number(deptOv.requiredHours) || 0;
            if (!computedReqHours && dStart !== null && dEnd !== null) {
              const spanMin = dEnd > dStart ? (dEnd - dStart) : ((1440 - dStart) + dEnd);
              computedReqHours = Math.round((spanMin / 60) * 100) / 100;
            }
            return {
              shift_id: `dept_${dName}`,
              name: `${dName} Special Shift`,
              start_time: deptOv.shiftStartTime,
              end_time: deptOv.shiftEndTime,
              required_hours: computedReqHours || rules.scheduledHours || 9.0,
              break_minutes: rules.lunchBreakMinutes || 60,
              break_policy: 'inclusive',
              grace_minutes: rules.lateGraceMinutes ?? 5,
              early_grace_minutes: rules.earlyGraceMinutes ?? 5
            };
          }
        }
      }
      return multiShiftWindow ? { ...pShift, _multiShiftWindow: multiShiftWindow } : pShift;
    }
  }

  // 4. Legacy single assigned_shift_id
  if (empMeta && empMeta.assigned_shift_id && shiftsMap.has(empMeta.assigned_shift_id)) {
    return shiftsMap.get(empMeta.assigned_shift_id);
  }

  // 5. Department shift override
  const deptName = empMeta?.dept_name || '';
  const deptOverride = (rules && rules.departmentShifts && deptName && rules.departmentShifts[deptName])
    ? rules.departmentShifts[deptName]
    : null;
  if (deptOverride && deptOverride.shiftStartTime && deptOverride.shiftEndTime) {
    const dStart = parseShiftTimeToMinutes(deptOverride.shiftStartTime);
    const dEnd = parseShiftTimeToMinutes(deptOverride.shiftEndTime);
    let computedReqHours = Number(deptOverride.requiredHours) || 0;
    if (!computedReqHours && dStart !== null && dEnd !== null) {
      const spanMin = dEnd > dStart ? (dEnd - dStart) : ((1440 - dStart) + dEnd);
      computedReqHours = Math.round((spanMin / 60) * 100) / 100;
    }
    return {
      shift_id: `dept_${deptName}`,
      name: `${deptName} Shift`,
      start_time: deptOverride.shiftStartTime,
      end_time: deptOverride.shiftEndTime,
      required_hours: computedReqHours || rules.scheduledHours || 9.0,
      break_minutes: rules.lunchBreakMinutes || 60,
      break_policy: 'inclusive',
      grace_minutes: rules.lateGraceMinutes ?? 5,
      early_grace_minutes: rules.earlyGraceMinutes ?? 5
    };
  }

  // 6. Org default shift
  if (defaultShift) {
    return defaultShift;
  }

  // 7. Rules fallback
  return {
    shift_id: 'shift_general',
    name: 'General Shift',
    start_time: rules?.shiftStartTime || '09:30',
    end_time: rules?.shiftEndTime || '18:30',
    required_hours: rules?.scheduledHours || 9.0,
    break_minutes: rules?.lunchBreakMinutes || 60,
    break_policy: 'inclusive',
    grace_minutes: rules?.lateGraceMinutes ?? 5,
    early_grace_minutes: rules?.earlyGraceMinutes ?? 5
  };
}

module.exports = {
  MAX_SHIFTS_PER_EMPLOYEE,
  ALL_WEEKDAYS,
  normalizeApplicableDays,
  validateShiftAssignments,
  syncEmployeeShifts,
  resolveEmployeeShiftForDate
};
