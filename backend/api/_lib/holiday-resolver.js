/**
 * Centralized Holiday & Exception Day Resolution Engine
 *
 * Priority Order:
 *  1. Active Exception Day (branch-specific match takes precedence over 'ALL')
 *     - 'special_working_day'   -> isHoliday = false, isSpecialWorkingDay = true
 *     - 'special_holiday'       -> isHoliday = true, isSpecialHoliday = true
 *     - 'modified_working_hours'-> isHoliday = false, overrides shift start/end/required_hours
 *  2. Active Public Holiday (branch-specific match takes precedence over 'ALL')
 *     - isHoliday = true
 *  3. Normal day (isHoliday = false)
 */

function branchMatches(entryBranch, empBranch) {
  const b = String(entryBranch || 'ALL').trim().toLowerCase();
  if (b === 'all') return true;
  const eb = String(empBranch || '').trim().toLowerCase();
  return Boolean(eb && b === eb);
}

function pickBestBranchMatch(entries = [], empBranch = '') {
  if (!entries || entries.length === 0) return null;
  const eb = String(empBranch || '').trim().toLowerCase();
  const specific = entries.find(e => String(e.branch || '').trim().toLowerCase() === eb && eb !== '');
  if (specific) return specific;
  return entries.find(e => String(e.branch || 'ALL').trim().toLowerCase() === 'all') || null;
}

function resolveHolidayAndExceptionForDate({
  dateStr,
  empBranch = '',
  holidays = [],
  exceptions = [],
  baseShift = null
}) {
  const matchingExceptions = (exceptions || []).filter(
    ex => ex.is_active !== false && String(ex.exception_date).slice(0, 10) === dateStr && branchMatches(ex.branch, empBranch)
  );
  const activeException = pickBestBranchMatch(matchingExceptions, empBranch);

  if (activeException) {
    if (activeException.exception_type === 'special_holiday') {
      return {
        isHoliday: true,
        isSpecialWorkingDay: false,
        holidayName: activeException.name,
        exception: activeException,
        effectiveShift: baseShift
      };
    }
    if (activeException.exception_type === 'special_working_day') {
      return {
        isHoliday: false,
        isSpecialWorkingDay: true,
        holidayName: null,
        exception: activeException,
        effectiveShift: baseShift
      };
    }
    if (activeException.exception_type === 'modified_working_hours') {
      const modShift = {
        ...(baseShift || {}),
        name: `${baseShift?.name || 'Shift'} (${activeException.name})`,
        start_time: activeException.custom_start_time || baseShift?.start_time || '09:30',
        end_time: activeException.custom_end_time || baseShift?.end_time || '18:30',
        required_hours: activeException.custom_required_hours != null
          ? Number(activeException.custom_required_hours)
          : Number(baseShift?.required_hours || 9.0)
      };
      return {
        isHoliday: false,
        isSpecialWorkingDay: false,
        holidayName: null,
        exception: activeException,
        effectiveShift: modShift
      };
    }
  }

  const matchingHolidays = (holidays || []).filter(
    h => h.is_active !== false && String(h.holiday_date).slice(0, 10) === dateStr && branchMatches(h.branch, empBranch)
  );
  const activeHoliday = pickBestBranchMatch(matchingHolidays, empBranch);

  if (activeHoliday) {
    return {
      isHoliday: true,
      isSpecialWorkingDay: false,
      holidayName: activeHoliday.name,
      holiday: activeHoliday,
      exception: null,
      effectiveShift: baseShift
    };
  }

  return {
    isHoliday: false,
    isSpecialWorkingDay: false,
    holidayName: null,
    holiday: null,
    exception: null,
    effectiveShift: baseShift
  };
}

module.exports = {
  branchMatches,
  pickBestBranchMatch,
  resolveHolidayAndExceptionForDate
};
