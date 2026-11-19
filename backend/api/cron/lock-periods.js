const {
  getSupabaseConfig,
  sendJson,
  sbSelect,
  sbUpsert,
  sbUpdate,
  sbInsert
} = require('../_lib/supabase');
const {
  LOCK_AGE_DAYS,
  getLockCutoffDate,
  formatDateIso,
  isMonthFullyLockedByAge
} = require('../_lib/locks');
const {
  getDatabaseMode,
  getSanitizedDbInfo,
  select: pgSelect,
  transaction: pgTransaction,
  sanitizeError
} = require('../_lib/db');
const {
  authenticateCron
} = require('../_lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. GET or POST is required.' });
  }

  // 1. Enforce Cron Authorization via dedicated CRON_SECRET
  if (!authenticateCron(req, res)) {
    return;
  }

  const dbMode = getDatabaseMode();
  const now = new Date();
  const cutoffDate = getLockCutoffDate(now);
  const cutoffIso = formatDateIso(cutoffDate);

  // 1. Native PostgreSQL Dual-Mode Engine
  if (dbMode === 'postgres') {
    const dbInfo = getSanitizedDbInfo();
    if (!dbInfo.configured) {
      return sendJson(res, 200, {
        ok: true,
        dbConfigured: false,
        lockPolicyDays: LOCK_AGE_DAYS,
        lockCutoffDate: cutoffIso,
        monthsLocked: 0,
        rowsUpdated: 0
      });
    }

    try {
      // Find candidate unlocked attendance periods
      const openRows = await pgSelect(
        'SELECT DISTINCT org_key, year, month_idx FROM attendance_monthly WHERE is_locked = FALSE'
      );

      const periodsToLock = [];
      for (const row of openRows || []) {
        const year = Number(row.year);
        const monthIdx = Number(row.month_idx);
        if (isMonthFullyLockedByAge(year, monthIdx, now)) {
          periodsToLock.push({ orgKey: row.org_key, year, monthIdx });
        }
      }

      let totalRowsUpdated = 0;
      const actuallyLockedPeriods = [];

      if (periodsToLock.length > 0) {
        // Execute updates, period_locks upserts, and audit logging in a single ACID transaction
        await pgTransaction(async (tx) => {
          for (const p of periodsToLock) {
            // Concurrency-safe atomic lock update
            const updateRes = await tx.query(
              `UPDATE attendance_monthly
               SET is_locked = TRUE,
                   locked_at = NOW(),
                   updated_at = NOW()
               WHERE org_key = $1 AND year = $2 AND month_idx = $3 AND is_locked = FALSE
               RETURNING emp_key`,
              [p.orgKey, p.year, p.monthIdx]
            );

            const updatedCount = (updateRes.rows && updateRes.rows.length) || 0;

            // Only create period_locks if rows were actually updated for this period
            if (updatedCount > 0) {
              totalRowsUpdated += updatedCount;
              actuallyLockedPeriods.push(p);

              const lastDay = new Date(Date.UTC(p.year, p.monthIdx + 1, 0));
              const lockKey = `${p.orgKey}:${p.year}:${p.monthIdx}:month`;

              await tx.query(
                `INSERT INTO period_locks (
                   lock_key, org_key, year, month_idx, day_num, lock_date, locked_at, locked_by, reason
                 ) VALUES (
                   $1, $2, $3, $4, NULL, $5, NOW(), 'auto-14d-cron', $6
                 )
                 ON CONFLICT (lock_key) DO UPDATE SET
                   lock_date = EXCLUDED.lock_date,
                   locked_at = NOW(),
                   locked_by = EXCLUDED.locked_by,
                   reason = EXCLUDED.reason`,
                [
                  lockKey,
                  p.orgKey,
                  p.year,
                  p.monthIdx,
                  formatDateIso(lastDay),
                  `Automatic 14-day retention lock (cutoff ${cutoffIso})`
                ]
              );
            }
          }

          // Record audit log only if attendance records were locked
          if (actuallyLockedPeriods.length > 0) {
            await tx.query(
              `INSERT INTO audit_logs (
                 org_key, action, actor, target_key, details, created_at
               ) VALUES (
                 $1, 'cron_lock_periods', $2, $3, $4::jsonb, NOW()
               )`,
              [
                'yashhonda',
                'Vercel-Cron',
                cutoffIso,
                JSON.stringify({
                  monthsLocked: actuallyLockedPeriods.length,
                  rowsUpdated: totalRowsUpdated,
                  periods: actuallyLockedPeriods.map(p => `${p.orgKey}:${p.year}:${p.monthIdx}`)
                })
              ]
            );
          }
        });
      }

      return sendJson(res, 200, {
        ok: true,
        dbConfigured: true,
        lockPolicyDays: LOCK_AGE_DAYS,
        lockCutoffDate: cutoffIso,
        monthsLocked: actuallyLockedPeriods.length,
        rowsUpdated: totalRowsUpdated
      });
    } catch (err) {
      const sanitized = sanitizeError(err);
      return sendJson(res, 500, {
        ok: false,
        dbConfigured: true,
        error: sanitized.message
      });
    }
  }

  // 2. Legacy Supabase & Mock Fallback (Preserved verbatim when PostgreSQL mode is inactive)
  const cfg = getSupabaseConfig();
  if (!cfg.configured || dbMode === 'mock') {
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: false,
      lockPolicyDays: LOCK_AGE_DAYS,
      lockCutoffDate: cutoffIso,
      monthsLocked: 0,
      rowsUpdated: 0
    });
  }

  try {
    const openRows = await sbSelect('attendance_monthly', 'is_locked=eq.false&select=org_key,emp_key,year,month_idx');
    const periodsToLock = new Map();

    for (const row of openRows || []) {
      const year = Number(row.year);
      const monthIdx = Number(row.month_idx);
      if (!isMonthFullyLockedByAge(year, monthIdx, now)) continue;
      const pKey = `${row.org_key}:${year}:${monthIdx}`;
      if (!periodsToLock.has(pKey)) {
        periodsToLock.set(pKey, { orgKey: row.org_key, year, monthIdx });
      }
    }

    let rowsUpdated = 0;
    const periodLocks = [];
    const nowIso = now.toISOString();

    for (const p of periodsToLock.values()) {
      const updated = await sbUpdate(
        'attendance_monthly',
        `org_key=eq.${encodeURIComponent(p.orgKey)}&year=eq.${p.year}&month_idx=eq.${p.monthIdx}&is_locked=eq.false`,
        { is_locked: true, locked_at: nowIso, updated_at: nowIso }
      );
      rowsUpdated += Array.isArray(updated) ? updated.length : 0;

      const lastDay = new Date(Date.UTC(p.year, p.monthIdx + 1, 0));
      periodLocks.push({
        lock_key: `${p.orgKey}:${p.year}:${p.monthIdx}:month`,
        org_key: p.orgKey,
        year: p.year,
        month_idx: p.monthIdx,
        day_num: null,
        lock_date: formatDateIso(lastDay),
        locked_at: nowIso,
        locked_by: 'auto-14d-cron',
        reason: `Automatic 14-day retention lock (cutoff ${cutoffIso})`
      });
    }

    if (periodLocks.length > 0) {
      await sbUpsert('period_locks', periodLocks, 'lock_key');
      await sbInsert('audit_logs', [{
        org_key: 'yashhonda',
        action: 'cron_lock_periods',
        actor: 'Vercel-Cron',
        target_key: cutoffIso,
        details: {
          monthsLocked: periodLocks.length,
          rowsUpdated,
          periods: Array.from(periodsToLock.keys())
        }
      }]);
    }

    return sendJson(res, 200, {
      ok: true,
      dbConfigured: true,
      lockPolicyDays: LOCK_AGE_DAYS,
      lockCutoffDate: cutoffIso,
      monthsLocked: periodLocks.length,
      rowsUpdated
    });
  } catch (err) {
    return sendJson(res, 500, {
      ok: false,
      dbConfigured: true,
      error: err.message
    });
  }
};
