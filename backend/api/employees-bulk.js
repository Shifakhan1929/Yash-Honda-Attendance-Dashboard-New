/**
 * Bulk Employee Master Template, Preview & Transactional Upsert API
 *
 * Mount points:
 * - GET  /api/employees/bulk-template -> Download ExcelJS .xlsx template pre-filled with existing employees
 * - POST /api/employees/bulk-preview  -> Parse & validate uploaded .xlsx (base64) or JSON rows
 * - POST /api/employees/bulk-upload   -> Transactional upsert into org_employees (+ provisioned_users, employee_shifts) + WS broadcast
 */

const ExcelJS = require('exceljs');
const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, transaction: pgTransaction, getDatabaseMode } = require('./_lib/db');
const { authenticateToken, enforceOrgAccess, SOVEREIGN_ROLES } = require('./_lib/auth');
const { hashPassword } = require('./_lib/security');
const { broadcastToOrg } = require('./_lib/ws-server');
const { syncEmployeeShifts } = require('./_lib/shift-resolver');

const TEMPLATE_COLUMNS = [
  { header: 'Name', key: 'name', width: 24 },
  { header: 'DOB', key: 'dob', width: 14 },
  { header: 'DOJ', key: 'doj', width: 14 },
  { header: 'Mobile Number', key: 'phone', width: 16 },
  { header: 'Anniversary', key: 'anniversaryDate', width: 14 },
  { header: 'Employee Type', key: 'employeeType', width: 16 },
  { header: 'Emergency Contact Number', key: 'emeContact', width: 22 },
  { header: 'Emergency Contact Relation', key: 'emePerson', width: 22 },
  { header: 'Punch ID', key: 'punchId', width: 16 },
  { header: 'Proof Type', key: 'proofType', width: 16 },
  { header: 'Proof Document', key: 'proofDocumentRef', width: 22 },
  { header: 'Location', key: 'location', width: 18 },
  { header: 'Department', key: 'department', width: 20 },
  { header: 'Designation', key: 'designation', width: 22 },
  { header: 'Shift 1', key: 'shift1', width: 22 },
  { header: 'Shift 2', key: 'shift2', width: 22 },
  { header: 'Shift 3', key: 'shift3', width: 22 },
  { header: 'ESIC (Yes/No)', key: 'esicEnabled', width: 14 },
  { header: 'ESIC Number', key: 'esicNumber', width: 18 },
  { header: 'Provident Fund (Yes/No)', key: 'pfEnabled', width: 22 },
  { header: 'PF Number', key: 'pfNumber', width: 18 },
  { header: 'Global (Yes/No)', key: 'globalFacility', width: 15 },
  { header: 'Uniforms (Yes/No)', key: 'uniformsEnabled', width: 16 },
  { header: 'Uniform Date', key: 'uniformIssueDate', width: 14 },
  { header: 'Overtime (Yes/No)', key: 'overtimeEnabled', width: 16 },
  { header: 'Group Personal Accident (Yes/No)', key: 'groupPersonalAccident', width: 28 },
  { header: 'Group Personal Accident Date', key: 'accidentInsuranceDate', width: 26 },
  { header: 'Bank Account Type', key: 'bankAccountType', width: 18 },
  { header: 'Bank Name', key: 'bankName', width: 20 },
  { header: 'Bank Account Number', key: 'bankAccountNumber', width: 22 },
  { header: 'IFSC Code', key: 'bankIfsc', width: 15 },
  { header: 'Bank Document Reference', key: 'bankDocumentRef', width: 24 },
  { header: 'Salary Account (Yes/No)', key: 'salaryAccountEnabled', width: 22 },
  { header: 'Salary Account Number', key: 'salaryAccountNumber', width: 22 },
  { header: 'Salary Account IFSC Code', key: 'salaryAccountIfsc', width: 24 },
  { header: 'Salary Account Document Reference', key: 'salaryAccountDocumentRef', width: 30 },
  { header: 'Active (Yes/No)', key: 'activeStatus', width: 15 }
];

