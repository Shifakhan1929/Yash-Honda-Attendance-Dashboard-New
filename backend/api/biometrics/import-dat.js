/**
 * Biometric Log File Ingestion Endpoint (POST /api/biometrics/import-dat)
 *
 * Implements:
 * - RFC 7519 JWT Bearer authentication + 'dataIngestion' RBAC authorization.
 * - Strict organization isolation (scoped roles cannot override org_key).
 * - SHA-256 content deduplication (HTTP 409 Conflict on re-import of identical file).
 * - Multi-terminal raw punch idempotency (ON CONFLICT DO NOTHING via uq_raw_punch_event).
 * - Atomic transactional ingestion into dat_import_batches and raw_biometric_punches.
 * - Automated employee punch matching against org_employees.punc.
 * - Non-destructive unmatched punch quarantine for future reconciliation.
 * - Zero modification to attendance_monthly or existing attendance records in this phase.
 */

const crypto = require('crypto');
const { sendJson, parseRequestBody } = require('../_lib/http');
const {
  getDatabaseMode,
  getSanitizedDbInfo,
  query: pgQuery,
  queryOne,
  transaction: pgTransaction,
  sanitizeError
} = require('../_lib/db');
const {
  authenticateToken,
  checkPermission,
  enforceOrgAccess,
  SOVEREIGN_ROLES,
  requireOwnerForDelete
} = require('../_lib/auth');
const {
  parseBiometricDat
} = require('../_lib/biometric-parser');
const { executeReconciliation } = require('../_lib/reconciliation-service');
const { broadcastToOrg } = require('../_lib/ws-server');

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB upload ceiling

