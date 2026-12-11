// Facility-wise Attendance Roster Modal
// Accessible via Month Comparison -> Velocity Matrix -> Roster / All Staff buttons.
// Reuses getEmployeeDayBiometric & recalculateEmployeeWithRules for zero calculation duplication.

import React, { useState, useMemo, useEffect } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useRules } from '../../context/RulesContext';
import { useAuth } from '../../context/AuthContext';
import { MONTHS, CURRENT_YEAR } from '../../utils/constants';
import { getCalendarDaysInfo, getEmployeeKey, resolveEmployeeShiftForDate } from '../../utils/dateHelpers';
import { getEmployeeDayBiometric, recalculateEmployeeWithRules } from '../../utils/attendanceCalculations';
import { ensureExcelJs, canExportData } from '../../utils/excelService';
import { getEmployeeShiftMeta } from '../../utils/shiftHelpers';
import SpecialShiftTag from './SpecialShiftTag';

function getStatusBadgeStyle(status) {
  const s = String(status || '').toUpperCase().trim();
  if (!s || s === '-') {
    return { bg: '#F8FAFC', color: '#94A3B8', border: '#E2E8F0' };
  }
  if (s === 'P' || s === 'PRESENT' || s === 'NJ' || s === 'FLEX' || s === 'FILD') {
    return { bg: '#ECFDF5', color: '#047857', border: '#A7F3D0' };
  }
  if (s.startsWith('LT') || s.includes('LATE')) {
    return { bg: '#FEF3C7', color: '#B45309', border: '#FDE68A' };
  }
  if (s.startsWith('EG') || s.includes('EARLY') || s === 'HD' || s === 'SE') {
    return { bg: '#FFF7ED', color: '#C2410C', border: '#FED7AA' };
  }
  if (s === 'WO' || s === 'SWO') {
    return { bg: '#EEF2FF', color: '#4338CA', border: '#C7D2FE' };
  }
  if (['PL', 'CL', 'SL', 'EL', 'L', 'LEAVE', 'HDL'].includes(s)) {
    return { bg: '#F5F3FF', color: '#6D28D9', border: '#DDD6FE' };
  }
  if (s === 'MP') {
    return { bg: '#F0F9FF', color: '#0369A1', border: '#BAE6FD' };
  }
  if (s === 'A' || s === 'ABSENT' || s === 'LOP' || s.startsWith('LEFT')) {
    return { bg: '#FEF2F2', color: '#B91C1C', border: '#FECACA' };
  }
  return { bg: '#F1F5F9', color: '#334155', border: '#CBD5E1' };
}

