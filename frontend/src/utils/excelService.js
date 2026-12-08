// Excel Import & Export Service matching dashboard-v1.html lines 8435-8700 and 11874-12290

import { MONTHS, CURRENT_YEAR } from './constants.js';
import { getCalendarDaysInfo, formatMasterDate, isEmployeeNewJoiner, getEmployeeDayBiometric, isFutureDate } from './dateHelpers.js';

export function canExportData(role) {
  const r = String(role || '').trim().toLowerCase();
  return r === 'owner' || r === 'admin' || r === 'super_admin';
}

async function writeStyledAoaWorkbook(aoa, { sheetName = 'Report', filename = 'Report.xlsx', headerRowIndex = 4 }) {
  try {
    const ExcelJS = await ensureExcelJs();
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Yash Honda Attendance Suite';
    wb.created = new Date();
    const ws = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: headerRowIndex }] });

    const maxCols = Math.max(1, ...aoa.map(r => (Array.isArray(r) ? r.length : 1)));

    aoa.forEach((rowVals, idx) => {
      const rowNum = idx + 1;
      const row = ws.addRow(rowVals);
      if (rowNum === 1 && rowVals.length > 0) {
        if (maxCols > 1) ws.mergeCells(1, 1, 1, maxCols);
        row.height = 28;
        const c = row.getCell(1);
        c.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDC2626' } };
        c.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      } else if (rowNum === 2 && rowVals.length > 0) {
        if (maxCols > 1) ws.mergeCells(2, 1, 2, maxCols);
        row.height = 20;
        const c = row.getCell(1);
        c.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF475569' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF2F2' } };
        c.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      } else if (rowNum === headerRowIndex) {
        row.height = 24;
        row.eachCell((cell) => {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
          cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
          cell.border = {
            top: { style: 'thin', color: { argb: 'FF334155' } },
            bottom: { style: 'medium', color: { argb: 'FFDC2626' } },
            left: { style: 'thin', color: { argb: 'FF334155' } },
            right: { style: 'thin', color: { argb: 'FF334155' } }
          };
        });
      } else if (rowNum > headerRowIndex) {
        row.height = 20;
        const isStripe = (rowNum - headerRowIndex) % 2 === 0;
        row.eachCell({ includeEmpty: true }, (cell, colNum) => {
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: isStripe ? 'FFF8FAFC' : 'FFFFFFFF' }
          };
          cell.alignment = {
            vertical: 'middle',
            horizontal: colNum <= 6 ? 'left' : 'center'
          };
          cell.border = {
            top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
          };
        });
      }
    });

    for (let c = 1; c <= maxCols; c++) {
      let maxLen = 10;
      for (let r = headerRowIndex - 1; r < aoa.length; r++) {
        const val = aoa[r]?.[c - 1];
        if (val != null) {
          maxLen = Math.max(maxLen, String(val).length + 3);
        }
      }
      ws.getColumn(c).width = Math.min(Math.max(maxLen, 8), 32);
    }

    if (aoa.length > headerRowIndex) {
      ws.autoFilter = {
        from: { row: headerRowIndex, column: 1 },
        to: { row: aoa.length, column: maxCols }
      };
    }

    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return true;
  } catch (err) {
    console.warn('[excelService] Styled ExcelJS export failed, falling back to XLSX:', err);
    return false;
  }
}

export async function exportStyledTableToExcel({
  title = 'Yash Honda Attendance Report',
  subtitle = '',
  headers = [],
  rows = [],
  sheetName = 'Report',
  filename = 'Report.xlsx'
}) {
  const safeFilename = filename.replace(/\.csv$/i, '.xlsx');
  const aoa = [
    [title],
    [subtitle || `Generated: ${new Date().toLocaleString()}`],
    [],
    headers,
    ...rows
  ];
  const ok = await writeStyledAoaWorkbook(aoa, { sheetName, filename: safeFilename, headerRowIndex: 4 });
  if (!ok) {
    const XLSX = await ensureXlsx();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, safeFilename);
  }
  return { success: true, count: rows.length, filename: safeFilename };
}

