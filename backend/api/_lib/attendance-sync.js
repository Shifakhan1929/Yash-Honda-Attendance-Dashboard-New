// Shared PostgreSQL <-> Frontend OrgStore reconstruction & 14-day locked persistence helpers

const {
  getOrgLabel,
  computeStatsFromDays,
  sbSelect,
  sbUpsert,
  sbInsert
} = require('./supabase');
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

const DEFAULT_ORG_KEYS = ['yashhonda', 'hairport', 'investment'];
const DEFAULT_YEAR = 2026;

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
    if (!store[orgKey]) {
      store[orgKey] = { label: getOrgLabel(orgKey), departments: [], locations: null, companyProfile: {} };
    }
    if (!deptBuckets[orgKey]) deptBuckets[orgKey] = new Map();
    const deptId = emp.dept_id || 'dept-general';
    if (!deptBuckets[orgKey].has(deptId)) {
      deptBuckets[orgKey].set(deptId, {
        id: deptId,
        name: emp.dept_name || 'GENERAL',
        badgeColor: emp.badge_color || 'bg-indigo-600',
        isExpanded: true,
        employees: []
      });
    }

    const monthlyDays = {};
    const monthlyDayDetails = {};
    const monthlyStats = {};
    const lockedMonths = {};
    const empAttList = attMap.get(`${orgKey}::${emp.emp_key}`) || [];
    for (const a of empAttList) {
      monthlyDays[a.month_idx] = a.days || {};
      if (a.day_details && Object.keys(a.day_details).length > 0) {
        monthlyDayDetails[a.month_idx] = a.day_details;
      }
      if (a.stats && Object.keys(a.stats).length > 0) {
        monthlyStats[a.month_idx] = a.stats;
      }
      if (a.is_locked) {
        lockedMonths[a.month_idx] = true;
      }
    }

    const extra = emp.extra_meta || {};
    const assignedShifts = empShiftsMap.get(`${orgKey}::${emp.emp_key}`) || [];
    const shiftSchedules = empSchedMap.get(`${orgKey}::${emp.emp_key}`) || {};
    const empObj = {
      ...extra,
      empKey: emp.emp_key || '',
      id: emp.emp_key || '',
      sl: emp.sl || 1,
      punc: emp.punc || '',
      name: emp.name || '',
      desig: emp.desig || '',
      loc: emp.loc || 'ALL',
      phone: emp.phone || '',
      email: emp.email || '',
      doj: emp.doj || '',
      dob: emp.dob || '',
      dobMonth: emp.dob_month || '',
      shift: emp.shift || '',
      isDynamicShift: Boolean(emp.is_dynamic_shift),
      assignedShiftId: emp.assigned_shift_id || 'shift_general',
      assignedShifts: assignedShifts.length > 0
        ? assignedShifts
        : [{
            shiftId: emp.assigned_shift_id || 'shift_general',
            slotOrder: 1,
            isPrimary: true,
            applicableDays: [0, 1, 2, 3, 4, 5, 6]
          }],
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
      stats: { P: 0, A: 0, HD: 0, WO: 0, H: 0, L: 0 }
    };

    deptBuckets[orgKey].get(deptId).employees.push(empObj);
  }

  for (const [orgKey, dMap] of Object.entries(deptBuckets)) {
    const depts = Array.from(dMap.values());
    depts.forEach(d => d.employees.sort((a, b) => (a.sl || 0) - (b.sl || 0)));
    store[orgKey].departments = depts;
  }

  // Summarize lock periods per org
  const locksByOrg = {};
  for (const lk of lockRows || []) {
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
        assigned_shift_id: String(emp.assignedShiftId || 'shift_general'),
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

        attUpserts.push({
          org_key: orgKey,
          emp_key: empKey,
          year: Number(year),
          month_idx: entry.mIdx,
          days: merged.days,
          day_details: merged.dayDetails,
          stats: computeStatsFromDays(merged.days),
          is_locked: merged.isLocked,
          locked_at: merged.isLocked ? (existingRow && existingRow.locked_at ? existingRow.locked_at : now.toISOString()) : null,
          source_file: fileName || (existingRow && existingRow.source_file) || '',
          updated_at: now.toISOString()
        });

        // Auto-lock any newly ingested/existing days older than 14 days
        for (const dk of Object.keys(merged.days)) {
          const dayNum = parseInt(dk, 10);
          if (isNaN(dayNum) || dayNum < 1 || dayNum > 31) continue;
          if (isDateOlderThanLockWindow(year, entry.mIdx, dayNum, now) && !explicitLocks.has(dayNum)) {
            explicitLocks.add(dayNum);
            explicitLockByPeriod.set(`${year}:${entry.mIdx}`, explicitLocks);
            const dt = new Date(Date.UTC(year, entry.mIdx, dayNum));
            periodLockUpserts.push({
              lock_key: `${orgKey}:${year}:${entry.mIdx}:${dayNum}`,
              org_key: orgKey,
              year: Number(year),
              month_idx: entry.mIdx,
              day_num: dayNum,
              lock_date: formatDateIso(dt),
              locked_at: now.toISOString(),
              locked_by: 'auto-14d-ingest',
              reason: 'Automatic 14-day retention lock on historical attendance upload'
            });
          }
        }

        if (isMonthFullyLockedByAge(year, entry.mIdx, now)) {
          const lastDay = new Date(Date.UTC(year, entry.mIdx + 1, 0));
          periodLockUpserts.push({
            lock_key: `${orgKey}:${year}:${entry.mIdx}:month`,
            org_key: orgKey,
            year: Number(year),
            month_idx: entry.mIdx,
            day_num: null,
            lock_date: formatDateIso(lastDay),
            locked_at: now.toISOString(),
            locked_by: 'auto-14d-ingest',
            reason: 'Monthly archival lock (>= 14 days elapsed)'
          });
        }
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
  });

  return {
    employeesProcessed,
    attendanceRowsSaved: attUpserts.length,
    locksCreated: dedupLocks.length,
    lockedDaysSkipped: totalLockedDaysSkipped
  };
}

