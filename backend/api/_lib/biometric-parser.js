/**
 * Biometric Log File Parser Engine
 *
 * Implements robust parsing for:
 * - eSSL / ZKTeco standard tab-delimited attendance logs (.dat / .txt)
 * - BioMax comma-separated and space-separated terminal logs
 * - Multi-column date/time structures (unified timestamp or separate date & time columns)
 *
 * Resilience & Guardrails:
 * - Strict line-by-line parsing: Malformed lines are isolated and reported without halting the batch.
 * - Idempotent formatting: Normalizes enroll numbers, verification modes, status codes, and work codes.
 * - Zero silent guessing: Ambiguous dates and corrupt timestamps are rejected with line-level errors.
 * - Standard India Standard Time (IST, UTC+05:30) timestamp normalization.
 */

const IST_OFFSET = '+05:30';

/**
 * Clean and normalize machine enroll numbers.
 * Strips whitespace and leading/trailing quotes.
 *
 * @param {string} raw
 * @returns {string|null}
 */
function normalizeEnrollNumber(raw) {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw).trim().replace(/^["']|["']$/g, '');
  if (!cleaned || cleaned.length > 50) return null;
  // Enroll numbers must consist of valid alphanumeric characters or underscores/hyphens
  if (!/^[\w.-]+$/.test(cleaned)) return null;
  return cleaned;
}

/**
 * Validate and normalize calendar timestamps.
 * Strictly checks year (2000..2099), month (1..12), day (1..31), hours (0..23), mins (0..59), secs (0..59).
 * Does not guess ambiguous MDY vs DMY formats.
 *
 * @param {string} datePart
 * @param {string} [timePart]
 * @returns {{ valid: boolean, isoString?: string, error?: string }}
 */
function normalizeTimestamp(datePart, timePart, defaultOffset = IST_OFFSET) {
  let combined = String(datePart || '').trim();
  if (timePart) {
    combined = `${combined} ${String(timePart).trim()}`;
  }

  // Regex matching YYYY-MM-DD or YYYY/MM/DD followed by HH:mm[:ss]
  const match = combined.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.(\d+))?(?:Z|([+-]\d{2}:?\d{2}))?$/i);
  if (!match) {
    return {
      valid: false,
      error: `Unrecognized or ambiguous timestamp format: "${combined}". Required: YYYY-MM-DD HH:mm:ss`
    };
  }

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  const hour = parseInt(match[4], 10);
  const min = parseInt(match[5], 10);
  const sec = match[6] !== undefined ? parseInt(match[6], 10) : 0;
  const explicitTz = match[8] || (combined.endsWith('Z') ? 'Z' : null);

  if (year < 2000 || year > 2099) {
    return { valid: false, error: `Year out of valid range (2000-2099): ${year}` };
  }
  if (month < 1 || month > 12) {
    return { valid: false, error: `Month out of valid range (1-12): ${month}` };
  }
  if (day < 1 || day > 31) {
    return { valid: false, error: `Day out of valid range (1-31): ${day}` };
  }
  if (hour < 0 || hour > 23 || min < 0 || min > 59 || sec < 0 || sec > 59) {
    return { valid: false, error: `Time components out of range (00:00:00 - 23:59:59)` };
  }

  // Verify calendar validity (e.g., prevent February 31)
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > daysInMonth) {
    return { valid: false, error: `Day ${day} invalid for month ${month}/${year} (has ${daysInMonth} days)` };
  }

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  const mi = String(min).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');

  // Format canonical ISO 8601 string
  const fallbackTz = (typeof defaultOffset === 'string' && /^(?:Z|[+-]\d{2}:\d{2})$/.test(defaultOffset.trim()))
    ? defaultOffset.trim()
    : IST_OFFSET;
  const tz = explicitTz ? (explicitTz === 'Z' ? '+00:00' : explicitTz) : fallbackTz;
  const isoString = `${year}-${mm}-${dd}T${hh}:${mi}:${ss}${tz}`;

  return { valid: true, isoString };
}

/**
 * Normalize device status codes into canonical punch types.
 *
 * @param {string|number} rawStatus
 * @returns {{ deviceStatusCode: string, punchType: string }}
 */
function normalizeStatus(rawStatus) {
  const str = String(rawStatus !== undefined && rawStatus !== null ? rawStatus : '0').trim().toLowerCase();

  switch (str) {
    case '0':
    case 'check_in':
    case 'checkin':
    case 'in':
      return { deviceStatusCode: '0', punchType: 'check_in' };
    case '1':
    case 'check_out':
    case 'checkout':
    case 'out':
      return { deviceStatusCode: '1', punchType: 'check_out' };
    case '2':
    case 'break_out':
    case 'breakout':
      return { deviceStatusCode: '2', punchType: 'break_out' };
    case '3':
    case 'break_in':
    case 'breakin':
      return { deviceStatusCode: '3', punchType: 'break_in' };
    case '4':
    case 'ot_in':
    case 'otin':
      return { deviceStatusCode: '4', punchType: 'check_in' };
    case '5':
    case 'ot_out':
    case 'otout':
      return { deviceStatusCode: '5', punchType: 'check_out' };
    default:
      return { deviceStatusCode: str.slice(0, 30), punchType: 'check_in' };
  }
}

