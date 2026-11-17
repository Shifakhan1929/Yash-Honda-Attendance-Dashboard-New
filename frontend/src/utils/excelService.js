// Excel Import & Export Service matching dashboard-v1.html lines 8435-8700 and 11874-12290

import { MONTHS, CURRENT_YEAR } from './constants.js';
import { getCalendarDaysInfo } from './dateHelpers.js';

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
    headerRow.push('LATE', 'LAT CUT', 'SE', 'AB', 'OT (hrs)', 'TOTAL PAID DAYS');
    const rows = [headerRow];

    (activeDepartments || []).forEach(dept => {
      (dept.employees || []).forEach(emp => {
        const row = [dept.name, emp.sl || '', emp.punc || '', emp.name || '', emp.desig || '', emp.loc || 'HQ', emp.doj || ''];
        for (let d = 1; d <= daysInMonth; d++) {
          row.push((emp.days && emp.days[String(d)]) ? String(emp.days[String(d)]).trim() : 'P');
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
    { name: 'Tot Paid', width: 10, bg: 'FF059669', fg: 'FFFFFFFF' }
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
    (dept.employees || []).forEach(emp => {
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
        const code = (emp.days && emp.days[String(d)]) ? String(emp.days[String(d)]).trim() : 'P';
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
