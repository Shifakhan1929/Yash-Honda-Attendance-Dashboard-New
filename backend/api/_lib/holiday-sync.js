/**
 * Holiday Attendance Synchronization & Standard Indian Public Holidays Helper
 *
 * Automatically marks 'H' (Public Holiday) in attendance_monthly for all matching employees
 * while strictly respecting:
 *  - Locked months (is_locked = TRUE)
 *  - Approved leaves & manual overrides (PL, CL, SL, EL, L, HDL, is_manual)
 *  - Branch-specific vs 'ALL' scope
 *  - Active special_working_day exceptions
 */

const { query: pgQuery, transaction: pgTransaction } = require('./db');

const STANDARD_INDIAN_HOLIDAYS = [
  { monthDay: '01-01', name: "New Year's Day", description: 'National / Dealership New Year Holiday' },
  { monthDay: '01-26', name: 'Republic Day', description: 'National Public Holiday — Republic Day of India' },
  { monthDay: '03-04', name: 'Holi', description: 'Festival of Colors — Public Holiday' },
  { monthDay: '04-03', name: 'Good Friday', description: 'Public Holiday' },
  { monthDay: '05-01', name: 'Maharashtra Day / Labour Day', description: 'State & Labour Day Public Holiday' },
  { monthDay: '08-15', name: 'Independence Day', description: 'National Public Holiday — Independence Day of India' },
  { monthDay: '10-02', name: 'Gandhi Jayanti', description: 'National Public Holiday — Mahatma Gandhi Jayanti' },
  { monthDay: '10-20', name: 'Dussehra (Vijayadashami)', description: 'Festival Public Holiday' },
  { monthDay: '11-08', name: 'Diwali', description: 'Festival of Lights — Public Holiday' },
  { monthDay: '12-25', name: 'Christmas Day', description: 'National Public Holiday — Christmas' }
];

const PROTECTED_LEAVE_REGEX = /^(PL|CL|SL|EL|L|HDL|LEAVE)$/i;

async function syncHolidayToAttendanceMonthly(orgKey, { holidayDate, branch = 'ALL', holidayName = 'Public Holiday', isActive = true }) {
  const dateStr = String(holidayDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return { updatedEmployees: 0 };

  const [year, month, dayNum] = dateStr.split('-').map(Number);
  const monthIdx = month - 1;
  const dStr = String(dayNum);
  const cleanBranch = String(branch || 'ALL').trim() || 'ALL';
  const isAllBranches = cleanBranch.toLowerCase() === 'all';

  return pgTransaction(async (tx) => {
    // Check active special_working_day exceptions for this date
    const exRes = await tx.query(
      `SELECT branch FROM org_exception_days
       WHERE org_key = $1 AND exception_date = $2::date AND is_active = TRUE AND exception_type = 'special_working_day'`,
      [orgKey, dateStr]
    );
    const specialWorkingBranches = new Set((exRes.rows || []).map(r => String(r.branch || 'ALL').trim().toLowerCase()));
    if (specialWorkingBranches.has('all')) {
      return { updatedEmployees: 0 };
    }

    const empRes = await tx.query(
      isAllBranches
        ? `SELECT emp_key, loc FROM org_employees WHERE org_key = $1`
        : `SELECT emp_key, loc FROM org_employees WHERE org_key = $1 AND LOWER(TRIM(loc)) = LOWER(TRIM($2))`,
      isAllBranches ? [orgKey] : [orgKey, cleanBranch]
    );
    const employees = empRes.rows || [];
    let updatedEmployees = 0;

    for (const emp of employees) {
      const empLocLower = String(emp.loc || '').trim().toLowerCase();
      if (empLocLower && specialWorkingBranches.has(empLocLower)) {
        continue;
      }

      const attRes = await tx.query(
        `SELECT days, day_details, stats, is_locked
         FROM attendance_monthly
         WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4
         FOR UPDATE`,
        [orgKey, emp.emp_key, year, monthIdx]
      );

      let currentDays = {};
      let currentDetails = {};
      let currentStats = {};
      let isLocked = false;

      if (attRes.rows.length > 0) {
        currentDays = attRes.rows[0].days || {};
        currentDetails = attRes.rows[0].day_details || {};
        currentStats = attRes.rows[0].stats || {};
        isLocked = Boolean(attRes.rows[0].is_locked);
      }

      if (isLocked) continue;

      const prevCode = String(currentDays[dStr] || '').trim();
      const prevDetail = currentDetails[dStr] || {};

      // Never overwrite approved leaves or manual overrides
      if (prevDetail.is_manual === true || PROTECTED_LEAVE_REGEX.test(prevCode)) {
        continue;
      }

      if (isActive) {
        currentDays[dStr] = 'H';
        currentDetails[dStr] = {
          ...prevDetail,
          status: 'H',
          holidayName,
          isHoliday: true
        };
      } else if (prevCode === 'H') {
        delete currentDays[dStr];
        const nextDetail = { ...prevDetail };
        delete nextDetail.isHoliday;
        delete nextDetail.holidayName;
        if (nextDetail.status === 'H') delete nextDetail.status;
        if (Object.keys(nextDetail).length > 0) currentDetails[dStr] = nextDetail;
        else delete currentDetails[dStr];
      } else {
        continue;
      }

      await tx.query(
        `INSERT INTO attendance_monthly (
           org_key, emp_key, year, month_idx, days, day_details, stats, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, NOW()
         ) ON CONFLICT (org_key, emp_key, year, month_idx) DO UPDATE SET
           days = EXCLUDED.days,
           day_details = EXCLUDED.day_details,
           stats = EXCLUDED.stats,
           updated_at = NOW()`,
        [
          orgKey,
          emp.emp_key,
          year,
          monthIdx,
          JSON.stringify(currentDays),
          JSON.stringify(currentDetails),
          JSON.stringify(currentStats)
        ]
      );
      updatedEmployees++;
    }

    return { updatedEmployees };
  });
}

async function seedStandardIndianHolidays(orgKey = 'yashhonda', year = 2026, actor = 'System') {
  let insertedCount = 0;
  let totalUpdatedRows = 0;
  const holidays = [];

  for (const h of STANDARD_INDIAN_HOLIDAYS) {
    const holidayDate = `${year}-${h.monthDay}`;
    const existing = await pgQuery(
      `SELECT id, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, branch, is_active
       FROM org_holidays
       WHERE org_key = $1 AND holiday_date = $2::date AND LOWER(branch) = 'all'
       LIMIT 1`,
      [orgKey, holidayDate]
    );

    let row = existing.rows?.[0];
    if (!row) {
      const ins = await pgQuery(
        `INSERT INTO org_holidays (
           org_key, name, holiday_date, description, branch, is_active, created_by, created_at, updated_at
         ) VALUES ($1, $2, $3::date, $4, 'ALL', TRUE, $5, NOW(), NOW())
         RETURNING id, org_key, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, description, branch, is_active`,
        [orgKey, h.name, holidayDate, h.description, actor]
      );
      row = ins.rows?.[0];
      insertedCount++;
    }

    if (row && row.is_active !== false) {
      const syncRes = await syncHolidayToAttendanceMonthly(orgKey, {
        holidayDate,
        branch: row.branch || 'ALL',
        holidayName: row.name,
        isActive: true
      });
      totalUpdatedRows += syncRes.updatedEmployees || 0;
    }

    if (row) holidays.push(row);
  }

  return { insertedCount, totalUpdatedRows, holidays };
}

module.exports = {
  STANDARD_INDIAN_HOLIDAYS,
  syncHolidayToAttendanceMonthly,
  seedStandardIndianHolidays
};