module.exports = async function handler(req, res) {
  if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, DELETE');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
  }

  // 1. Authenticate Token (JWT Bearer)
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  // 2. Authorize Capability (dataIngestion capability required)
  if (!checkPermission(req, res, 'dataIngestion')) {
    return;
  }

  const dbMode = getDatabaseMode();

  if (req.method === 'GET') {
    const rawOrg = (req.query && req.query.orgKey) ? String(req.query.orgKey).trim() : authUser.orgKey;
    const orgKey = enforceOrgAccess(req, res, rawOrg || 'yashhonda');
    if (!orgKey) return;
    if (dbMode === 'mock') {
      return sendJson(res, 200, { ok: true, mock: true, batches: [] });
    }
    try {
      const result = await pgQuery(
        `SELECT id, org_key, file_name, total_records, inserted_records, duplicate_records, failed_records, imported_by, status, created_at
         FROM dat_import_batches
         WHERE org_key = $1
         ORDER BY created_at DESC
         LIMIT 20`,
        [orgKey]
      );
      return sendJson(res, 200, { ok: true, orgKey, batches: result.rows || [] });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to load DAT import batches: ' + sanitizeError(err).message });
    }
  }

  if (req.method === 'DELETE') {
    if (!requireOwnerForDelete(req, res, 'DAT import batches')) return;
    const batchId = Number(req.query && (req.query.batchId || req.query.id));
    const rawOrg = (req.query && req.query.orgKey) ? String(req.query.orgKey).trim() : authUser.orgKey;
    const orgKey = enforceOrgAccess(req, res, rawOrg || 'yashhonda');
    if (!orgKey) return;
    if (!Number.isInteger(batchId) || batchId <= 0) {
      return sendJson(res, 400, { ok: false, error: 'Valid batchId is required.' });
    }
    if (dbMode === 'mock') {
      return sendJson(res, 200, { ok: true, mock: true, deletedBatchId: batchId, deletedPunches: 0 });
    }

    try {
      const txResult = await pgTransaction(async (tx) => {
        const batchRes = await tx.query(
          'SELECT id, file_name, inserted_records FROM dat_import_batches WHERE id = $1 AND org_key = $2 LIMIT 1 FOR UPDATE',
          [batchId, orgKey]
        );
        const batchRow = batchRes.rows[0];
        if (!batchRow) {
          return { notFound: true };
        }

        // Find affected employee+date pairs in IST before deleting punches
        const affectedRes = await tx.query(
          `SELECT DISTINCT
             matched_emp_key AS emp_key,
             EXTRACT(YEAR FROM (punch_time AT TIME ZONE 'Asia/Kolkata'))::int AS yr,
             (EXTRACT(MONTH FROM (punch_time AT TIME ZONE 'Asia/Kolkata'))::int - 1) AS m_idx,
             EXTRACT(DAY FROM (punch_time AT TIME ZONE 'Asia/Kolkata'))::int AS d_num
           FROM raw_biometric_punches
           WHERE import_batch_id = $1 AND org_key = $2 AND matched_emp_key IS NOT NULL`,
          [batchId, orgKey]
        );

        const delPunchesRes = await tx.query(
          'DELETE FROM raw_biometric_punches WHERE import_batch_id = $1 AND org_key = $2',
          [batchId, orgKey]
        );

        await tx.query(
          'DELETE FROM dat_import_batches WHERE id = $1 AND org_key = $2',
          [batchId, orgKey]
        );

        // Clear affected days in attendance_monthly & mark any remaining punches on those dates pending for re-reconciliation
        const affectedMap = new Map();
        for (const r of (affectedRes.rows || [])) {
          const k = `${r.emp_key}|${r.yr}|${r.m_idx}`;
          if (!affectedMap.has(k)) affectedMap.set(k, { empKey: r.emp_key, year: r.yr, monthIdx: r.m_idx, days: new Set() });
          affectedMap.get(k).days.add(String(r.d_num));
        }

        for (const entry of affectedMap.values()) {
          const attRes = await tx.query(
            'SELECT days, day_details FROM attendance_monthly WHERE org_key = $1 AND emp_key = $2 AND year = $3 AND month_idx = $4 LIMIT 1 FOR UPDATE',
            [orgKey, entry.empKey, entry.year, entry.monthIdx]
          );
          if (attRes.rows[0]) {
            const nextDays = { ...(attRes.rows[0].days || {}) };
            const nextDetails = { ...(attRes.rows[0].day_details || {}) };
            for (const d of entry.days) {
              delete nextDays[d];
              delete nextDetails[d];
            }
            await tx.query(
              `UPDATE attendance_monthly
               SET days = $1::jsonb, day_details = $2::jsonb, updated_at = NOW()
               WHERE org_key = $3 AND emp_key = $4 AND year = $5 AND month_idx = $6`,
              [JSON.stringify(nextDays), JSON.stringify(nextDetails), orgKey, entry.empKey, entry.year, entry.monthIdx]
            );
          }

          await tx.query(
            `UPDATE raw_biometric_punches
             SET processing_status = 'pending', processed_at = NULL
             WHERE org_key = $1 AND matched_emp_key = $2
               AND EXTRACT(YEAR FROM (punch_time AT TIME ZONE 'Asia/Kolkata'))::int = $3
               AND (EXTRACT(MONTH FROM (punch_time AT TIME ZONE 'Asia/Kolkata'))::int - 1) = $4`,
            [orgKey, entry.empKey, entry.year, entry.monthIdx]
          );
        }

        await tx.query(
          `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
           VALUES ($1, 'DAT_BATCH_DELETED', $2, $3, $4::jsonb, NOW())`,
          [
            orgKey,
            String(authUser.name || authUser.role || 'Admin').slice(0, 150),
            String(batchId),
            JSON.stringify({ fileName: batchRow.file_name, deletedPunches: delPunchesRes.rowCount || 0 })
          ]
        );

        return {
          notFound: false,
          fileName: batchRow.file_name,
          deletedPunches: delPunchesRes.rowCount || 0,
          affectedCount: affectedMap.size
        };
      });

      if (txResult.notFound) {
        return sendJson(res, 404, { ok: false, error: 'DAT import batch not found.' });
      }

      if (txResult.affectedCount > 0) {
        try {
          await executeReconciliation({ orgKey, actor: `BatchRollback:${batchId}` });
        } catch (recErr) {
          console.warn('[import-dat DELETE] Re-reconciliation warning:', recErr.message);
        }
      }

      try {
        broadcastToOrg(orgKey, { type: 'ATTENDANCE_UPDATED', reason: 'dat_batch_deleted', orgKey });
      } catch (_) {}

      return sendJson(res, 200, {
        ok: true,
        message: `Rolled back "${txResult.fileName}" (${txResult.deletedPunches} punches removed).`,
        deletedBatchId: batchId,
        deletedPunches: txResult.deletedPunches
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: 'Failed to delete DAT batch: ' + sanitizeError(err).message });
    }
  }

  // 3. Mock Mode Handling (Offline Development Support)
  if (dbMode === 'mock') {
    const body = await parseRequestBody(req).catch(() => ({}));
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: false,
      mock: true,
      message: 'Biometric DAT import simulated successfully in mock mode.',
      fileName: String(body.fileName || 'sample.dat'),
      totalRecords: 0,
      insertedRecords: 0
    });
  }

  // 4. Native PostgreSQL Ingestion
  const dbInfo = getSanitizedDbInfo();
  if (!dbInfo.configured) {
    return sendJson(res, 200, {
      ok: true,
      dbConfigured: false,
      message: 'PostgreSQL database not configured.'
    });
  }

  try {
    const body = await parseRequestBody(req);

    // 5. Derive and Enforce Organization Scoping
    // Sovereign roles (Admin, CEO) may specify target organization; scoped roles are strictly bound to authUser.orgKey
    let orgKey = authUser.orgKey || 'yashhonda';
    if (SOVEREIGN_ROLES.has(authUser.role.toLowerCase()) && body.orgKey) {
      orgKey = String(body.orgKey).trim().toLowerCase();
    }

    if (!enforceOrgAccess(req, res, orgKey)) {
      return;
    }

    // 6. Validate File Payload & Compute Raw Bytes
    if (!body.fileContent) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Missing required "fileContent" payload.'
      });
    }

    let fileBuffer;
    if (typeof body.fileContent === 'string') {
      if (body.encoding === 'base64') {
        fileBuffer = Buffer.from(body.fileContent, 'base64');
      } else {
        fileBuffer = Buffer.from(body.fileContent, 'utf8');
      }
    } else if (Buffer.isBuffer(body.fileContent)) {
      fileBuffer = body.fileContent;
    } else {
      return sendJson(res, 400, {
        ok: false,
        error: 'Invalid fileContent format. String or Buffer is required.'
      });
    }

    const fileSize = fileBuffer.length;
    if (fileSize === 0) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Uploaded file is empty (0 bytes).'
      });
    }

    if (fileSize > MAX_FILE_SIZE_BYTES) {
      return sendJson(res, 413, {
        ok: false,
        error: `Uploaded file exceeds maximum limit of 10 MB (size: ${(fileSize / (1024 * 1024)).toFixed(2)} MB).`
      });
    }

    const fileName = String(body.fileName || 'attendance.dat').trim().slice(0, 255);
    const deviceSn = String(body.deviceSn || body.serialNumber || 'DEFAULT_DEVICE').trim().slice(0, 100);
    const deviceId = body.deviceId ? String(body.deviceId).trim().slice(0, 100) : null;
    const actor = String(authUser.name || authUser.phone || 'Admin').slice(0, 100);

    // 7. Calculate SHA-256 Digest from Original File Bytes
    const fileHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    // 8. Reject Already Imported File (HTTP 409 Conflict)
    const existingBatch = await queryOne(
      'SELECT id, file_name, created_at FROM dat_import_batches WHERE org_key = $1 AND file_hash = $2 LIMIT 1',
      [orgKey, fileHash]
    );

    if (existingBatch) {
      return sendJson(res, 409, {
        ok: false,
        error: `Conflict: This biometric file has already been imported for organization "${orgKey}".`,
        existingBatch: {
          id: existingBatch.id,
          fileName: existingBatch.file_name,
          importedAt: existingBatch.created_at
        }
      });
    }

    // 9. Parse Biometric File Content
    const parseResult = parseBiometricDat(fileBuffer.toString('utf8'));

    if (parseResult.records.length === 0 && parseResult.errors.length === 0) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Uploaded file contains no readable punch records or lines.'
      });
    }

    const totalLinesInFile = parseResult.records.length + parseResult.errors.length;

    // 10. Execute Transactional Batch & Punch Ingestion
    const transactionResult = await pgTransaction(async (tx) => {
      // 10.1 Verify device_id if provided; fallback to null if unregistered
      let validDeviceId = null;
      if (deviceId) {
        const devCheck = await tx.query(
          'SELECT device_id FROM biometric_devices WHERE device_id = $1 AND org_key = $2 LIMIT 1',
          [deviceId, orgKey]
        );
        if (devCheck.rows.length > 0) {
          validDeviceId = devCheck.rows[0].device_id;
        }
      }

      // 10.2 Create dat_import_batches Record
      const batchRes = await tx.query(
        `INSERT INTO dat_import_batches (
           org_key, file_name, file_hash, file_size_bytes, device_id,
           total_records, inserted_records, duplicate_records, failed_records,
           imported_by, status, error_log, created_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, 0, 0, $7,
           $8, 'processing', $9::jsonb, NOW()
         ) RETURNING id`,
        [
          orgKey,
          fileName,
          fileHash,
          fileSize,
          validDeviceId,
          totalLinesInFile,
          parseResult.errors.length,
          actor,
          JSON.stringify(parseResult.errors.slice(0, 100))
        ]
      );

      const batchId = batchRes.rows[0].id;

      // 10.3 Pre-load Employee Punch Map for Fast O(1) Matching
      const empRows = await tx.query(
        'SELECT emp_key, punc FROM org_employees WHERE org_key = $1 AND punc IS NOT NULL AND punc != \'\'',
        [orgKey]
      );
      const puncToEmpMap = new Map();
      for (const row of empRows.rows) {
        puncToEmpMap.set(String(row.punc).trim(), row.emp_key);
      }

      // 10.4 Insert Raw Punches (Idempotent via ON CONFLICT DO NOTHING)
      let insertedCount = 0;
      let duplicateCount = 0;
      let matchedCount = 0;
      let unmatchedCount = 0;

      for (const record of parseResult.records) {
        const matchedEmpKey = puncToEmpMap.get(record.enrollNumber) || null;
        const processingStatus = matchedEmpKey ? 'pending' : 'unmatched';

        if (matchedEmpKey) {
          matchedCount++;
        } else {
          unmatchedCount++;
        }

        const insertPunchRes = await tx.query(
          `INSERT INTO raw_biometric_punches (
             org_key, device_id, device_sn, enroll_number, punch_time,
             device_status_code, punch_type, verify_mode, work_code,
             source_channel, import_batch_id, raw_payload, matched_emp_key,
             processing_status, created_at
           ) VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9,
             'dat_file', $10, $11, $12,
             $13, NOW()
           )
           ON CONFLICT (org_key, device_sn, enroll_number, punch_time)
           DO NOTHING
           RETURNING id`,
          [
            orgKey,
            validDeviceId,
            deviceSn,
            record.enrollNumber,
            record.punchTime,
            record.deviceStatusCode,
            record.punchType,
            record.verifyMode,
            record.workCode,
            batchId,
            record.rawPayload,
            matchedEmpKey,
            processingStatus
          ]
        );

        if (insertPunchRes.rowCount > 0) {
          insertedCount++;
        } else {
          duplicateCount++;
        }
      }

      // 10.5 Update dat_import_batches with Final Counts
      await tx.query(
        `UPDATE dat_import_batches
         SET inserted_records = $1,
             duplicate_records = $2,
             failed_records = $3,
             total_records = $4,
             status = 'completed',
             error_log = $5::jsonb
         WHERE id = $6`,
        [
          insertedCount,
          duplicateCount,
          parseResult.errors.length,
          totalLinesInFile,
          JSON.stringify(parseResult.errors.slice(0, 200)),
          batchId
        ]
      );

      // 10.6 Insert Audit Log
      await tx.query(
        `INSERT INTO audit_logs (
           org_key, action, actor, target_key, details, created_at
         ) VALUES (
           $1, 'biometric_dat_import', $2, $3, $4::jsonb, NOW()
         )`,
        [
          orgKey,
          actor,
          `${orgKey}:batch:${batchId}`,
          JSON.stringify({
            batchId,
            fileName,
            fileHash,
            deviceSn,
            totalRecords: totalLinesInFile,
            insertedRecords: insertedCount,
            duplicateRecords: duplicateCount,
            failedRecords: parseResult.errors.length,
            unmatchedRecords: unmatchedCount,
            matchedRecords: matchedCount
          })
        ]
      );

      return {
        batchId,
        insertedCount,
        duplicateCount,
        matchedCount,
        unmatchedCount
      };
    });

    return sendJson(res, 200, {
      ok: true,
      batchId: transactionResult.batchId,
      orgKey,
      fileName,
      fileHash,
      fileSizeBytes: fileSize,
      totalRecords: totalLinesInFile,
      insertedRecords: transactionResult.insertedCount,
      duplicateRecords: transactionResult.duplicateCount,
      failedRecords: parseResult.errors.length,
      unmatchedRecords: transactionResult.unmatchedCount,
      matchedRecords: transactionResult.matchedCount,
      errors: parseResult.errors.slice(0, 50)
    });

  } catch (err) {
    console.error('[import-dat] Ingestion error:', err);
    const cleanErr = sanitizeError(err);
    const status = cleanErr.statusCode || (cleanErr.code === '23505' ? 409 : 500);
    return sendJson(res, status, {
      ok: false,
      error: cleanErr.message || 'Biometric log file ingestion failed.'
    });
  }
};
