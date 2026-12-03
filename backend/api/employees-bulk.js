/**
 * Bulk Employee Master Template, Preview & Transactional Upsert API
 *
 * Mount points:
 * - GET  /api/employees/bulk-template -> Download ExcelJS .xlsx template pre-filled with existing employees
 * - POST /api/employees/bulk-preview  -> Parse & validate uploaded .xlsx (base64) or JSON rows
 * - POST /api/employees/bulk-upload   -> Transactional upsert into org_employees (+ provisioned_users) + WS broadcast
 */

const ExcelJS = require('exceljs');
const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, transaction: pgTransaction, getDatabaseMode } = require('./_lib/db');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES } = require('./_lib/auth');
const { hashPassword } = require('./_lib/security');
const { broadcastToOrg } = require('./_lib/ws-server');

const TEMPLATE_COLUMNS = [
  { header: 'Employee ID', key: 'employeeId', width: 16 },
  { header: 'Full Name', key: 'fullName', width: 26 },
  { header: 'Location', key: 'location', width: 18 },
  { header: 'Department', key: 'department', width: 20 },
  { header: 'Designation', key: 'designation', width: 22 },
  { header: 'Shift', key: 'shift', width: 24 },
  { header: 'Phone Number', key: 'phone', width: 16 },
  { header: 'Email', key: 'email', width: 26 },
  { header: 'Joining Date (YYYY-MM-DD)', key: 'doj', width: 22 },
  { header: 'Status', key: 'status', width: 14 }
];

function slugDeptId(deptName) {
  const clean = String(deptName || 'UNASSIGNED').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `dept-${clean || 'unassigned'}`;
}

function normalizeDateCell(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).trim();
}

function normalizeCellText(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'object' && val.text) return String(val.text).trim();
  if (typeof val === 'object' && Array.isArray(val.richText)) {
    return val.richText.map(r => r.text || '').join('').trim();
  }
  return String(val).trim();
}

async function loadOrgDropdownMetadata(orgKey) {
  if (getDatabaseMode() === 'mock') {
    return {
      locations: ['Hairpot', 'Bigwing', 'Wadki'],
      departments: ['Sales', 'Service', 'Spares', 'Accounts', 'HR', 'Admin'],
      designations: ['Sales Executive', 'Technician', 'Service Advisor', 'Manager'],
      shifts: [{ shift_id: 'shift_general', name: 'General Shift', start_time: '09:30', end_time: '18:30' }]
    };
  }

  const [orgRow, shiftRes] = await Promise.all([
    pgQueryOne('SELECT locations, company_profile FROM organizations WHERE org_key = $1 LIMIT 1', [orgKey]),
    pgQuery('SELECT shift_id, name, start_time, end_time FROM org_shifts WHERE org_key = $1 AND is_active = TRUE ORDER BY is_default DESC, name ASC', [orgKey])
  ]);

  const prof = (orgRow && orgRow.company_profile && typeof orgRow.company_profile === 'object') ? orgRow.company_profile : {};
  const locations = Array.isArray(orgRow?.locations) && orgRow.locations.length > 0
    ? orgRow.locations.map(String).filter(Boolean)
    : ['Hairpot'];
  const departments = Array.isArray(prof.defined_departments) && prof.defined_departments.length > 0
    ? prof.defined_departments.map(String).filter(Boolean)
    : ['Sales', 'Service', 'Spares', 'Accounts', 'HR', 'Admin'];
  const designations = Array.isArray(prof.defined_designations) && prof.defined_designations.length > 0
    ? prof.defined_designations.map(String).filter(Boolean)
    : ['Sales Executive', 'Technician', 'Service Advisor', 'Manager', 'Staff'];
  const shifts = (shiftRes && shiftRes.rows && shiftRes.rows.length > 0)
    ? shiftRes.rows
    : [{ shift_id: 'shift_general', name: 'General Shift', start_time: '09:30', end_time: '18:30' }];

  return { locations, departments, designations, shifts };
}

