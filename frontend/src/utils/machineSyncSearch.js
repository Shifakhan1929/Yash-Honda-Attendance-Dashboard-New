/**
 * Smart search, numeric range, and multi-ID matching utilities for the Machine Sync modal.
 * Supports comma/space/newline-separated Punch IDs (including Excel column pastes),
 * numeric ranges (e.g. 1-51 or 2001-2051), name searches, and mixed queries.
 */

const MAX_EXPLICIT_RANGE_EXPANSION = 500;
const SINGLE_PIN_RE = /^#?\d+$/;
const RANGE_PIN_RE = /^#?(\d+)\s*[-–—]\s*#?(\d+)$/;
const RANGE_COMPACT_RE = /^#?\d+[-–—]#?\d+$/;

/**
 * Remove leading '#' and surrounding whitespace from a Punch ID token.
 *
 * @param {string|number} raw
 * @returns {string}
 */
export function stripPinPrefix(raw = '') {
  return String(raw ?? '').trim().replace(/^#+/, '').trim();
}

/**
 * Normalize a numeric Punch ID by stripping '#' and leading zeros (keeping '0' for zero).
 * Returns null if the token is not purely digits after stripping '#'.
 *
 * @param {string|number} raw
 * @returns {string|null}
 */
export function normalizeNumericPin(raw = '') {
  const stripped = stripPinPrefix(raw);
  if (!/^\d+$/.test(stripped)) return null;
  return stripped.replace(/^0+(?=\d)/, '');
}

/**
 * Normalize multi-line / tab / semicolon clipboard text (e.g. an Excel column paste)
 * into clean comma-separated values for single-line search inputs.
 * Returns null when normal default paste behavior should be kept.
 *
 * @param {string} pastedText
 * @returns {string|null}
 */
export function formatPastedSyncQuery(pastedText = '') {
  const raw = String(pastedText ?? '');
  if (!/[\r\n\t;]/.test(raw)) return null;
  const parts = raw
    .split(/[\r\n\t,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 1) return null;
  return parts.join(', ');
}

function addPinToken(pinTokens, seenPinNorms, rawToken) {
  const display = stripPinPrefix(rawToken);
  const norm = normalizeNumericPin(display);
  if (!norm || seenPinNorms.has(norm)) return;
  seenPinNorms.add(norm);
  pinTokens.push({ display, norm });
}

function addPinRange(pinRanges, rawStart, rawEnd) {
  const a = Number.parseInt(rawStart, 10);
  const b = Number.parseInt(rawEnd, 10);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return;
  pinRanges.push({
    start: Math.min(a, b),
    end: Math.max(a, b)
  });
}

/**
 * Parse a search string into numeric ID tokens, numeric ranges, and free-text terms.
 *
 * @param {string} rawQuery
 * @returns {{
 *   hasQuery: boolean,
 *   isBulkMode: boolean,
 *   pinTokens: Array<{ display: string, norm: string }>,
 *   pinRanges: Array<{ start: number, end: number }>,
 *   textTokens: string[]
 * }}
 */
export function parseSyncSearchQuery(rawQuery = '') {
  const trimmed = String(rawQuery ?? '').trim();
  if (!trimmed) {
    return {
      hasQuery: false,
      isBulkMode: false,
      pinTokens: [],
      pinRanges: [],
      textTokens: []
    };
  }

  const hasExplicitDelimiter = /[\r\n\t,;]/.test(trimmed);
  const segments = trimmed
    .split(/[\r\n\t,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const pinTokens = [];
  const seenPinNorms = new Set();
  const pinRanges = [];
  const textTokens = [];

  for (const seg of segments) {
    const wholeRangeMatch = seg.match(RANGE_PIN_RE);
    if (wholeRangeMatch) {
      addPinRange(pinRanges, wholeRangeMatch[1], wholeRangeMatch[2]);
      continue;
    }

    const wsParts = seg.split(/\s+/).filter(Boolean);
    const allWsAreNumericOrRange =
      wsParts.length > 1 &&
      wsParts.every((p) => SINGLE_PIN_RE.test(p) || RANGE_COMPACT_RE.test(p));

    if (allWsAreNumericOrRange) {
      for (const part of wsParts) {
        const partRange = part.match(RANGE_PIN_RE);
        if (partRange) {
          addPinRange(pinRanges, partRange[1], partRange[2]);
        } else {
          addPinToken(pinTokens, seenPinNorms, part);
        }
      }
      continue;
    }

    if (SINGLE_PIN_RE.test(seg)) {
      addPinToken(pinTokens, seenPinNorms, seg);
    } else {
      textTokens.push(seg.toLowerCase());
    }
  }

  const isBulkMode =
    hasExplicitDelimiter ||
    pinRanges.length > 0 ||
    pinTokens.length > 1 ||
    (pinTokens.length >= 1 && textTokens.length >= 1);

  return {
    hasQuery: true,
    isBulkMode,
    pinTokens,
    pinRanges,
    textTokens
  };
}

/**
 * Evaluate staged machine users against a smart search query and compute
 * matched users along with requested-vs-found Punch ID audit counts.
 *
 * @param {Array<{ pin: string|number, name?: string }>} stagingUsers
 * @param {string} rawQuery
 * @returns {{
 *   hasQuery: boolean,
 *   isBulkMode: boolean,
 *   matchedUsers: Array,
 *   requestedPinCount: number,
 *   matchedPinCount: number,
 *   missingPins: string[]
 * }}
 */
export function evaluateSyncSearch(stagingUsers = [], rawQuery = '') {
  const users = Array.isArray(stagingUsers) ? stagingUsers : [];
  const parsed = parseSyncSearchQuery(rawQuery);

  if (!parsed.hasQuery) {
    return {
      hasQuery: false,
      isBulkMode: false,
      matchedUsers: users,
      requestedPinCount: 0,
      matchedPinCount: 0,
      missingPins: []
    };
  }

  const bulkPinSet = new Set(parsed.pinTokens.map((t) => t.norm));

  const matchedUsers = users.filter((u) => {
    const rawPinStr = stripPinPrefix(u?.pin);
    const rawPinLower = rawPinStr.toLowerCase();
    const normPin = normalizeNumericPin(rawPinStr);
    const numericPin = normPin !== null ? Number.parseInt(normPin, 10) : null;
    const nameLower = String(u?.name ?? '').toLowerCase();

    if (parsed.isBulkMode) {
      if (normPin !== null && bulkPinSet.has(normPin)) return true;
      if (
        numericPin !== null &&
        parsed.pinRanges.some((r) => numericPin >= r.start && numericPin <= r.end)
      ) {
        return true;
      }
      return parsed.textTokens.some(
        (txt) => nameLower.includes(txt) || rawPinLower.includes(txt)
      );
    }

    // Single non-bulk search term preserves natural partial search for browsing
    const singleTerm = stripPinPrefix(rawQuery).toLowerCase();
    if (!singleTerm) return true;
    const singleNorm = normalizeNumericPin(singleTerm);
    if (singleNorm !== null && normPin === singleNorm) return true;
    return nameLower.includes(singleTerm) || rawPinLower.includes(singleTerm);
  });

  // Build normalized PIN lookup across all machine users so missing-ID audit stays accurate across filter tabs
  const machineNormPins = new Set();
  for (const u of users) {
    const norm = normalizeNumericPin(u?.pin);
    if (norm !== null) machineNormPins.add(norm);
  }

  const missingPins = [];
  const seenAuditNorms = new Set();
  let requestedPinCount = 0;
  let matchedPinCount = 0;

  if (parsed.isBulkMode) {
    for (const t of parsed.pinTokens) {
      if (seenAuditNorms.has(t.norm)) continue;
      seenAuditNorms.add(t.norm);
      requestedPinCount++;
      if (machineNormPins.has(t.norm)) {
        matchedPinCount++;
      } else {
        missingPins.push(t.display);
      }
    }

    for (const r of parsed.pinRanges) {
      const span = r.end - r.start + 1;
      if (span > 0 && span <= MAX_EXPLICIT_RANGE_EXPANSION) {
        for (let n = r.start; n <= r.end; n++) {
          const norm = String(n);
          if (seenAuditNorms.has(norm)) continue;
          seenAuditNorms.add(norm);
          requestedPinCount++;
          if (machineNormPins.has(norm)) {
            matchedPinCount++;
          } else {
            missingPins.push(norm);
          }
        }
      }
    }
  } else if (parsed.pinTokens.length === 1 && matchedUsers.length === 0) {
    requestedPinCount = 1;
    missingPins.push(parsed.pinTokens[0].display);
  }

  return {
    hasQuery: true,
    isBulkMode: parsed.isBulkMode,
    matchedUsers,
    requestedPinCount,
    matchedPinCount,
    missingPins
  };
}