// Legacy Supabase PostgREST Persistence Engine (Preserved Verbatim)
async function persistOrgMonthBatchSupabase({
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
  // 1. Ensure organization row exists
  const orgRow = {
    org_key: orgKey,
    label: getOrgLabel(orgKey),
    updated_at: now.toISOString()
  };
  if (locations !== undefined && locations !== null) orgRow.locations = locations;
  if (companyProfile && typeof companyProfile === 'object') orgRow.company_profile = companyProfile;
  await sbUpsert('organizations', [orgRow], 'org_key');

  // 2. Load existing attendance & explicit locks for this org
  const [existingAttRows, lockRows] = await Promise.all([
    sbSelect('attendance_monthly', `org_key=eq.${encodeURIComponent(orgKey)}&year=eq.${Number(year)}&select=*`),
    sbSelect('period_locks', `org_key=eq.${encodeURIComponent(orgKey)}&year=eq.${Number(year)}&select=*`)
  ]);

  const existingAttByKey = new Map();
  for (const r of existingAttRows || []) {
    existingAttByKey.set(`${r.emp_key}::${r.month_idx}`, r);
  }
  const explicitLockByPeriod = buildExplicitLockMap(lockRows);

  const empUpserts = [];
  const attUpserts = [];
  const periodLockUpserts = [];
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
        assigned_shift_id: String(emp.assignedShiftId || 'shift_general'),
        source: String(emp.source || fileName || ''),
        eme_person: String(emp.emePerson || ''),
        eme_contact: String(emp.emeContact || ''),
        salary: Number(emp.salary || 0) || 0,
        new_joiner: Boolean(emp.newJoiner),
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

        attUpserts.push({
          org_key: orgKey,
          emp_key: empKey,
          year: Number(year),
          month_idx: entry.mIdx,
          days: merged.days,
          day_details: merged.dayDetails,
          stats: computeStatsFromDays(merged.days),
          is_locked: merged.isLocked,
          locked_at: merged.isLocked ? (existingRow && existingRow.locked_at ? existingRow.locked_at : now.toISOString()) : null,
          source_file: fileName || (existingRow && existingRow.source_file) || '',
          updated_at: now.toISOString()
        });

        // Auto-lock any newly ingested/existing days older than 14 days
        for (const dk of Object.keys(merged.days)) {
          const dayNum = parseInt(dk, 10);
          if (isNaN(dayNum) || dayNum < 1 || dayNum > 31) continue;
          if (isDateOlderThanLockWindow(year, entry.mIdx, dayNum, now) && !explicitLocks.has(dayNum)) {
            explicitLocks.add(dayNum);
            explicitLockByPeriod.set(`${year}:${entry.mIdx}`, explicitLocks);
            const dt = new Date(Date.UTC(year, entry.mIdx, dayNum));
            periodLockUpserts.push({
              lock_key: `${orgKey}:${year}:${entry.mIdx}:${dayNum}`,
              org_key: orgKey,
              year: Number(year),
              month_idx: entry.mIdx,
              day_num: dayNum,
              lock_date: formatDateIso(dt),
              locked_at: now.toISOString(),
              locked_by: 'auto-14d-ingest',
              reason: 'Automatic 14-day retention lock on historical attendance upload'
            });
          }
        }

        if (isMonthFullyLockedByAge(year, entry.mIdx, now)) {
          const lastDay = new Date(Date.UTC(year, entry.mIdx + 1, 0));
          periodLockUpserts.push({
            lock_key: `${orgKey}:${year}:${entry.mIdx}:month`,
            org_key: orgKey,
            year: Number(year),
            month_idx: entry.mIdx,
            day_num: null,
            lock_date: formatDateIso(lastDay),
            locked_at: now.toISOString(),
            locked_by: 'auto-14d-ingest',
            reason: 'Monthly archival lock (>= 14 days elapsed)'
          });
        }
      }
    }
  }

  // Deduplicate period_locks by lock_key before upserting
  const dedupLocks = Array.from(new Map(periodLockUpserts.map(x => [x.lock_key, x])).values());

  if (empUpserts.length > 0) {
    await sbUpsert('org_employees', empUpserts, 'org_key,emp_key');
  }
  if (attUpserts.length > 0) {
    await sbUpsert('attendance_monthly', attUpserts, 'org_key,emp_key,year,month_idx');
  }
  if (dedupLocks.length > 0) {
    await sbUpsert('period_locks', dedupLocks, 'lock_key');
  }

  if (fileName || mode === 'append' || mode === 'replace') {
    await sbInsert('ingest_batches', [{
      org_key: orgKey,
      year: Number(year),
      month_idx: Number.isInteger(Number(monthIdx)) ? Number(monthIdx) : 0,
      mode: String(mode || 'sync'),
      file_name: String(fileName || ''),
      record_count: employeesProcessed,
      locked_days_skipped: totalLockedDaysSkipped,
      actor: String(actor || 'Admin')
    }]);
  }

  return {
    employeesProcessed,
    attendanceRowsSaved: attUpserts.length,
    locksCreated: dedupLocks.length,
    lockedDaysSkipped: totalLockedDaysSkipped
  };
}

// Unified Database Dispatcher: Automatically routes to native PostgreSQL or Supabase
async function persistOrgMonthBatch(params) {
  const dbMode = getDatabaseMode();
  if (dbMode === 'postgres') {
    return await persistOrgMonthBatchPostgres(params);
  }
  return await persistOrgMonthBatchSupabase(params);
}

module.exports = {
  DEFAULT_ORG_KEYS,
  DEFAULT_YEAR,
  computeEmpKeyServer,
  buildOrgStoreFromDbRows,
  persistOrgMonthBatch
};