function validateBulkRows(rawRows, existingPuncSet) {
  const seenIds = new Set();
  const validRows = [];
  const errors = [];
  let newCount = 0;
  let updateCount = 0;

  rawRows.forEach((raw, idx) => {
    const rowNumber = Number(raw.rowNumber || idx + 2);
    const employeeId = normalizeCellText(raw.employeeId);
    const fullName = normalizeCellText(raw.fullName);
    const location = normalizeCellText(raw.location);
    const department = normalizeCellText(raw.department);
    const designation = normalizeCellText(raw.designation);
    const shift = normalizeCellText(raw.shift);
    const phone = normalizeCellText(raw.phone).replace(/\s+/g, '');
    const email = normalizeCellText(raw.email);
    const doj = normalizeDateCell(raw.doj);
    const statusRaw = normalizeCellText(raw.status) || 'Active';
    const status = statusRaw.toLowerCase() === 'inactive' ? 'Inactive' : (statusRaw.toLowerCase() === 'active' ? 'Active' : statusRaw);

    // Skip completely empty rows
    if (!employeeId && !fullName && !location && !department && !designation && !phone && !email && !doj) {
      return;
    }

    const rowMsgs = [];
    if (!employeeId) {
      rowMsgs.push('Missing Employee ID');
    } else if (seenIds.has(employeeId.toLowerCase())) {
      rowMsgs.push(`Duplicate Employee ID "${employeeId}" in sheet`);
    } else {
      seenIds.add(employeeId.toLowerCase());
    }

    if (!fullName || fullName.length < 2) {
      rowMsgs.push('Missing Full Name (min 2 chars)');
    }

    if (phone && !/^\d{10}$/.test(phone)) {
      rowMsgs.push('Invalid 10-digit Phone Number');
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      rowMsgs.push('Invalid Email format');
    }

    if (doj && (!/^\d{4}-\d{2}-\d{2}$/.test(doj) || isNaN(Date.parse(doj)))) {
      rowMsgs.push('Invalid Date format (expected YYYY-MM-DD)');
    }

    if (!['Active', 'Inactive'].includes(status)) {
      rowMsgs.push('Status must be Active or Inactive');
    }

    if (rowMsgs.length > 0) {
      errors.push({ rowNumber, employeeId, fullName, messages: rowMsgs });
      return;
    }

    const isUpdate = existingPuncSet.has(employeeId);
    if (isUpdate) updateCount++;
    else newCount++;

    validRows.push({
      rowNumber,
      employeeId,
      fullName,
      location: location || 'Hairpot',
      department: department || 'UNASSIGNED',
      designation: designation || '',
      shift: shift || '',
      phone,
      email,
      doj,
      status,
      actionType: isUpdate ? 'update' : 'new'
    });
  });

  return {
    summary: {
      total: validRows.length + errors.length,
      valid: validRows.length,
      newCount,
      updateCount,
      invalid: errors.length
    },
    validRows,
    errors
  };
}

async function parseUploadedExcelRows(body) {
  if (Array.isArray(body.rows)) {
    return body.rows;
  }
  const b64 = String(body.fileBase64 || '').trim();
  if (!b64) return [];

  const cleanB64 = b64.includes(',') ? b64.split(',')[1] : b64;
  const buf = Buffer.from(cleanB64, 'base64');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buf);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];

  const rows = [];
  sheet.eachRow((row, rowIdx) => {
    if (rowIdx === 1) return; // header
    rows.push({
      rowNumber: rowIdx,
      employeeId: normalizeCellText(row.getCell(1).value),
      fullName: normalizeCellText(row.getCell(2).value),
      location: normalizeCellText(row.getCell(3).value),
      department: normalizeCellText(row.getCell(4).value),
      designation: normalizeCellText(row.getCell(5).value),
      shift: normalizeCellText(row.getCell(6).value),
      phone: normalizeCellText(row.getCell(7).value),
      email: normalizeCellText(row.getCell(8).value),
      doj: normalizeDateCell(row.getCell(9).value),
      status: normalizeCellText(row.getCell(10).value)
    });
  });
  return rows;
}

/**
 * GET /api/employees/bulk-template
 */
