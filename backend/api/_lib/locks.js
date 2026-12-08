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

function isDateOlderThanLockWindow() {
  return false;
}

function isMonthFullyLockedByAge() {
  return false;
}

// Merge incoming day records with existing DB rows (14-day lock permanently disabled).
function mergeMonthlyAttendanceWithLocks({
  incomingDays = {},
  incomingDetails = {},
  existingRow = null
}) {
  const existingDays = (existingRow && existingRow.days) || {};
  const existingDetails = (existingRow && existingRow.day_details) || {};

  const mergedDays = { ...existingDays };
  const mergedDetails = { ...existingDetails };

  for (const dk of Object.keys(incomingDays)) {
    const dayNum = parseInt(dk, 10);
    if (isNaN(dayNum) || dayNum < 1 || dayNum > 31) continue;

    if (incomingDetails && incomingDetails[dk] && incomingDetails[dk].cleared === true) {
      delete mergedDays[dk];
      delete mergedDetails[dk];
      continue;
    }

    const hasIncoming = incomingDays[dk] !== undefined && incomingDays[dk] !== null && String(incomingDays[dk]).trim() !== '' && String(incomingDays[dk]).trim() !== '-';
    if (hasIncoming) {
      mergedDays[dk] = incomingDays[dk];
      if (incomingDetails && incomingDetails[dk]) {
        mergedDetails[dk] = incomingDetails[dk];
      }
    }
  }

  if (incomingDetails) {
    for (const dk of Object.keys(incomingDetails)) {
      if (incomingDetails[dk] && incomingDetails[dk].cleared === true) {
        delete mergedDays[dk];
        delete mergedDetails[dk];
      } else if (incomingDetails[dk]) {
        mergedDetails[dk] = incomingDetails[dk];
      }
    }
  }

  return {
    days: mergedDays,
    dayDetails: mergedDetails,
    isLocked: false,
    lockedDaysSkipped: 0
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

