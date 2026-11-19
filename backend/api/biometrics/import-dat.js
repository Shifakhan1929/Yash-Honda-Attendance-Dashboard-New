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
const {
  sendJson,
  parseRequestBody
} = require('../_lib/supabase');
const {
  getDatabaseMode,
  getSanitizedDbInfo,
  queryOne,
  transaction: pgTransaction,
  sanitizeError
} = require('../_lib/db');
const {
  authenticateToken,
  checkPermission,
  enforceOrgAccess,
  SOVEREIGN_ROLES
} = require('../_lib/auth');
const {
  parseBiometricDat
} = require('../_lib/biometric-parser');

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB upload ceiling

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. POST is required.' });
  }

  // 1. Authenticate Token (JWT Bearer)
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  // 2. Authorize Capability (dataIngestion capability required)
  if (!checkPermission(req, res, 'dataIngestion')) {
    return;
  }

  const dbMode = getDatabaseMode();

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