async function bulkTemplateHandler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const orgKey = String((req.query && req.query.orgKey) || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  try {
    const [meta, empRes] = await Promise.all([
      loadOrgDropdownMetadata(orgKey),
      getDatabaseMode() === 'postgres'
        ? pgQuery(
            `SELECT punc, name, loc, dept_name, desig, shift, phone, email, doj, extra_meta
             FROM org_employees
             WHERE org_key = $1
             ORDER BY sl ASC, created_at ASC`,
            [orgKey]
          )
        : Promise.resolve({ rows: [] })
    ]);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Yash Honda Attendance Suite';
    const sheet = workbook.addWorksheet('Employee Master');
    sheet.columns = TEMPLATE_COLUMNS;

    // Style header row
    const headerRow = sheet.getRow(1);
    headerRow.height = 24;
    headerRow.eachCell((cell, colIdx) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colIdx <= 2 ? 'FFB91C1C' : 'FFDC2626' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
      };
    });
    sheet.getCell('A1').note = 'Required. Biometric Machine Punch ID. Do not alter existing IDs.';
    sheet.getCell('B1').note = 'Required. Employee Full Name.';
    sheet.getCell('G1').note = '10-digit mobile number (without +91).';
    sheet.getCell('I1').note = 'Format: YYYY-MM-DD (e.g. 2026-11-01).';

    const existingEmps = empRes.rows || [];
    for (const emp of existingEmps) {
      const em = emp.extra_meta || {};
      const isInactive = Boolean(em.terminated) || String(em.status || '').toLowerCase() === 'inactive';
      sheet.addRow({
        employeeId: emp.punc || '',
        fullName: emp.name || '',
        location: emp.loc || '',
        department: emp.dept_name && emp.dept_name !== 'UNASSIGNED' ? emp.dept_name : '',
        designation: emp.desig || '',
        shift: emp.shift || '',
        phone: emp.phone || '',
        email: emp.email || '',
        doj: emp.doj || '',
        status: isInactive ? 'Inactive' : 'Active'
      });
    }

    const totalDataRows = Math.max(existingEmps.length + 25, 35);
    const locFormula = `"${meta.locations.join(',').slice(0, 240)}"`;
    const deptFormula = `"${meta.departments.join(',').slice(0, 240)}"`;
    const desigFormula = `"${meta.designations.join(',').slice(0, 240)}"`;
    const shiftOptions = meta.shifts.map(s => `${s.start_time} - ${s.end_time}`).filter(Boolean);
    const shiftFormula = `"${Array.from(new Set(shiftOptions)).join(',').slice(0, 240)}"`;

    for (let r = 2; r <= totalDataRows; r++) {
      const row = sheet.getRow(r);
      row.getCell(7).numFmt = '@';
      row.getCell(9).numFmt = '@';
      row.getCell(3).dataValidation = { type: 'list', allowBlank: true, formulae: [locFormula] };
      row.getCell(4).dataValidation = { type: 'list', allowBlank: true, formulae: [deptFormula] };
      if (meta.designations.length > 0) {
        row.getCell(5).dataValidation = { type: 'list', allowBlank: true, formulae: [desigFormula] };
      }
      if (shiftOptions.length > 0) {
        row.getCell(6).dataValidation = { type: 'list', allowBlank: true, formulae: [shiftFormula] };
      }
      row.getCell(10).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Active,Inactive"'] };
    }

    sheet.views = [{ state: 'frozen', ySplit: 1 }];

    const buffer = await workbook.xlsx.writeBuffer();
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Employee_Master_Template.xlsx"');
    return res.end(Buffer.from(buffer));
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: 'Failed to generate bulk template: ' + err.message });
  }
}

/**
 * POST /api/employees/bulk-preview
 */
async function bulkPreviewHandler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const body = await parseRequestBody(req).catch(() => ({}));
  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  try {
    const rawRows = await parseUploadedExcelRows(body);
    const existingSet = new Set();
    if (getDatabaseMode() === 'postgres') {
      const empRes = await pgQuery('SELECT punc FROM org_employees WHERE org_key = $1 AND punc IS NOT NULL', [orgKey]);
      for (const r of (empRes.rows || [])) {
        if (r.punc) existingSet.add(String(r.punc).trim());
      }
    }
    const result = validateBulkRows(rawRows, existingSet);
    return sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: 'Failed to parse Excel file: ' + err.message });
  }
}

/**
 * POST /api/employees/bulk-upload
 */
