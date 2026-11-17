// 14-Day Auto-Lock Retention Policy Engine (IST timezone Asia/Kolkata UTC+5:30)

const LOCK_AGE_DAYS = 14;

function getIstToday(now = new Date()) {
  const istMs = now.getTime() + (330 * 60 * 1000); // +05:30
  const dt = new Date(istMs);
  return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
}

function getLockCutoffDate(now = new Date()) {
  const today = getIstToday(now);
  return new Date(today.getTime() - LOCK_AGE_DAYS * 86400 * 1000);
}

function formatDateIso(dt) {
  return dt.toISOString().slice(0, 10);
}

function isDateOlderThanLockWindow(year, monthIdx, dayNum, now = new Date()) {
  const target = new Date(Date.UTC(year, monthIdx, dayNum));
  const cutoff = getLockCutoffDate(now);
  return target.getTime() <= cutoff.getTime();
}

function isMonthFullyLockedByAge(year, monthIdx, now = new Date()) {
  const lastDayOfMonth = new Date(Date.UTC(year, monthIdx + 1, 0));
  const cutoff = getLockCutoffDate(now);
  return lastDayOfMonth.getTime() <= cutoff.getTime();
}

// Merge incoming day records with existing DB rows under the 14-day retention rule:
// - Locked days (<= cutoff OR explicit lockSet) that already have a real DB record CANNOT be overwritten or deleted.
// - Empty/unrecorded locked days allow initial historical backfill (e.g. April-Oct history on first setup),
//   after which the day becomes permanently locked in DB.
function mergeMonthlyAttendanceWithLocks({
  year,
  monthIdx,
  incomingDays = {},
  incomingDetails = {},
  existingRow = null,
  explicitDayLocks = new Set(),
  now = new Date()
}) {
  const existingDays = (existingRow && existingRow.days) || {};
  const existingDetails = (existingRow && existingRow.day_details) || {};
  const monthLockedInDb = Boolean(existingRow && existingRow.is_locked);

  const mergedDays = { ...existingDays };
  const mergedDetails = { ...existingDetails };
  let lockedDaysSkipped = 0;

  const allDayKeys = new Set([
    ...Object.keys(existingDays),
    ...Object.keys(incomingDays)
  ]);

  for (const dk of allDayKeys) {
    const dayNum = parseInt(dk, 10);
    if (isNaN(dayNum) || dayNum < 1 || dayNum > 31) continue;

    const existingVal = existingDays[dk];
    const hasExisting = existingVal !== undefined && existingVal !== null && String(existingVal).trim() !== '' && String(existingVal).trim() !== '-';
    const isDayLocked = monthLockedInDb || explicitDayLocks.has(dayNum) || isDateOlderThanLockWindow(year, monthIdx, dayNum, now);

    const hasIncoming = incomingDays[dk] !== undefined && incomingDays[dk] !== null && String(incomingDays[dk]).trim() !== '' && String(incomingDays[dk]).trim() !== '-';

    if (isDayLocked && hasExisting) {
      // Preserve locked DB data verbatim — do not delete or overwrite
      if (hasIncoming && String(incomingDays[dk]).trim() !== String(existingVal).trim()) {
        lockedDaysSkipped++;
      }
      continue;
    }

    if (hasIncoming) {
      mergedDays[dk] = incomingDays[dk];
      if (incomingDetails && incomingDetails[dk]) {
        mergedDetails[dk] = incomingDetails[dk];
      }
    }
  }

  // Also backfill details for open/backfilled days
  if (incomingDetails) {
    for (const dk of Object.keys(incomingDetails)) {
      const dayNum = parseInt(dk, 10);
      const isDayLocked = monthLockedInDb || explicitDayLocks.has(dayNum) || isDateOlderThanLockWindow(year, monthIdx, dayNum, now);
      const existingVal = existingDays[dk];
      const hasExisting = existingVal !== undefined && existingVal !== null && String(existingVal).trim() !== '' && String(existingVal).trim() !== '-';
      if (isDayLocked && hasExisting && existingDetails[dk]) continue;
      if (incomingDetails[dk]) mergedDetails[dk] = incomingDetails[dk];
    }
  }

  const shouldLockMonth = monthLockedInDb || isMonthFullyLockedByAge(year, monthIdx, now);

  return {
    days: mergedDays,
    dayDetails: mergedDetails,
    isLocked: shouldLockMonth,
    lockedDaysSkipped
  };
}

module.exports = {
  LOCK_AGE_DAYS,
  getIstToday,
  getLockCutoffDate,
  formatDateIso,
  isDateOlderThanLockWindow,
  isMonthFullyLockedByAge,
  mergeMonthlyAttendanceWithLocks
};

