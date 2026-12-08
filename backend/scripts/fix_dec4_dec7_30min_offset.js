/**
 * One-time Safe Backfill Script: Fix -30 minute ADMS clock drift (Dec 4 12:30 PM IST -> pre-TimeZone=330 cutover)
 *
 * Background:
 * - ADMS handshake previously sent TimeZone=5.5, which eSSL/ZKTeco firmware parsed as +5h00m (30 min behind IST).
 * - Punches prior to 2026-12-04 12:30:00+05:30 already have accurate IST timestamps and are NOT touched.
 * - Punches recorded on BKU7192160271 from 2026-12-04 12:30:00+05:30 up to 2026-12-07 18:12:00+05:30
 *   with server-receipt lag between 25 and 35 minutes (1500..2100s) are shifted forward by +30 minutes,
 *   then reconciled via executeReconciliation() for 2026-12-04..2026-12-07 (without sending push alerts).
 *
 * Usage:
 *   node scripts/fix_dec4_dec7_30min_offset.js --dry-run
 *   node scripts/fix_dec4_dec7_30min_offset.js --apply
 */

const fs = require('fs');
const path = require('path');

if (!process.env.DATABASE_URL) {
  const envPath = path.resolve(__dirname, '../.env.local');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (m && !m[1].startsWith('#') && process.env[m[1]] === undefined) {
        let v = (m[2] || '').trim();
        if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
        process.env[m[1]] = v;
      }
    }
  }
}

const { query, select, transaction, closePool } = require('../api/_lib/db');
const { executeReconciliation } = require('../api/_lib/reconciliation-service');

const CUTOVER_START_IST = '2026-12-04 12:30:00+05:30';
const CUTOVER_END_CREATED_IST = '2026-12-07 18:12:00+05:30';

function toIstIsoOffset(dateVal) {
  const d = new Date(dateVal);
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mi = String(ist.getUTCMinutes()).padStart(2, '0');
  const ss = String(ist.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mi}:${ss}+05:30`;
}

async function main() {
  const isApply = process.argv.includes('--apply');
  console.log(`=== DEC 4-7 +30 MIN BACKFILL (${isApply ? 'APPLY MODE' : 'DRY RUN'}) ===`);

  const targetRows = await select(
    `SELECT id, org_key, device_sn, enroll_number, punch_time, created_at, raw_payload,
            TO_CHAR(punch_time AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') AS old_ist,
            TO_CHAR((punch_time + INTERVAL '30 minutes') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') AS new_ist,
            ROUND(EXTRACT(EPOCH FROM (created_at - punch_time)) / 60.0, 2) AS lag_min
     FROM raw_biometric_punches
     WHERE org_key = 'yashhonda'
       AND device_sn = 'BKU7192160271'
       AND punch_time >= $1::timestamptz
       AND created_at < $2::timestamptz
       AND EXTRACT(EPOCH FROM (created_at - punch_time)) BETWEEN 1500 AND 2100
     ORDER BY punch_time DESC, id DESC`,
    [CUTOVER_START_IST, CUTOVER_END_CREATED_IST]
  );

  console.log(`Matched punches requiring +30m shift: ${targetRows.length}`);
  if (targetRows.length > 0) {
    console.log('Sample first & last matched row:', {
      latest: { id: targetRows[0].id, enroll: targetRows[0].enroll_number, old: targetRows[0].old_ist, new: targetRows[0].new_ist, lagMin: targetRows[0].lag_min },
      earliest: {
        id: targetRows[targetRows.length - 1].id,
        enroll: targetRows[targetRows.length - 1].enroll_number,
        old: targetRows[targetRows.length - 1].old_ist,
        new: targetRows[targetRows.length - 1].new_ist,
        lagMin: targetRows[targetRows.length - 1].lag_min
      }
    });
  }

  const beforeAtt = await select(
    `SELECT emp_key, days->'1' AS d1, days->'2' AS d2, days->'3' AS d3,
            day_details->'6'->>'inTime' AS d6_in, day_details->'6'->>'outTime' AS d6_out,
            day_details->'7'->>'inTime' AS d7_in, day_details->'7'->>'outTime' AS d7_out
     FROM attendance_monthly
     WHERE org_key = 'yashhonda' AND year = 2026 AND month_idx = 11
       AND emp_key IN ('punc_1017', 'punc_10041', 'punc_10047')
     ORDER BY emp_key`
  );
  console.log('Sample attendance BEFORE:', beforeAtt);

  if (!isApply) {
    console.log('Dry run complete. Re-run with --apply to execute DB update and re-reconciliation.');
    await closePool();
    return;
  }

  if (targetRows.length === 0) {
    console.log('No rows need shifting (already applied or empty). Running safe re-reconciliation for Dec 4-7 only...');
  } else {
    await transaction(async (tx) => {
      // Iterate DESC by punch_time so shifting earlier timestamps cannot transiently collide with +30m later ones
      for (const row of targetRows) {
        const shiftedMs = new Date(row.punch_time).getTime() + 30 * 60 * 1000;
        const shiftedIsoUtc = new Date(shiftedMs).toISOString();
        let updatedPayload = row.raw_payload;
        try {
          const parsed = typeof row.raw_payload === 'string' ? JSON.parse(row.raw_payload) : { ...(row.raw_payload || {}) };
          if (parsed && typeof parsed === 'object') {
            parsed.punchTime = toIstIsoOffset(shiftedMs);
            updatedPayload = JSON.stringify(parsed);
          }
        } catch {}

        await tx.query(
          `UPDATE raw_biometric_punches
           SET punch_time = $2::timestamptz,
               raw_payload = $3,
               processing_status = 'pending',
               processed_at = NULL
           WHERE id = $1`,
          [row.id, shiftedIsoUtc, updatedPayload]
        );
      }

      await tx.query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ('yashhonda', 'BIOMETRIC_TIMEZONE_330_BACKFILL', 'SystemBackfill', 'raw_biometric_punches', $1::jsonb, NOW())`,
        [JSON.stringify({ shiftedCount: targetRows.length, rangeStart: CUTOVER_START_IST, cutoffCreated: CUTOVER_END_CREATED_IST })]
      );
    });
    console.log(`✔ Updated ${targetRows.length} raw biometric punches (+30 minutes).`);
  }

  // Recompute Dec 4-7 via the authoritative reconciliation engine (notifyPunchIds omitted -> 0 push alerts sent)
  const rec = await executeReconciliation({
    orgKey: 'yashhonda',
    startDate: '2026-12-04',
    endDate: '2026-12-07',
    includeProcessed: true,
    actor: 'Timezone330Backfill'
  });
  console.log('✔ Reconciliation completed:', rec);

  const afterAtt = await select(
    `SELECT emp_key, days->'1' AS d1, days->'2' AS d2, days->'3' AS d3,
            day_details->'6'->>'inTime' AS d6_in, day_details->'6'->>'outTime' AS d6_out,
            day_details->'7'->>'inTime' AS d7_in, day_details->'7'->>'outTime' AS d7_out
     FROM attendance_monthly
     WHERE org_key = 'yashhonda' AND year = 2026 AND month_idx = 11
       AND emp_key IN ('punc_1017', 'punc_10041', 'punc_10047')
     ORDER BY emp_key`
  );
  console.log('Sample attendance AFTER:', afterAtt);

  await closePool();
}

main().catch(async (err) => {
  console.error('Backfill failed:', err);
  await closePool().catch(() => {});
  process.exit(1);
});