async function bulkUploadHandler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  const roleLower = String(authUser.role || '').trim().toLowerCase();
  if (!SOVEREIGN_ROLES.has(roleLower)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden: Only Owner or Admin can perform bulk employee uploads.' });
  }

  const body = await parseRequestBody(req).catch(() => ({}));
  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  try {
    const rawRows = await parseUploadedExcelRows(body);
    const existingSet = new Set();
    if (getDatabaseMode() === 'postgres') {
      const empRes = await pgQuery('SELECT punc FROM org_employees WHERE org_key = $1 AND punc IS NOT NULL', [orgKey]);
      for (const r of (empRes.rows || [])) {
        if (r.punc) existingSet.add(String(r.punc).trim());
      }
    }

    const validation = validateBulkRows(rawRows, existingSet);
    if (validation.errors.length > 0 && !body.skipInvalid) {
      return sendJson(res, 400, {
        ok: false,
        error: `Validation failed on ${validation.errors.length} row(s). Fix errors before importing.`,
        ...validation
      });
    }

    if (validation.validRows.length === 0) {
      return sendJson(res, 400, { ok: false, error: 'No valid employee rows found to import.' });
    }

    if (getDatabaseMode() === 'mock') {
      return sendJson(res, 200, {
        ok: true,
        mock: true,
        message: `Simulated bulk import of ${validation.validRows.length} employee(s).`,
        ...validation
      });
    }

    const shiftRes = await pgQuery('SELECT shift_id, start_time, end_time FROM org_shifts WHERE org_key = $1', [orgKey]);
    const shiftRows = shiftRes.rows || [];
    const defaultShiftId = shiftRows[0]?.shift_id || 'shift_general';

    await pgTransaction(async (tx) => {
      const maxSlRes = await tx.query('SELECT COALESCE(MAX(sl), 0) AS max_sl FROM org_employees WHERE org_key = $1', [orgKey]);
      let nextSl = parseInt(maxSlRes.rows[0]?.max_sl || '0', 10) + 1;

      for (const row of validation.validRows) {
        const empKey = `punc_${row.employeeId}`;
        const deptId = slugDeptId(row.department);
        const matchedShift = shiftRows.find(s => `${s.start_time} - ${s.end_time}` === row.shift || s.shift_id === row.shift);
        const assignedShiftId = matchedShift ? matchedShift.shift_id : defaultShiftId;
        const isInactive = row.status === 'Inactive';
        const extraMeta = {
          status: isInactive ? 'inactive' : 'active',
          terminated: isInactive,
          terminationType: isInactive ? 'full_month' : 'active',
          bulkImportedAt: new Date().toISOString()
        };

        await tx.query(
          `INSERT INTO org_employees (
             org_key, emp_key, sl, punc, name, dept_id, dept_name, badge_color,
             desig, loc, phone, email, doj, shift, is_dynamic_shift, assigned_shift_id,
             extra_meta, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, 'bg-indigo-600',
             $8, $9, $10, $11, $12, $13, TRUE, $14,
             $15::jsonb, NOW(), NOW()
           )
           ON CONFLICT (org_key, emp_key) DO UPDATE SET
             punc = EXCLUDED.punc,
             name = EXCLUDED.name,
             dept_id = EXCLUDED.dept_id,
             dept_name = EXCLUDED.dept_name,
             desig = COALESCE(NULLIF(EXCLUDED.desig, ''), org_employees.desig),
             loc = COALESCE(NULLIF(EXCLUDED.loc, ''), org_employees.loc),
             phone = COALESCE(NULLIF(EXCLUDED.phone, ''), org_employees.phone),
             email = COALESCE(NULLIF(EXCLUDED.email, ''), org_employees.email),
             doj = COALESCE(NULLIF(EXCLUDED.doj, ''), org_employees.doj),
             shift = COALESCE(NULLIF(EXCLUDED.shift, ''), org_employees.shift),
             assigned_shift_id = EXCLUDED.assigned_shift_id,
             extra_meta = COALESCE(org_employees.extra_meta, '{}'::jsonb) || EXCLUDED.extra_meta,
             updated_at = NOW()`,
          [
            orgKey,
            empKey,
            nextSl++,
            row.employeeId,
            row.fullName,
            deptId,
            row.department.toUpperCase(),
            row.designation || null,
            row.location || 'Hairpot',
            row.phone || null,
            row.email || null,
            row.doj || null,
            row.shift || null,
            assignedShiftId,
            JSON.stringify(extraMeta)
          ]
        );

        if (row.phone) {
          const userKey = `phone_${row.phone}`;
          const passHash = await hashPassword(row.phone);
          await tx.query(
            `INSERT INTO provisioned_users (
               user_key, org_key, emp_key, name, phone, punch, role, role_key,
               location, dept, desig, doj, password_value, password_hash, must_change_password, created_at, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6, 'Employee', 'Employee',
               $7, $8, $9, $10, '[RESET_REQUIRED]', $11, TRUE, NOW(), NOW()
             )
             ON CONFLICT (user_key) DO UPDATE SET
               emp_key = EXCLUDED.emp_key,
               name = EXCLUDED.name,
               punch = EXCLUDED.punch,
               location = EXCLUDED.location,
               dept = EXCLUDED.dept,
               desig = EXCLUDED.desig,
               doj = COALESCE(NULLIF(EXCLUDED.doj, ''), provisioned_users.doj),
               updated_at = NOW()`,
            [
              userKey,
              orgKey,
              empKey,
              row.fullName,
              row.phone,
              row.employeeId,
              row.location || 'Hairpot',
              row.department,
              row.designation || 'Staff',
              row.doj || '',
              passHash
            ]
          );
        }
      }

      await tx.query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'BULK_EMPLOYEE_UPLOAD', $2, $3, $4::jsonb, NOW())`,
        [
          orgKey,
          String(authUser.name || authUser.userKey || 'Admin').slice(0, 100),
          orgKey,
          JSON.stringify({ total: validation.validRows.length, newCount: validation.summary.newCount, updateCount: validation.summary.updateCount })
        ]
      );
    });

    broadcastToOrg(orgKey, {
      type: 'ROSTER_UPDATED',
      reason: 'bulk_upload',
      count: validation.validRows.length
    });

    return sendJson(res, 200, {
      ok: true,
      message: `Successfully imported ${validation.validRows.length} employee(s) (${validation.summary.newCount} new, ${validation.summary.updateCount} updated).`,
      ...validation
    });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: 'Bulk upload failed: ' + err.message });
  }
}

module.exports = {
  bulkTemplateHandler,
  bulkPreviewHandler,
  bulkUploadHandler
};