/**
 * Normalize biometric verification mode.
 *
 * @param {string|number} rawMode
 * @returns {string}
 */
function normalizeVerifyMode(rawMode) {
  const str = String(rawMode !== undefined && rawMode !== null ? rawMode : '1').trim().toLowerCase();

  switch (str) {
    case '1':
    case 'fp':
    case 'finger':
    case 'fingerprint':
      return 'fingerprint';
    case '2':
    case 'pwd':
    case 'password':
    case 'pin':
      return 'password';
    case '3':
    case 'card':
    case 'rfid':
      return 'card';
    case '4':
    case 'face':
    case 'facial':
      return 'face';
    case '5':
    case 'manual':
      return 'manual';
    default:
      return 'fingerprint';
  }
}

/**
 * Parse raw biometric punch text content into structured records.
 * Supports eSSL tab-delimited, BioMax comma-separated, and space-separated lines.
 *
 * @param {string} content
 * @returns {{
 *   records: Array<{
 *     enrollNumber: string,
 *     punchTime: string,
 *     deviceStatusCode: string,
 *     punchType: string,
 *     verifyMode: string,
 *     workCode: string,
 *     rawPayload: string,
 *     lineNumber: number
 *   }>,
 *   errors: Array<{
 *     line: number,
 *     raw: string,
 *     error: string
 *   }>,
 *   totalLines: number,
 *   validCount: number,
 *   errorCount: number
 * }}
 */
function parseBiometricDat(content, options = {}) {
  if (typeof content !== 'string') {
    return { records: [], errors: [], totalLines: 0, validCount: 0, errorCount: 0 };
  }
  const defaultOffset = (options && options.defaultOffset) ? String(options.defaultOffset) : IST_OFFSET;

  const rawLines = content.split(/\r?\n/);
  const records = [];
  const errors = [];
  let lineNumber = 0;

  for (const line of rawLines) {
    lineNumber++;
    const trimmed = line.trim();

    // Skip empty lines or header comments
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }

    // Determine line delimiter: tab, comma, or whitespace
    let parts;
    if (trimmed.includes('\t')) {
      parts = trimmed.split('\t').map(p => p.trim()).filter(Boolean);
    } else if (trimmed.includes(',')) {
      parts = trimmed.split(',').map(p => p.trim()).filter(Boolean);
    } else {
      // Split on multi-space
      parts = trimmed.split(/\s+/).map(p => p.trim()).filter(Boolean);
    }

    if (parts.length < 2) {
      errors.push({
        line: lineNumber,
        raw: trimmed,
        error: 'Line has insufficient fields (minimum: enroll number and timestamp).'
      });
      continue;
    }

    const rawEnroll = parts[0];
    const enrollNumber = normalizeEnrollNumber(rawEnroll);
    if (!enrollNumber) {
      errors.push({
        line: lineNumber,
        raw: trimmed,
        error: `Invalid or missing enroll number: "${rawEnroll}".`
      });
      continue;
    }

    // Inspect if date and time are split across parts[1] and parts[2]
    let dateStr = parts[1];
    let timeStr = null;
    let nextIndex = 2;

    // Check if parts[1] is only date (e.g. 2026-10-15) and parts[2] is time (e.g. 09:32:10)
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(dateStr) && parts[2] && /^\d{1,2}:\d{1,2}(?::\d{1,2})?/.test(parts[2])) {
      timeStr = parts[2];
      nextIndex = 3;
    }

    const timeValidation = normalizeTimestamp(dateStr, timeStr, defaultOffset);
    if (!timeValidation.valid) {
      errors.push({
        line: lineNumber,
        raw: trimmed,
        error: timeValidation.error
      });
      continue;
    }

    const rawStatus = parts[nextIndex] !== undefined ? parts[nextIndex] : '0';
    const rawVerify = parts[nextIndex + 1] !== undefined ? parts[nextIndex + 1] : '1';
    const rawWorkCode = parts[nextIndex + 2] !== undefined ? parts[nextIndex + 2] : '0';

    const { deviceStatusCode, punchType } = normalizeStatus(rawStatus);
    const verifyMode = normalizeVerifyMode(rawVerify);
    const workCode = String(rawWorkCode).slice(0, 30);

    records.push({
      enrollNumber,
      punchTime: timeValidation.isoString,
      deviceStatusCode,
      punchType,
      verifyMode,
      workCode,
      rawPayload: trimmed,
      lineNumber
    });
  }

  return {
    records,
    errors,
    totalLines: rawLines.length,
    validCount: records.length,
    errorCount: errors.length
  };
}

module.exports = {
  parseBiometricDat,
  normalizeEnrollNumber,
  normalizeTimestamp,
  normalizeStatus,
  normalizeVerifyMode
};
