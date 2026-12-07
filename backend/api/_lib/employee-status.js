/**
 * Canonical Employee Active / Exit (Termination) Status Helpers
 *
 * Keeps inactive/left-date evaluation consistent across auth, employee management,
 * biometric reconciliation, push notifications, and state hydration.
 */

function normalizeDateIso(raw) {
  if (!raw || raw === '-' || raw === '—') return null;
  const s = String(raw).trim().replace(/[\sT].*$/, '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) {
    const ist = new Date(parsed.getTime() + 330 * 60 * 1000);
    return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;
  }
  return null;
}

function getExtraMeta(empOrMeta) {
  if (!empOrMeta || typeof empOrMeta !== 'object') return {};
  return empOrMeta.extra_meta || empOrMeta.extraMeta || {};
}

function isEmployeeInactive(empOrMeta) {
  if (!empOrMeta || typeof empOrMeta !== 'object') return false;
  const meta = getExtraMeta(empOrMeta);
  if (Boolean(empOrMeta.terminated || empOrMeta.isTerminated || meta.terminated)) return true;
  if (empOrMeta.active === false || empOrMeta.isActive === false || meta.isActive === false) return true;
  const topStatus = String(empOrMeta.status || '').trim().toLowerCase();
  const metaStatus = String(meta.status || '').trim().toLowerCase();
  return topStatus === 'inactive' || metaStatus === 'inactive';
}

function getEmployeeLeftDateIso(empOrMeta) {
  if (!empOrMeta || typeof empOrMeta !== 'object') return null;
  const meta = getExtraMeta(empOrMeta);
  const raw = empOrMeta.terminationDate || empOrMeta.leftDate || meta.terminationDate || meta.leftDate || '';
  return normalizeDateIso(raw);
}

function getEmployeeTerminationType(empOrMeta) {
  if (!isEmployeeInactive(empOrMeta)) return 'active';
  const meta = getExtraMeta(empOrMeta);
  const rawType = String(empOrMeta.terminationType || meta.terminationType || '').trim().toLowerCase();
  if (rawType === 'specific_date' || rawType === 'full_month') return rawType;
  return getEmployeeLeftDateIso(empOrMeta) ? 'specific_date' : 'full_month';
}

/**
 * Determine whether `dateStr` (YYYY-MM-DD) is strictly after the employee's Left Date
 * (Left Date itself is treated as the Last Working Day).
 */
function isDateAfterExit(dateStr, empOrMeta) {
  if (!dateStr || !isEmployeeInactive(empOrMeta)) return false;
  const leftIso = getEmployeeLeftDateIso(empOrMeta);
  if (!leftIso) return false;
  return String(dateStr) > leftIso;
}

/**
 * Look up the linked org_employees row for an authentication account so
 * inactive/terminated staff are blocked even if provisioned_users exists.
 */
async function fetchLinkedEmployeeStatus(orgKey, empKey, cleanPhone, queryOneFn) {
  if (!queryOneFn || !orgKey) return null;
  const ek = String(empKey || '').trim();
  const ph = String(cleanPhone || '').replace(/\D/g, '');
  const ph10 = ph.length >= 10 ? ph.slice(-10) : '';
  if (!ek && !ph) return null;

  try {
    const row = await queryOneFn(
      `SELECT emp_key, extra_meta
         FROM org_employees
        WHERE org_key = $1
          AND (
            ($2 <> '' AND emp_key = $2)
            OR ($3 <> '' AND regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $3)
            OR ($4 <> '' AND LENGTH(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) >= 10
                AND RIGHT(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $4)
          )
        LIMIT 1`,
      [orgKey, ek, ph, ph10]
    );
    return row || null;
  } catch {
    return null;
  }
}

module.exports = {
  normalizeDateIso,
  isEmployeeInactive,
  getEmployeeLeftDateIso,
  getEmployeeTerminationType,
  isDateAfterExit,
  fetchLinkedEmployeeStatus
};