export function ensureExcelJs() {
  if (typeof window !== 'undefined' && window.ExcelJS) {
    return Promise.resolve(window.ExcelJS);
  }
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
    s.onload = () => resolve(window.ExcelJS);
    s.onerror = () => reject(new Error('Failed to load ExcelJS library'));
    document.head.appendChild(s);
  });
}

export function ensureXlsx() {
  if (typeof window !== 'undefined' && window.XLSX) {
    return Promise.resolve(window.XLSX);
  }
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => reject(new Error('Failed to load XLSX library'));
    document.head.appendChild(s);
  });
}

export function ensurePdf() {
  if (typeof window !== 'undefined' && window.pdfjsLib) {
    return Promise.resolve(window.pdfjsLib);
  }
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    s.onload = () => {
      if (window.pdfjsLib) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        resolve(window.pdfjsLib);
      } else {
        reject(new Error('PDF.js library failed to initialize'));
      }
    };
    s.onerror = () => reject(new Error('Failed to load PDF.js library'));
    document.head.appendChild(s);
  });
}

// Download Sample Muster Template matching dashboard-v1.html lines 8620-8630
export async function downloadSampleTemplate(totalDays = 31) {
  const XLSX = await ensureXlsx();
  const headers = ['Department', 'Sr No', 'Punch No', 'Employee Name', 'Designation', 'Branch', 'DOJ'];
  for (let d = 1; d <= totalDays; d++) {
    headers.push(String(d));
  }
  const sampleRow1 = ['SALES', '1', '101', 'Rajesh Sharma', 'Sales Executive', 'HQ', '2023-01-15'];
  for (let d = 1; d <= totalDays; d++) {
    sampleRow1.push(d % 7 === 0 ? 'WO' : 'P');
  }
  const sampleRow2 = ['WORKSHOP', '2', '102', 'Amit Verma', 'Sr Technician', 'Service Center', '2022-06-10'];
  for (let d = 1; d <= totalDays; d++) {
    sampleRow2.push(d % 7 === 0 ? 'WO' : (d === 12 ? 'A' : 'P'));
  }

  const ws = XLSX.utils.aoa_to_sheet([headers, sampleRow1, sampleRow2]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sample Muster');
  XLSX.writeFile(wb, 'Yash_Honda_Sample_Muster_Template.xlsx');
}

// Full Department Matrix Export to Excel (.xlsx) matching dashboard-v1.html lines 11907-12290
function resolveEmployeeForMonth(emp, monthIdx) {
  if (!emp) return emp;
  const mDays = (emp.monthlyDays && emp.monthlyDays[monthIdx]) ? emp.monthlyDays[monthIdx] : (emp.days || {});
  const mDetails = (emp.monthlyDayDetails && emp.monthlyDayDetails[monthIdx]) ? emp.monthlyDayDetails[monthIdx] : (emp.dayDetails || {});
  return { ...emp, days: mDays, dayDetails: mDetails };
}

export async function exportDepartmentMatrixToExcel({
  activeDepartments = [],
  selectedMonthIdx = 9,
  currentOrgKey = 'yashhonda',
  orgLabel = 'Yash Honda'
}) {
  let ExcelLib = null;
  try {
    ExcelLib = await ensureExcelJs();
  } catch (err) {
    console.warn('ExcelJS not available, falling back to basic XLSX export', err);
  }

  const curMonth = MONTHS[selectedMonthIdx] || { name: 'October', year: CURRENT_YEAR, days: 31 };
  const daysInMonth = curMonth.days || 31;
  const filename = `${orgLabel.replace(/\s+/g, '_')}_Department_Muster_${curMonth.name}_${curMonth.year}.xlsx`;

  // Fallback to plain SheetJS if ExcelJS is blocked or unavailable
  if (!ExcelLib) {
    const XLSX = await ensureXlsx();
    const headerRow = ['Department', 'Sr No', 'Punch No', 'Employee Name', 'Designation', 'Branch', 'DOJ'];
    for (let d = 1; d <= daysInMonth; d++) headerRow.push(String(d));
    headerRow.push('LATE', 'LAT CUT', 'SE', 'AB', 'OT (hrs)', 'TOTAL NET DAYS');
    const rows = [headerRow];

    (activeDepartments || []).forEach(dept => {
      (dept.employees || []).forEach(rawEmp => {
        const emp = resolveEmployeeForMonth(rawEmp, selectedMonthIdx);
        const row = [dept.name, emp.sl || '', emp.punc || '', emp.name || '', emp.desig || '', emp.loc || 'HQ', emp.doj || ''];
        for (let d = 1; d <= daysInMonth; d++) {
          const isFut = isFutureDate(curMonth.year, selectedMonthIdx, d);
          row.push(isFut ? '' : ((emp.days && emp.days[String(d)]) ? String(emp.days[String(d)]).trim() : '-'));
        }
        row.push(emp.late || 0, emp.latCut || 0, emp.se || 0, emp.ab || 0, emp.ot || 0, emp.tot || (emp.tpd || 0));
        rows.push(row);
      });
    });

    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Department Muster');
    XLSX.writeFile(wb, filename);
    return { success: true, count: rows.length - 1, filename, mode: 'sheetjs' };
  }

  // Rich formatted workbook via ExcelJS
  const workbook = new ExcelLib.Workbook();
  workbook.creator = 'Yash Honda Attendance Suite';
  workbook.created = new Date();

  const ws = workbook.addWorksheet('Department Muster', {
    views: [{ state: 'frozen', xSplit: 4, ySplit: 4 }],
    properties: { defaultRowHeight: 20 }
  });

  const totalCols = 7 + daysInMonth + 6;
  const totalStaff = (activeDepartments || []).reduce((acc, d) => acc + (d.employees || []).length, 0);

  // Row 1: Brand Title Banner
  ws.mergeCells(1, 1, 1, totalCols);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `${orgLabel.toUpperCase()} — DEPARTMENT ATTENDANCE MATRIX & MUSTER`;
  titleCell.font = { name: 'Segoe UI', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 32;

  // Row 2: Sub-info Banner
  ws.mergeCells(2, 1, 2, totalCols);
  const subCell = ws.getCell(2, 1);
  subCell.value = `Period: ${curMonth.name} ${curMonth.year}   |   Organization: ${orgLabel}   |   Staff Count: ${totalStaff}   |   Generated: ${new Date().toLocaleString()}   |   Formula: TPD = Present + WO - Late Deductions - Half Days`;
  subCell.font = { name: 'Segoe UI', size: 9, bold: false, color: { argb: 'FFCBD5E1' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 20;

  // Row 3: Blank separator row
  ws.getRow(3).height = 6;
  for (let c = 1; c <= totalCols; c++) {
    ws.getCell(3, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  }

  // Row 4: Column Headers
  const headerRow = ws.getRow(4);
  headerRow.height = 28;

  const baseHeaders = [
    { name: 'Sr No', width: 7, align: 'center' },
    { name: 'Punch No', width: 11, align: 'center' },
    { name: 'Employee Name', width: 26, align: 'left' },
    { name: 'Department', width: 18, align: 'left' },
    { name: 'Designation', width: 20, align: 'left' },
    { name: 'Branch', width: 13, align: 'left' },
    { name: 'DOJ', width: 12, align: 'center' }
  ];

  baseHeaders.forEach((bh, i) => {
    const colIdx = i + 1;
    ws.getColumn(colIdx).width = bh.width;
    const cell = ws.getCell(4, colIdx);
    cell.value = bh.name;
    cell.font = { name: 'Segoe UI', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    cell.alignment = { vertical: 'middle', horizontal: bh.align };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF0F172A' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } }
    };
  });

  const { daysOfWeek, sundays } = getCalendarDaysInfo(selectedMonthIdx, curMonth.year);

  // Day columns
  for (let d = 1; d <= daysInMonth; d++) {
    const colIdx = 7 + d;
    ws.getColumn(colIdx).width = 5.5;
    const cell = ws.getCell(4, colIdx);
    const isSunday = sundays.includes(d);
    cell.value = d;
    cell.font = { name: 'Segoe UI', size: 9.5, bold: true, color: { argb: isSunday ? 'FFFDE047' : 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isSunday ? 'FF334155' : 'FF1E293B' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF0F172A' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } }
    };
  }

  // Summary stats columns
  const statHeaders = [
    { name: 'Late', width: 8, bg: 'FFF59E0B', fg: 'FF000000' },
    { name: 'Lat Cut', width: 8.5, bg: 'FFDC2626', fg: 'FFFFFFFF' },
    { name: 'SE', width: 7, bg: 'FFD97706', fg: 'FFFFFFFF' },
    { name: 'AB', width: 7, bg: 'FF991B1B', fg: 'FFFFFFFF' },
    { name: 'OT (h)', width: 8, bg: 'FF2563EB', fg: 'FFFFFFFF' },
    { name: 'Net Days', width: 10, bg: 'FF059669', fg: 'FFFFFFFF' }
  ];

  statHeaders.forEach((sh, idx) => {
    const colIdx = 7 + daysInMonth + idx + 1;
    ws.getColumn(colIdx).width = sh.width;
    const cell = ws.getCell(4, colIdx);
    cell.value = sh.name;
    cell.font = { name: 'Segoe UI', size: 9, bold: true, color: { argb: sh.fg } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sh.bg } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });

  // Populate rows
  let rowCursor = 5;
  activeDepartments.forEach(dept => {
    (dept.employees || []).forEach(rawEmp => {
      const emp = resolveEmployeeForMonth(rawEmp, selectedMonthIdx);
      const r = ws.getRow(rowCursor);
      r.height = 20;

      r.getCell(1).value = emp.sl || '';
      r.getCell(2).value = emp.punc || '';
      r.getCell(3).value = emp.name || '';
      r.getCell(4).value = dept.name || '';
      r.getCell(5).value = emp.desig || '';
      r.getCell(6).value = emp.loc || 'HQ';
      r.getCell(7).value = emp.doj || '';

      for (let c = 1; c <= 7; c++) {
        r.getCell(c).font = { name: 'Segoe UI', size: 9 };
        r.getCell(c).alignment = { vertical: 'middle', horizontal: c <= 2 || c === 7 ? 'center' : 'left' };
      }

      for (let d = 1; d <= daysInMonth; d++) {
        const colIdx = 7 + d;
        const isFut = isFutureDate(curMonth.year, selectedMonthIdx, d);
        const code = isFut ? '' : ((emp.days && emp.days[String(d)]) ? String(emp.days[String(d)]).trim() : 'P');
        const cell = r.getCell(colIdx);
        cell.value = code;
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.font = { name: 'Segoe UI', size: 8.5, bold: true };
      }

      const lateVal = emp.late || 0;
      const latCutVal = emp.latCut || 0;
      const seVal = emp.se || 0;
      const abVal = emp.ab || 0;
      const otVal = emp.ot || 0;
      const totVal = emp.tot || (emp.tpd || 0);

      const statVals = [lateVal, latCutVal, seVal, abVal, otVal, totVal];
      statVals.forEach((val, i) => {
        const cell = r.getCell(7 + daysInMonth + i + 1);
        cell.value = val;
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.font = { name: 'Segoe UI', size: 9, bold: true };
      });

      rowCursor++;
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return { success: true, count: totalStaff, filename, mode: 'exceljs' };
}

// Master Biometric Database Export to Excel matching dashboard-v1.html lines 63470-63620
export async function exportMasterBiometricToExcel({
  allEmps = [],
  selectedMonthIdx = 9,
  selectedYear = CURRENT_YEAR,
  currentOrgKey = 'yashhonda',
  orgLabel = 'Yash Honda',
  rules = {}
}) {
  const XLSX = await ensureXlsx();
  const curMonth = MONTHS[selectedMonthIdx] || { name: 'November', days: 30, year: selectedYear };
  const daysInMonth = (selectedMonthIdx === 1)
    ? ((selectedYear % 4 === 0 && (selectedYear % 100 !== 0 || selectedYear % 400 === 0)) ? 29 : 28)
    : (curMonth.days || 31);
  const mName = curMonth.name || 'Month';
  const mYear = selectedYear || curMonth.year || 2026;
  const filename = `${currentOrgKey}_Master_Biometric_Report_${mName}_${mYear}.xlsx`;

  const aoa = [];
  aoa.push([`${orgLabel} - Master Employee Biometric Attendance Log - ${mName} ${mYear}`]);
  const maxNjDays = (rules && rules.newJoinerDays) ? Number(rules.newJoinerDays) : 60;
  aoa.push([`Generated: ${new Date().toLocaleString()} | Staff: ${allEmps.length} | New Joiners (≤ ${maxNjDays}d): ${allEmps.filter(e => isEmployeeNewJoiner(e, selectedMonthIdx, rules)).length}`]);
  aoa.push([]);

  const colHeaders = [
    'Sr No', 'Particulars / Name', 'Code', 'Branch', 'Department', 'Designation',
    'DOJ', 'DOB', 'Shift Timing', 'Mobile No', 'Emergency Contact', 'Source', 'Metric'
  ];
  for (let d = 1; d <= daysInMonth; d++) {
    colHeaders.push(`Day ${d}`);
  }
  colHeaders.push('P', 'WO', 'A', 'HD', 'Late Days', 'Late Mins', 'Early Days', 'Early Mins', 'OT', 'Total Duration');
  aoa.push(colHeaders);

  const metrics = [
    { key: 'inTime', label: 'In Time' },
    { key: 'outTime', label: 'Out Time' },
    { key: 'status', label: 'Status' },
    { key: 'duration', label: 'Duration' },
    { key: 'lateHour', label: 'Late Hour' },
    { key: 'earlyHour', label: 'Early Hour' },
    { key: 'otDuration', label: 'OT Duration' },
    { key: 'totDuration', label: 'Tot Duration' }
  ];

  allEmps.forEach((rawEmp, empIdx) => {
    const emp = resolveEmployeeForMonth(rawEmp, selectedMonthIdx);
    let pDays = 0, woDays = 0, aDays = 0, hdDays = 0;
    let lateDays = 0, lateMins = 0, earlyDays = 0, earlyMins = 0;
    let otMins = 0, totWorkMins = 0;

    const punches = {};
    for (let d = 1; d <= daysInMonth; d++) {
      const p = getEmployeeDayBiometric(emp, d, rules);
      punches[d] = p;
      const st = String(p.status || '').toUpperCase();
      if (/\b(P|PRESENT|LT|EG|NJ|FLEX|FILD|PL|CL|SL|EL|L|LEAVE)\b/i.test(st)) pDays++;
      if (/\b(WO|SWO|SUN|OFF)\b/i.test(st)) woDays++;
      if (/\b(A|ABSENT|LOP|DA)\b/i.test(st)) aDays++;
      if (/\b(HD|HALF|H\b|SE|HDL)\b/i.test(st)) hdDays++;
      if (p.lateMin > 0) { lateDays++; lateMins += p.lateMin; }
      if (p.earlyMin > 0) { earlyDays++; earlyMins += p.earlyMin; }
      if (p.otMin > 0) { otMins += p.otMin; }
      if (p.duration && p.duration.includes(':')) {
        const parts = p.duration.split(':');
        totWorkMins += (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
      } else if (pDays > 0 && /\b(P|PRESENT|LT|EG|NJ|FLEX)\b/i.test(st)) {
        totWorkMins += 480;
      }
    }

    metrics.forEach((m, rIdx) => {
      const row = [
        rIdx === 0 ? (emp.sl || empIdx + 1) : '',
        rIdx === 0 ? (emp.name || '') : '',
        rIdx === 0 ? (emp.punc || '') : '',
        rIdx === 0 ? (emp.loc || 'HQ') : '',
        rIdx === 0 ? (emp._deptName || emp.dept || '') : '',
        rIdx === 0 ? (emp.desig || '') : '',
        rIdx === 0 ? formatMasterDate(emp.doj) : '',
        rIdx === 0 ? formatMasterDate(emp.dob) : '',
        rIdx === 0 ? (emp.shift || '10 TO 8') : '',
        rIdx === 0 ? (emp.phone || '') : '',
        rIdx === 0 ? (emp.emeContact || '') : '',
        rIdx === 0 ? (emp.source || '') : '',
        m.label
      ];

      for (let d = 1; d <= daysInMonth; d++) {
        row.push(punches[d]?.[m.key] || '-');
      }

      if (rIdx === 0) {
        row.push(pDays, woDays, aDays, hdDays, lateDays, lateMins, earlyDays, earlyMins, `${Math.round(otMins / 60)}h`, `${Math.floor(totWorkMins / 60)}h`);
      } else {
        row.push('', '', '', '', '', '', '', '', '', '');
      }

      aoa.push(row);
    });
  });

  const styledOk = await writeStyledAoaWorkbook(aoa, {
    sheetName: 'Master Biometrics',
    filename,
    headerRowIndex: 4
  });
  if (!styledOk) {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Master Biometrics');
    XLSX.writeFile(wb, filename);
  }
  return { success: true, count: allEmps.length, filename };
}

// Particular Date Range Attendance Export to Excel (.xlsx)
export async function exportDateRangeReportToExcel({
  activeDepartments = [],
  startDate, // 'YYYY-MM-DD'
  endDate,   // 'YYYY-MM-DD'
  selectedDept = 'ALL',
  currentOrgKey = 'yashhonda',
  orgLabel = 'Yash Honda',
  rules = {}
}) {
  const XLSX = await ensureXlsx();

  const startDt = new Date(startDate);
  const endDt = new Date(endDate);

  // Normalize date sequence
  const dateList = [];
  const current = new Date(startDt);
  while (current <= endDt && dateList.length <= 62) {
    dateList.push(new Date(current));
    current.setDate(current.getDate() + 1);
  }

  if (dateList.length === 0) {
    throw new Error('Invalid date range. Start date must be before or equal to end date.');
  }

  const startStr = startDate;
  const endStr = endDate;
  const filename = `${orgLabel.replace(/\s+/g, '_')}_Attendance_Report_${startStr}_to_${endStr}.xlsx`;

  const DOW_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const aoa = [];
  aoa.push([`${orgLabel.toUpperCase()} — CUSTOM DATE RANGE ATTENDANCE REPORT`]);
  aoa.push([`Period: ${startStr} to ${endStr} (${dateList.length} Days) | Department: ${selectedDept} | Generated: ${new Date().toLocaleString()}`]);
  aoa.push([]);

  // Table Header Row: Base columns + each date + summary columns
  const headerRow = ['Department', 'Sr No', 'Punch No', 'Employee Name', 'Designation', 'Branch', 'DOJ'];
  dateList.forEach(dt => {
    const dNum = dt.getDate();
    const dow = DOW_NAMES[dt.getDay()];
    headerRow.push(`${dt.getMonth() + 1}/${dNum} (${dow})`);
  });
  headerRow.push('PRESENT', 'WO', 'ABSENT', 'HALF DAY', 'LATE DAYS', 'LATE MINS', 'OT (hrs)', 'TOTAL NET DAYS');
  aoa.push(headerRow);

  let totalStaffCount = 0;

  (activeDepartments || []).forEach(dept => {
    if (selectedDept !== 'ALL' && dept.name !== selectedDept) return;

    (dept.employees || []).forEach((emp, empIdx) => {
      totalStaffCount++;
      const row = [
        dept.name,
        emp.sl || (empIdx + 1),
        emp.punc || '',
        emp.name || '',
        emp.desig || '',
        emp.loc || 'HQ',
        formatMasterDate(emp.doj)
      ];

      let pCount = 0;
      let woCount = 0;
      let aCount = 0;
      let hdCount = 0;
      let lateDays = 0;
      let lateMins = 0;
      let otMins = 0;

      dateList.forEach(dt => {
        const dayNum = dt.getDate();
        const dtMonthIdx = dt.getMonth();
        const empForDt = resolveEmployeeForMonth(emp, dtMonthIdx);
        const p = getEmployeeDayBiometric(empForDt, dayNum, rules);
        const rawCode = (empForDt.days && empForDt.days[String(dayNum)]) ? String(empForDt.days[String(dayNum)]).trim() : '';
        const status = rawCode || p.status || '-';
        row.push(status);

        const st = status.toUpperCase();
        if (/\b(P|PRESENT|LT|EG|NJ|FLEX|FILD|PL|CL|SL|EL|L|LEAVE)\b/i.test(st)) pCount++;
        else if (/\b(WO|SWO|SUN|OFF)\b/i.test(st)) woCount++;
        else if (/\b(A|ABSENT|LOP|DA)\b/i.test(st)) aCount++;
        else if (/\b(HD|HALF|H\b|SE|HDL)\b/i.test(st)) hdCount++;

        if (p.lateMin > 0) { lateDays++; lateMins += p.lateMin; }
        if (p.otMin > 0) { otMins += p.otMin; }
      });

      const totalPaid = pCount + woCount + (hdCount * 0.5);
      row.push(pCount, woCount, aCount, hdCount, lateDays, lateMins, `${Math.round(otMins / 60)}h`, totalPaid);
      aoa.push(row);
    });
  });

  const styledOk = await writeStyledAoaWorkbook(aoa, {
    sheetName: 'Date Range Attendance',
    filename,
    headerRowIndex: 4
  });
  if (!styledOk) {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Date Range Attendance');
    XLSX.writeFile(wb, filename);
  }
  return { success: true, count: totalStaffCount, filename };
}

export async function exportMasterAttendanceHistoryToExcel({
  mode = 'daily',
  orgLabel = 'Yash Honda',
  startDate = '',
  endDate = '',
  rows = []
} = {}) {
  const isRaw = mode === 'raw';
  const filename = `${orgLabel.replace(/\s+/g, '_')}_Master_Attendance_${isRaw ? 'Raw_Punches' : 'Daily_InOut'}_${startDate}_to_${endDate}.xlsx`;

  const aoa = [
    [`${orgLabel} — Master Attendance (${isRaw ? 'Raw Biometric Punches' : 'Daily Punch IN / OUT History'})`],
    [`Period: ${startDate} to ${endDate} | Records: ${rows.length}`],
    [],
    isRaw
      ? ['Date (IST)', 'Time (IST)', 'Punch ID', 'Employee Name', 'Department', 'Branch', 'Punch Role', 'Device Name', 'Device SN', 'Source', 'Verify Mode', 'Status']
      : ['Date (IST)', 'Punch ID', 'Employee Name', 'Department', 'Branch', 'Shift', 'Punch IN', 'IN Device', 'Punch OUT', 'OUT Device', 'Total Scans', 'All Scan Timestamps', 'Duration', 'Status']
  ];

  rows.forEach((r) => {
    if (isRaw) {
      aoa.push([
        r.dateIso || '',
        r.timeHms || r.timeStr || '',
        r.enrollNumber || '',
        r.empName || '',
        r.empDept || '',
        r.location || r.empBranch || '',
        r.derivedLabel || r.punchType || '',
        r.deviceName || '',
        r.deviceSn || '',
        r.sourceChannel || '',
        r.verifyMode || '',
        r.processingStatus || ''
      ]);
    } else {
      aoa.push([
        r.dateIso || '',
        r.enrollNumber || '',
        r.empName || '',
        r.empDept || '',
        r.empBranch || '',
        r.shiftLabel || '',
        r.inTimeHms || r.inTime || '',
        r.inDeviceName || r.inDeviceSn || '',
        r.outTimeHms || r.outTime || (r.isSinglePunch ? 'Single Punch' : ''),
        r.outDeviceName || r.outDeviceSn || '',
        r.scanCount || 0,
        Array.isArray(r.scanTimes) ? r.scanTimes.map(s => s.timeHms || s.timeStr).join(', ') : '',
        r.duration || '',
        r.status || ''
      ]);
    }
  });

  const styledOk = await writeStyledAoaWorkbook(aoa, {
    sheetName: isRaw ? 'Raw Punches' : 'Daily In-Out History',
    filename,
    headerRowIndex: 4
  });
  if (!styledOk) {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, isRaw ? 'Raw Punches' : 'Daily In-Out History');
    XLSX.writeFile(wb, filename);
  }
  return { success: true, count: rows.length, filename };
}