// Flexible header aliases for both the new 37-column template and legacy 10-column templates
const HEADER_ALIAS_MAP = {
  'name': 'name',
  'full name': 'name',
  'employee name': 'name',
  'dob': 'dob',
  'date of birth': 'dob',
  'doj': 'doj',
  'joining date': 'doj',
  'joining date (yyyy-mm-dd)': 'doj',
  'mobile number': 'phone',
  'phone number': 'phone',
  'phone': 'phone',
  'mobile': 'phone',
  'anniversary': 'anniversaryDate',
  'anniversary date': 'anniversaryDate',
  'employee type': 'employeeType',
  'role': 'employeeType',
  'emergency contact number': 'emeContact',
  'emergency contact': 'emeContact',
  'emergency': 'emeContact',
  'emergency contact relation': 'emePerson',
  'relation': 'emePerson',
  'punch id': 'punchId',
  'employee id': 'punchId',
  'punch': 'punchId',
  'proof type': 'proofType',
  'proof document': 'proofDocumentRef',
  'proof document reference': 'proofDocumentRef',
  'location': 'location',
  'department': 'department',
  'designation': 'designation',
  'shift': 'shift1',
  'shift 1': 'shift1',
  'shift1': 'shift1',
  'shift 2': 'shift2',
  'shift2': 'shift2',
  'shift 3': 'shift3',
  'shift3': 'shift3',
  'email': 'email',
  'esic (yes/no)': 'esicEnabled',
  'esic': 'esicEnabled',
  'esic number': 'esicNumber',
  'provident fund (yes/no)': 'pfEnabled',
  'pf (yes/no)': 'pfEnabled',
  'provident fund': 'pfEnabled',
  'pf number': 'pfNumber',
  'global (yes/no)': 'globalFacility',
  'global': 'globalFacility',
  'uniforms (yes/No)': 'uniformsEnabled',
  'uniforms (yes/no)': 'uniformsEnabled',
  'uniforms': 'uniformsEnabled',
  'uniform date': 'uniformIssueDate',
  'uniform issue date': 'uniformIssueDate',
  'overtime (yes/no)': 'overtimeEnabled',
  'overtime': 'overtimeEnabled',
  'group personal accident (yes/no)': 'groupPersonalAccident',
  'group personal accident': 'groupPersonalAccident',
  'group personal accident date': 'accidentInsuranceDate',
  'bank account type': 'bankAccountType',
  'bank account type (savings/current)': 'bankAccountType',
  'bank name': 'bankName',
  'bank account number': 'bankAccountNumber',
  'ifsc code': 'bankIfsc',
  'bank document reference': 'bankDocumentRef',
  'bank document/image reference': 'bankDocumentRef',
  'salary account (yes/no)': 'salaryAccountEnabled',
  'salary account': 'salaryAccountEnabled',
  'salary account number': 'salaryAccountNumber',
  'salary account ifsc code': 'salaryAccountIfsc',
  'salary account document reference': 'salaryAccountDocumentRef',
  'salary account document/image reference': 'salaryAccountDocumentRef',
  'active (yes/no)': 'activeStatus',
  'active': 'activeStatus',
  'status': 'activeStatus'
};

function slugDeptId(deptName) {
  const clean = String(deptName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return clean ? `dept-${clean}` : 'dept-general';
}

function normalizeCellText(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'object') {
    if (val.text !== undefined) return String(val.text).trim();
    if (Array.isArray(val.richText)) return val.richText.map(r => r.text || '').join('').trim();
    if (val.result !== undefined) return String(val.result).trim();
  }
  return String(val).trim();
}

function isValidCalendarDate(y, m, d) {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === m && dt.getUTCDate() === d;
}

/**
 * Normalize Excel/string date cells into YYYY-MM-DD (or '' if blank, or 'INVALID:<raw>' if malformed).
 * Supports DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD, Date instances, and Excel serial numbers.
 */