export default function FacilityRosterModal() {
  const { activeModal, closeModal, openModal, toast } = useModal();
  const { currentUser } = useAuth();
  const allowExport = canExportData(currentUser?.role);
  const {
    allRosterEmployees,
    selectedMonthIdx,
    selectedYear,
    currentActiveDay,
    currentOrgKey,
    currentOrgConfig,
    shifts,
    switchView
  } = useOrgStore();
  const { rules } = useRules();

  const [searchTerm, setSearchTerm] = useState('');
  const [exporting, setExporting] = useState(false);

  const isOpen = activeModal?.id === 'facilityRosterModal';
  const payload = activeModal?.payload || {};
  const {
    employees: passedEmployees,
    facilityName = 'All Facilities',
    facilityCode = 'ALL',
    isAllStaff = false
  } = payload;

  useEffect(() => {
    if (isOpen) setSearchTerm('');
  }, [isOpen, facilityName]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closeModal]);

  const yearToUse = selectedYear || CURRENT_YEAR;
  const curMonth = MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov', days: 30 };
  const calInfo = useMemo(() => getCalendarDaysInfo(yearToUse, selectedMonthIdx), [yearToUse, selectedMonthIdx]);
  const totalDays = calInfo.totalDays || curMonth.days || 30;
  const dMax = Math.min(currentActiveDay || 1, totalDays);
  const dowLabel = (calInfo.daysOfWeek && calInfo.daysOfWeek[(dMax - 1) % 7]) || '';

  // Deduplicate and compute daily + MTD metrics using existing calculation functions
  const rows = useMemo(() => {
    if (!isOpen) return [];
    const sourceList = isAllStaff
      ? (allRosterEmployees || [])
      : (Array.isArray(passedEmployees) ? passedEmployees : (allRosterEmployees || []));

    const seenKeys = new Set();
    const result = [];

    for (const emp of sourceList) {
      const k = getEmployeeKey(emp) || `${emp.punc || ''}_${emp.name || ''}`;
      if (seenKeys.has(k)) continue;
      seenKeys.add(k);

      // Daily biometric details for selected day dMax
      const dayBio = getEmployeeDayBiometric(emp, dMax, rules, { year: yearToUse, monthIdx: selectedMonthIdx });

      // Variance / Day Hours display
      let hoursDisplay = dayBio.duration || '-';
      if (dayBio.otMin > 0) {
        hoursDisplay = `${dayBio.duration || '—'} (+${dayBio.otMin}m OT)`;
      } else if (dayBio.shortfallMin > 0) {
        hoursDisplay = `${dayBio.duration || '—'} (-${dayBio.shortfallMin}m)`;
      }

      // MTD performance up to dMax using existing recalculateEmployeeWithRules (non-mutating clone)
      const mtdClone = recalculateEmployeeWithRules(
        {
          ...emp,
          days: { ...(emp.days || {}) },
          dayDetails: emp.dayDetails || {},
          _rawDays: emp._rawDays ? { ...emp._rawDays } : { ...(emp.days || {}) }
        },
        rules,
        selectedMonthIdx,
        dMax
      );

      const resolvedShift = resolveEmployeeShiftForDate(emp, { dayNum: dMax, monthIdx: selectedMonthIdx, year: yearToUse, shifts, rules });
      const shiftMeta = getEmployeeShiftMeta(emp, shifts, resolvedShift);
      const shiftDisplay = resolvedShift
        ? `${resolvedShift.start_time} - ${resolvedShift.end_time}${Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 1 ? ` (${emp.assignedShifts.length})` : ''}`
        : (emp.shift || '09:30 - 18:30');

      result.push({
        key: k,
        emp,
        name: emp.name || 'Employee',
        punc: emp.punc || emp.sl || '—',
        dept: emp._deptName || emp.deptName || emp.dept || 'Staff',
        desig: emp.desig || 'Staff',
        loc: emp.loc || 'HQ',
        shift: shiftDisplay,
        isSpecialShift: shiftMeta.isSpecial,
        dayStatus: dayBio.status || '-',
        punchIn: dayBio.inTime || '-',
        punchOut: dayBio.outTime || '-',
        hoursVariance: hoursDisplay,
        tpd: mtdClone.tpd || 0,
        latesMtd: mtdClone.late || 0,
        absent: mtdClone.ab || 0,
        earlyOut: mtdClone.early || 0,
        lateCut: mtdClone.latCut || 0,
        netTotal: mtdClone.tot || 0
      });
    }

    return result;
  }, [isOpen, isAllStaff, allRosterEmployees, passedEmployees, dMax, rules, yearToUse, selectedMonthIdx, shifts]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r =>
      String(r.name || '').toLowerCase().includes(q) ||
      String(r.punc || '').toLowerCase().includes(q) ||
      String(r.dept || '').toLowerCase().includes(q) ||
      String(r.desig || '').toLowerCase().includes(q) ||
      String(r.loc || '').toLowerCase().includes(q)
    );
  }, [rows, searchTerm]);

  if (!isOpen) return null;

  const dayHeader = `DAY ${String(dMax).padStart(2, '0')} ${curMonth.short.toUpperCase()}${dowLabel ? ` (${dowLabel.toUpperCase()})` : ''}`;
  const mtdHeader = `MONTH-TO-DATE (01–${String(dMax).padStart(2, '0')} ${curMonth.short.toUpperCase()})`;
  const titleText = isAllStaff
    ? `All Facilities · Staff (Count: ${rows.length})`
    : `${facilityName}${facilityCode && facilityCode !== 'ALL' ? ` (${facilityCode})` : ''} · Staff (Count: ${rows.length})`;

  const handleCopyToClipboard = async () => {
    if (rows.length === 0) {
      toast('No roster records to copy.', 'error');
      return;
    }
    const headers = [
      'Punch ID',
      'Employee Name',
      'Department',
      'Designation',
      'Facility / Branch',
      'Assigned Shift',
      `${dayHeader} Status`,
      'Punch In',
      'Punch Out',
      'Day Hours / Variance',
      'TPD',
      'Lates (MTD)',
      'Absent',
      'Early Out',
      'Late Cut',
      'Net Total'
    ];
    const lines = [headers.join('\t')];
    rows.forEach(r => {
      lines.push([
        r.punc,
        r.name,
        r.dept,
        r.desig,
        r.loc,
        r.shift,
        r.dayStatus,
        r.punchIn,
        r.punchOut,
        r.hoursVariance,
        r.tpd,
        r.latesMtd,
        r.absent,
        r.earlyOut,
        r.lateCut,
        r.netTotal
      ].map(v => String(v).replace(/[\t\r\n]+/g, ' ')).join('\t'));
    });

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast(`Copied ${rows.length} roster rows to clipboard (Excel-ready)!`, 'success');
    } catch {
      toast('Clipboard permission denied by browser.', 'error');
    }
  };

  const handleExportExcel = async () => {
    if (rows.length === 0) {
      toast('No roster records to export.', 'error');
      return;
    }
    setExporting(true);
    try {
      const ExcelJS = await ensureExcelJs();
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Facility Roster');

      const orgLabel = currentOrgConfig?.label || currentOrgKey || 'Yash Honda';
      ws.mergeCells('A1:P1');
      ws.getCell('A1').value = `${orgLabel} — ${facilityName} Attendance Roster (${curMonth.name} ${yearToUse} · ${dayHeader})`;
      ws.getCell('A1').font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
      ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDC2626' } };
      ws.getCell('A1').alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      ws.getRow(1).height = 28;

      const colHeaders = [
        'Punch ID', 'Employee Name', 'Department', 'Designation', 'Facility / Branch', 'Assigned Shift',
        'Status', 'Punch In', 'Punch Out', 'Day Hours / Variance',
        'TPD', 'Lates (MTD)', 'Absent', 'Early Out', 'Late Cut', 'Net Total'
      ];
      const headerRow = ws.addRow(colHeaders);
      headerRow.height = 22;
      headerRow.eachCell((cell) => {
        cell.font = { bold: true, size: 10, color: { argb: 'FF991B1B' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF2F2' } };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFFECACA' } },
          bottom: { style: 'medium', color: { argb: 'FFDC2626' } },
          left: { style: 'thin', color: { argb: 'FFFECACA' } },
          right: { style: 'thin', color: { argb: 'FFFECACA' } }
        };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      });

      rows.forEach((r) => {
        const dataRow = ws.addRow([
          r.punc, r.name, r.dept, r.desig, r.loc, r.shift,
          r.dayStatus, r.punchIn, r.punchOut, r.hoursVariance,
          Number(r.tpd), Number(r.latesMtd), Number(r.absent), Number(r.earlyOut), Number(r.lateCut), Number(r.netTotal)
        ]);
        dataRow.eachCell((cell, colNum) => {
          cell.alignment = { vertical: 'middle', horizontal: colNum >= 11 ? 'right' : (colNum >= 7 ? 'center' : 'left') };
          if (colNum === 15 || colNum === 16) cell.numFmt = '0.0';
          else if (colNum >= 11) cell.numFmt = '0';
        });
      });

      const widths = [12, 26, 18, 20, 18, 16, 12, 11, 11, 20, 9, 12, 10, 11, 10, 11];
      widths.forEach((w, idx) => { ws.getColumn(idx + 1).width = w; });

      const buffer = await wb.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = facilityName.replace(/[^a-z0-9]+/gi, '_');
      a.href = url;
      a.download = `Roster_${safeName}_${curMonth.short}_${yearToUse}_Day${dMax}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast(`Exported ${rows.length} roster records to Excel!`, 'success');
    } catch (err) {
      toast('Excel export failed: ' + (err?.message || 'Unknown error'), 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      id="facility-roster-modal"
      onClick={closeModal}
      style={{ zIndex: 9999 }}
      className="fixed inset-0 flex items-center justify-center p-2 sm:p-5 bg-slate-950/60 backdrop-blur-sm overflow-hidden"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: '#FFFFFF',
          border: '1.5px solid #FECACA',
          borderTop: '4px solid #DC2626',
          boxShadow: '0 25px 60px -15px rgba(220, 38, 38, 0.25)',
          height: 'min(90vh, 840px)'
        }}
        className="relative w-full max-w-[96vw] xl:max-w-[1280px] rounded-[24px] flex flex-col overflow-hidden animate-popover"
      >
        {/* FIXED HEADER */}
        <div
          style={{
            background: 'linear-gradient(90deg, #FFF5F5 0%, #FFFFFF 65%)',
            borderBottom: '1px solid #FEE2E2'
          }}
          className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0"
        >
          <div>
            <div style={{ color: '#DC2626' }} className="text-[10.5px] font-mono font-extrabold uppercase tracking-wider">
              ACTIVE FACILITY ROSTER ({rows.length} STAFF)
            </div>
            <h3 style={{ color: '#0F172A' }} className="text-base sm:text-lg font-black tracking-tight mt-0.5">
              {titleText}
            </h3>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative w-52 sm:w-64">
              <i style={{ color: '#DC2626' }} className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-[11px]"></i>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter staff, punch ID..."
                style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA', color: '#0F172A' }}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-red-500/35"
              />
            </div>
            <button
              type="button"
              onClick={closeModal}
              style={{ color: '#991B1B', border: '1px solid #FECACA', backgroundColor: '#FFFFFF' }}
              className="w-9 h-9 rounded-xl hover:bg-red-50 flex items-center justify-center transition cursor-pointer shrink-0"
              title="Close Roster (Esc)"
            >
              <i className="fa-solid fa-xmark text-sm"></i>
            </button>
          </div>
        </div>

        {/* INDEPENDENTLY SCROLLABLE ROSTER TABLE */}
        <div className="flex-1 min-h-0 overflow-auto custom-scrollbar bg-white">
          {filteredRows.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <div style={{ color: '#DC2626' }} className="text-2xl">
                <i className="fa-solid fa-users-slash"></i>
              </div>
              <div style={{ color: '#0F172A' }} className="text-sm font-extrabold">
                No matching employees found
              </div>
              <div style={{ color: '#64748B' }} className="text-xs">
                {rows.length === 0
                  ? 'No employees are currently assigned to this facility.'
                  : 'Try clearing your search filter.'}
              </div>
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs" style={{ minWidth: '1080px' }}>
              <thead className="sticky top-0 z-20">
                <tr>
                  <th
                    rowSpan={2}
                    style={{
                      backgroundColor: '#FFF5F5',
                      color: '#991B1B',
                      borderBottom: '1.5px solid #FECACA',
                      borderRight: '1px solid #FECACA'
                    }}
                    className="sticky left-0 z-30 py-2.5 px-3 sm:px-4 font-extrabold text-[10.5px] uppercase tracking-wider align-middle min-w-[155px] sm:min-w-[270px]"
                  >
                    <i style={{ color: '#DC2626' }} className="fa-solid fa-user-group mr-1.5"></i>
                    EMPLOYEE PROFILE
                  </th>
                  <th
                    colSpan={4}
                    style={{
                      backgroundColor: '#FEF2F2',
                      color: '#991B1B',
                      borderBottom: '1px solid #FECACA',
                      borderRight: '1px solid #FECACA'
                    }}
                    className="py-1.5 px-3 text-center font-extrabold text-[10px] uppercase tracking-wider"
                  >
                    <span style={{ backgroundColor: '#DC2626' }} className="inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle"></span>
                    {dayHeader}
                  </th>
                  <th
                    colSpan={6}
                    style={{
                      backgroundColor: '#ECFDF5',
                      color: '#065F46',
                      borderBottom: '1px solid #A7F3D0'
                    }}
                    className="py-1.5 px-3 text-center font-extrabold text-[10px] uppercase tracking-wider"
                  >
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-600 mr-1.5 align-middle"></span>
                    {mtdHeader}
                  </th>
                </tr>
                <tr style={{ backgroundColor: '#FFFBFB', borderBottom: '1.5px solid #FECACA' }} className="text-[9.5px] font-extrabold uppercase tracking-wider">
                  <th style={{ color: '#991B1B' }} className="py-2 px-3 text-center">STATUS</th>
                  <th style={{ color: '#475569' }} className="py-2 px-3 text-center">PUNCH IN</th>
                  <th style={{ color: '#475569' }} className="py-2 px-3 text-center">PUNCH OUT</th>
                  <th style={{ color: '#475569', borderRight: '1px solid #FECACA' }} className="py-2 px-3 text-center">DAY HOURS / VARIANCE</th>
                  <th style={{ color: '#059669' }} className="py-2 px-2.5 text-center">TPD</th>
                  <th style={{ color: '#D97706' }} className="py-2 px-2.5 text-center">LATES (MTD)</th>
                  <th style={{ color: '#DC2626' }} className="py-2 px-2.5 text-center">ABSENT</th>
                  <th style={{ color: '#EA580C' }} className="py-2 px-2.5 text-center">EARLY OUT</th>
                  <th style={{ color: '#B91C1C' }} className="py-2 px-2.5 text-center">LATE CUT</th>
                  <th style={{ color: '#047857' }} className="py-2 px-3 text-center">NET TOTAL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-red-100">
                {filteredRows.map((row) => {
                  const stStyle = getStatusBadgeStyle(row.dayStatus);
                  return (
                    <tr key={row.key} className="hover:bg-red-50/35 transition">
                      {/* Sticky Employee Profile Cell */}
                      <td
                        style={{
                          backgroundColor: '#FFFFFF',
                          borderRight: '1px solid #FEE2E2'
                        }}
                        className="sticky left-0 z-10 py-3 px-4 align-top"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              closeModal();
                              openModal('staffOverrideEditModal', { employee: row.emp });
                            }}
                            style={{ color: '#0F172A' }}
                            className="font-extrabold text-[12.5px] hover:text-red-600 transition cursor-pointer text-left"
                            title="Edit employee profile"
                          >
                            {row.name}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              closeModal();
                              switchView('muster-matrix');
                            }}
                            style={{
                              backgroundColor: '#FEF2F2',
                              color: '#DC2626',
                              border: '1px solid #FECACA'
                            }}
                            className="px-2 py-0.5 rounded-full text-[9.5px] font-bold hover:bg-red-100 transition cursor-pointer"
                          >
                            31-Day Ledger →
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap mt-1 text-[10.5px] text-slate-600">
                          <span className="font-mono font-bold text-slate-700">#{row.punc}</span>
                          <span>&bull;</span>
                          <span>{row.dept}</span>
                          <span>&bull;</span>
                          <span className="font-semibold text-slate-800">{row.desig}</span>
                          <span
                            style={{ backgroundColor: '#FFF5F5', border: '1px solid #FECACA', color: '#991B1B' }}
                            className="px-1.5 py-0.2 rounded text-[9.5px] font-semibold"
                          >
                            {row.loc}
                          </span>
                        </div>

                        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                          <span
                            style={{ backgroundColor: '#FEF2F2', color: '#991B1B', border: '1px solid #FECACA' }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold"
                          >
                            <i className="fa-regular fa-clock text-[9px]"></i>
                            Shift: {row.shift}
                          </span>
                          {row.isSpecialShift && <SpecialShiftTag size="xs" />}
                        </div>
                      </td>

                      {/* Daily Attendance Columns */}
                      <td className="py-3 px-3 text-center align-middle">
                        <span
                          style={{
                            backgroundColor: stStyle.bg,
                            color: stStyle.color,
                            border: `1px solid ${stStyle.border}`
                          }}
                          className="inline-block px-2.5 py-0.5 rounded-md font-mono font-extrabold text-[10.5px]"
                        >
                          {row.dayStatus}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center font-mono text-slate-700 align-middle">
                        {row.punchIn}
                      </td>
                      <td className="py-3 px-3 text-center font-mono text-slate-700 align-middle">
                        {row.punchOut}
                      </td>
                      <td
                        style={{ borderRight: '1px solid #FEE2E2' }}
                        className="py-3 px-3 text-center font-mono text-slate-600 align-middle"
                      >
                        {row.hoursVariance}
                      </td>

                      {/* Month-to-Date Performance Columns */}
                      <td style={{ color: '#059669' }} className="py-3 px-2.5 text-center font-mono font-extrabold align-middle">
                        {row.tpd}
                      </td>
                      <td style={{ color: row.latesMtd > 0 ? '#D97706' : '#64748B' }} className="py-3 px-2.5 text-center font-mono font-bold align-middle">
                        {row.latesMtd}
                      </td>
                      <td style={{ color: row.absent > 0 ? '#DC2626' : '#64748B' }} className="py-3 px-2.5 text-center font-mono font-bold align-middle">
                        {row.absent}
                      </td>
                      <td style={{ color: row.earlyOut > 0 ? '#EA580C' : '#64748B' }} className="py-3 px-2.5 text-center font-mono font-bold align-middle">
                        {row.earlyOut}
                      </td>
                      <td style={{ color: row.lateCut > 0 ? '#B91C1C' : '#64748B' }} className="py-3 px-2.5 text-center font-mono font-bold align-middle">
                        {row.lateCut}
                      </td>
                      <td style={{ color: '#047857' }} className="py-3 px-3 text-center font-mono font-black align-middle">
                        {row.netTotal}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* FIXED FOOTER */}
        <div
          style={{
            backgroundColor: '#FFFBFB',
            borderTop: '1px solid #FEE2E2'
          }}
          className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0"
        >
          <div style={{ color: '#64748B' }} className="text-xs font-medium">
            Displaying <strong style={{ color: '#0F172A' }}>{filteredRows.length}</strong> of{' '}
            <strong style={{ color: '#0F172A' }}>{rows.length}</strong> employees &bull; Month-to-Date totals (01–{String(dMax).padStart(2, '0')} {curMonth.short})
          </div>

          {allowExport && (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleCopyToClipboard}
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #FECACA',
                  color: '#991B1B'
                }}
                className="px-4 py-2 rounded-xl hover:bg-red-50 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
              >
                <i style={{ color: '#DC2626' }} className="fa-regular fa-copy text-xs"></i>
                <span>Copy to Clipboard</span>
              </button>

              <button
                type="button"
                disabled={exporting}
                onClick={handleExportExcel}
                style={{
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 55%, #B91C1C 100%)',
                  color: '#FFFFFF',
                  boxShadow: '0 8px 18px -4px rgba(220, 38, 38, 0.4)'
                }}
                className="px-4 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-2 cursor-pointer active:scale-95 disabled:opacity-50 hover:opacity-95"
              >
                <i className={`fa-solid ${exporting ? 'fa-spinner fa-spin' : 'fa-file-excel'} text-xs`}></i>
                <span>{exporting ? 'Exporting...' : 'Export to Excel'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
