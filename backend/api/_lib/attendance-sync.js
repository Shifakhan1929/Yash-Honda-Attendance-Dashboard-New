// Shared PostgreSQL <-> Frontend OrgStore reconstruction & 14-day locked persistence helpers

const { getOrgLabel, computeStatsFromDays } = require('./http');
const {
  getDatabaseMode,
  select: pgSelect,
  transaction: pgTransaction
} = require('./db');
const {
  formatDateIso,
  isDateOlderThanLockWindow,
  isMonthFullyLockedByAge,
  mergeMonthlyAttendanceWithLocks
} = require('./locks');
const {
  isEmployeeInactive,
  getEmployeeLeftDateIso,
  getEmployeeTerminationType
} = require('./employee-status');

// Single-organization product: Yash Honda is the only tenant. Rows left behind under any
// other org_key (removed demo tenants, throwaway orgs created by test scripts) are ignored
// on read so they can never reach the client dashboard.
const DEFAULT_ORG_KEYS = ['yashhonda'];
const KNOWN_ORG_KEYS = new Set(DEFAULT_ORG_KEYS);
const DEFAULT_YEAR = 2026;

function isKnownOrgKey(key) {
  return KNOWN_ORG_KEYS.has(String(key || '').trim().toLowerCase());
}

function computeEmpKeyServer(emp) {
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

function buildOrgStoreFromDbRows({ orgRows = [], empRows = [], attRows = [], lockRows = [], shiftRows = [], empShiftRows = [], shiftScheduleRows = [], holidayRows = [], exceptionRows = [] }) {
  const store = {};
  DEFAULT_ORG_KEYS.forEach(k => {
    store[k] = {
      label: getOrgLabel(k),
      departments: [],
      locations: null,
      companyProfile: {},
      shifts: [],
      holidays: [],
      exceptions: []
    };
  });

  for (const row of orgRows || []) {
    const key = row.org_key;
    if (!isKnownOrgKey(key)) continue;
    if (!store[key]) {
      store[key] = {
        label: row.label || getOrgLabel(key),
        departments: [],
        locations: null,
        companyProfile: {},
        shifts: []
      };
    }
    store[key].label = row.label || store[key].label;
    store[key].locations = row.locations || null;
    store[key].companyProfile = row.company_profile || {};
  }

  // Populate shifts per organization
  for (const s of shiftRows || []) {
    const sOrg = s.org_key;
    if (store[sOrg]) {
      if (!Array.isArray(store[sOrg].shifts)) store[sOrg].shifts = [];
      store[sOrg].shifts.push(s);
    }
  }

  // Populate holidays and exceptions per organization
  for (const h of holidayRows || []) {
    if (store[h.org_key]) {
      if (!Array.isArray(store[h.org_key].holidays)) store[h.org_key].holidays = [];
      store[h.org_key].holidays.push(h);
    }
  }
  for (const ex of exceptionRows || []) {
    if (store[ex.org_key]) {
      if (!Array.isArray(store[ex.org_key].exceptions)) store[ex.org_key].exceptions = [];
      store[ex.org_key].exceptions.push(ex);
    }
  }

  // Group monthly attendance by orgKey + empKey
  const attMap = new Map();
  for (const att of attRows || []) {
    const k = `${att.org_key}::${att.emp_key}`;
    if (!attMap.has(k)) attMap.set(k, []);
    attMap.get(k).push(att);
  }

  // Group multi-shift assignments by orgKey + empKey
  const empShiftsMap = new Map();
  for (const es of empShiftRows || []) {
    const k = `${es.org_key}::${es.emp_key}`;
    if (!empShiftsMap.has(k)) empShiftsMap.set(k, []);
    empShiftsMap.get(k).push({
      shiftId: es.shift_id,
      slotOrder: Number(es.slot_order || 1),
      isPrimary: Boolean(es.is_primary),
      applicableDays: Array.isArray(es.applicable_days) ? es.applicable_days : [0, 1, 2, 3, 4, 5, 6]
    });
  }

  // Group date-specific shift schedules by orgKey + empKey
  const empSchedMap = new Map();
  for (const sc of shiftScheduleRows || []) {
    const k = `${sc.org_key}::${sc.emp_key}`;
    if (!empSchedMap.has(k)) empSchedMap.set(k, {});
    empSchedMap.get(k)[sc.schedule_date] = sc.shift_id;
  }

  // Group departments per org
  const deptBuckets = {};
  for (const emp of empRows || []) {
    const orgKey = emp.org_key;
    if (!isKnownOrgKey(orgKey)) continue;
    if (!store[orgKey]) {
      store[orgKey] = { label: getOrgLabel(orgKey), departments: [], locations: null, companyProfile: {} };
    }
    if (!deptBuckets[orgKey]) deptBuckets[orgKey] = new Map();
    const deptNameClean = String(emp.dept_name || 'GENERAL').trim() || 'GENERAL';
    const deptBucketKey = deptNameClean.toLowerCase();
    const deptId = 'dept-' + (deptBucketKey.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'general');
    if (!deptBuckets[orgKey].has(deptBucketKey)) {
      deptBuckets[orgKey].set(deptBucketKey, {
        id: deptId,
        name: deptNameClean,
        badgeColor: emp.badge_color || 'bg-indigo-600',
        isExpanded: true,
        employees: []
      });
    }

    const monthlyDays = {};
    const monthlyDayDetails = {};
    const monthlyStats = {};
    const lockedMonths = {};
    const monthlyDaysByYear = {};
    const monthlyDayDetailsByYear = {};
    const monthlyStatsByYear = {};
    const lockedMonthsByYear = {};
    const empAttList = attMap.get(`${orgKey}::${emp.emp_key}`) || [];
    for (const a of empAttList) {
      const ymKey = `${a.year}-${a.month_idx}`;
      monthlyDays[a.month_idx] = a.days || {};
      monthlyDaysByYear[ymKey] = a.days || {};
      if (a.day_details && Object.keys(a.day_details).length > 0) {
        monthlyDayDetails[a.month_idx] = a.day_details;
        monthlyDayDetailsByYear[ymKey] = a.day_details;
      }
      if (a.stats && Object.keys(a.stats).length > 0) {
        monthlyStats[a.month_idx] = a.stats;
        monthlyStatsByYear[ymKey] = a.stats;
      }
      if (a.is_locked) {
        lockedMonths[a.month_idx] = true;
        lockedMonthsByYear[ymKey] = true;
      }
    }

    const extra = emp.extra_meta || {};
    const inactive = isEmployeeInactive(extra);
    const leftDateIso = getEmployeeLeftDateIso(extra) || '';
    const terminationType = getEmployeeTerminationType(extra);
    const assignedShifts = empShiftsMap.get(`${orgKey}::${emp.emp_key}`) || [];
    const shiftSchedules = empSchedMap.get(`${orgKey}::${emp.emp_key}`) || {};
    const empObj = {
      ...extra,
      status: inactive ? 'inactive' : 'active',
      terminated: inactive,
      isActive: !inactive,
      terminationType,
      terminationDate: leftDateIso,
      leftDate: leftDateIso,
      empKey: emp.emp_key || '',
      id: emp.emp_key || '',
      sl: emp.sl || 1,
      punc: emp.punc || '',
      name: emp.name || '',
      // Authoritative account role resolved from provisioned_users by the caller.
      // Kept on the roster so staff-edit screens never have to guess (a missing
      // role used to fall back to 'Employee' and silently demote Admin accounts).
      role: emp.role || extra.role || '',
      dept: emp.dept_name || '',
      deptName: emp.dept_name || '',
      dept_name: emp.dept_name || '',
      desig: emp.desig || '',
      loc: emp.loc || 'ALL',
      phone: emp.phone || '',
      email: emp.email || '',
      doj: emp.doj || '',
      dob: emp.dob || '',
      dobMonth: emp.dob_month || '',
      shift: emp.shift || '',
      isDynamicShift: Boolean(emp.is_dynamic_shift),
      assignedShiftId: emp.assigned_shift_id || null,
      assignedShifts: assignedShifts.length > 0
        ? assignedShifts
        : (emp.assigned_shift_id
            ? [{
                shiftId: emp.assigned_shift_id,
                slotOrder: 1,
                isPrimary: true,
                applicableDays: [0, 1, 2, 3, 4, 5, 6]
              }]
            : []),
      shiftSchedules,
      source: emp.source || '',
      emePerson: emp.eme_person || '',
      emeContact: emp.eme_contact || '',
      salary: Number(emp.salary || 0),
      newJoiner: Boolean(emp.new_joiner),
      days: {},
      dayDetails: {},
      monthlyDays,
      monthlyDayDetails,
      monthlyStats,
      lockedMonths,
      monthlyDaysByYear,
      monthlyDayDetailsByYear,
      monthlyStatsByYear,
      lockedMonthsByYear,
      stats: { P: 0, A: 0, HD: 0, WO: 0, H: 0, L: 0 }
    };

    deptBuckets[orgKey].get(deptBucketKey).employees.push(empObj);
  }

  for (const [orgKey, dMap] of Object.entries(deptBuckets)) {
    const depts = Array.from(dMap.values());
    depts.forEach(d => d.employees.sort((a, b) => (a.sl || 0) - (b.sl || 0)));
    store[orgKey].departments = depts;
  }

  // Summarize lock periods per org
  const locksByOrg = {};
  for (const lk of lockRows || []) {
    if (!isKnownOrgKey(lk.org_key)) continue;
    if (!locksByOrg[lk.org_key]) locksByOrg[lk.org_key] = [];
    locksByOrg[lk.org_key].push({
      lockKey: lk.lock_key,
      year: lk.year,
      monthIdx: lk.month_idx,
      dayNum: lk.day_num,
      lockDate: lk.lock_date,
      lockedAt: lk.locked_at,
      lockedBy: lk.locked_by,
      reason: lk.reason
    });
  }

  return { orgStore: store, locksByOrg };
}

function buildExplicitLockMap(lockRows = []) {
  const byPeriod = new Map();
  for (const lk of lockRows || []) {
    const pKey = `${lk.year}:${lk.month_idx}`;
    if (!byPeriod.has(pKey)) byPeriod.set(pKey, new Set());
    if (lk.day_num != null) {
      byPeriod.get(pKey).add(Number(lk.day_num));
    } else {
      // Whole-month lock
      for (let d = 1; d <= 31; d++) byPeriod.get(pKey).add(d);
    }
  }
  return byPeriod;
}

// Native PostgreSQL Persistence Engine with ACID Transactions
async function persistOrgMonthBatchPostgres({
  orgKey,
  year = DEFAULT_YEAR,
  monthIdx,
  departments = [],
  locations = null,
  companyProfile = null,
  fileName = '',
  mode = 'sync',
  actor = 'Admin',
  now = new Date()
}) {
  // 1. Load existing attendance & explicit locks for this org and year
  const [existingAttRows, lockRows] = await Promise.all([
    pgSelect('SELECT * FROM attendance_monthly WHERE org_key = $1 AND year = $2', [orgKey, Number(year)]),
    pgSelect('SELECT * FROM period_locks WHERE org_key = $1 AND year = $2', [orgKey, Number(year)])
  ]);

  const existingAttByKey = new Map();
  for (const r of existingAttRows || []) {
    existingAttByKey.set(`${r.emp_key}::${r.month_idx}`, r);
  }
  const explicitLockByPeriod = buildExplicitLockMap(lockRows);

  const empUpserts = [];
  const attUpserts = [];
  const periodLockUpserts = [];
  const musterAuditEntries = [];
  let totalLockedDaysSkipped = 0;
  let employeesProcessed = 0;

  for (const dept of departments || []) {
    const deptId = dept.id || ('dept-' + String(dept.name || 'general').toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    const deptName = dept.name || 'GENERAL';
    const badgeColor = dept.badgeColor || 'bg-indigo-600';

    for (const emp of dept.employees || []) {
      const empKey = computeEmpKeyServer(emp);
      if (!empKey) continue;
      employeesProcessed++;

      empUpserts.push({
        org_key: orgKey,
        emp_key: empKey,
        sl: Number(emp.sl || 1),
        punc: String(emp.punc || ''),
        name: String(emp.name || 'Staff'),
        dept_id: deptId,
        dept_name: deptName,
        badge_color: badgeColor,
        desig: String(emp.desig || ''),
        loc: String(emp.loc || 'ALL'),
        phone: String(emp.phone || ''),
        email: String(emp.email || ''),
        doj: String(emp.doj || ''),
        dob: String(emp.dob || ''),
        dob_month: String(emp.dobMonth || ''),
        shift: String(emp.shift || ''),
        is_dynamic_shift: Boolean(emp.isDynamicShift),
        assigned_shift_id: emp.assignedShiftId ? String(emp.assignedShiftId) : null,
        source: String(emp.source || fileName || ''),
        eme_person: String(emp.emePerson || ''),
        eme_contact: String(emp.emeContact || ''),
        salary: Number(emp.salary || 0) || 0,
        new_joiner: Boolean(emp.newJoiner),
        master_overrides: emp.masterOverrides || {},
        extra_meta: emp.extraMeta || {},
        updated_at: now.toISOString()
      });

      // Persist either a targeted monthIdx or all populated months in emp.monthlyDays
      const monthEntries = [];
      if (monthIdx !== undefined && monthIdx !== null && Number.isInteger(Number(monthIdx))) {
        const m = Number(monthIdx);
        const days = (emp.monthlyDays && emp.monthlyDays[m]) || emp.days || {};
        const details = (emp.monthlyDayDetails && emp.monthlyDayDetails[m]) || emp.dayDetails || {};
        if (Object.keys(days).length > 0) {
          monthEntries.push({ mIdx: m, days, details });
        }
      } else {
        const mDaysObj = emp.monthlyDays || {};
        for (const [mKey, days] of Object.entries(mDaysObj)) {
          const m = Number(mKey);
          if (!Number.isInteger(m) || m < 0 || m > 11) continue;
          if (!days || Object.keys(days).length === 0) continue;
          const details = (emp.monthlyDayDetails && emp.monthlyDayDetails[m]) || {};
          monthEntries.push({ mIdx: m, days, details });
        }
      }

      for (const entry of monthEntries) {
        const existingRow = existingAttByKey.get(`${empKey}::${entry.mIdx}`) || null;
        const explicitLocks = explicitLockByPeriod.get(`${year}:${entry.mIdx}`) || new Set();

        const merged = mergeMonthlyAttendanceWithLocks({
          year,
          monthIdx: entry.mIdx,
          incomingDays: entry.days,
          incomingDetails: entry.details,
          existingRow,
          explicitDayLocks: explicitLocks,
          now
        });

        totalLockedDaysSkipped += merged.lockedDaysSkipped;

        if (existingRow && mode === 'sync') {
          const oldDays = existingRow.days || {};
          const oldDets = existingRow.day_details || {};
          const newDays = merged.days || {};
          const newDets = merged.dayDetails || {};
          const dayKeys = new Set([...Object.keys(oldDays), ...Object.keys(newDays)]);
          for (const dStr of dayKeys) {
            const dNum = parseInt(dStr, 10);
            if (!Number.isInteger(dNum) || dNum < 1 || dNum > 31) continue;
            const prevCode = String(oldDays[dStr] || '').trim();
            const nextCode = String(newDays[dStr] || '').trim();
            const prevDet = (oldDets[dStr] && typeof oldDets[dStr] === 'object') ? oldDets[dStr] : {};
            const nextDet = (newDets[dStr] && typeof newDets[dStr] === 'object') ? newDets[dStr] : {};
            const prevIn = String(prevDet.inTime || '').trim();
            const nextIn = String(nextDet.inTime || '').trim();
            const prevOut = String(prevDet.outTime || '').trim();
            const nextOut = String(nextDet.outTime || '').trim();

            if (prevCode !== nextCode || prevIn !== nextIn || prevOut !== nextOut) {
              const timingChanged = (prevIn !== nextIn || prevOut !== nextOut);
              const detailParts = [];
              if (prevIn !== nextIn) detailParts.push(`IN ${prevIn || '--:--'} -> ${nextIn || '--:--'}`);
              else if (nextIn) detailParts.push(`IN ${nextIn}`);
              if (prevOut !== nextOut) detailParts.push(`OUT ${prevOut || '--:--'} -> ${nextOut || '--:--'}`);
              else if (nextOut) detailParts.push(`OUT ${nextOut}`);
              if (nextDet.cleared) detailParts.push('Cleared manually');
              else if (nextDet.is_manual) detailParts.push('Manual Muster edit');

              musterAuditEntries.push({
                org_key: orgKey,
                target_key: empKey,
                actor: String(actor || 'Admin'),
                details: {
                  empKey,
                  empName: String(emp.name || 'Staff'),
                  punc: String(emp.punc || ''),
                  branch: String(emp.loc || ''),
                  year: Number(year),
                  monthIdx: Number(entry.mIdx),
                  day: dNum,
                  fromCode: prevCode || '-',
                  toCode: nextCode || '-',
                  prevIn,
                  nextIn,
                  prevOut,
                  nextOut,
                  category: timingChanged ? 'timing' : 'status',
                  detail: detailParts.join(' | ') || 'Muster cell updated'
                }
              });
            }
          }
        }

        attUpserts.push({
          org_key: orgKey,
          emp_key: empKey,
          year: Number(year),
          month_idx: entry.mIdx,
          days: merged.days,
          day_details: merged.dayDetails,
          stats: computeStatsFromDays(merged.days),
          is_locked: false,
          locked_at: null,
          source_file: fileName || (existingRow && existingRow.source_file) || '',
          updated_at: now.toISOString()
        });
      }
    }
  }

  // Deduplicate period_locks by lock_key before upserting
  const dedupLocks = Array.from(new Map(periodLockUpserts.map(x => [x.lock_key, x])).values());

  // Execute all writes inside a single atomic PostgreSQL transaction
  await pgTransaction(async (tx) => {
    // 1. Upsert organization
    const orgLabel = getOrgLabel(orgKey);
    await tx.query(
      `INSERT INTO organizations (org_key, label, company_profile, locations, updated_at)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5)
       ON CONFLICT (org_key) DO UPDATE SET
         label = EXCLUDED.label,
         company_profile = CASE WHEN EXCLUDED.company_profile = '{}'::jsonb THEN organizations.company_profile ELSE EXCLUDED.company_profile END,
         locations = COALESCE(EXCLUDED.locations, organizations.locations),
         updated_at = EXCLUDED.updated_at`,
      [
        orgKey,
        orgLabel,
        JSON.stringify(companyProfile || {}),
        locations ? JSON.stringify(locations) : null,
        now.toISOString()
      ]
    );

    // 2. Batch upsert org_employees
    for (const emp of empUpserts) {
      await tx.query(
        `INSERT INTO org_employees (
           org_key, emp_key, sl, punc, name, dept_id, dept_name, badge_color,
           desig, loc, phone, email, doj, dob, dob_month, shift, source,
           eme_person, eme_contact, salary, new_joiner,
           is_dynamic_shift, assigned_shift_id,
           master_overrides, extra_meta, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24::jsonb, $25::jsonb, $26
         ) ON CONFLICT (org_key, emp_key) DO UPDATE SET
           sl = EXCLUDED.sl,
           punc = EXCLUDED.punc,
           name = EXCLUDED.name,
           dept_id = EXCLUDED.dept_id,
           dept_name = EXCLUDED.dept_name,
           badge_color = EXCLUDED.badge_color,
           desig = EXCLUDED.desig,
           loc = EXCLUDED.loc,
           phone = EXCLUDED.phone,
           email = EXCLUDED.email,
           doj = EXCLUDED.doj,
           dob = EXCLUDED.dob,
           dob_month = EXCLUDED.dob_month,
           shift = EXCLUDED.shift,
           source = EXCLUDED.source,
           eme_person = EXCLUDED.eme_person,
           eme_contact = EXCLUDED.eme_contact,
           salary = EXCLUDED.salary,
           new_joiner = EXCLUDED.new_joiner,
           is_dynamic_shift = COALESCE(EXCLUDED.is_dynamic_shift, org_employees.is_dynamic_shift),
           assigned_shift_id = COALESCE(EXCLUDED.assigned_shift_id, org_employees.assigned_shift_id),
           master_overrides = CASE WHEN EXCLUDED.master_overrides = '{}'::jsonb THEN org_employees.master_overrides ELSE EXCLUDED.master_overrides END,
           extra_meta = CASE WHEN EXCLUDED.extra_meta = '{}'::jsonb THEN org_employees.extra_meta ELSE EXCLUDED.extra_meta END,
           updated_at = EXCLUDED.updated_at`,
        [
          emp.org_key, emp.emp_key, emp.sl, emp.punc, emp.name, emp.dept_id, emp.dept_name, emp.badge_color,
          emp.desig, emp.loc, emp.phone, emp.email, emp.doj, emp.dob, emp.dob_month, emp.shift, emp.source,
          emp.eme_person, emp.eme_contact, emp.salary, emp.new_joiner,
          emp.is_dynamic_shift, emp.assigned_shift_id,
          JSON.stringify(emp.master_overrides || {}), JSON.stringify(emp.extra_meta || {}), emp.updated_at
        ]
      );
    }

    // 3. Batch upsert attendance_monthly
    for (const att of attUpserts) {
      await tx.query(
        `INSERT INTO attendance_monthly (
           org_key, emp_key, year, month_idx, days, day_details, stats,
           is_locked, locked_at, source_file, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9, $10, $11
         ) ON CONFLICT (org_key, emp_key, year, month_idx) DO UPDATE SET
           days = EXCLUDED.days,
           day_details = EXCLUDED.day_details,
           stats = EXCLUDED.stats,
           is_locked = EXCLUDED.is_locked,
           locked_at = EXCLUDED.locked_at,
           source_file = CASE WHEN EXCLUDED.source_file = '' THEN attendance_monthly.source_file ELSE EXCLUDED.source_file END,
           updated_at = EXCLUDED.updated_at`,
        [
          att.org_key, att.emp_key, att.year, att.month_idx,
          JSON.stringify(att.days || {}),
          JSON.stringify(att.day_details || {}),
          JSON.stringify(att.stats || {}),
          att.is_locked, att.locked_at, att.source_file, att.updated_at
        ]
      );
    }

    // 4. Batch upsert period_locks
    for (const lk of dedupLocks) {
      await tx.query(
        `INSERT INTO period_locks (
           lock_key, org_key, year, month_idx, day_num, lock_date, locked_at, locked_by, reason
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (lock_key) DO UPDATE SET
           locked_at = EXCLUDED.locked_at`,
        [
          lk.lock_key, lk.org_key, lk.year, lk.month_idx, lk.day_num,
          lk.lock_date, lk.locked_at, lk.locked_by, lk.reason
        ]
      );
    }

    // 5. Insert ingest_batches if appropriate
    if (fileName || mode === 'append' || mode === 'replace') {
      const sanitizedMonthIdx = Number.isInteger(Number(monthIdx)) && Number(monthIdx) >= 0 && Number(monthIdx) <= 11
        ? Number(monthIdx)
        : 0;
      await tx.query(
        `INSERT INTO ingest_batches (
           org_key, year, month_idx, mode, file_name, record_count, locked_days_skipped, actor, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
        [
          orgKey,
          Number(year),
          sanitizedMonthIdx,
          String(mode || 'sync'),
          String(fileName || ''),
          employeesProcessed,
          totalLockedDaysSkipped,
          String(actor || 'Admin')
        ]
      );
    }
    // 6. Insert automatic per-cell Muster edit audit logs
    for (const entry of musterAuditEntries.slice(0, 100)) {
      await tx.query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'MUSTER_CELL_EDIT', $2, $3, $4::jsonb, NOW())`,
        [entry.org_key, entry.actor, entry.target_key, JSON.stringify(entry.details)]
      );
    }
  });

  return {
    employeesProcessed,
    attendanceRowsSaved: attUpserts.length,
    locksCreated: dedupLocks.length,
    lockedDaysSkipped: totalLockedDaysSkipped
  };
}

// Native PostgreSQL persistence only - Supabase is no longer a supported backend.
async function persistOrgMonthBatch(params) {
  return await persistOrgMonthBatchPostgres(params);
}

module.exports = {
  DEFAULT_ORG_KEYS,
  DEFAULT_YEAR,
  computeEmpKeyServer,
  buildOrgStoreFromDbRows,
  persistOrgMonthBatch
};