function normalizeDateCell(val) {
  if (val === undefined || val === null || val === '') return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number' && !isNaN(val) && val > 1000 && val < 100000) {
    const utcDays = Math.floor(val - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    if (!isNaN(dt.getTime())) {
      return dt.toISOString().slice(0, 10);
    }
  }
  const str = normalizeCellText(val);
  if (!str) return '';

  // YYYY-MM-DD or YYYY/MM/DD
  let m = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (isValidCalendarDate(y, mo, d)) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return `INVALID:${str}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  m = str.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) {
    const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
    if (isValidCalendarDate(y, mo, d)) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return `INVALID:${str}`;
  }

  return `INVALID:${str}`;
}

function formatIsoToDisplayDate(isoStr) {
  const s = String(isoStr || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s;
}

function parseYesNo(val, allowActiveWords = false) {
  const s = normalizeCellText(val).toLowerCase();
  if (!s) return null;
  if (['yes', 'y', 'true', '1'].includes(s) || (allowActiveWords && s === 'active')) return true;
  if (['no', 'n', 'false', '0'].includes(s) || (allowActiveWords && s === 'inactive')) return false;
  return 'INVALID';
}

function normalizeEmployeeRole(val) {
  const s = normalizeCellText(val);
  if (!s) return '';
  const lower = s.toLowerCase();
  if (lower === 'employee' || lower === 'staff') return 'Employee';
  if (lower === 'manager') return 'Manager';
  if (lower === 'admin') return 'Admin';
  if (lower === 'owner' || lower === 'ceo') return 'Owner';
  return `INVALID:${s}`;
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
  const locations = Array.isArray(orgRow?.locations) ? orgRow.locations.map(String).filter(Boolean) : [];
  const departments = Array.isArray(prof.defined_departments) ? prof.defined_departments.map(String).filter(Boolean) : [];
  const designations = Array.isArray(prof.defined_designations) ? prof.defined_designations.map(String).filter(Boolean) : [];
  const shifts = (shiftRes && shiftRes.rows) ? shiftRes.rows : [];

  return { locations, departments, designations, shifts };
}

function validateBulkRows(rawRows, existingIndex = { byPunc: new Map(), byPhone: new Map() }) {
  const seenPunc = new Set();
  const seenPhone = new Map();
  const validRows = [];
  const errors = [];
  let newCount = 0;
  let updateCount = 0;

  rawRows.forEach((raw, idx) => {
    const rowNumber = Number(raw.rowNumber || idx + 2);
    const punchId = normalizeCellText(raw.punchId !== undefined ? raw.punchId : raw.employeeId);
    const name = normalizeCellText(raw.name !== undefined ? raw.name : raw.fullName);
    const dob = normalizeDateCell(raw.dob);
    const doj = normalizeDateCell(raw.doj);
    const phone = normalizeCellText(raw.phone).replace(/\s+/g, '');
    const anniversaryDate = normalizeDateCell(raw.anniversaryDate);
    const employeeType = normalizeEmployeeRole(raw.employeeType);
    const emeContact = normalizeCellText(raw.emeContact).replace(/\s+/g, '');
    const emePerson = normalizeCellText(raw.emePerson);
    const proofType = normalizeCellText(raw.proofType);
    const proofDocumentRef = normalizeCellText(raw.proofDocumentRef);
    const location = normalizeCellText(raw.location);
    const department = normalizeCellText(raw.department);
    const designation = normalizeCellText(raw.designation);
    const shift1 = normalizeCellText(raw.shift1 !== undefined ? raw.shift1 : raw.shift);
    const shift2 = normalizeCellText(raw.shift2);
    const shift3 = normalizeCellText(raw.shift3);
    const email = normalizeCellText(raw.email);

    const esicEnabled = parseYesNo(raw.esicEnabled);
    const esicNumber = normalizeCellText(raw.esicNumber);
    const pfEnabled = parseYesNo(raw.pfEnabled);
    const pfNumber = normalizeCellText(raw.pfNumber);

    const globalFacility = parseYesNo(raw.globalFacility);
    const uniformsEnabled = parseYesNo(raw.uniformsEnabled);
    const uniformIssueDate = normalizeDateCell(raw.uniformIssueDate);
    const overtimeEnabled = parseYesNo(raw.overtimeEnabled);
    const groupPersonalAccident = parseYesNo(raw.groupPersonalAccident);
    const accidentInsuranceDate = normalizeDateCell(raw.accidentInsuranceDate);

    const bankAccountTypeRaw = normalizeCellText(raw.bankAccountType);
    const bankAccountType = bankAccountTypeRaw
      ? (/^savings?$/i.test(bankAccountTypeRaw) ? 'Savings' : (/^current$/i.test(bankAccountTypeRaw) ? 'Current' : `INVALID:${bankAccountTypeRaw}`))
      : '';
    const bankName = normalizeCellText(raw.bankName);
    const bankAccountNumber = normalizeCellText(raw.bankAccountNumber);
    const bankIfsc = normalizeCellText(raw.bankIfsc).toUpperCase();
    const bankDocumentRef = normalizeCellText(raw.bankDocumentRef);

    const salaryAccountEnabled = parseYesNo(raw.salaryAccountEnabled);
    const salaryAccountNumber = normalizeCellText(raw.salaryAccountNumber);
    const salaryAccountIfsc = normalizeCellText(raw.salaryAccountIfsc).toUpperCase();
    const salaryAccountDocumentRef = normalizeCellText(raw.salaryAccountDocumentRef);

    const activeParsed = parseYesNo(
      raw.activeStatus !== undefined ? raw.activeStatus : raw.status,
      true
    );

    // Skip completely blank rows
    const hasAnyValue = [
      punchId, name, dob, doj, phone, anniversaryDate, raw.employeeType, emeContact, emePerson,
      proofType, proofDocumentRef, location, department, designation, shift1, shift2, shift3, email,
      raw.esicEnabled, esicNumber, raw.pfEnabled, pfNumber, raw.globalFacility, raw.uniformsEnabled,
      uniformIssueDate, raw.overtimeEnabled, raw.groupPersonalAccident, accidentInsuranceDate,
      bankAccountTypeRaw, bankName, bankAccountNumber, bankIfsc, bankDocumentRef,
      raw.salaryAccountEnabled, salaryAccountNumber, salaryAccountIfsc, salaryAccountDocumentRef,
      raw.activeStatus, raw.status
    ].some(v => v !== undefined && v !== null && String(v).trim() !== '');

    if (!hasAnyValue) return;

    const existingEmp =
      (punchId && existingIndex.byPunc.get(punchId.toLowerCase())) ||
      (phone && existingIndex.byPhone.get(phone)) ||
      null;

    const existingPhoneOwner = phone ? existingIndex.byPhone.get(phone) : null;

    const rowMsgs = [];
    if (punchId) {
      if (seenPunc.has(punchId.toLowerCase())) {
        rowMsgs.push(`Duplicate Punch ID "${punchId}" in sheet`);
      } else {
        seenPunc.add(punchId.toLowerCase());
      }
    }
    if (phone) {
      if (seenPhone.has(phone)) {
        rowMsgs.push(`Phone number "${phone}" is duplicated in sheet (already used on row ${seenPhone.get(phone)})`);
      } else {
        seenPhone.set(phone, rowNumber);
      }
      if (existingPhoneOwner && existingEmp && existingPhoneOwner.emp_key !== existingEmp.emp_key) {
        rowMsgs.push(`Phone number "${phone}" is already registered to "${existingPhoneOwner.name}" in the database`);
      }
    }

    if (!existingEmp && (!name || name.length < 2)) {
      rowMsgs.push('Missing Name (min 2 chars)');
    } else if (name && name.length < 2) {
      rowMsgs.push('Name must be at least 2 characters');
    }

    if (phone && !/^\d{10}$/.test(phone)) {
      rowMsgs.push('Invalid 10-digit Mobile Number');
    }
    if (emeContact && !/^\d{10}$/.test(emeContact)) {
      rowMsgs.push('Invalid 10-digit Emergency Contact Number');
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      rowMsgs.push('Invalid Email format');
    }

    const dateChecks = [
      ['DOB', dob],
      ['DOJ', doj],
      ['Anniversary', anniversaryDate],
      ['Uniform Date', uniformIssueDate],
      ['Group Personal Accident Date', accidentInsuranceDate]
    ];
    for (const [label, val] of dateChecks) {
      if (String(val).startsWith('INVALID:')) {
        rowMsgs.push(`Invalid ${label} "${val.slice(8)}" (expected DD/MM/YYYY)`);
      }
    }

    if (String(employeeType).startsWith('INVALID:')) {
      rowMsgs.push(`Invalid Employee Type "${employeeType.slice(8)}" (use Employee, Manager, or Admin)`);
    }

    const ynChecks = [
      ['ESIC (Yes/No)', esicEnabled],
      ['Provident Fund (Yes/No)', pfEnabled],
      ['Global (Yes/No)', globalFacility],
      ['Uniforms (Yes/No)', uniformsEnabled],
      ['Overtime (Yes/No)', overtimeEnabled],
      ['Group Personal Accident (Yes/No)', groupPersonalAccident],
      ['Salary Account (Yes/No)', salaryAccountEnabled],
      ['Active (Yes/No)', activeParsed]
    ];
    for (const [label, val] of ynChecks) {
      if (val === 'INVALID') {
        rowMsgs.push(`${label} must be Yes or No`);
      }
    }

    if (String(bankAccountType).startsWith('INVALID:')) {
      rowMsgs.push('Bank Account Type must be Savings or Current');
    }

    if (rowMsgs.length > 0) {
      errors.push({
        rowNumber,
        employeeId: punchId || phone || '-',
        fullName: name || existingEmp?.name || '-',
        messages: rowMsgs,
        errors: rowMsgs
      });
      return;
    }

    const isUpdate = Boolean(existingEmp);
    if (isUpdate) updateCount++;
    else newCount++;

    const statusLabel = activeParsed === null
      ? (existingEmp ? (existingEmp.isInactive ? 'Inactive' : 'Active') : 'Active')
      : (activeParsed ? 'Active' : 'Inactive');

    validRows.push({
      rowNumber,
      employeeId: punchId || existingEmp?.punc || phone || `Row-${rowNumber}`,
      punchId,
      fullName: name,
      name,
      dob,
      doj,
      phone,
      email,
      anniversaryDate,
      employeeType,
      emeContact,
      emePerson,
      proofType,
      proofDocumentRef,
      location,
      department,
      designation,
      shift: [shift1, shift2, shift3].filter(Boolean).join(' | '),
      shift1,
      shift2,
      shift3,
      esicEnabled,
      esicNumber,
      pfEnabled,
      pfNumber,
      globalFacility,
      uniformsEnabled,
      uniformIssueDate,
      overtimeEnabled,
      groupPersonalAccident,
      accidentInsuranceDate,
      bankAccountType,
      bankName,
      bankAccountNumber,
      bankIfsc,
      bankDocumentRef,
      salaryAccountEnabled,
      salaryAccountNumber,
      salaryAccountIfsc,
      salaryAccountDocumentRef,
      activeParsed,
      status: statusLabel,
      actionType: isUpdate ? 'update' : 'new',
      existingEmpKey: existingEmp?.emp_key || null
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

  // Build dynamic header map from Row 1 for full backward compatibility
  const headerRow = sheet.getRow(1);
  const colKeyByIndex = new Map();
  headerRow.eachCell((cell, colNumber) => {
    const rawHeader = normalizeCellText(cell.value).toLowerCase().replace(/\s+/g, ' ');
    const mappedKey = HEADER_ALIAS_MAP[rawHeader];
    if (mappedKey) {
      colKeyByIndex.set(colNumber, mappedKey);
    }
  });

  // Fallback to legacy 10-column positional mapping if Row 1 had no recognized headers
  if (colKeyByIndex.size === 0) {
    const legacyKeys = ['punchId', 'name', 'location', 'department', 'designation', 'shift1', 'phone', 'email', 'doj', 'status'];
    legacyKeys.forEach((k, idx) => colKeyByIndex.set(idx + 1, k));
  }

  const rows = [];
  sheet.eachRow((row, rowIdx) => {
    if (rowIdx === 1) return;
    const obj = { rowNumber: rowIdx };
    for (const [colIdx, key] of colKeyByIndex.entries()) {
      obj[key] = row.getCell(colIdx).value;
    }
    rows.push(obj);
  });
  return rows;
}

function formatShiftOption(s) {
  return s ? `${s.start_time} - ${s.end_time}` : '';
}

function matchShiftRow(cellVal, shiftRows) {
  const clean = String(cellVal || '').trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  return shiftRows.find(s =>
    `${s.start_time} - ${s.end_time}`.toLowerCase() === lower ||
    String(s.name || '').trim().toLowerCase() === lower ||
    String(s.shift_id || '').trim().toLowerCase() === lower ||
    `${s.name} (${s.start_time} - ${s.end_time})`.toLowerCase() === lower
  ) || null;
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
    const [meta, empRes, userRes, empShiftsRes] = await Promise.all([
      loadOrgDropdownMetadata(orgKey),
      getDatabaseMode() === 'postgres'
        ? pgQuery(
            `SELECT emp_key, punc, name, dob, doj, phone, eme_contact, eme_person, loc, dept_name, desig, shift, assigned_shift_id, extra_meta
             FROM org_employees
             WHERE org_key = $1
             ORDER BY sl ASC, created_at ASC`,
            [orgKey]
          )
        : Promise.resolve({ rows: [] }),
      getDatabaseMode() === 'postgres'
        ? pgQuery('SELECT emp_key, phone, role, role_key FROM provisioned_users WHERE org_key = $1', [orgKey]).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
      getDatabaseMode() === 'postgres'
        ? pgQuery('SELECT emp_key, shift_id, slot_order, is_primary FROM employee_shifts WHERE org_key = $1 ORDER BY slot_order ASC', [orgKey]).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] })
    ]);

    const roleByEmpKey = new Map();
    const roleByPhone = new Map();
    for (const u of (userRes.rows || [])) {
      const rVal = u.role || u.role_key || '';
      if (u.emp_key && rVal) roleByEmpKey.set(u.emp_key, rVal);
      if (u.phone && rVal) roleByPhone.set(String(u.phone).trim(), rVal);
    }

    const shiftsById = new Map((meta.shifts || []).map(s => [s.shift_id, s]));
    const empShiftsMap = new Map();
    for (const es of (empShiftsRes.rows || [])) {
      if (!empShiftsMap.has(es.emp_key)) empShiftsMap.set(es.emp_key, []);
      empShiftsMap.get(es.emp_key).push(es);
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Yash Honda Attendance Suite';
    const sheet = workbook.addWorksheet('Employee Master');
    sheet.columns = TEMPLATE_COLUMNS;

    // Style header row
    const headerRow = sheet.getRow(1);
    headerRow.height = 26;
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10.5 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDC2626' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
      };
    });
    sheet.getCell('A1').note = 'Employee Full Name. All other columns are optional.';
    sheet.getCell('B1').note = 'Date format: DD/MM/YYYY (e.g. 15/08/1995)';
    sheet.getCell('C1').note = 'Date format: DD/MM/YYYY (e.g. 01/11/2026)';
    sheet.getCell('D1').note = '10-digit mobile number (without +91).';
    sheet.getCell('I1').note = 'Biometric Machine Punch ID. Do not alter existing IDs.';

    const existingEmps = empRes.rows || [];
    for (const emp of existingEmps) {
      const em = (emp.extra_meta && typeof emp.extra_meta === 'object') ? emp.extra_meta : {};
      const docs = em.documents || {};
      const stat = em.statutory || {};
      const fac = em.facilities || {};
      const ins = em.insurance || {};
      const bank = em.bankDetails || {};
      const salAcc = em.salaryAccount || {};
      const isInactive = Boolean(em.terminated) || String(em.status || '').toLowerCase() === 'inactive';

      const assignedList = empShiftsMap.get(emp.emp_key) || [];
      const s1 = assignedList[0] ? formatShiftOption(shiftsById.get(assignedList[0].shift_id)) : (emp.assigned_shift_id ? formatShiftOption(shiftsById.get(emp.assigned_shift_id)) : (emp.shift || ''));
      const s2 = assignedList[1] ? formatShiftOption(shiftsById.get(assignedList[1].shift_id)) : '';
      const s3 = assignedList[2] ? formatShiftOption(shiftsById.get(assignedList[2].shift_id)) : '';

      const empRole = roleByEmpKey.get(emp.emp_key) || roleByPhone.get(String(emp.phone || '').trim()) || 'Employee';

      sheet.addRow({
        name: emp.name || '',
        dob: formatIsoToDisplayDate(emp.dob),
        doj: formatIsoToDisplayDate(emp.doj),
        phone: emp.phone || '',
        anniversaryDate: formatIsoToDisplayDate(em.anniversaryDate),
        employeeType: empRole,
        emeContact: emp.eme_contact || '',
        emePerson: emp.eme_person || '',
        punchId: emp.punc || '',
        proofType: docs.proofType || '',
        proofDocumentRef: docs.proofDocumentRef || docs.proofFile?.name || '',
        location: emp.loc || '',
        department: emp.dept_name && !/^(UNASSIGNED|GENERAL)$/i.test(emp.dept_name) ? emp.dept_name : '',
        designation: emp.desig || '',
        shift1: s1,
        shift2: s2,
        shift3: s3,
        esicEnabled: stat.esicEnabled === true ? 'Yes' : (stat.esicEnabled === false ? 'No' : ''),
        esicNumber: stat.esicNumber || '',
        pfEnabled: stat.pfEnabled === true ? 'Yes' : (stat.pfEnabled === false ? 'No' : ''),
        pfNumber: stat.pfNumber || '',
        globalFacility: fac.global === true ? 'Yes' : (fac.global === false ? 'No' : ''),
        uniformsEnabled: fac.uniforms === true ? 'Yes' : (fac.uniforms === false ? 'No' : ''),
        uniformIssueDate: formatIsoToDisplayDate(fac.uniformIssueDate),
        overtimeEnabled: fac.overtime === true ? 'Yes' : (fac.overtime === false ? 'No' : ''),
        groupPersonalAccident: ins.groupPersonalAccident === true ? 'Yes' : (ins.groupPersonalAccident === false ? 'No' : ''),
        accidentInsuranceDate: formatIsoToDisplayDate(ins.date),
        bankAccountType: bank.accountType || '',
        bankName: bank.bankName || '',
        bankAccountNumber: bank.accountNumber || '',
        bankIfsc: bank.ifscCode || '',
        bankDocumentRef: bank.documentRef || bank.document?.name || '',
        salaryAccountEnabled: salAcc.enabled === true ? 'Yes' : (salAcc.enabled === false ? 'No' : ''),
        salaryAccountNumber: salAcc.accountNumber || '',
        salaryAccountIfsc: salAcc.ifscCode || '',
        salaryAccountDocumentRef: salAcc.documentRef || salAcc.document?.name || '',
        activeStatus: isInactive ? 'No' : 'Yes'
      });
    }

    const totalDataRows = Math.max(existingEmps.length + 30, 40);
    const locFormula = meta.locations.length > 0 ? `"${meta.locations.join(',').slice(0, 240)}"` : null;
    const deptFormula = meta.departments.length > 0 ? `"${meta.departments.join(',').slice(0, 240)}"` : null;
    const desigFormula = meta.designations.length > 0 ? `"${meta.designations.join(',').slice(0, 240)}"` : null;
    const shiftOptions = meta.shifts.map(formatShiftOption).filter(Boolean);
    const shiftFormula = shiftOptions.length > 0 ? `"${Array.from(new Set(shiftOptions)).join(',').slice(0, 240)}"` : null;

    const textColIndices = [2, 3, 4, 5, 7, 9, 19, 21, 24, 27, 30, 34];
    const yesNoColIndices = [18, 20, 22, 23, 25, 26, 33, 37];

    for (let r = 2; r <= totalDataRows; r++) {
      const row = sheet.getRow(r);
      for (const cIdx of textColIndices) {
        row.getCell(cIdx).numFmt = '@';
      }
      row.getCell(6).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Employee,Manager,Admin"'] };
      row.getCell(10).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Aadhaar Card,PAN Card,Driving License,Passport,Voter ID"'] };
      if (locFormula) row.getCell(12).dataValidation = { type: 'list', allowBlank: true, formulae: [locFormula] };
      if (deptFormula) row.getCell(13).dataValidation = { type: 'list', allowBlank: true, formulae: [deptFormula] };
      if (desigFormula) row.getCell(14).dataValidation = { type: 'list', allowBlank: true, formulae: [desigFormula] };
      if (shiftFormula) {
        row.getCell(15).dataValidation = { type: 'list', allowBlank: true, formulae: [shiftFormula] };
        row.getCell(16).dataValidation = { type: 'list', allowBlank: true, formulae: [shiftFormula] };
        row.getCell(17).dataValidation = { type: 'list', allowBlank: true, formulae: [shiftFormula] };
      }
      for (const cIdx of yesNoColIndices) {
        row.getCell(cIdx).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Yes,No"'] };
      }
      row.getCell(28).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Savings,Current"'] };
    }

    sheet.views = [{ state: 'frozen', xSplit: 1, ySplit: 1 }];

    const buffer = await workbook.xlsx.writeBuffer();
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Employee_Master_Template.xlsx"');
    return res.end(Buffer.from(buffer));
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: 'Failed to generate bulk template: ' + err.message });
  }
}

async function buildExistingEmployeeIndex(orgKey) {
  const byPunc = new Map();
  const byPhone = new Map();
  if (getDatabaseMode() !== 'postgres') return { byPunc, byPhone };

  const empRes = await pgQuery(
    'SELECT emp_key, punc, name, phone, extra_meta FROM org_employees WHERE org_key = $1',
    [orgKey]
  );
  for (const r of (empRes.rows || [])) {
    const em = (r.extra_meta && typeof r.extra_meta === 'object') ? r.extra_meta : {};
    const entry = {
      emp_key: r.emp_key,
      punc: r.punc ? String(r.punc).trim() : '',
      name: r.name || '',
      phone: r.phone ? String(r.phone).trim() : '',
      extra_meta: em,
      isInactive: Boolean(em.terminated) || String(em.status || '').toLowerCase() === 'inactive'
    };
    if (entry.punc) byPunc.set(entry.punc.toLowerCase(), entry);
    if (entry.phone) byPhone.set(entry.phone, entry);
  }
  return { byPunc, byPhone };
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
    const existingIndex = await buildExistingEmployeeIndex(orgKey);
    const result = validateBulkRows(rawRows, existingIndex);
    return sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: 'Failed to parse Excel file: ' + err.message });
  }
}

function mergeExtraMetaNonDestructive(existingMeta, row, isNew) {
  const prev = (existingMeta && typeof existingMeta === 'object') ? existingMeta : {};
  const next = { ...prev };

  if (row.anniversaryDate) next.anniversaryDate = row.anniversaryDate;

  if (row.proofType || row.proofDocumentRef) {
    next.documents = { ...(prev.documents || {}) };
    if (row.proofType) next.documents.proofType = row.proofType;
    if (row.proofDocumentRef) next.documents.proofDocumentRef = row.proofDocumentRef;
  }

  if (row.esicEnabled !== null || row.esicNumber || row.pfEnabled !== null || row.pfNumber) {
    next.statutory = { ...(prev.statutory || {}) };
    if (row.esicEnabled !== null) next.statutory.esicEnabled = row.esicEnabled;
    if (row.esicNumber) next.statutory.esicNumber = row.esicNumber;
    if (row.pfEnabled !== null) next.statutory.pfEnabled = row.pfEnabled;
    if (row.pfNumber) next.statutory.pfNumber = row.pfNumber;
  }

  if (row.globalFacility !== null || row.uniformsEnabled !== null || row.uniformIssueDate || row.overtimeEnabled !== null) {
    next.facilities = { ...(prev.facilities || {}) };
    if (row.globalFacility !== null) next.facilities.global = row.globalFacility;
    if (row.uniformsEnabled !== null) next.facilities.uniforms = row.uniformsEnabled;
    if (row.uniformIssueDate) next.facilities.uniformIssueDate = row.uniformIssueDate;
    if (row.overtimeEnabled !== null) next.facilities.overtime = row.overtimeEnabled;
  }

  if (row.groupPersonalAccident !== null || row.accidentInsuranceDate) {
    next.insurance = { ...(prev.insurance || {}) };
    if (row.groupPersonalAccident !== null) next.insurance.groupPersonalAccident = row.groupPersonalAccident;
    if (row.accidentInsuranceDate) next.insurance.date = row.accidentInsuranceDate;
  }

  if (row.bankAccountType || row.bankName || row.bankAccountNumber || row.bankIfsc || row.bankDocumentRef) {
    next.bankDetails = { ...(prev.bankDetails || {}) };
    if (row.bankAccountType) next.bankDetails.accountType = row.bankAccountType;
    if (row.bankName) next.bankDetails.bankName = row.bankName;
    if (row.bankAccountNumber) next.bankDetails.accountNumber = row.bankAccountNumber;
    if (row.bankIfsc) next.bankDetails.ifscCode = row.bankIfsc;
    if (row.bankDocumentRef) next.bankDetails.documentRef = row.bankDocumentRef;
  }

  if (row.salaryAccountEnabled !== null || row.salaryAccountNumber || row.salaryAccountIfsc || row.salaryAccountDocumentRef) {
    next.salaryAccount = { ...(prev.salaryAccount || {}) };
    if (row.salaryAccountEnabled !== null) next.salaryAccount.enabled = row.salaryAccountEnabled;
    if (row.salaryAccountNumber) next.salaryAccount.accountNumber = row.salaryAccountNumber;
    if (row.salaryAccountIfsc) next.salaryAccount.ifscCode = row.salaryAccountIfsc;
    if (row.salaryAccountDocumentRef) next.salaryAccount.documentRef = row.salaryAccountDocumentRef;
  }

  if (row.activeParsed !== null) {
    const isInactive = !row.activeParsed;
    next.status = isInactive ? 'inactive' : 'active';
    next.terminated = isInactive;
    next.isActive = !isInactive;
    next.terminationType = isInactive ? (prev.terminationType === 'specific_date' ? 'specific_date' : 'full_month') : 'active';
    if (!isInactive) {
      next.terminationDate = '';
      next.leftDate = '';
      next.leftReason = '';
      next.deactivatedAt = '';
    } else if (!next.deactivatedAt) {
      next.deactivatedAt = new Date().toISOString().slice(0, 10);
    }
  } else if (isNew) {
    next.status = 'active';
    next.terminated = false;
    next.isActive = true;
    next.terminationType = 'active';
  }

  next.bulkImportedAt = new Date().toISOString();
  return next;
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
    const existingIndex = await buildExistingEmployeeIndex(orgKey);

    const validation = validateBulkRows(rawRows, existingIndex);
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

    const shiftRes = await pgQuery('SELECT shift_id, name, start_time, end_time FROM org_shifts WHERE org_key = $1', [orgKey]);
    const shiftRows = shiftRes.rows || [];

    await pgTransaction(async (tx) => {
      const maxSlRes = await tx.query('SELECT COALESCE(MAX(sl), 0) AS max_sl FROM org_employees WHERE org_key = $1', [orgKey]);
      let nextSl = parseInt(maxSlRes.rows[0]?.max_sl || '0', 10) + 1;

      for (const row of validation.validRows) {
        const existing =
          (row.existingEmpKey && Array.from(existingIndex.byPunc.values()).find(e => e.emp_key === row.existingEmpKey)) ||
          (row.existingEmpKey && Array.from(existingIndex.byPhone.values()).find(e => e.emp_key === row.existingEmpKey)) ||
          null;

        const isNew = !existing;
        const empKey = existing
          ? existing.emp_key
          : (row.punchId
              ? `punc_${row.punchId}`
              : (row.phone
                  ? `phone_${row.phone}`
                  : `emp_${String(row.name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || row.rowNumber}_${Date.now()}`));

        const deptId = row.department ? slugDeptId(row.department) : '';
        const deptName = row.department ? row.department.toUpperCase() : '';

        // Resolve up to 3 shifts ONLY if provided in Excel
        const rawShiftVals = [row.shift1, row.shift2, row.shift3].filter(Boolean);
        const matchedShifts = [];
        const seenShiftIds = new Set();
        for (const sv of rawShiftVals) {
          const m = matchShiftRow(sv, shiftRows);
          if (m && !seenShiftIds.has(m.shift_id)) {
            seenShiftIds.add(m.shift_id);
            matchedShifts.push(m);
          }
        }
        const primaryShift = matchedShifts[0] || null;
        const shiftStr = primaryShift ? `${primaryShift.start_time} - ${primaryShift.end_time}` : (rawShiftVals[0] || '');
        const assignedShiftId = primaryShift ? primaryShift.shift_id : null;

        const mergedExtraMeta = mergeExtraMetaNonDestructive(existing?.extra_meta, row, isNew);

        await tx.query(
          `INSERT INTO org_employees (
             org_key, emp_key, sl, punc, name, dept_id, dept_name, badge_color,
             desig, loc, phone, email, dob, doj, eme_contact, eme_person,
             shift, is_dynamic_shift, assigned_shift_id,
             extra_meta, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, 'bg-indigo-600',
             $8, $9, $10, $11, $12, $13, $14, $15,
             $16, $17, $18,
             $19::jsonb, NOW(), NOW()
           )
           ON CONFLICT (org_key, emp_key) DO UPDATE SET
             punc = COALESCE(NULLIF(EXCLUDED.punc, ''), org_employees.punc),
             name = COALESCE(NULLIF(EXCLUDED.name, ''), org_employees.name),
             dept_id = COALESCE(NULLIF(EXCLUDED.dept_id, ''), org_employees.dept_id),
             dept_name = COALESCE(NULLIF(EXCLUDED.dept_name, ''), org_employees.dept_name),
             desig = COALESCE(NULLIF(EXCLUDED.desig, ''), org_employees.desig),
             loc = COALESCE(NULLIF(EXCLUDED.loc, ''), org_employees.loc),
             phone = COALESCE(NULLIF(EXCLUDED.phone, ''), org_employees.phone),
             email = COALESCE(NULLIF(EXCLUDED.email, ''), org_employees.email),
             dob = COALESCE(NULLIF(EXCLUDED.dob, ''), org_employees.dob),
             doj = COALESCE(NULLIF(EXCLUDED.doj, ''), org_employees.doj),
             eme_contact = COALESCE(NULLIF(EXCLUDED.eme_contact, ''), org_employees.eme_contact),
             eme_person = COALESCE(NULLIF(EXCLUDED.eme_person, ''), org_employees.eme_person),
             shift = COALESCE(NULLIF(EXCLUDED.shift, ''), org_employees.shift),
             is_dynamic_shift = CASE WHEN EXCLUDED.assigned_shift_id IS NOT NULL THEN TRUE ELSE org_employees.is_dynamic_shift END,
             assigned_shift_id = COALESCE(EXCLUDED.assigned_shift_id, org_employees.assigned_shift_id),
             extra_meta = EXCLUDED.extra_meta,
             updated_at = NOW()`,
          [
            orgKey,
            empKey,
            nextSl++,
            row.punchId || '',
            row.name || existing?.name || '',
            deptId,
            deptName,
            row.designation || '',
            row.location || '',
            row.phone || '',
            row.email || '',
            row.dob || '',
            row.doj || '',
            row.emeContact || '',
            row.emePerson || '',
            shiftStr,
            Boolean(assignedShiftId),
            assignedShiftId,
            JSON.stringify(mergedExtraMeta)
          ]
        );

        if (matchedShifts.length > 0) {
          const shiftItems = matchedShifts.map((ms, i) => ({
            shiftId: ms.shift_id,
            isPrimary: i === 0,
            applicableDays: [0, 1, 2, 3, 4, 5, 6]
          }));
          await syncEmployeeShifts(tx, { orgKey, empKey, items: shiftItems });
        }

        if (row.phone) {
          const userKey = `phone_${row.phone}`;
          const passHash = await hashPassword(row.phone);
          const roleVal = row.employeeType || '';
          await tx.query(
            `INSERT INTO provisioned_users (
               user_key, org_key, emp_key, name, phone, punch, role, role_key,
               location, dept, desig, doj, password_value, password_hash, must_change_password, created_at, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6, $7, $8,
               $9, $10, $11, $12, '[RESET_REQUIRED]', $13, TRUE, NOW(), NOW()
             )
             ON CONFLICT (user_key) DO UPDATE SET
               emp_key = EXCLUDED.emp_key,
               name = COALESCE(NULLIF(EXCLUDED.name, ''), provisioned_users.name),
               punch = COALESCE(NULLIF(EXCLUDED.punch, ''), provisioned_users.punch),
               role = COALESCE(NULLIF($14, ''), provisioned_users.role),
               role_key = COALESCE(NULLIF($14, ''), provisioned_users.role_key),
               location = COALESCE(NULLIF(EXCLUDED.location, ''), provisioned_users.location),
               dept = COALESCE(NULLIF(EXCLUDED.dept, ''), provisioned_users.dept),
               desig = COALESCE(NULLIF(EXCLUDED.desig, ''), provisioned_users.desig),
               doj = COALESCE(NULLIF(EXCLUDED.doj, ''), provisioned_users.doj),
               updated_at = NOW()`,
            [
              userKey,
              orgKey,
              empKey,
              row.name || existing?.name || '',
              row.phone,
              row.punchId || '',
              roleVal || 'Employee',
              roleVal || 'Employee',
              row.location || '',
              row.department || '',
              row.designation || '',
              row.doj || '',
              passHash,
              roleVal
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
  bulkUploadHandler,
  // Exported for unit testing
  _internal: {
    TEMPLATE_COLUMNS,
    parseUploadedExcelRows,
    validateBulkRows,
    mergeExtraMetaNonDestructive,
    normalizeDateCell,
    formatIsoToDisplayDate
  }
};
